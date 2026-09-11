import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode, useRef } from 'react';
import { Stream, Subject, Tool, StrokeData, ActionPayload, CanvasImage, StickyNoteType } from '../types';
import { useAuth } from './AuthContext';
import { useNotes } from './NotesContext';
import { toast } from 'sonner';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';

// Actions whose full response is meant to be read as prose — these stream
// live via /api/nexus/stream. Must mirror STREAMABLE_ACTION_INSTRUCTIONS in
// backend/main.py exactly; everything else (solve, graph, generate_visual,
// flashcards, mindmap, pyq, read_aloud, revision_plan, chat, transcribe)
// stays on the non-streaming /api/nexus/process — their output is either
// structured JSON the frontend parses, or handled by its own dedicated path.
const STREAMABLE_ACTIONS = new Set([
  'explain', 'summarize', 'tag', 'quiz',
  'translate_hi', 'translate_ta', 'translate_te',
  'parse_document', 'flowchart', 'improve', 'fast_local_text',
]);

interface CanvasSnapshot {
  lines: StrokeData[];
  stickies: StickyNoteType[];
  images: CanvasImage[];
}

interface NoteContextType {
  markdownContent: string | null;
  setMarkdownContent: (md: string | null) => void;
  videoTranscript: string | null;
  setVideoTranscript: (transcript: string | null) => void;
  diagramImages: Record<string, string>;
  setDiagramImages: (imgs: Record<string, string>) => void;
  stageRef: React.MutableRefObject<any> | null;
  setStageRef: (ref: React.MutableRefObject<any>) => void;
  stream: Stream;
  setStream: (stream: Stream) => void;
  subject: Subject | string;
  setSubject: (subject: Subject | string) => void;
  topic: string;
  setTopic: (topic: string) => void;
  
  tool: Tool;
  setTool: (tool: Tool) => void;
  color: string;
  setColor: (color: string) => void;
  strokeWidth: number;
  setStrokeWidth: (w: number) => void;
  eraserWidth: number;
  setEraserWidth: (w: number) => void;
  recentColors: string[];
  setRecentColors: (colors: string[] | ((prev: string[]) => string[])) => void;
  shapeSnap: boolean;
  setShapeSnap: (snap: boolean) => void;
  
  lines: StrokeData[];
  setLines: React.Dispatch<React.SetStateAction<StrokeData[]>>;
  
  images: CanvasImage[];
  setImages: React.Dispatch<React.SetStateAction<CanvasImage[]>>;
  
  stickies: StickyNoteType[];
  setStickies: React.Dispatch<React.SetStateAction<StickyNoteType[]>>;

  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  pushHistory: () => void;
  
  selectionRect: { x: number; y: number; width: number; height: number } | null;
  setSelectionRect: (rect: { x: number; y: number; width: number; height: number } | null) => void;
  lassoPath: { x: number; y: number }[] | null;
  setLassoPath: React.Dispatch<React.SetStateAction<{ x: number; y: number }[] | null>>;
  
  showHUD: boolean;
  setShowHUD: (show: boolean) => void;
  hudPosition: { x: number; y: number };
  setHudPosition: (pos: { x: number; y: number }) => void;
  
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  panelContent: { type: 'markdown' | 'mermaid' | 'map' | 'accordion' | 'audio'; data: any } | null;
  setPanelContent: (content: { type: 'markdown' | 'mermaid' | 'map' | 'accordion' | 'audio'; data: any } | null) => void;
  isProcessing: boolean;
  
  language: 'English' | 'Hinglish' | 'Telugu';
  setLanguage: (lang: 'English' | 'Hinglish' | 'Telugu') => void;
  notesLanguage: string;
  setNotesLanguage: (lang: string) => void;
  isDyslexiaMode: boolean;
  setIsDyslexiaMode: (val: boolean) => void;
  
  isFocusMode: boolean;
  setIsFocusMode: (focus: boolean) => void;
  
  pageCount: number;
  setPageCount: (count: number | ((prev: number) => number)) => void;
  
