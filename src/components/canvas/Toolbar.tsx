import React, { useState, useEffect, useRef } from 'react';
import { useNote } from '../../contexts/NoteContext';
import { 
  PenTool, Highlighter, MousePointer2, Wand2, Focus, Hand, LocateFixed,
  Mic, Square, StickyNote, Eraser, Undo2, Redo2, ChevronDown, ListFilter,
  Lasso, Scissors, RefreshCw, MessageCircle
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'motion/react';

const STROKE_WIDTHS = [
  { label: 'XS', value: 2, preview: 1 },
  { label: 'S', value: 4, preview: 2 },
  { label: 'M', value: 8, preview: 4 },
  { label: 'L', value: 16, preview: 7 },
  { label: 'XL', value: 28, preview: 12 },
];

// Expanded rich color palette — 32 colors
const COLOR_PRESETS = [
  // Row 1: Neutrals
  '#000000', '#1e293b', '#64748b', '#ffffff',
  // Row 2: Warm & Vivid
  '#ef4444', '#f97316', '#eab308', '#f59e0b',
  // Row 3: Cool & Nature
  '#22c55e', '#14b8a6', '#3b82f6', '#6366f1',
  // Row 4: Premium Deep
  '#4c1d95', '#831843', '#1e1b4b', '#064e3b',
  // Row 5: Vibrant Neon
  '#8b5cf6', '#ec4899', '#fb7185', '#2dd4bf',
  // Row 6: Soft Pastels
  '#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca',
  // Row 7: Modern Slate/Indigo
  '#4338ca', '#1d4ed8', '#0369a1', '#0e7490',
  // Row 8: Metallic/Earthy
  '#b45309', '#92400e', '#78350f', '#422006',
];

const PEN_STYLES = [
  { id: 'standard', label: 'Ball Pen', icon: PenTool, desc: 'Smooth & precise' },
  { id: 'brush', label: 'Ink Brush', icon: Wand2, desc: 'Pressure sensitive depth' },
  { id: 'marker', label: 'Marker', icon: Highlighter, desc: 'Bold highlight' },
  { id: 'calligraphy', label: 'Calligraphy', icon: ListFilter, desc: 'Artistic strokes' },
];

export const Toolbar: React.FC = () => {
  const { 
    tool, setTool, color, setColor, strokeWidth, setStrokeWidth,
    eraserWidth, setEraserWidth, recentColors, setRecentColors,
    shapeSnap, setShapeSnap, isFocusMode, setIsFocusMode, handleHUDAction,
    undo, redo, canUndo, canRedo, pushHistory,
    penStyle, setPenStyle, setPageCount, stickies, setStickies,
    setPanelOpen, setChatMode
  } = useNote();
  const [showPenStyles, setShowPenStyles] = useState(false);
  const [timeLeft, setTimeLeft] = useState(3 * 60 * 60);
  const [isRecording, setIsRecording] = useState(false);
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showWidthPicker, setShowWidthPicker] = useState(false);
  const colorPickerRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (colorPickerRef.current && !colorPickerRef.current.contains(e.target as Node)) {
        setShowColorPicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        reader.onloadend = () => {
          const base64Audio = reader.result as string;
          handleHUDAction('transcribe', '', 'current', base64Audio);
        };
      };
      recorder.start();
      setMediaRecorder(recorder);
      setIsRecording(true);
    } catch(e) {
      console.error("Mic error:", e);
    }
  };
  
  const stopRecording = () => {
    if (mediaRecorder) {
      mediaRecorder.stop();
      mediaRecorder.stream.getTracks().forEach(t => t.stop());
      setIsRecording(false);
    }
  };

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (isFocusMode && timeLeft > 0) {
      interval = setInterval(() => setTimeLeft((prev) => prev - 1), 1000);
    }
    return () => clearInterval(interval);
  }, [isFocusMode, timeLeft]);

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const ToolBtn = ({ onClick, onContextMenu, active, title, children, className = '' }: any) => (
    <motion.button
      whileTap={{ scale: 0.80 }}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={title}
      className={cn(
        "w-12 h-12 flex items-center justify-center rounded-xl transition-all flex-shrink-0 relative",
        active 
          ? "bg-indigo-100 text-indigo-600 dark:bg-indigo-900/60 dark:text-indigo-300 shadow-inner ring-1 ring-indigo-300/50 dark:ring-indigo-700/50" 
          : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400",
        className
      )}
    >
      {children}
    </motion.button>
  );

  const Divider = () => <div className="w-px h-7 bg-slate-200 dark:bg-slate-700 flex-shrink-0 mx-0.5" />;

  const selectColor = (c: string) => {
    setColor(c);
    setRecentColors(prev => {
      const filtered = prev.filter(rc => rc !== c);
      return [c, ...filtered].slice(0, 8);
    });
    setShowColorPicker(false);
  };

  const handleAutoLayout = () => {
    if (stickies.length === 0) return;
    toast.promise(new Promise((resolve) => {
      setTimeout(() => {
        setStickies(prev => {
          const sorted = [...prev].sort((a, b) => a.y - b.y);
          let currentY = 100;
          return sorted.map(s => {
            const newY = currentY;
            currentY += (s.height || 100) + 45;
            return { ...s, x: 120, y: newY };
          });
        });
        resolve(true);
      }, 800);
    }), {
      loading: 'Organizing your notes...',
      success: 'Layout cleaned up! ✨',
      error: 'Failed to organize layout'
    });
  };

  const isDrawingTool = tool === 'pen' || tool === 'highlighter';

  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center">
      <motion.div 
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 25 }}
        className="crystal shadow-2xl rounded-2xl ring-1 ring-white/10 px-2 py-2 flex flex-wrap justify-center items-center gap-1 [@media(pointer:coarse)]:gap-2 max-w-[95vw] md:max-w-[85vw] lg:max-w-fit overflow-x-visible"
        style={{ scrollbarWidth: 'none' }}
      >
        <ToolBtn onClick={undo} active={false} title="Undo (⌘Z)" className={!canUndo ? 'opacity-30 cursor-not-allowed' : ''}>
          <Undo2 className="w-4 h-4" />
        </ToolBtn>
        <ToolBtn onClick={redo} active={false} title="Redo (⌘⇧Z)" className={!canRedo ? 'opacity-30 cursor-not-allowed' : ''}>
          <Redo2 className="w-4 h-4" />
        </ToolBtn>

        <Divider />

        {/* ── Pen + Styles ── */}
        <div className="relative flex-shrink-0">
          <ToolBtn 
            onClick={() => {
              if (isDrawingTool) {
                const currentIndex = STROKE_WIDTHS.findIndex(w => w.value === strokeWidth);
                const nextIndex = (currentIndex + 1) % STROKE_WIDTHS.length;
                setStrokeWidth(STROKE_WIDTHS[nextIndex].value);
              } else {
                setTool('pen');
              }
            }} 
            onContextMenu={(e: React.MouseEvent) => {
              e.preventDefault();
              setShowPenStyles(!showPenStyles);
            }}
            active={isDrawingTool}
            title="Cycle Pen Width (Click) / Styles (Right Click)"
          >
            {penStyle === 'marker' ? <Highlighter className="w-4 h-4" /> : 
             penStyle === 'calligraphy' ? <Wand2 className="w-4 h-4" /> : 
             <PenTool className="w-4 h-4" />}
            <div className="absolute bottom-1.5 right-1.5 w-2 h-2 rounded-full border border-white dark:border-slate-800"
              style={{ backgroundColor: color }} />
          </ToolBtn>

          <AnimatePresence>
            {showPenStyles && (
              <motion.div
                initial={{ opacity: 0, scale: 0.88, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.88, y: 10 }}
                className="absolute bottom-full mb-3 left-0 bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-2 flex flex-col gap-1 z-50 min-w-[190px]"
              >
                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest px-2 mb-1">Pen Style</div>
                {PEN_STYLES.map(style => (
                  <button
                    key={style.id}
                    onClick={() => {
                      setPenStyle(style.id as any);
                      setTool(style.id === 'marker' ? 'highlighter' : 'pen');
                      setShowPenStyles(false);
                    }}
                    className={cn(
                      "flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all w-full text-left",
                      penStyle === style.id ? "bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300" : "hover:bg-slate-50 dark:hover:bg-slate-800"
                    )}
                  >
                    <div className={cn(
                      "w-8 h-8 rounded-lg flex items-center justify-center",
                      penStyle === style.id ? "bg-indigo-100 dark:bg-indigo-900/60" : "bg-slate-100 dark:bg-slate-800"
                    )}>
                      <style.icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold">{style.label}</div>
                      <div className="text-[10px] text-slate-400">{style.desc}</div>
                    </div>
                    {penStyle === style.id && (
                      <div className="ml-auto w-2 h-2 rounded-full bg-indigo-500" />
                    )}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* ── Eraser with size cycle ── */}
        <div className="relative flex-shrink-0">
          <ToolBtn 
            onClick={() => {
              if (tool === 'eraser') {
                const sizes = [20, 45, 80, 120];
                const currentIndex = sizes.indexOf(eraserWidth);
                const nextIndex = (currentIndex + 1) % sizes.length;
                setEraserWidth(sizes[nextIndex]);
              } else {
                setTool('eraser');
              }
            }} 
            active={tool === 'eraser'} 
            title="Cycle Eraser Size"
          >
            <Eraser className="w-4 h-4" />
          </ToolBtn>
        </div>

        <Divider />

        {/* ── Color Switcher (Cycle + Picker) ── */}
        <div className="relative flex-shrink-0" ref={colorPickerRef}>
          <ToolBtn
            onClick={() => {
              const cycleColors = ['#000000', '#ef4444', '#22c55e', '#3b82f6', '#f97316', '#a855f7', '#ec4899', '#ffffff'];
              const currentIndex = cycleColors.indexOf(color);
              const nextIndex = (currentIndex + 1) % cycleColors.length;
              selectColor(cycleColors[nextIndex]);
            }}
            onContextMenu={(e: React.MouseEvent) => {
              e.preventDefault();
              setShowColorPicker(v => !v);
            }}
            active={false}
            title="Cycle Color (Click) / Picker (Right Click)"
          >
            <div className="relative">
              <div 
                className="w-7 h-7 rounded-full border-2 border-white shadow-md"
                style={{ 
                  backgroundColor: color,
                  boxShadow: `0 0 0 2px ${color}40, 0 2px 6px ${color}60`
                }}
              />
            </div>
          </ToolBtn>
          <AnimatePresence>
            {showColorPicker && (
              <motion.div
                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-3.5 z-50"
                style={{ width: 212 }}
              >
                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-2.5">Ink Color</div>
                <div className="grid grid-cols-8 gap-1.5 mb-3">
                  {COLOR_PRESETS.map(c => (
                    <button
                      key={c}
                      onClick={() => selectColor(c)}
                      className={cn(
                        "w-8 h-8 rounded-full border-2 transition-all hover:scale-110 active:scale-95",
                        color === c ? "border-indigo-500 scale-125 shadow-lg" : "border-transparent shadow-sm ring-1 ring-black/10"
                      )}
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                </div>
                {recentColors.length > 0 && (
                  <div className="mb-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-2">Recent</div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentColors.map(c => (
                        <button
                          key={c}
                          onClick={() => selectColor(c)}
                          className={cn(
                            "w-6 h-6 rounded-lg border transition-all hover:scale-110",
                            color === c ? "ring-2 ring-indigo-500 border-white" : "border-slate-200 dark:border-slate-700"
                          )}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
                  <div className="w-7 h-7 rounded-lg flex-shrink-0" style={{ backgroundColor: color }} />
                  <div className="flex-1">
                    <div className="text-[10px] text-slate-400 font-mono">{color.toUpperCase()}</div>
                  </div>
                  <label className="cursor-pointer">
                    <span className="text-xs text-indigo-500 font-semibold">Custom</span>
                    <input
                      type="color"
                      value={color}
                      onChange={e => setColor(e.target.value)}
                      className="w-0 h-0 opacity-0 absolute"
                    />
                  </label>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <Divider />

        {/* ── Add Block ── */}
        <ToolBtn onClick={() => setTool('sticky')} active={tool === 'sticky'} title="Add Block">
          <StickyNote className="w-4 h-4" />
        </ToolBtn>

        {/* Lasso Select */}
        <ToolBtn 
          onClick={() => setTool('lasso')} 
          active={tool === 'lasso'} 
          title="Lasso Select (S)"
          className={tool === 'lasso' ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/50 dark:text-emerald-300 ring-emerald-300/50 dark:ring-emerald-700/50' : ''}
        >
          <MousePointer2 className="w-4 h-4" />
        </ToolBtn>

        {/* Lasso Eraser */}
        <ToolBtn 
          onClick={() => setTool('lasso-eraser')} 
          active={tool === 'lasso-eraser'} 
          title="Lasso Eraser"
          className={tool === 'lasso-eraser' ? 'bg-rose-100 text-rose-600 dark:bg-rose-900/50 dark:text-rose-300 ring-rose-300/50 dark:ring-rose-700/50' : ''}
        >
          <Scissors className="w-4 h-4" />
        </ToolBtn>

        <ToolBtn onClick={() => setTool('hand')} active={tool === 'hand'} title="Pan Canvas (Space)">
          <Hand className="w-4 h-4" />
        </ToolBtn>

        <Divider />

        <ToolBtn 
          onClick={() => window.dispatchEvent(new CustomEvent('reset-canvas-view'))}
          active={false} 
          title="Reset View"
        >
          <LocateFixed className="w-4 h-4" />
        </ToolBtn>

        <ToolBtn 
          onClick={handleAutoLayout}
          active={false} 
          title="Clean Up Layout"
        >
          <ListFilter className="w-4 h-4 text-indigo-500" />
        </ToolBtn>

        <Divider />
        
        <ToolBtn 
          onClick={() => setShapeSnap(!shapeSnap)} 
          active={shapeSnap} 
          title="Shape Snap"
          className={shapeSnap ? 'bg-purple-100 text-purple-600 dark:bg-purple-900/50 dark:text-purple-400' : ''}
        >
          <Wand2 className="w-4 h-4 text-purple-500" />
        </ToolBtn>

        <Divider />

        <ToolBtn 
          onClick={() => {
            setPageCount(prev => prev + 1);
            toast.success("New page added!");
          }}
          active={false} 
          title="Add New Page"
        >
          <Square className="w-4 h-4 text-indigo-500" />
        </ToolBtn>

        <Divider />

        <motion.button
          whileTap={{ scale: 0.82 }}
          onClick={isRecording ? stopRecording : startRecording}
          title={isRecording ? "Stop Recording" : "Record Voice (Whisper AI)"}
          className={cn(
            "w-12 h-12 flex items-center justify-center rounded-xl transition-all flex-shrink-0",
            isRecording 
              ? "bg-red-500 text-white shadow-[0_0_15px_rgba(239,68,68,0.5)]" 
              : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
          )}
        >
          {isRecording ? (
            <motion.div animate={{ scale: [1, 1.2, 1] }} transition={{ repeat: Infinity, duration: 1 }}>
              <Square className="w-4 h-4 fill-current" />
            </motion.div>
          ) : <Mic className="w-4 h-4" />}
        </motion.button>

        <Divider />

        <ToolBtn
          onClick={() => { setChatMode(true); setPanelOpen(true); }}
          active={false}
          title="Chat with this canvas"
        >
          <MessageCircle className="w-4 h-4 text-indigo-500" />
        </ToolBtn>

        <Divider />

        <motion.button
          whileTap={{ scale: 0.82 }}
          onClick={() => setIsFocusMode(!isFocusMode)}
          title="Focus Mode"
          className={cn(
            "flex items-center gap-2 px-3 h-12 rounded-xl transition-all flex-shrink-0 font-mono text-sm font-bold",
            isFocusMode 
              ? "bg-red-100 text-red-600 dark:bg-red-900/50 dark:text-red-400" 
              : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
          )}
        >
          <Focus className="w-4 h-4 flex-shrink-0" />
          {isFocusMode && (
            <span className={cn("text-xs", timeLeft < 300 ? "animate-pulse" : "")}>
              {formatTime(timeLeft)}
            </span>
          )}
        </motion.button>
      </motion.div>
    </div>
  );
};
