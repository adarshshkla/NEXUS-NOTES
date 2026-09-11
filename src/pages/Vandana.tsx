import React, { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Mic, MicOff, Send, RotateCcw, Heart, BookOpen, Briefcase, Volume2, VolumeX } from 'lucide-react';
import { cn } from '../lib/utils';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';
import * as THREE from 'three';

// ── Emotion config ──────────────────────────────────────────────────
const EMOTION_CONFIG: Record<string, { color: string; bg: string; label: string; emoji: string }> = {
  neutral:     { color: 'text-slate-500',   bg: 'bg-slate-100 dark:bg-slate-800',     label: 'Listening',    emoji: '🎧' },
  happy:       { color: 'text-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-900/20', label: 'Happy',      emoji: '😊' },
  sad:         { color: 'text-blue-400',    bg: 'bg-blue-50 dark:bg-blue-900/20',      label: 'Empathetic',  emoji: '🤗' },
  thinking:    { color: 'text-amber-500',   bg: 'bg-amber-50 dark:bg-amber-900/20',    label: 'Thinking',    emoji: '🤔' },
  encouraging: { color: 'text-indigo-500',  bg: 'bg-indigo-50 dark:bg-indigo-900/20', label: 'Encouraging', emoji: '💪' },
};

// ── SVG Avatar with Lip Sync + Emotion Expressions ──────────────────
function VandanaAvatar({
  emotion,
  isSpeaking,
  audioRef,
}: {
  emotion: string;
  isSpeaking: boolean;
  audioRef: React.RefObject<HTMLAudioElement | null>;
}) {
  const [mouthOpen, setMouthOpen] = useState(0);   // 0–1 lip sync
  const [blinkState, setBlinkState] = useState(1); // 1=open, 0=closed
  const [breathY, setBreathY] = useState(0);        // subtle bob

  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const rafRef = useRef<number>(0);

  // ── Setup Web Audio analyser for lip sync ────────────────────────
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const init = () => {
      try {
        if (!audioCtxRef.current) {
          const Ctx = window.AudioContext || (window as any).webkitAudioContext;
          audioCtxRef.current = new Ctx();
          analyserRef.current = audioCtxRef.current.createAnalyser();
          analyserRef.current.fftSize = 64;
          sourceRef.current = audioCtxRef.current.createMediaElementSource(el);
          sourceRef.current.connect(analyserRef.current);
          analyserRef.current.connect(audioCtxRef.current.destination);
        }
        audioCtxRef.current.state === 'suspended' && audioCtxRef.current.resume();
      } catch {}
    };
    el.addEventListener('play', init);
    return () => el.removeEventListener('play', init);
  }, [audioRef]);

  // ── Animation loop: lip sync + breathe ──────────────────────────
  useEffect(() => {
    const buf = new Uint8Array(32);
    let t = 0;
    const loop = () => {
      t += 0.03;
      setBreathY(Math.sin(t * 0.6) * 3);

      if (isSpeaking) {
        let targetOpen = 0;

        // Try real audio data from Web Audio API
        if (analyserRef.current) {
          analyserRef.current.getByteFrequencyData(buf);
          const avg = buf.reduce((a, b) => a + b, 0) / buf.length;
          if (avg > 2) {
            // Real audio data — use it directly
            targetOpen = Math.min(avg / 55, 1);
          }
        }

        // Fallback: natural speech rhythm simulation
        // Simulates vowel/consonant patterns using multiple overlapping sine waves
        if (targetOpen < 0.05) {
          const wave1 = Math.abs(Math.sin(t * 7.3));   // fast syllable rhythm
          const wave2 = Math.abs(Math.sin(t * 3.1));   // slow phrase rhythm
          const wave3 = Math.abs(Math.sin(t * 11.7));  // consonant pops
          targetOpen = (wave1 * 0.5 + wave2 * 0.3 + wave3 * 0.2) * 0.85;
        }

        setMouthOpen(prev => prev + (targetOpen - prev) * 0.4);
      } else {
        // Smoothly close mouth
        setMouthOpen(prev => prev + (0 - prev) * 0.25);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isSpeaking]);

  // ── Blinking loop ────────────────────────────────────────────────
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const blink = () => {
      setBlinkState(0);
      setTimeout(() => setBlinkState(1), 120);
      timeout = setTimeout(blink, 2500 + Math.random() * 2000);
    };
    timeout = setTimeout(blink, 1500);
    return () => clearTimeout(timeout);
  }, []);

  // ── Derived facial features per emotion ──────────────────────────
  const eyeScaleY  = blinkState;
  const isHappy    = emotion === 'happy' || emotion === 'encouraging';
  const isSad      = emotion === 'sad';
  const isThinking = emotion === 'thinking';

  // Eyebrow paths
  const browLPath = isHappy ? 'M 108,138 Q 128,130 148,134'
    : isSad        ? 'M 108,138 Q 128,144 148,140'
    : isThinking   ? 'M 108,134 Q 128,130 148,136'
    : 'M 108,136 Q 128,132 148,136';

  const browRPath = isHappy ? 'M 172,134 Q 192,130 212,138'
    : isSad        ? 'M 172,140 Q 192,144 212,138'
    : isThinking   ? 'M 172,136 Q 192,130 212,134'
    : 'M 172,136 Q 192,132 212,136';

  // Mouth shape
  const mouthOpenPx = mouthOpen * 18;  // max 18px open
  const mouthY = 235;
  let mouthPath: string;
  if (mouthOpen > 0.08) {
    // Talking: ellipse mouth
    mouthPath = `M 148,${mouthY} Q 160,${mouthY + mouthOpenPx + 6} 172,${mouthY} Q 160,${mouthY - mouthOpenPx * 0.3} 148,${mouthY}`;
  } else if (isHappy) {
    mouthPath = 'M 148,232 Q 160,248 172,232';
  } else if (isSad) {
    mouthPath = 'M 148,242 Q 160,230 172,242';
  } else {
    mouthPath = 'M 150,236 Q 160,240 170,236';
  }

  // Pupil shift for thinking (look up-right)
  const pupilDx = isThinking ? 3 : 0;
  const pupilDy = isThinking ? -3 : 0;

  // Blush opacity
  const blushOp = isHappy ? 0.45 : isSad ? 0.2 : 0;

  // Glow colour per emotion
  const glowColor = isHappy ? '#10b981' : isSad ? '#60a5fa'
    : isThinking ? '#f59e0b' : emotion === 'encouraging' ? '#6366f1' : '#8b5cf6';

  return (
    <div style={{ transform: `translateY(${breathY}px)`, transition: 'transform 0.1s ease' }}>
      <svg viewBox="60 60 200 300" width="260" height="320" xmlns="http://www.w3.org/2000/svg">
        <defs>
          {/* Skin gradient */}
          <radialGradient id="skinGrad" cx="50%" cy="40%" r="55%">
            <stop offset="0%" stopColor="#fddcb5" />
            <stop offset="100%" stopColor="#f0a96e" />
          </radialGradient>
          {/* Hair gradient */}
          <radialGradient id="hairGrad" cx="50%" cy="20%" r="60%">
            <stop offset="0%" stopColor="#2d1a06" />
            <stop offset="100%" stopColor="#0f0700" />
          </radialGradient>
          {/* Body gradient */}
          <linearGradient id="bodyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#6366f1" />
            <stop offset="100%" stopColor="#4338ca" />
          </linearGradient>
          {/* Dupatta */}
          <linearGradient id="dupattaGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#a5b4fc" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#818cf8" stopOpacity="0.6" />
          </linearGradient>
          {/* Glow filter */}
          <filter id="glow">
            <feGaussianBlur stdDeviation="3" result="coloredBlur"/>
            <feMerge><feMergeNode in="coloredBlur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          {/* Soft shadow */}
          <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#0004"/>
          </filter>
          {/* Mouth inner dark */}
          <radialGradient id="mouthInner" cx="50%" cy="30%" r="60%">
            <stop offset="0%" stopColor="#3b0a0a" />
            <stop offset="100%" stopColor="#7c1a1a" />
          </radialGradient>
        </defs>

        {/* ── Ambient glow ── */}
        <ellipse cx="160" cy="340" rx="55" ry="12" fill={glowColor} opacity="0.18" />

        {/* ── Body / Saree ── */}
        <ellipse cx="160" cy="340" rx="52" ry="72" fill="url(#bodyGrad)" filter="url(#shadow)" />
        {/* Saree border */}
        <ellipse cx="160" cy="340" rx="52" ry="72" fill="none" stroke="#818cf8" strokeWidth="2" opacity="0.5" />
        {/* Dupatta drape */}
        <path d="M 115,290 Q 140,310 160,295 Q 180,310 205,290 L 210,340 Q 160,370 110,340 Z"
          fill="url(#dupattaGrad)" opacity="0.75" />

        {/* ── Neck ── */}
        <rect x="150" y="272" width="20" height="28" rx="10" fill="url(#skinGrad)" />

        {/* ── Head ── */}
        <ellipse cx="160" cy="190" rx="60" ry="68" fill="url(#skinGrad)" filter="url(#shadow)" />

        {/* ── Hair ── */}
        {/* Top */}
        <ellipse cx="160" cy="140" rx="62" ry="48" fill="url(#hairGrad)" />
        {/* Side strands */}
        <ellipse cx="108" cy="185" rx="18" ry="42" fill="url(#hairGrad)" />
        <ellipse cx="212" cy="185" rx="18" ry="42" fill="url(#hairGrad)" />
        {/* Hair parting line */}
        <line x1="160" y1="122" x2="160" y2="145" stroke="#6b2e00" strokeWidth="1.5" opacity="0.4" />
        {/* Bun / hair accessory */}
        <circle cx="160" cy="116" r="14" fill="url(#hairGrad)" />
        <circle cx="160" cy="116" r="6" fill="#7c3aed" opacity="0.8" />

        {/* ── Ears ── */}
        <ellipse cx="101" cy="192" rx="10" ry="13" fill="url(#skinGrad)" />
        <ellipse cx="219" cy="192" rx="10" ry="13" fill="url(#skinGrad)" />
        {/* Earrings */}
        <circle cx="101" cy="202" r="4" fill="#fbbf24" filter="url(#glow)" />
        <circle cx="219" cy="202" r="4" fill="#fbbf24" filter="url(#glow)" />

        {/* ── Blush cheeks ── */}
        <ellipse cx="118" cy="208" rx="16" ry="10" fill="#f87171" opacity={blushOp}/>
        <ellipse cx="202" cy="208" rx="16" ry="10" fill="#f87171" opacity={blushOp}/>

        {/* ── Bindi ── */}
        <circle cx="160" cy="165" r="5" fill="#e11d48" filter="url(#glow)" opacity="0.95" />

        {/* ── Eyebrows ── */}
        <motion.path d={browLPath} stroke="#3b1f00" strokeWidth="3.5" strokeLinecap="round" fill="none"
          animate={{ d: browLPath }} transition={{ duration: 0.4, ease: 'easeInOut' }} />
        <motion.path d={browRPath} stroke="#3b1f00" strokeWidth="3.5" strokeLinecap="round" fill="none"
          animate={{ d: browRPath }} transition={{ duration: 0.4, ease: 'easeInOut' }} />

        {/* ── Eyes (with blink) ── */}
        {/* Left eye white */}
        <ellipse cx="128" cy="192" rx="16" ry={14 * eyeScaleY} fill="white" />
        {/* Right eye white */}
        <ellipse cx="192" cy="192" rx="16" ry={14 * eyeScaleY} fill="white" />
        {/* Left iris */}
        <ellipse cx={128 + pupilDx} cy={192 + pupilDy} rx="9" ry={9 * eyeScaleY} fill="#1e3a5f" />
        {/* Right iris */}
        <ellipse cx={192 + pupilDx} cy={192 + pupilDy} rx="9" ry={9 * eyeScaleY} fill="#1e3a5f" />
        {/* Left pupil */}
        <ellipse cx={128 + pupilDx} cy={192 + pupilDy} rx="5" ry={5 * eyeScaleY} fill="#0a0a0a" />
        {/* Right pupil */}
        <ellipse cx={192 + pupilDx} cy={192 + pupilDy} rx="5" ry={5 * eyeScaleY} fill="#0a0a0a" />
        {/* Eye sparkles */}
        {eyeScaleY > 0.5 && <>
          <circle cx={131 + pupilDx} cy={189 + pupilDy} r="2.5" fill="white" opacity="0.9" />
          <circle cx={195 + pupilDx} cy={189 + pupilDy} r="2.5" fill="white" opacity="0.9" />
        </>}
        {/* Upper eyelid line */}
        <path d={`M 112,${192 - 14 * eyeScaleY} Q 128,${192 - 16 * eyeScaleY} 144,${192 - 14 * eyeScaleY}`}
          stroke="#3b1f00" strokeWidth="2" fill="none" opacity="0.7" />
        <path d={`M 176,${192 - 14 * eyeScaleY} Q 192,${192 - 16 * eyeScaleY} 208,${192 - 14 * eyeScaleY}`}
          stroke="#3b1f00" strokeWidth="2" fill="none" opacity="0.7" />

        {/* ── Nose ── */}
        <path d="M 157,207 Q 155,222 152,226 Q 160,230 168,226 Q 165,222 163,207"
          fill="#e8956a" opacity="0.35" />

        {/* ── Mouth ── */}
        {mouthOpen > 0.08 ? (
          <>
            {/* Open mouth: dark interior */}
            <path d={mouthPath} fill="url(#mouthInner)" stroke="none" />
            {/* Teeth */}
            <clipPath id="teethClip">
              <path d={mouthPath} />
            </clipPath>
            <rect x="150" y={mouthY - 2} width="20" height="10" fill="white" clipPath="url(#teethClip)" rx="2" />
            {/* Lip outline */}
            <motion.path d={mouthPath} stroke="#c0706a" strokeWidth="2" fill="none" strokeLinecap="round"
              animate={{ d: mouthPath }} transition={{ duration: 0.06 }} />
          </>
        ) : (
          <motion.path d={mouthPath} stroke="#c0706a" strokeWidth="2.5" fill="none" strokeLinecap="round"
            animate={{ d: mouthPath }} transition={{ duration: 0.35, ease: 'easeInOut' }} />
        )}

        {/* ── Speaking wave indicator ── */}
        {isSpeaking && (
          <>
            {[0, 1, 2].map(i => (
              <motion.rect key={i}
                x={148 + i * 8} y={260} width={4} rx={2}
                fill={glowColor}
                animate={{ height: [4, 12 + i * 4, 4], y: [264, 260 - i * 2, 264] }}
                transition={{ duration: 0.5, repeat: Infinity, delay: i * 0.12, ease: 'easeInOut' }}
              />
            ))}
          </>
        )}
      </svg>
    </div>
  );
}




