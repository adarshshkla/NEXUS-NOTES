import React, { useState, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import { v4 as uuidv4 } from 'uuid';
import { cn } from '../lib/utils';
import { useNotes } from '../contexts/NotesContext';
import { API_URL } from '../config';
import { authFetch, getIdTokenForQueryParam } from '../lib/api';
import { AITextAssist } from '../components/AITextAssist';
import {
  Video, Upload, X, Play, FileVideo, CheckCircle2, Loader2,
  AlertCircle, Sparkles, Music, Brain, Eye, PenTool, ArrowRight,
  Download, BookOpen, Clock, HardDrive, Calculator, Beaker,
  Briefcase, FileSignature, ChevronDown, Wand2
} from 'lucide-react';

// ── Pipeline Steps ──────────────────────────────────────────────────
const PIPELINE_STEPS = [
  { key: 'uploading',        label: 'Uploading Video',    icon: Upload,       emoji: '📤' },
  { key: 'extracting_audio', label: 'Extracting Audio',   icon: Music,        emoji: '🎵' },
  { key: 'transcribing',     label: 'Whisper Transcribe', icon: Brain,        emoji: '📝' },
  { key: 'extracting_frames',label: 'Visual Extraction',  icon: Eye,          emoji: '🖼️' },
  { key: 'analyzing_visuals',label: 'Visual Analysis',    icon: Sparkles,     emoji: '👁️' },
  { key: 'structuring',      label: 'AI Structuring',     icon: Wand2,        emoji: '✨' },
  { key: 'rendering',        label: 'Building Notes',     icon: PenTool,      emoji: '✍️' },
  { key: 'done',             label: 'Done!',              icon: CheckCircle2, emoji: '🎉' },
];

const STEP_INDEX: Record<string, number> = {};
PIPELINE_STEPS.forEach((s, i) => { STEP_INDEX[s.key] = i; });

/** Browsers often leave `file.type` empty on Windows; allow known video extensions. */
const VIDEO_EXT = /\.(mp4|mpe?g|webm|mov|mkv|avi|m4v|wmv|flv)(\?.*)?$/i;
function isProbablyVideoFile(file: File): boolean {
  if (file.type.startsWith('video/')) return true;
  if (!file.type && VIDEO_EXT.test(file.name)) return true;
  return false;
}

// Keeps a single job's transcription/Gemini cost and processing time
// bounded. The backend enforces the same cap independently (the real
// source of truth) — this is just so the user finds out before waiting
// through a whole upload.
const MAX_VIDEO_DURATION_SECONDS = 59 * 60;

/** Reads a video file's duration without uploading it, via an offscreen
 * <video> element (`preload="metadata"` only fetches the header, not the
 * whole file). */
function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    const url = URL.createObjectURL(file);
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(video.duration);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read video metadata.'));
    };
    video.src = url;
  });
}

// ── Stream Options ──────────────────────────────────────────────────
const STREAM_OPTIONS = [
  { id: 'Math',          icon: Calculator,    color: 'text-blue-500',    bg: 'bg-blue-50 dark:bg-blue-900/20', border: 'border-blue-200 dark:border-blue-800' },
  { id: 'Science',       icon: Beaker,        color: 'text-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-900/20', border: 'border-emerald-200 dark:border-emerald-800' },
  { id: 'Commerce',      icon: Briefcase,     color: 'text-amber-500',   bg: 'bg-amber-50 dark:bg-amber-900/20', border: 'border-amber-200 dark:border-amber-800' },
  { id: 'General / Mix', icon: FileSignature, color: 'text-indigo-500',  bg: 'bg-indigo-50 dark:bg-indigo-900/20', border: 'border-indigo-200 dark:border-indigo-800' },
];


