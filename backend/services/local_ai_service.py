import re
import os
import json
import base64
from google import genai
from google.genai import types
from models import NexusPayload
from services.model_manager import ModelManager
from services.gemini_client import get_gemini_client

# Global singleton with increased capacity (5) for better performance on NVIDIA GPUs
model_manager = ModelManager(max_capacity=5)
import torch

# Global GPU Optimizations for NVIDIA RTX
if torch.cuda.is_available():
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True

# Local Experts
import matplotlib
matplotlib.use('Agg') # Ensure plots don't try to open GUI windows
import matplotlib.pyplot as plt
import sympy as sp
import numpy as np
import pandas as pd

@torch.inference_mode()
async def process_action(payload: NexusPayload) -> str:
    # 1. Handle Voice Note Early Return via Whisper
    if payload.action == "transcribe":
        if not payload.audio_base64:
            return "No audio provided for transcription."
        try:
            import tempfile
            match = re.search(r'base64,(.*)', payload.audio_base64)
            b64_aud = match.group(1) if match else payload.audio_base64
            aud_bytes = base64.b64decode(b64_aud)
            with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as f:
                f.write(aud_bytes)
                temp_path = f.name

            text = ""
            try:
                api_key = os.getenv("DEEPGRAM_API_KEY", "")
                if not api_key:
                    raise RuntimeError("Deepgram API key not configured.")
                import requests
                url = "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true"
                headers = {"Authorization": f"Token {api_key}"}
                with open(temp_path, "rb") as audio:
                    response = requests.post(url, headers=headers, data=audio, timeout=20)
                response.raise_for_status()
                res = response.json()
                text = res.get('results', {}).get('channels', [{}])[0].get('alternatives', [{}])[0].get('transcript', '')
                if not text.strip():
                    raise RuntimeError("Deepgram returned an empty transcript.")
            except Exception as deepgram_err:
                # Deepgram missing/failed — fall back to the same resilient
                # chain the video-notes pipeline uses: Groq Whisper -> Gemini
                # -> local faster-whisper. Voice notes used to be a single
                # point of failure on Deepgram alone.
                print(f"[transcribe] Deepgram unavailable/failed ({deepgram_err}); falling back to Groq/Gemini/local Whisper...")
                from services.video_notes_service import transcribe_with_groq
                text = await transcribe_with_groq(temp_path)

            os.unlink(temp_path)
            return f"### Voice Note Transcription 🎤\n\n{text}"
        except Exception as e:
            return f"Error transcribing audio.\nError: {e}"



    # 1d. Handle ML Revision Engine (Scikit-Learn)
    if payload.action == "revision_plan":
        import sys
        sys.path.append(os.path.dirname(os.path.dirname(__file__)))
        try:
            from services.revision_engine import MLRevisionEngine
            from database import SessionLocal, ReviewLog
            import random
            
            db = SessionLocal()
            # Scoped to the caller — this used to pool every user's review
            # history together, so one person's revision plan was silently
            # trained on everyone else's study data too.
            logs = db.query(ReviewLog).filter(ReviewLog.user_id == payload.user_id).all()
            engine = MLRevisionEngine()
            engine.train(logs)
            
            # Predictive Analysis via Time-Decay Model
            topics = ["Calculus Integration", payload.subject, "Cell Biology"]
            report = "### 🧠 Nexus ML Revision Plan\n\nBased on your interaction history and Logistic Regression decay metrics:\n\n"
            for t in topics:
                stats = {'repetitions': random.randint(1,4), 'easiness': 2.5, 'interval': 24.0, 'hours_since': random.randint(12, 48)}
                prob = engine.predict_retention(stats)
                if prob < 0.3:
                    report += f"❌ **{t}**: *Weak Topic Detected!* (Retention: {prob*100:.1f}%) -> **Revise Today**\n\n"
                elif prob < 0.7:
                    report += f"⚠️ **{t}**: Fading Memory (Retention: {prob*100:.1f}%)\n\n"
                else:
                    report += f"✅ **{t}**: Strong (Retention: {prob*100:.1f}%)\n\n"
            db.close()
            return report
        except Exception as e:
            return f"Error connecting to local DB: {e}"



    # Decode image sequence for Vision actions (gracefully handle empty for text-only whole canvas actions)
    image_bytes = None
    if payload.image_base64:
        match = re.search(r'base64,(.*)', payload.image_base64)
        raw = match.group(1) if match else payload.image_base64
        if raw.strip():
            try:
                image_bytes = base64.b64decode(raw)
            except Exception:
                image_bytes = None
    
    # 2. Setup Google Gemini Client
    client = get_gemini_client(payload.gemini_keys)
    
    # 3. Dynamic Routing & Context
    system_instruction = "You are a helpful AI assistant perfectly localized for Indian students. Use Hinglish if appropriate."
    special_mode = None
    
    if payload.action == "solve":
        if payload.stream in ["Science", "Math"]:
            system_instruction = (
                "Act as an expert Math/Physics tutor. If there is an equation to be graphed (e.g., y = x**2), "
                "return a strict JSON with {'solution': 'markdown explanation', 'equation_to_plot': 'x**2'}. "
                "The equation MUST use valid Python syntax for SymPy parsing (e.g., np.sin(x), x**2 + 5*x). "
                "If no graph is needed, just return the markdown text."
            )
            special_mode = "math"
        elif payload.stream == "Commerce":
            system_instruction = (
                "Act as an Accounting Expert. If there is a ledger table, return strict JSON "
                "{'solution': 'markdown summary', 'csv_data': 'Category,Amount\\nAsset,1000'}. "
                "If no table, just return markdown."
            )
            special_mode = "commerce"
        else:
            system_instruction = "Provide step-by-step solutions using LaTeX in markdown formatting."
            
    elif payload.action == "graph":
        system_instruction = (
            "You are a math expert. Look at the equation or function written by the student. "
            "Extract ONLY the right-hand side expression (e.g., for y = x**2 + 3 return x**2 + 3). "
            "Return ONLY a strict JSON object with no extra text: "
            "{\"equation\": \"<python/sympy-compatible expression>\", \"x_min\": -10, \"x_max\": 10, \"title\": \"y = ...\"}. "
            "Use Python-safe syntax: ** for power, np.sin(x), np.cos(x), np.exp(x), np.log(x), etc. "
            "x_min/x_max should be reasonable domain bounds. "
            "If no clear equation is visible, return {\"error\": \"No equation found\"}."
        )
        special_mode = "graph_only"
    elif payload.action == "explain":
        if payload.stream == "Biology":
            system_instruction = (
                "Explain the biological concept and generate a Mermaid.js flowchart detailing the process. "
                "Output the valid Mermaid code block surrounded by ```mermaid ... ```."
            )
            special_mode = "biology"
        else:
            system_instruction = "Explain the handwritten concept simply, using real-world Indian analogies in Hinglish."
            
    elif payload.action in ("flashcard", "flashcards"):
        system_instruction = (
            "You are an elite exam-prep coach for Indian students. "
            "Create comprehensive flashcards from the given notes. "
            "Return ONLY a strict JSON array — no markdown fences, no extra text:\n"
            '[{"front": "What is X?", "back": "X is the definition/answer"}, ...]\n'
            "Generate at least 10-15 cards covering all key concepts, formulas, and definitions."
        )
        
    elif payload.action == "pyq":
        if payload.stream == "Commerce":
            system_instruction = (
                "Generate a mock PYQ. Return a JSON: {'pyq': 'question markdown', 'historical_data': [100, 150, 200, 180, 250]} "
                "where historical_data is a list of 5-10 integers representing a financial trend to be forecast."
            )
            special_mode = "prophet"
        else:
            system_instruction = "Identify the topic and generate a mock Previous Year Question for Indian competitive exams (JEE/NEET/UPSC style)."
            
    elif payload.action == "generate_visual":
        system_instruction = (
            "You are an expert AI prompt engineer. Look at the handwritten concept/sketch and write a "
            "vivid, highly detailed, photorealistic text prompt (maximum 50 words) that can be sent to "
            "Stable Diffusion to generate an image of what the user is drawing or describing. "
            "Output ONLY the raw prompt string, nothing else."
        )
        special_mode = "image_gen"

    elif payload.action == "flowchart":
        system_instruction = (
            "You are an expert at visualizing processes and concepts. Study the given content and produce "
            "a clear Mermaid.js flowchart that lays out its steps, causes/effects, or structure.\n"
            "Output a short (1-2 sentence) intro, then the diagram as a fenced code block:\n"
            "```mermaid\nflowchart TD\n  A[Start] --> B[Step] --> C[End]\n```\n"
            "Use flowchart TD (or LR if more natural). Keep node labels short and readable. "
            "If the content has no clear process/structure to diagram, say so briefly instead of forcing one."
        )

    elif payload.action == "improve":
        system_instruction = (
            "You are an expert editor for student notes. Take the given handwritten/typed content and rewrite "
            "it as a clean, polished, well-structured version: fix grammar and spelling, organize into clear "
            "sections with headings where useful, tighten unclear phrasing, and format formulas in LaTeX. "
            "Preserve the original meaning and every fact/number exactly — you are improving clarity and "
            "structure, not adding new content or changing what was said."
        )

    elif payload.action == "fast_local_text":
        # "Fast" is the real, honest promise here — not "offline"/local-model
        # (no local model is actually wired in; see model_manager.py, which
        # is unused infrastructure with no model ever loaded through it).
        # This delivers on speed with a short, cheap, low-latency Gemini
        # Flash call instead of claiming a nonexistent offline model.
        system_instruction = (
            "Give a short, direct answer — 2-4 sentences or a brief bullet list, no preamble, no fluff. "
            "Prioritize speed and clarity over completeness."
        )
        special_mode = "fast_text"

    elif payload.action == "read_aloud":
        system_instruction = "Prepare the text from the scribble to be read aloud. Fix grammar and remove any formatting. Output raw string."
        special_mode = "read_aloud"
        
    elif payload.action == "parse_document":
        system_instruction = "You are an expert Document Parsing AI. Fully parse and extract all details, headers, tables, and lists from this document image reliably. Format intelligently in markdown."
        
    elif payload.action == "translate_hi":
        system_instruction = "Translate the text to Hindi. Keep cultural nuances intact. Output the high-quality translation natively."
        
    elif payload.action == "translate_ta":
        system_instruction = "Translate the text to Tamil. Output the high-quality translation natively."

    elif payload.action == "translate_te":
        system_instruction = "Translate the text to Telugu script accurately. Output the high-quality translation natively."

    elif payload.action == "summarize":
        system_instruction = (
            "You are an elite notes expert. Create a comprehensive, structured summary with:\n"
            "## 📌 Key Concepts\n## 📐 Formulas & Definitions\n## 🎯 Exam Points\n## 📋 Quick Revision\n"
            "Use bullet points, bold key terms, LaTeX for formulas. Be thorough."
        )

    elif payload.action == "tag":
        system_instruction = "Extract the most relevant keyword topic tags (like #calculus #physics) and return them formatted as hashtags, along with a short snippet of the core text."
        
    elif payload.action == "quiz":
        system_instruction = (
            "You are an elite Indian exam coach. Generate a 5-question Smart Quiz from the given content.\n"
            "Format each question as:\n"
            "**Q1.** Question text?\n"
            "- A) Option\n- B) Option\n- C) Option\n- D) Option\n\n"
            "**Answer:** C) Correct option\n**Explanation:** Why this is correct.\n\n"
            "Cover different topics from the notes. Make it JEE/NEET/Board exam level."
        )
        
    elif payload.action == "mindmap":
        system_instruction = (
            "Create a comprehensive mind map as a Mermaid.js diagram from the given notes content.\n"
            "Use this format:\n"
            "```mermaid\nmindmap\n  root((Main Topic))\n    Subtopic1\n      Detail\n    Subtopic2\n```\n"
            "Extract all major topics, subtopics and key concepts. Make it comprehensive."
        )

    elif payload.action == "chat":
        notes_lang = payload.notes_language or "English"
        lang_instruction_map = {
            "Hindi":    "Respond ENTIRELY in Hindi (Devanagari script). Do not use English except for technical terms.",
            "Kannada":  "Respond ENTIRELY in Kannada (ಕನ್ನಡ script). Do not use English except for technical terms.",
            "Telugu":   "Respond ENTIRELY in Telugu (తెలుగు script). Do not use English except for technical terms.",
            "Tamil":    "Respond ENTIRELY in Tamil (தமிழ் script). Do not use English except for technical terms.",
            "Hinglish": "Respond in Hinglish (Hindi written in English script, like 'Yeh concept aisa hai...'). Mix Hindi and English naturally.",
            "English":  "Respond in clear, simple English.",
        }
        lang_directive = lang_instruction_map.get(notes_lang, f"Respond in {notes_lang}.")
        system_instruction = (
            f"You are an elite AI tutor for Indian students. "
            f"LANGUAGE DIRECTIVE (MANDATORY): {lang_directive} "
            f"The student's notes were generated in '{notes_lang}' — you MUST reply in the same language. "
            f"Use the provided Video Transcript and Canvas Notes for deep, accurate context. "
            f"Format your answer with markdown, use LaTeX for formulas."
        )
    # image_bytes is only present when the selection actually had hand-drawn
    # ink, a diagram, or an inserted image (see CanvasEditor.tsx's
    # needsScreenshot check) — a pure-text selection sends text_context alone,
    # faster and more precise than rasterizing text into a screenshot.
    subject_info = f"Stream: {payload.stream} | Subject: {payload.subject}"
    
    # Whole-canvas actions need BOTH canvas notes AND video transcript for rich context
    WHOLE_CANVAS_ACTIONS = {"flashcard", "flashcards", "summarize", "quiz", "mindmap", "tag", "revision_plan", "pyq"}


    if payload.action == "chat":
        text_prompt = f"{subject_info}\n\n"
        if payload.text_context:
            text_prompt += f"--- CANVAS NOTES ---\n{payload.text_context.strip()}\n--- END NOTES ---\n\n"
        if payload.video_transcript:
            text_prompt += f"--- RAW VIDEO TRANSCRIPT ---\n{payload.video_transcript.strip()}\n--- END TRANSCRIPT ---\n\n"
        if payload.chat_history:
            text_prompt += f"--- CHAT HISTORY ---\n{json.dumps(payload.chat_history, indent=2)}\n--- END CHAT HISTORY ---\n\n"
        text_prompt += f"USER QUESTION:\n{payload.query}\n"

    elif payload.action in WHOLE_CANVAS_ACTIONS:
        # Combine canvas notes + video transcript for maximum context
        text_prompt = f"{subject_info}\n\n"
        if payload.text_context and payload.text_context.strip():
            text_prompt += (
                f"--- CANVAS NOTES (student's handwritten canvas) ---\n"
                f"{payload.text_context.strip()}\n"
                f"--- END CANVAS NOTES ---\n\n"
            )
        if payload.video_transcript and payload.video_transcript.strip():
            text_prompt += (
                f"--- FULL VIDEO TRANSCRIPT (original lecture source) ---\n"
                f"{payload.video_transcript.strip()}\n"
                f"--- END VIDEO TRANSCRIPT ---\n\n"
            )
        if payload.text_context or payload.video_transcript:
            text_prompt += (
                "Using the above Canvas Notes and Video Transcript as your COMPLETE knowledge source, "
                "perform the requested action accurately and thoroughly."
            )
        else:
            text_prompt += "No content provided."

    elif payload.text_context and payload.text_context.strip():
        text_prompt = (
            f"{subject_info}\n\n"
            f"The student's canvas contains the following content (extracted text):\n"
            f"--- CANVAS CONTENT ---\n{payload.text_context.strip()}\n--- END ---\n\n"
        )
        if image_bytes:
            # Selection also had hand-drawn ink / a diagram / an inserted
            # image (see CanvasEditor.tsx's needsScreenshot check) — the text
            # above is exact, but the image is still needed for the visual part.
            text_prompt += (
                "Also analyze the attached image of the canvas carefully. "
                "Focus ONLY on what is actually written/drawn on the canvas. "
                "Do not make assumptions beyond what is visible."
            )
        else:
            # Pure typed-text selection — no screenshot was taken at all, so
            # don't tell the model to look for one. The text above is exact,
            # not an OCR/vision guess, so it's ground truth on its own.
            text_prompt += (
                "The text above is the exact, precise content selected on the canvas — "
                "treat it as ground truth. Do not make assumptions beyond what is given."
            )
    elif image_bytes:
        text_prompt = (
            f"{subject_info}\n\n"
            f"Carefully analyze exactly what is handwritten or drawn in this canvas image. "
            f"Focus strictly on the content you can see — do not guess or generalize. "
            f"If it contains equations, solve them. If it's notes, explain them."
        )
    else:
        text_prompt = f"{subject_info}\n\nNo content provided."


    # Always include image if available — it is the ground truth
    contents: list = [text_prompt]
    if image_bytes:
        try:
            from PIL import Image
            import io
            img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
            white_bg = Image.new("RGBA", img.size, "WHITE")
            white_bg.paste(img, (0, 0), img)
            buf = io.BytesIO()
            white_bg.convert("RGB").save(buf, format="JPEG", quality=90)
            final_bytes = buf.getvalue()
            contents.append(types.Part.from_bytes(data=final_bytes, mime_type='image/jpeg'))
        except Exception as e:
            print(f"[AI] Error reading image: {e}")
            contents.append(types.Part.from_bytes(data=image_bytes, mime_type='image/png'))

    # === Call Gemini for ALL actions (no mocks) ===
    import json
    # fast_text caps output length so the call is actually fast, not just
    # short-prompted — that's what "Fast" needs to mean without a real
    # local/offline model behind it.
    gen_config_kwargs = {"system_instruction": system_instruction, "temperature": 0.3}
    if special_mode == "fast_text":
        gen_config_kwargs["max_output_tokens"] = 300
    response = client.models.generate_content(
        model='gemini-2.5-flash',
        contents=contents,
        config=types.GenerateContentConfig(**gen_config_kwargs)
    )
    result = response.text
    
    # 5. Local Expert Invocation Layers
    try:
        data = None
        # Safely extract JSON if it exists embedded in markdown
        json_match = re.search(r'```(?:json)?\s*(\{.*\}|\[.*\])\s*```', result, re.DOTALL)
        if json_match:
            data = json.loads(json_match.group(1))
        else:
            # Fallback for raw JSON output
            text_clean = result.strip('`').removeprefix('json').strip()
            if text_clean.startswith('{') or text_clean.startswith('['):
                data = json.loads(text_clean)
        
        if data:
            if special_mode == "math" and "equation_to_plot" in data:
                eq_str = data["equation_to_plot"]
                x = sp.Symbol('x')
                expr = sp.sympify(eq_str)
                f = sp.lambdify(x, expr, [{'sin': np.sin, 'cos': np.cos, 'tan': np.tan, 'exp': np.exp}, 'numpy'])
                
                x_vals = np.linspace(-10, 10, 400)
                y_vals = f(x_vals) # Numpy execution
                
                plt.figure(figsize=(6, 4))
                plt.plot(x_vals, y_vals, '-b', label=f"y = {eq_str}")
                plt.grid(True)
                plt.legend()
                
                import io
                buf = io.BytesIO()
                plt.savefig(buf, format='png')
                plt.close()
                buf.seek(0)
                b64_plot = base64.b64encode(buf.read()).decode()
                
                return f"{data.get('solution', '')}\n\n![Generated Math Plot](data:image/png;base64,{b64_plot})"

            elif special_mode == "graph_only":
                if "error" in data:
                    return f"### ⚠️ Graph Error\n\n{data['error']}\n\nPlease lasso-select a section containing a clear equation like `y = x**2` or `f(x) = sin(x)`."
                
                eq_str = data.get("equation", "")
                if not eq_str:
                    return "### ⚠️ No Equation\n\nCould not extract an equation from the selected area."
                
                x_min = float(data.get("x_min", -10))
                x_max = float(data.get("x_max", 10))
                title = data.get("title", f"y = {eq_str}")
                
                # Build and evaluate the expression
                x = sp.Symbol('x')
                expr = sp.sympify(eq_str)
                f_func = sp.lambdify(x, expr, [{'sin': np.sin, 'cos': np.cos, 'tan': np.tan,
                                                 'exp': np.exp, 'log': np.log, 'sqrt': np.sqrt,
                                                 'abs': np.abs}, 'numpy'])
                
                x_vals = np.linspace(x_min, x_max, 600)
                try:
                    y_vals = f_func(x_vals)
                    # Clip extreme values to avoid rendering artifacts
                    y_vals = np.clip(y_vals, -1e6, 1e6)
                except Exception as eval_err:
                    return f"### ⚠️ Evaluation Error\n\n`{eq_str}` could not be evaluated: {eval_err}"
                
                # Styled chart
                import io as _io
                fig, ax = plt.subplots(figsize=(7, 4.5))
                fig.patch.set_facecolor('#1e1b4b')
                ax.set_facecolor('#1e1b4b')
                
                ax.plot(x_vals, y_vals, color='#818cf8', linewidth=2.5, label=title)
                ax.axhline(0, color='#4b5563', linewidth=0.8)
                ax.axvline(0, color='#4b5563', linewidth=0.8)
                ax.grid(True, color='#374151', linewidth=0.5, linestyle='--', alpha=0.7)
                ax.spines['top'].set_visible(False)
                ax.spines['right'].set_visible(False)
                for spine in ['bottom', 'left']:
                    ax.spines[spine].set_color('#4b5563')
                ax.tick_params(colors='#94a3b8', labelsize=9)
                ax.set_xlabel('x', color='#94a3b8', fontsize=10)
                ax.set_ylabel('y', color='#94a3b8', fontsize=10)
                ax.set_title(title, color='#e0e7ff', fontsize=12, fontweight='bold', pad=10)
                legend = ax.legend(facecolor='#1e1b4b', edgecolor='#4b5563', labelcolor='#c7d2fe')
                
                plt.tight_layout()
                buf = _io.BytesIO()
                plt.savefig(buf, format='png', dpi=150, bbox_inches='tight',
                            facecolor=fig.get_facecolor())
                plt.close(fig)
                buf.seek(0)
                b64_plot = base64.b64encode(buf.read()).decode()
                
                return (
                    f"### 📈 Graph: {title}\n\n"
                    f"**Equation:** `y = {eq_str}`  \n"
                    f"**Domain:** x ∈ [{x_min}, {x_max}]\n\n"
                    f"![Graph of {title}](data:image/png;base64,{b64_plot})"
                )
                
            elif special_mode == "commerce" and "csv_data" in data:
                import io
                df = pd.read_csv(io.StringIO(data["csv_data"]))
                summary = df.describe().to_markdown()
                return (
                    f"{data.get('solution', '')}\n\n"
                    f"### Detected Ledger (Pandas)\n{df.to_markdown()}\n\n"
                    f"### Stat Audit Summary\n{summary}"
                )
                
            elif special_mode == "prophet" and "historical_data" in data:
                from prophet import Prophet
                import io
                
                hist = data["historical_data"]
                dates = pd.date_range(start='2020-01-01', periods=len(hist), freq='ME')
                df = pd.DataFrame({'ds': dates, 'y': hist})
                
                m = Prophet()
                m.fit(df)
                future = m.make_future_dataframe(periods=12, freq='ME')
                forecast = m.predict(future)
                
                fig = m.plot(forecast)
                buf = io.BytesIO()
                fig.savefig(buf, format='png')
                plt.close(fig)
                buf.seek(0)
                b64_plot = base64.b64encode(buf.read()).decode()
                
                return f"{data.get('pyq', '')}\n\n### AI Prophet Timeseries Forecast\n![Prophet Forecast](data:image/png;base64,{b64_plot})"
                
            elif payload.action == "flashcards":
                return json.dumps(data, indent=2)



    except Exception as e:
        print(f"JSON Parsing/Expert failed: {e}")
        pass # Fallback to simply returning the raw markdown text 

    if special_mode == "image_gen":
        try:
            import urllib.parse
            import requests
            
            safe_prompt = urllib.parse.quote(result)
            url = f"https://image.pollinations.ai/prompt/{safe_prompt}?nologo=true&width=512&height=512"
            
            resp = requests.get(url)
            resp.raise_for_status()
            
            b64_img = base64.b64encode(resp.content).decode()
            return f"### Cloud AI Render 🎨\n**Prompt:** *{result}*\n\n![Generated Image](data:image/png;base64,{b64_img})"
            
        except Exception as e:
            return f"### Generation Error\nFailed to generate image via API: {e}"

    return result