// ── Chat message type ────────────────────────────────────────────────
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  emotion?: string;
  audio_b64?: string;
  audio_format?: string;
}

// ── Main Page ────────────────────────────────────────────────────────
export const Vandana: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: "Namaste! 🙏 I'm Vandana, your study didi. I'm here to help with exam stress, career questions, or if you're stuck on any topic. What's on your mind today?",
      emotion: 'happy',
    }
  ]);
  const [input, setInput] = useState('');
  const [emotion, setEmotion] = useState('happy');
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [selectedLang, setSelectedLang] = useState('auto');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingMsgIdx, setSpeakingMsgIdx] = useState<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const audioUnlockedRef = useRef(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Unlock audio context on first user gesture (fixes autoplay policy)
  useEffect(() => {
    const unlock = () => {
      if (audioUnlockedRef.current) return;
      audioUnlockedRef.current = true;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) { const ctx = new AudioCtx(); ctx.resume().then(() => ctx.close()); }
    };
    window.addEventListener('click', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('touchstart', unlock, { once: true });
    return () => {
      window.removeEventListener('click', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
    setIsSpeaking(false);
    setSpeakingMsgIdx(null);
  }, []);

  const playAudio = useCallback((b64: string, format: string, msgIdx?: number) => {
    stopAudio();
    const mimeType = format === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const byteChars = atob(b64);
    const byteArr = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
    const blob = new Blob([byteArr], { type: mimeType });
    const url = URL.createObjectURL(blob);
    
    const audio = audioRef.current;
    if (!audio) return;
    
    audio.src = url;
    audio.crossOrigin = 'anonymous';
    
    setIsSpeaking(true);
    if (msgIdx !== undefined) setSpeakingMsgIdx(msgIdx);
    audio.play().catch(e => {
      console.error('Audio playback failed:', e);
      setIsSpeaking(false);
      setSpeakingMsgIdx(null);
    });
    
    audio.onended = () => {
      setIsSpeaking(false);
      setSpeakingMsgIdx(null);
      URL.revokeObjectURL(url);
    };
  }, [stopAudio]);

  const sendMessage = useCallback(async (text: string) => {
    if (!text.trim()) return;
    setInput('');
    const userMsg: ChatMessage = { role: 'user', content: text };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);
    setEmotion('thinking');

    try {
      const res = await authFetch(`${API_URL}/api/vandana/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          language: selectedLang,
          // We can't rely on the 'messages' closure being perfectly fresh here 
          // if called from voice recording, so ideally we'd use a ref, but slice(-6) of closure is okay.
          history: messages.slice(-6), 
        }),
      });
      const data = await res.json();

      if (data.error) {
        setMessages(prev => [...prev, { role: 'assistant', content: `Sorry, something went wrong: ${data.error}`, emotion: 'sad' }]);
        setEmotion('sad');
        return;
      }

      const newEmotion = data.emotion || 'neutral';
      setEmotion(newEmotion);
      const newMsg: ChatMessage = {
        role: 'assistant',
        content: data.response,
        emotion: newEmotion,
        audio_b64: data.audio_b64,
        audio_format: data.audio_format || 'mp3',
      };
      
      const nextIdx = messages.length + 1; 
      
      if (data.audio_b64) {
        playAudio(data.audio_b64, data.audio_format || 'mp3', nextIdx);
      }
      
      setMessages(prev => [...prev, newMsg]);
    } catch {
      setMessages(prev => [...prev, { role: 'assistant', content: "Backend se connect nahi ho pa raha. Backend server start karo! 🔧", emotion: 'sad' }]);
      setEmotion('sad');
    } finally {
      setIsLoading(false);
    }
  }, [messages, playAudio, selectedLang]);

  const isRecordingRef = useRef(false);

  const startRecording = async () => {
    isRecordingRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // If user released the button before we got permissions
      if (!isRecordingRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = e => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        
        // Don't send empty or extremely short recordings
        if (blob.size > 100) {
          const formData = new FormData();
          formData.append('file', blob, 'voice.webm');
          formData.append('language', selectedLang);
          try {
            setIsLoading(true); // show loading indicator for transcription
            const res = await authFetch(`${API_URL}/api/vandana/transcribe`, { method: 'POST', body: formData });
            const data = await res.json();
            setIsLoading(false);
            if (data.text) {
              sendMessage(data.text);
            } else if (data.error) {
              alert(`Transcription failed: ${data.error}`);
            }
          } catch (err) {
            setIsLoading(false);
            console.error("Transcription fetch error:", err);
            alert("Network error while transcribing voice.");
          }
        } else {
            console.warn("Recording was too short or empty (size < 100 bytes).");
        }
      };
      
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch (err) {
      console.error("Mic access error:", err);
      isRecordingRef.current = false;
      alert('Microphone access denied or not supported. Please allow mic permission.');
    }
  };

  const stopRecording = () => {
    isRecordingRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const ec = EMOTION_CONFIG[emotion] ?? EMOTION_CONFIG.neutral;

  const QUICK_PROMPTS = [
    { icon: Heart, text: "I'm feeling very stressed about boards", color: 'text-rose-500' },
    { icon: Briefcase, text: "Science or Commerce — which should I pick?", color: 'text-amber-500' },
    { icon: BookOpen, text: "I'm stuck on integration. How do I start?", color: 'text-indigo-500' },
  ];

  return (
    <div className="min-h-[calc(100dvh-64px)] bg-gradient-to-br from-[#0f0f13] via-[#13111f] to-[#0f0f13] flex overflow-hidden">
      <audio ref={audioRef} className="hidden" />
      {/* ─── Left: Avatar Panel ─── */}
      <div className="hidden lg:flex lg:w-[420px] xl:w-[480px] flex-col items-center justify-center relative border-r border-white/5 p-8 gap-6 flex-shrink-0">
        {/* Glow background */}
        <div className="absolute inset-0 pointer-events-none">
          <div className={cn("absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full blur-3xl opacity-20 transition-all duration-1000",
            emotion === 'happy' ? 'bg-emerald-400' :
            emotion === 'sad' ? 'bg-blue-400' :
            emotion === 'thinking' ? 'bg-amber-400' :
            emotion === 'encouraging' ? 'bg-indigo-400' : 'bg-purple-400'
          )} />
        </div>

        {/* SVG Avatar */}
        <div className="relative flex items-center justify-center">
          <VandanaAvatar emotion={emotion} isSpeaking={isSpeaking} audioRef={audioRef} />
          {/* Outer glow ring while speaking */}
          {isSpeaking && (
            <div className="absolute inset-0 rounded-full border-2 border-indigo-400 animate-ping opacity-20 pointer-events-none" />
          )}
        </div>

        {/* Name + emotion badge */}
        <div className="text-center">
          <h2 className="text-2xl font-display font-bold text-white mb-1">Vandana</h2>
          <p className="text-sm text-slate-400 mb-3">Your Study Didi 🎓</p>
          <motion.div
            key={emotion}
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className={cn("inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-semibold", ec.bg, ec.color)}
          >
            <span>{ec.emoji}</span>
            <span>{ec.label}</span>
          </motion.div>
        </div>

        {/* Domain pills */}
        <div className="flex flex-wrap gap-2 justify-center">
          {[
            { label: 'Mental Wellness', color: 'bg-rose-500/10 text-rose-300 border-rose-500/20' },
            { label: 'Career Guide', color: 'bg-amber-500/10 text-amber-300 border-amber-500/20' },
            { label: 'Study Help', color: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/20' },
          ].map(d => (
            <span key={d.label} className={cn("px-3 py-1 rounded-full text-xs font-medium border", d.color)}>{d.label}</span>
          ))}
        </div>
      </div>

      {/* ─── Right: Chat Panel ─── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/5 bg-white/[0.02] backdrop-blur-sm flex-shrink-0">
          <div className="flex items-center gap-3">
            {/* Mobile avatar dot */}
            <div className={cn("lg:hidden w-10 h-10 rounded-full gradient-brand flex items-center justify-center text-white font-bold text-lg")}>V</div>
            <div>
              <h1 className="font-display font-bold text-white text-lg leading-tight">Chat with Vandana</h1>
              <p className="text-xs text-slate-400">Mental Wellness · Career · Study Guide</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value)}
              className="bg-white/5 border border-white/10 text-slate-300 text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-indigo-500/50 mr-2"
            >
              <option value="auto">Auto Language</option>
              <option value="Hindi">Hindi</option>
              <option value="English">English</option>
              <option value="Kannada">Kannada</option>
              <option value="Telugu">Telugu</option>
              <option value="Hinglish">Hinglish</option>
            </select>
            {/* Speaking indicator */}
            <AnimatePresence>
              {isSpeaking && (
                <motion.button
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  onClick={stopAudio}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-xs font-medium hover:bg-red-500/20 hover:border-red-500/30 hover:text-red-300 transition-all"
                  title="Stop speaking"
                >
                  <motion.span
                    animate={{ scale: [1, 1.3, 1] }}
                    transition={{ repeat: Infinity, duration: 0.8 }}
                    className="w-2 h-2 rounded-full bg-indigo-400 inline-block"
                  />
                  <VolumeX className="w-3 h-3" />
                  Speaking…
                </motion.button>
              )}
            </AnimatePresence>
            <button
              onClick={() => { stopAudio(); setMessages([{ role: 'assistant', content: "Namaste! 🙏 I'm Vandana. What's on your mind today?", emotion: 'happy' }]); setEmotion('happy'); }}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-all"
              title="Clear chat"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6 space-y-4 scrollbar-thin">
          <AnimatePresence initial={false}>
            {messages.map((msg, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className={cn("flex gap-3", msg.role === 'user' ? 'justify-end' : 'justify-start')}
              >
                {msg.role === 'assistant' && (
                  <div className="w-8 h-8 rounded-full gradient-brand flex items-center justify-center text-white text-xs font-bold flex-shrink-0 mt-1">V</div>
                )}
                <div className="flex flex-col gap-1 max-w-[75%]">
                  <div className={cn(
                    "rounded-2xl px-4 py-3 text-sm leading-relaxed",
                    msg.role === 'user'
                      ? 'bg-indigo-600 text-white rounded-tr-sm'
                      : 'bg-white/8 text-slate-100 border border-white/10 rounded-tl-sm backdrop-blur-sm'
                  )}>
                    {msg.role === 'assistant' && msg.emotion && (
                      <span className="text-xs mr-1">{EMOTION_CONFIG[msg.emotion]?.emoji}</span>
                    )}
                    {msg.content}
                  </div>
                  {/* Replay button for assistant messages with audio */}
                  {msg.role === 'assistant' && msg.audio_b64 && (
                    <button
                      onClick={() => {
                        if (speakingMsgIdx === i) { stopAudio(); }
                        else { playAudio(msg.audio_b64!, msg.audio_format || 'mp3', i); }
                      }}
                      className={cn(
                        "self-start flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium transition-all",
                        speakingMsgIdx === i
                          ? 'bg-red-500/20 text-red-300 border border-red-500/20'
                          : 'bg-white/5 text-slate-400 border border-white/10 hover:bg-indigo-500/20 hover:text-indigo-300 hover:border-indigo-500/20'
                      )}
                    >
                      {speakingMsgIdx === i
                        ? <><VolumeX className="w-3 h-3" /> Stop</>
                        : <><Volume2 className="w-3 h-3" /> Play</>
                      }
                    </button>
                  )}
                </div>
                {msg.role === 'user' && (
                  <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-white text-xs font-bold flex-shrink-0 mt-1">You</div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>

          {isLoading && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-3 justify-start">
              <div className="w-8 h-8 rounded-full gradient-brand flex items-center justify-center text-white text-xs font-bold flex-shrink-0">V</div>
              <div className="bg-white/8 border border-white/10 rounded-2xl rounded-tl-sm px-4 py-3 flex gap-1.5 items-center">
                {[0, 1, 2].map(i => (
                  <motion.div key={i} className="w-2 h-2 rounded-full bg-indigo-400"
                    animate={{ y: [0, -5, 0] }}
                    transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.15 }}
                  />
                ))}
              </div>
            </motion.div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Quick prompts — shown when only 1 message */}
        {messages.length <= 1 && (
          <div className="px-4 md:px-6 pb-3 flex flex-col gap-2">
            <p className="text-xs text-slate-500 font-medium uppercase tracking-wider">Try asking:</p>
            <div className="flex flex-col sm:flex-row gap-2">
              {QUICK_PROMPTS.map(qp => (
                <button
                  key={qp.text}
                  onClick={() => sendMessage(qp.text)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-slate-300 hover:bg-white/10 hover:border-indigo-500/30 transition-all text-left"
                >
                  <qp.icon className={cn("w-4 h-4 flex-shrink-0", qp.color)} />
                  {qp.text}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Input area */}
        <div className="px-4 md:px-6 pb-6 pt-3 border-t border-white/5 flex-shrink-0">
          <div className="flex gap-3 items-end">
            {/* Mic button */}
            <motion.button
              whileTap={{ scale: 0.9 }}
              onPointerDown={startRecording}
              onPointerUp={stopRecording}
              onPointerLeave={stopRecording}
              className={cn(
                "w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 transition-all shadow-lg",
                isRecording
                  ? "bg-red-500 shadow-red-500/40 animate-pulse"
                  : "bg-white/10 border border-white/10 text-slate-300 hover:bg-white/15"
              )}
              title="Hold to speak"
            >
              {isRecording ? <MicOff className="w-5 h-5 text-white" /> : <Mic className="w-5 h-5" />}
            </motion.button>

            {/* Text input */}
            <textarea
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); } }}
              placeholder="Type your message or hold the mic to speak… (Enter to send)"
              rows={1}
              className="flex-1 resize-none bg-white/8 border border-white/10 rounded-2xl px-4 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/50 focus:bg-white/10 transition-all leading-relaxed"
              style={{ minHeight: 48, maxHeight: 140 }}
            />

            {/* Send button */}
            <motion.button
              whileTap={{ scale: 0.9 }}
              onClick={() => sendMessage(input)}
              disabled={isLoading || !input.trim()}
              className={cn(
                "w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 transition-all shadow-lg",
                input.trim() && !isLoading
                  ? "gradient-brand text-white shadow-indigo-500/30 hover:opacity-90"
                  : "bg-white/5 border border-white/10 text-slate-600 cursor-not-allowed"
              )}
            >
              <Send className="w-5 h-5" />
            </motion.button>
          </div>
          <p className="text-center text-[10px] text-slate-600 mt-3">
            🔒 Conversations are private · Hold mic to speak · Vandana is an AI, not a real therapist
          </p>
        </div>
      </div>
    </div>
  );
};