  penStyle: 'standard' | 'brush' | 'marker' | 'calligraphy';
  setPenStyle: (style: 'standard' | 'brush' | 'marker' | 'calligraphy') => void;
  backgroundType: 'blank' | 'dotted' | 'lined' | 'grid';
  setBackgroundType: (type: 'blank' | 'dotted' | 'lined' | 'grid') => void;
  
  chatHistory: { role: 'user' | 'assistant'; content: string }[];
  setChatHistory: React.Dispatch<React.SetStateAction<{ role: 'user' | 'assistant'; content: string }[]>>;
  isChatLoading: boolean;
  chatMode: boolean;
  setChatMode: (mode: boolean) => void;
  sendChatMessage: (query: string) => Promise<void>;

  handleHUDAction: (actionType: string, dataURL: string, noteId: string, textContext?: string, audioBase64?: string, options?: { query?: string, chatHistory?: any[] }) => Promise<void>;
  noteId: string;
}

const NoteContext = createContext<NoteContextType | undefined>(undefined);

export const NoteProvider: React.FC<{ children: ReactNode, noteId?: string }> = ({ children, noteId }) => {
  const { user } = useAuth();
  const { notes } = useNotes();
  
  const currentNote = notes.find(n => n.id === noteId);
  
  // Canvas Stage Ref
  const [stageRef, setStageRef] = useState<React.MutableRefObject<any> | null>(null);
  
  // Metadata
  const [stream, setStream] = useState<Stream>((currentNote?.stream as Stream) || 'Science');
  const [subject, setSubject] = useState<Subject | string>(currentNote?.subject || 'Chemistry');
  const [topic, setTopic] = useState(currentNote?.title || 'Organic Structures');
  
  useEffect(() => {
    if (currentNote) {
      setStream(currentNote.stream as Stream);
      setSubject(currentNote.subject);
      setTopic(currentNote.title);
    }
  }, [currentNote]);
  
  // Tool state
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#1e293b');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [eraserWidth, setEraserWidth] = useState(40);
  const [recentColors, setRecentColors] = useState<string[]>([]);
  const [shapeSnap, setShapeSnap] = useState(false);
  
  // Canvas state
  const [lines, setLines] = useState<StrokeData[]>([]);
  const [images, setImages] = useState<CanvasImage[]>([]);
  const [stickies, setStickies] = useState<StickyNoteType[]>([]);
  
  // Topper Flow Document state
  const [markdownContent, setMarkdownContent] = useState<string | null>(null);
  const [videoTranscript, setVideoTranscript] = useState<string | null>(null);
  const [diagramImages, setDiagramImages] = useState<Record<string, string>>({});
  const [chatHistory, setChatHistory] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [chatMode, setChatMode] = useState(false);
  const [notesLanguage, setNotesLanguage] = useState<string>('English');
  const [isDyslexiaMode, setIsDyslexiaMode] = useState<boolean>(() => {
    return localStorage.getItem('nexus_dyslexia_mode') === 'true';
  });

  const hasHydrated = useRef(false);

  // Load video-notes data from sessionStorage if available
  useEffect(() => {
    if (!noteId || hasHydrated.current) return;
    
    const key = `video-notes-${noteId}`;
    const stored = sessionStorage.getItem(key);
    
    if (stored) {
      hasHydrated.current = true;
      try {
        const data = JSON.parse(stored);
        
        if (data.markdownContent) {
            setMarkdownContent(data.markdownContent);
            if (data.videoTranscript) setVideoTranscript(data.videoTranscript);
            if (data.diagramImages) setDiagramImages(data.diagramImages);
            if (data.notesLanguage) setNotesLanguage(data.notesLanguage);
            if (data.isDyslexiaMode) setIsDyslexiaMode(true);
        }
        
        if (data.stickies && Array.isArray(data.stickies)) {
          const loaded = data.stickies.map((s: any) => ({
            id: s.id || String(Date.now()) + Math.random(),
            x: s.x ?? 80,
            y: s.y ?? 80,
            width: s.width || 400,
            height: s.height || 100,
            text: s.text ?? '',
            color: s.color || '#f0fdf4',
            isEditing: false,
            blockType: s.blockType || 'text',
            // Preserve video-notes extra fields
            ...(s.dataURL   ? { dataURL:     s.dataURL }     : {}),
            ...(s.headerColor ? { headerColor: s.headerColor } : {}),
            ...(s.isExamImportant != null ? { isExamImportant: s.isExamImportant } : {}),
          }));
          setStickies(loaded);

          // Auto-calculate pages needed so nothing renders off-canvas
          const A4_HEIGHT = 1131;
          const PAGE_GAP  = 40;
          const PAGE_SLOT = A4_HEIGHT + PAGE_GAP;
          const maxY = loaded.reduce((m: number, s: any) => Math.max(m, (s.y || 0) + (s.height || 0)), 0);
          const pagesNeeded = Math.max(1, Math.ceil(maxY / PAGE_SLOT) + 1);
          setPageCount(pagesNeeded);
        }
        if (data.images && Array.isArray(data.images)) {
          setImages(data.images.map((img: any) => ({
            id: img.id || String(Date.now()) + Math.random(),
            x: img.x || 80,
            y: img.y || 80,
            width: img.width || 400,
            height: img.height || 300,
            dataURL: img.dataURL || '',
          })));
        }
        // Clean up AFTER we've set the state
        sessionStorage.removeItem(key);
      } catch (e) {
        console.warn('Failed to load video-notes data:', e);
      }
    } else {
      hasHydrated.current = true; // Mark as hydrated even if from backend
      // Fetch existing note from the backend database since it's not a fresh video note!
      authFetch(`${API_URL}/api/notes/${noteId}`)
        .then(res => res.json())
        .then(data => {
            if (data && data.canvas_json) {
                if (data.canvas_json.markdownContent) {
                    setMarkdownContent(data.canvas_json.markdownContent);
                    if (data.canvas_json.videoTranscript) setVideoTranscript(data.canvas_json.videoTranscript);
                    if (data.canvas_json.diagramImages) setDiagramImages(data.canvas_json.diagramImages);
                    if (data.canvas_json.notesLanguage) setNotesLanguage(data.canvas_json.notesLanguage);
                }
                
                if (data.canvas_json.lines) setLines(data.canvas_json.lines);
                if (data.canvas_json.stickies) setStickies(data.canvas_json.stickies);
                if (data.canvas_json.images) setImages(data.canvas_json.images);
                if (data.canvas_json.chatHistory) setChatHistory(data.canvas_json.chatHistory);
                
                if (data.canvas_json.pageCount) {
                    setPageCount(data.canvas_json.pageCount);
                } else if (data.canvas_json.stickies && data.canvas_json.stickies.length > 0) {
                    // Fallback calculation in case of older saved notes missing pageCount
                    const A4_HEIGHT = 1131;
                    const PAGE_GAP  = 40;
                    const PAGE_SLOT = A4_HEIGHT + PAGE_GAP;
                    const maxY = data.canvas_json.stickies.reduce((m: number, s: any) => Math.max(m, (s.y || 0) + (s.height || 0)), 0);
                    const pagesNeeded = Math.max(1, Math.ceil(maxY / PAGE_SLOT) + 1);
                    setPageCount(pagesNeeded);
                }
                
                // Set metadata securely from network source
                if (data.topic) setTopic(data.topic);
                if (data.subject) setSubject(data.subject);
                if (data.stream) setStream(data.stream);
                
                // Initialize history to immediately support undo
                setHistory([{ 
                    lines: data.canvas_json.lines || [], 
                    stickies: data.canvas_json.stickies || [], 
                    images: data.canvas_json.images || [] 
                }]);
            }
        })
        .catch(err => console.error("Failed to fetch existing note canvas:", err));
    }
  }, [noteId]);

  // Undo / Redo history
  const [history, setHistory] = useState<CanvasSnapshot[]>([]);
  const [future, setFuture] = useState<CanvasSnapshot[]>([]);

  const pushHistory = useCallback(() => {
    setHistory(prev => [...prev.slice(-49), { lines, stickies, images }]);
    setFuture([]);
  }, [lines, stickies, images]);

  const undo = useCallback(() => {
    setHistory(prev => {
      if (prev.length === 0) return prev;
      const snapshot = prev[prev.length - 1];
      setFuture(f => [{ lines, stickies, images }, ...f.slice(0, 49)]);
      setLines(snapshot.lines);
      setStickies(snapshot.stickies);
      setImages(snapshot.images);
      return prev.slice(0, -1);
    });
  }, [lines, stickies, images]);

  const redo = useCallback(() => {
    setFuture(prev => {
      if (prev.length === 0) return prev;
      const snapshot = prev[0];
      setHistory(h => [...h.slice(-49), { lines, stickies, images }]);
      setLines(snapshot.lines);
      setStickies(snapshot.stickies);
      setImages(snapshot.images);
      return prev.slice(1);
    });
  }, [lines, stickies, images]);

  // Global keyboard shortcut Cmd+Z / Cmd+Shift+Z
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const isMac = navigator.platform.toUpperCase().includes('MAC');
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod) return;
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      if ((e.key === 'z' && e.shiftKey) || e.key === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo]);
  
  // Selection & HUD
  const [selectionRect, setSelectionRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [lassoPath, setLassoPath] = useState<{ x: number; y: number }[] | null>(null);
  const [showHUD, setShowHUD] = useState(false);
  const [hudPosition, setHudPosition] = useState({ x: 0, y: 0 });
  
  // Insight Panel
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelContent, setPanelContent] = useState<{ type: 'markdown' | 'mermaid' | 'map' | 'accordion' | 'audio'; data: any } | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [language, setLanguage] = useState<'English' | 'Hinglish' | 'Telugu'>('English');
  
  // Focus Mode
  const [isFocusMode, setIsFocusMode] = useState(false);
  
  // Pages
  // Pages
  const [pageCount, setPageCount] = useState(1);
  
  // Pen Style
  // Pen Style
  const [penStyle, setPenStyle] = useState<'standard' | 'brush' | 'marker' | 'calligraphy'>('standard');
  const [backgroundType, setBackgroundType] = useState<'blank' | 'dotted' | 'lined' | 'grid'>('blank');

  const handleHUDAction = async (actionType: string, dataURL: string, noteId: string, textContext?: string, audioBase64?: string, options?: { query?: string, chatHistory?: any[] }) => {
    let customKeys: string[] = [];
    try {
      customKeys = JSON.parse(localStorage.getItem('nexus_gemini_keys') || '[]');
    } catch(e) {}

    const payload = {
      user_id: user?.uid || 'anonymous',
      stream: stream,
      subject: typeof subject === 'string' ? subject : 'Unknown',
      action: actionType,
      image_base64: dataURL,
      audio_base64: audioBase64 || null,
      text_context: textContext || null,
      gemini_keys: customKeys,
      query: options?.query,
      chat_history: options?.chatHistory,
      video_transcript: videoTranscript,
      notes_language: notesLanguage,
    };

    console.log("🚀 Sending Payload to Backend:", JSON.stringify(payload, null, 2));

    setIsProcessing(true);
    setPanelOpen(true);
    setShowHUD(false);
    setSelectionRect(null);
    if (actionType !== 'chat') setChatMode(false); // show results, not a stale chat view

    if (actionType === 'chat' && options?.query) {
      setChatHistory(prev => [...prev, { role: 'user', content: options.query! }]);
    }

    // ── Streamable plain-markdown actions (explain/summarize/quiz/tag/
    // translate/flowchart/improve/fast-answer/parse-document) — same live-
    // typing pattern as chat, instead of one long wait then a full dump.
    // See STREAMABLE_ACTION_INSTRUCTIONS in main.py for exactly which
    // actions this covers and why the rest (solve, graph, flashcards, ...)
    // deliberately stay on the non-streaming path below.
    if (STREAMABLE_ACTIONS.has(actionType)) {
      let accumulated = '';
      let firstChunkSeen = false;
      try {
        const res = await authFetch(`${API_URL}/api/nexus/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: actionType,
            stream,
            subject: typeof subject === 'string' ? subject : 'Unknown',
            text_context: textContext || '',
            image_base64: dataURL || '',
          }),
        });
        const reader = res.body?.getReader();
        if (!reader) throw new Error('No response stream');
        const decoder = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunkText = decoder.decode(value);
          for (const line of chunkText.split('\n')) {
            if (!line.startsWith('data: ')) continue;
            try {
              const data = JSON.parse(line.slice(6));
              if (data.error) {
                accumulated += (accumulated ? '\n\n' : '') + `### Error\n\n${data.error}`;
                if (!firstChunkSeen) { firstChunkSeen = true; setIsProcessing(false); }
                setPanelContent({ type: 'markdown', data: accumulated });
                continue;
              }
              if (data.chunk) {
                accumulated += data.chunk;
                if (!firstChunkSeen) { firstChunkSeen = true; setIsProcessing(false); }
                setPanelContent({ type: 'markdown', data: accumulated });
              }
            } catch { /* skip malformed SSE line */ }
          }
        }
      } catch (err: any) {
        setPanelContent({ type: 'markdown', data: `### Backend Error\n\n${err.message || 'Something went wrong.'}` });
      } finally {
        setIsProcessing(false);
      }
      return;
    }

    try {
      // POST to FastAPI backend
      const response = await authFetch(`${API_URL}/api/nexus/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`Server returned ${response.status}`);
      }
      
      const data = await response.json();
      if (data.error) {
        if (actionType === 'chat') {
          setChatHistory(prev => [...prev, { role: 'assistant', content: `⚠️ Error: ${data.error}` }]);
        } else {
          setPanelContent({ type: 'markdown', data: `### Backend Error\n\n${data.error}` });
        }
      } else {
        if (actionType === 'chat') {
          // For chat: only update chatHistory, do NOT set panelContent (keep chat UI visible)
          setChatHistory(prev => [...prev, { role: 'assistant', content: data.result || 'No response.' }]);
        } else {
          try {
            const parsed = JSON.parse(data.result);
            if (parsed.action_type === 'audio') {
              setPanelContent({ type: 'audio' as any, data: parsed });
              return;
            }
          } catch(e) { }
          setPanelContent({ type: 'markdown', data: data.result || 'Analysis complete.' });
        }
      }
      
    } catch (error) {
      console.warn("Backend not available:", error);
      toast.error("Backend server unreachable. Please check your connection.");
      
      // Mock Response Fallback for preview purposes
      await new Promise(resolve => setTimeout(resolve, 1500));
      
      if (actionType === 'solve') {
        setPanelContent({
          type: 'accordion',
          data: [
            {
              title: "Step 1: Formula Application",
              content: "We start by identifying the correct integration rule. For a polynomial $x^n$, the integral is $\\frac{x^{n+1}}{n+1}$. Here, $n=2$."
            },
            {
              title: "Step 2: Substitution",
              content: "Substitute $n=2$ into the formula: $\\frac{x^{2+1}}{2+1} = \\frac{x^3}{3}$."
            },
            {
              title: "Final Answer",
              content: "Don't forget the constant of integration $C$. The final answer is $\\frac{x^3}{3} + C$."
            }
          ]
        });
      } else if (actionType === 'identify') {
        setPanelContent({
          type: 'markdown',
          data: `### Structure Identification\n\nThe drawn structure appears to be **Benzene ($C_6H_6$)**.\n\n- Aromatic ring\n- Alternating double bonds\n- Highly stable`
        });
      } else if (actionType === 'generate_visual') {
        setPanelContent({
          type: 'markdown',
          data: `### Generated Visual\n\n![Photorealistic Heart](https://picsum.photos/seed/heart/400/300)\n\n*High-fidelity rendering based on your sketch.*`
        });
      } else {
        setPanelContent({
          type: 'markdown',
          data: `### Analysis Complete\n\nAction: ${actionType}\nProcessed successfully (Mocked).`
        });
      }
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Chat with the whole canvas (streaming) ──────────────────────────────
  const getAllCanvasTextForChat = (): string => {
    const SKIP_BLOCK_TYPES = new Set(['section_bg', 'section_header', 'diagram_image']);
    const stickyText = stickies
      .filter(s => s.text?.trim() && !SKIP_BLOCK_TYPES.has(s.blockType as string))
      .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x))
      .map(s => s.text.trim())
      .join('\n\n');
    return stickyText || markdownContent || '';
  };

  const sendChatMessage = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed || isChatLoading) return;

    const historyForRequest = chatHistory.map(m => ({ role: m.role, content: m.content }));
    setChatHistory(prev => [...prev, { role: 'user', content: trimmed }]);
    setIsChatLoading(true);

    // Placeholder assistant message that fills in live as chunks arrive.
    let assistantText = '';
    setChatHistory(prev => [...prev, { role: 'assistant', content: '' }]);

    try {
      const res = await authFetch(`${API_URL}/api/canvas/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          stream,
          subject: typeof subject === 'string' ? subject : 'Unknown',
          text_context: getAllCanvasTextForChat(),
          video_transcript: videoTranscript || '',
          notes_language: notesLanguage,
          chat_history: historyForRequest,
        }),
      });

      const reader = res.body?.getReader();
      if (!reader) throw new Error('No response stream');
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.error) {
              assistantText += (assistantText ? '\n\n' : '') + `⚠️ ${data.error}`;
              setChatHistory(prev => {
                const next = [...prev];
                next[next.length - 1] = { role: 'assistant', content: assistantText };
                return next;
              });
              continue;
            }
            if (data.chunk) {
              assistantText += data.chunk;
              setChatHistory(prev => {
                const next = [...prev];
                next[next.length - 1] = { role: 'assistant', content: assistantText };
                return next;
              });
            }
          } catch { /* skip malformed SSE line */ }
        }
      }
    } catch (err: any) {
      setChatHistory(prev => {
        const next = [...prev];
        next[next.length - 1] = { role: 'assistant', content: `⚠️ ${err.message || 'Something went wrong.'}` };
        return next;
      });
    } finally {
      setIsChatLoading(false);
    }
  };

  return (
    <NoteContext.Provider value={{
      markdownContent, setMarkdownContent,
      videoTranscript, setVideoTranscript,
      diagramImages, setDiagramImages,
      stageRef, setStageRef,
      stream, setStream, subject, setSubject, topic, setTopic,
      tool, setTool, color, setColor, strokeWidth, setStrokeWidth, eraserWidth, setEraserWidth,
      recentColors, setRecentColors, shapeSnap, setShapeSnap,
      lines, setLines, images, setImages, stickies, setStickies,
      undo, redo, canUndo: history.length > 0, canRedo: future.length > 0, pushHistory,
      selectionRect, setSelectionRect, lassoPath, setLassoPath,
      showHUD, setShowHUD, hudPosition, setHudPosition,
      panelOpen, setPanelOpen, panelContent, setPanelContent, isProcessing,
      chatHistory, setChatHistory, isChatLoading, chatMode, setChatMode, sendChatMessage,
      language, setLanguage,
      notesLanguage, setNotesLanguage,
      isDyslexiaMode, setIsDyslexiaMode,
      isFocusMode, setIsFocusMode,
      pageCount, setPageCount,
      penStyle, setPenStyle,
      backgroundType, setBackgroundType,
      handleHUDAction,
      noteId: noteId || ''
    }}>
      {children}
    </NoteContext.Provider>
  );
};

export const useNote = () => {
  const context = useContext(NoteContext);
  if (context === undefined) {
    throw new Error('useNote must be used within a NoteProvider');
  }
  return context;
};