export const VideoNotes: React.FC = () => {
  const navigate = useNavigate();
  const { addNote } = useNotes();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── State ──
  const [subject, setSubject] = useState('');
  const [topic, setTopic] = useState('');
  const [selectedStream, setSelectedStream] = useState('Science');
  const [language, setLanguage] = useState<'English' | 'Hinglish' | 'Telugu'>('English');

  // Pipeline state
  const [isProcessing, setIsProcessing] = useState(false);
  const [currentStep, setCurrentStep] = useState('');
  const [progress, setProgress] = useState(0);
  const [detail, setDetail] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Result
  const [result, setResult] = useState<any>(null);
  const [transcript, setTranscript] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // ── File Handling ──
  const validateVideoFile = useCallback(async (file: File): Promise<boolean> => {
    if (!isProbablyVideoFile(file)) {
      setError('Please select a video file (MP4, MOV, AVI, etc.)');
      return false;
    }
    if (file.size > 2 * 1024 * 1024 * 1024) { // 2GB
      setError('File too large. Max 2GB.');
      return false;
    }
    try {
      const duration = await readVideoDuration(file);
      if (Number.isFinite(duration) && duration > MAX_VIDEO_DURATION_SECONDS) {
        setError(`Video is ${Math.ceil(duration / 60)} min long — the limit is 59 minutes. Please split it into shorter parts.`);
        return false;
      }
    } catch {
      // Can't read duration client-side (unusual codec, browser quirk) —
      // don't block on that alone. The backend enforces the same cap as
      // the real source of truth and will reject it after upload if needed.
    }
    setError(null);
    return true;
  }, []);

  const clearVideo = () => {
    setLocalVideoPath('');
    setResult(null);
    setTranscript('');
    setError(null);
    setCurrentStep('');
    setProgress(0);
    try {
      delete (window as unknown as { __selectedVideoFile?: File }).__selectedVideoFile;
    } catch {
      (window as unknown as { __selectedVideoFile: File | null }).__selectedVideoFile = null;
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const [localVideoPath, setLocalVideoPath] = useState('');

  // ── Process Pipeline ──
  const startProcessing = async () => {
    const selectedFile = (window as unknown as { __selectedVideoFile?: File }).__selectedVideoFile;

    if (!selectedFile) {
      setError('Browse for a video file to upload.');
      return;
    }

    setIsProcessing(true);
    setError(null);
    setResult(null);
    setCurrentStep('uploading');
    setProgress(5);
    setDetail('Uploading video to backend (this may take a moment)...');

    try {
      const formData = new FormData();
      formData.append('file', selectedFile);

      const uploadRes = await authFetch(`${API_URL}/api/video-notes/upload`, {
        method: 'POST',
        body: formData,
      });

      const uploadJson = await uploadRes.json().catch(() => ({})) as { path?: string; error?: string };
      if (!uploadRes.ok || uploadJson.error || !uploadJson.path) {
        throw new Error(uploadJson.error || 'Upload failed — is the backend running?');
      }
      const finalPath = uploadJson.path;

      setDetail('Registering video for analysis...');
      const processRes = await authFetch(`${API_URL}/api/video-notes/process-local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            video_path: finalPath,
            subject: subject || selectedStream,
            topic: topic || 'Lecture Notes',
            language: language
        }),
      });

      const processJson = await processRes.json().catch(() => ({})) as {
        job_id?: string;
        error?: string;
      };
      if (!processRes.ok) {
        throw new Error(`Registration failed: ${processJson.error || processRes.statusText}`);
      }
      const { job_id, error: backendError } = processJson;
      
      if (backendError) {
          throw new Error(backendError);
      }
      if (!job_id) {
        throw new Error('Backend did not return a job id. Check backend logs.');
      }

      // 2. Stream SSE progress — native EventSource can't set headers, so the
      // ID token has to go in the query string instead of Authorization.
      const sseToken = await getIdTokenForQueryParam();
      const evtSource = new EventSource(`${API_URL}/api/video-notes/status/${job_id}?token=${encodeURIComponent(sseToken)}`);

      await new Promise<void>((resolve, reject) => {
        evtSource.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);

            if (data.error && data.status !== 'completed') {
              evtSource.close();
              reject(new Error(data.error || data.detail));
              return;
            }

            setCurrentStep(data.step || '');
            setProgress(data.progress || 0);
            setDetail(data.detail || '');

            if (data.status === 'completed') {
              evtSource.close();
              resolve();
            } else if (data.status === 'error') {
              evtSource.close();
              reject(new Error(data.detail || 'Processing failed'));
            }
          } catch (e) {
            // ignore parse errors on SSE
          }
        };

        evtSource.onerror = () => {
          evtSource.close();
          reject(new Error('Lost connection to server'));
        };
      });

      // 3. Fetch result
      const resultRes = await authFetch(`${API_URL}/api/video-notes/result/${job_id}`);
      const resultData = await resultRes.json();

      if (resultData.error) throw new Error(resultData.error);

      setResult(resultData.result);
      setTranscript(resultData.transcript || '');
      setCurrentStep('done');
      setProgress(100);

    } catch (err: any) {
      setError(err.message || 'Something went wrong');
      setCurrentStep('error');
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Open in Canvas ──
  const openInCanvas = () => {
    if (!result) return;

    const noteId = uuidv4();

    addNote({
      id: noteId,
      title: result.title || topic || 'Lecture Notes',
      stream: selectedStream,
      subject: subject || 'General',
      tags: ['#video-notes', '#ai-generated'],
      status: 'Review',
      lastModified: new Date().toISOString().split('T')[0],
      thumbnail: `https://picsum.photos/seed/${noteId}/400/300`,
    });

    // Store the canvas data in sessionStorage so CanvasEditor can pick it up
    sessionStorage.setItem(`video-notes-${noteId}`, JSON.stringify(result));

    navigate(`/editor/${noteId}`);
  };

  // ── Computed ──
  const currentStepIdx = STEP_INDEX[currentStep] ?? -1;

  return (
    <div className="min-h-dvh bg-[#FEFCF3] dark:bg-[#0f0e0b] overflow-y-auto">
      {/* Global AI text selection assist */}
      <AITextAssist context={`Subject: ${subject || 'General'} | Topic: ${topic || 'Lecture Notes'}`} />

      {/* ─── Hero Header ─── */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 gradient-brand opacity-[0.04] dark:opacity-[0.08]" />
        <div className="absolute top-0 right-0 w-[500px] h-[500px] bg-gradient-to-bl from-amber-400/10 via-teal-500/5 to-transparent rounded-full blur-3xl -translate-y-1/2 translate-x-1/4" />

        <div className="container mx-auto px-6 pt-10 pb-8 relative">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2.5 gradient-brand rounded-xl shadow-lg glow-brand-sm">
                <Video className="w-6 h-6 text-white" />
              </div>
              <div>
                <h1 className="text-3xl font-display font-bold text-stone-900 dark:text-stone-100">
                  Lecture → <span className="gradient-text">Handwritten Notes</span>
                </h1>
                <p className="text-sm text-stone-500 dark:text-stone-400 mt-0.5">
                  Upload a lecture video • AI generates structured, editable notes on your canvas
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </div>

      <div className="container mx-auto px-6 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
          {/* ─── Left Column: Upload & Config ─── */}
          <div className="lg:col-span-3 space-y-6">

            {/* Native OS Path Input (Speed / No Upload) */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="bg-white dark:bg-stone-900 rounded-2xl border border-amber-100 dark:border-stone-800 p-6 card-shadow"
            >
              <h3 className="text-base font-display font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2 mb-4">
                 <HardDrive className="w-5 h-5 text-amber-500" />
                 Select Video
              </h3>

              {/* Hidden browser file input */}
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,.mkv,.avi,.mov,.mp4,.webm,.m4v,.wmv"
                className="hidden"
                onChange={async (e) => {
                  const inputEl = e.target;
                  const file = inputEl.files?.[0];
                  if (!file) return;
                  if (!(await validateVideoFile(file))) {
                    inputEl.value = '';
                    return;
                  }
                  setLocalVideoPath(file.name);
                  (window as unknown as { __selectedVideoFile: File }).__selectedVideoFile = file;
                  setError(null);
                }}
              />

              {!localVideoPath ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setIsDragging(true); }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      if (!(await validateVideoFile(file))) return;
                      setLocalVideoPath(file.name);
                      (window as unknown as { __selectedVideoFile: File }).__selectedVideoFile = file;
                      setError(null);
                    }
                  }}
                  className={cn(
                    'w-full flex flex-col items-center justify-center py-10 px-8 border-2 border-dashed rounded-xl transition-all group',
                    isDragging
                      ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/30'
                      : 'border-slate-300 dark:border-slate-700 hover:border-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  )}
                >
                  <div className="w-16 h-16 gradient-brand rounded-2xl flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform mb-4 opacity-80 group-hover:opacity-100">
                    <FileVideo className="w-8 h-8 text-white" />
                  </div>
                  <span className="text-lg font-bold text-slate-700 dark:text-slate-200">Click to Browse Video</span>
                  <span className="text-xs text-slate-400 mt-2">MP4, MKV, AVI, MOV supported, or drag & drop</span>
                </button>
              ) : (
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5 flex justify-between">
                    <span>Selected Video</span>
                    <span className="text-emerald-500 flex items-center gap-1 text-xs"><CheckCircle2 className="w-3 h-3"/> Ready</span>
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={localVideoPath}
                      readOnly
                      className="flex-1 px-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border border-emerald-200 dark:border-emerald-800/50 rounded-xl focus:outline-none text-sm transition-all font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => clearVideo()}
                      className="px-4 py-2 text-slate-600 hover:text-white bg-slate-100 hover:bg-red-500 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-red-600 rounded-xl transition-colors shrink-0 border border-slate-200 dark:border-slate-700"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </motion.div>

            {/* Config Section */}
            {localVideoPath && !result && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
                className="bg-white dark:bg-stone-900 rounded-2xl border border-amber-100 dark:border-stone-800 p-6 card-shadow space-y-5"
              >
                <h3 className="text-base font-display font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-amber-500" />
                  Configure Note Generation
                </h3>

                {/* Topic */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Topic / Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Thermodynamics — Laws & Applications"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-full px-4 py-2.5 bg-amber-50/50 dark:bg-stone-800/50 border border-amber-200/60 dark:border-stone-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400 text-sm transition-all"
                  />
                </div>

                {/* Subject */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Subject
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Physics, Chemistry, Economics"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full px-4 py-2.5 bg-amber-50/50 dark:bg-stone-800/50 border border-amber-200/60 dark:border-stone-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-400 text-sm transition-all"
                  />
                </div>

                {/* Stream */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Stream
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {STREAM_OPTIONS.map(opt => (
                      <button
                        key={opt.id}
                        onClick={() => setSelectedStream(opt.id)}
                        className={cn(
                          "flex items-center gap-2 px-3 py-2.5 rounded-xl border-2 text-sm font-medium transition-all",
                          selectedStream === opt.id
                            ? `border-amber-500 ${opt.bg} shadow-sm`
                            : "border-stone-200 dark:border-stone-700 hover:border-amber-300 dark:hover:border-stone-600 bg-white dark:bg-stone-800/50"
                        )}
                      >
                        <opt.icon className={cn("w-4 h-4", selectedStream === opt.id ? opt.color : "text-slate-400")} />
                        <span className={cn(selectedStream === opt.id ? "text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400")}>
                          {opt.id}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Language */}
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Generation Language
                  </label>
                  <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl w-full border border-slate-200/60 dark:border-slate-700/60">
                    {(['English', 'Hinglish', 'Telugu'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLanguage(lang)}
                        className={cn(
                          'flex-1 py-2 text-xs font-semibold rounded-xl transition-all duration-200',
                          language === lang
                            ? 'bg-white dark:bg-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                        )}
                      >
                        {lang === 'English' ? '🇬🇧 English' : lang === 'Hinglish' ? '🇮🇳 Hinglish' : '🇮🇳 Telugu'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Generate Button */}
                <button
                  onClick={startProcessing}
                  disabled={isProcessing}
                  className={cn(
                    "w-full flex items-center justify-center gap-3 py-4 rounded-xl text-white font-bold text-base transition-all shadow-lg press-effect",
                    isProcessing
                      ? "bg-slate-400 cursor-not-allowed"
                      : "gradient-brand hover:opacity-90 glow-brand"
                  )}
                >
                  {isProcessing ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Sparkles className="w-5 h-5" />
                  )}
                  {isProcessing ? 'Processing...' : 'Generate Handwritten Notes'}
                </button>
              </motion.div>
            )}

            {/* ─── Error ─── */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  className="flex items-start gap-3 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl"
                >
                  <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-red-700 dark:text-red-400">Processing Error</p>
                    <p className="text-xs text-red-600/80 dark:text-red-400/80 mt-1">{error}</p>
                  </div>
                  <button onClick={() => setError(null)} className="ml-auto text-red-400 hover:text-red-600">
                    <X className="w-4 h-4" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* ─── Result: Open in Canvas ─── */}
            <AnimatePresence>
              {result && (
                <motion.div
                  initial={{ opacity: 0, y: 20, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden card-shadow-lg"
                >
                  {/* Success header */}
                  <div className="p-6 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-900/20 dark:to-teal-900/20 border-b border-emerald-200/50 dark:border-emerald-800/50">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-2 bg-emerald-100 dark:bg-emerald-900/40 rounded-xl">
                        <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                      </div>
                      <div>
                        <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
                          Notes Generated Successfully! 🎉
                        </h3>
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          {result.total_sections} sections • {result.stickies?.length || 0} note blocks • {result.images?.length || 0} visual frames
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3 mt-4">
                      <div className="bg-white/60 dark:bg-slate-800/60 rounded-xl p-3 text-center">
                        <p className="text-2xl font-bold text-amber-600 dark:text-amber-400">{result.stickies?.length || 0}</p>
                        <p className="text-xs text-slate-500 font-medium">Note Blocks</p>
                      </div>
                      <div className="bg-white/60 dark:bg-slate-800/60 rounded-xl p-3 text-center">
                        <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{result.images?.length || 0}</p>
                        <p className="text-xs text-slate-500 font-medium">Visual Frames</p>
                      </div>
                      <div className="bg-white/60 dark:bg-slate-800/60 rounded-xl p-3 text-center">
                        <p className="text-2xl font-bold text-amber-600 dark:text-amber-400">{result.total_sections || 0}</p>
                        <p className="text-xs text-slate-500 font-medium">Sections</p>
                      </div>
                    </div>
                  </div>

                  {/* Preview of generated sections */}
                  <div className="p-6 space-y-3 max-h-[300px] overflow-y-auto scrollbar-thin">
                    <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Preview of Generated Content</p>
                    {result.stickies?.slice(0, 8).map((sticky: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex items-start gap-3 p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                        style={{ borderLeftColor: sticky.color, borderLeftWidth: 4 }}
                      >
                        <div className="w-2 h-2 rounded-full mt-1.5 flex-shrink-0" style={{ backgroundColor: sticky.color }} />
                        <p className="text-sm text-slate-700 dark:text-slate-300 line-clamp-2">
                          {sticky.text?.replace(/[#*$]/g, '').slice(0, 120)}
                          {sticky.text?.length > 120 ? '...' : ''}
                        </p>
                      </div>
                    ))}
                    {(result.stickies?.length || 0) > 8 && (
                      <p className="text-xs text-slate-400 text-center pt-2">
                        +{result.stickies.length - 8} more note blocks
                      </p>
                    )}
                  </div>

                  {/* Action buttons */}
                  <div className="p-6 bg-slate-50 dark:bg-slate-800/30 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
                    <button
                      onClick={openInCanvas}
                      className="flex-1 flex items-center justify-center gap-2 py-3.5 gradient-brand text-white font-bold rounded-xl shadow-lg hover:opacity-90 transition-all press-effect glow-brand"
                    >
                      <BookOpen className="w-5 h-5" />
                      Open in Canvas Editor
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      onClick={clearVideo}
                      className="px-6 py-3.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                    >
                      Process Another
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* ─── Right Column: Pipeline Progress ─── */}
          <div className="lg:col-span-2 space-y-6">

            {/* Pipeline Progress Card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 }}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 card-shadow sticky top-20"
            >
              <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white mb-5 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-500" />
                AI Pipeline
              </h3>

              <div className="space-y-1">
                {PIPELINE_STEPS.map((step, idx) => {
                  const isActive = step.key === currentStep;
                  const isComplete = currentStepIdx > idx;
                  const isError = currentStep === 'error' && isActive;
                  const isPending = currentStepIdx < idx;

                  return (
                    <div key={step.key} className="flex items-center gap-3">
                      {/* Connector line */}
                      <div className="flex flex-col items-center w-8">
                        <motion.div
                          className={cn(
                            "w-8 h-8 rounded-xl flex items-center justify-center text-sm font-bold transition-all duration-500",
                            isComplete ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-500" :
                            isActive ? "gradient-brand text-white shadow-md glow-brand-sm" :
                            isError ? "bg-red-100 dark:bg-red-900/30 text-red-500" :
                            "bg-slate-100 dark:bg-slate-800 text-slate-400"
                          )}
                          animate={isActive ? { scale: [1, 1.08, 1] } : {}}
                          transition={isActive ? { repeat: Infinity, duration: 1.5 } : {}}
                        >
                          {isComplete ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : isActive && !isError ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : isError ? (
                            <AlertCircle className="w-4 h-4" />
                          ) : (
                            <span className="text-xs">{step.emoji}</span>
                          )}
                        </motion.div>
                        {idx < PIPELINE_STEPS.length - 1 && (
                          <div className={cn(
                            "w-0.5 h-4 transition-colors duration-500",
                            isComplete ? "bg-emerald-300 dark:bg-emerald-700" : "bg-slate-200 dark:bg-slate-700"
                          )} />
                        )}
                      </div>

                      {/* Label */}
                      <div className="flex-1 min-w-0">
                        <p className={cn(
                          "text-sm font-medium transition-colors",
                          isComplete ? "text-emerald-600 dark:text-emerald-400" :
                          isActive ? "text-slate-900 dark:text-white" :
                          "text-slate-400 dark:text-slate-500"
                        )}>
                          {step.label}
                        </p>
                        {isActive && detail && (
                          <motion.p
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate"
                          >
                            {detail}
                          </motion.p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Overall progress bar */}
              {(isProcessing || currentStep === 'done') && (
                <div className="mt-6">
                  <div className="flex justify-between text-xs font-medium mb-1.5">
                    <span className="text-slate-500">Overall Progress</span>
                    <span className="text-indigo-600 dark:text-indigo-400">{progress}%</span>
                  </div>
                  <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <motion.div
                      className={cn(
                        "h-full rounded-full",
                        currentStep === 'done' ? "bg-emerald-500" : "gradient-brand"
                      )}
                      initial={{ width: 0 }}
                      animate={{ width: `${progress}%` }}
                      transition={{ duration: 0.5, ease: 'easeOut' }}
                    />
                  </div>
                </div>
              )}

              {/* Idle state */}
              {!isProcessing && currentStep === '' && (
                <div className="mt-4 p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl text-center">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Upload a video and hit <span className="font-semibold text-indigo-600">Generate</span> to start
                  </p>
                </div>
              )}
            </motion.div>

            {/* How It Works */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 }}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 card-shadow"
            >
              <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white mb-4">
                ✍️ How Indian Students Write
              </h3>
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400">
                <div className="flex items-start gap-2.5">
                  <span className="text-base">📐</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Formulae</strong> — LaTeX-rendered equations with boxes and labels</p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base">🔄</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Flowcharts</strong> — Process flows with arrows and connecting nodes</p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base">📊</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Tables</strong> — Comparison tables with clear headers</p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base">📖</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Definitions</strong> — Key terms boxed with highlighting</p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base">⚡</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Margin Notes</strong> — JEE/NEET exam-important markers</p>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="text-base">✅</span>
                  <p><strong className="text-slate-800 dark:text-slate-200">Summaries</strong> — Quick revision points at the end</p>
                </div>
              </div>
            </motion.div>

            {/* Transcript Preview (when available) */}
            <AnimatePresence>
              {transcript && (
                <motion.div
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 card-shadow"
                >
                  <h3 className="text-sm font-display font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                    <Brain className="w-4 h-4 text-purple-500" />
                    Raw Transcript
                  </h3>
                  <div className="max-h-[200px] overflow-y-auto scrollbar-thin text-xs text-slate-600 dark:text-slate-400 leading-relaxed bg-slate-50 dark:bg-slate-800/50 rounded-xl p-4 font-mono">
                    {transcript}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
};
