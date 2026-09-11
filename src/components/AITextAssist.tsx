import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, X, Copy, CheckCheck, RotateCcw, Sparkles } from 'lucide-react';
import { cn } from '../lib/utils';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';

// ── Action Definitions ──────────────────────────────────────────────
const ACTIONS = [
  { id: 'explain',   emoji: '💡', label: 'Explain',   color: 'from-amber-500 to-orange-500',   bg: 'bg-amber-50 dark:bg-amber-900/20',  text: 'text-amber-700 dark:text-amber-400'  },
  { id: 'solve',     emoji: '✏️', label: 'Solve',     color: 'from-blue-500 to-cyan-500',      bg: 'bg-blue-50 dark:bg-blue-900/20',    text: 'text-blue-700 dark:text-blue-400'    },
  { id: 'expand',    emoji: '📚', label: 'Expand',    color: 'from-purple-500 to-violet-500',  bg: 'bg-purple-50 dark:bg-purple-900/20',text: 'text-purple-700 dark:text-purple-400'},
  { id: 'simplify',  emoji: '🔤', label: 'Simplify',  color: 'from-green-500 to-emerald-500',  bg: 'bg-green-50 dark:bg-green-900/20',  text: 'text-green-700 dark:text-green-400'  },
  { id: 'translate', emoji: '🌐', label: 'Hinglish',  color: 'from-pink-500 to-rose-500',      bg: 'bg-pink-50 dark:bg-pink-900/20',    text: 'text-pink-700 dark:text-pink-400'    },
  { id: 'translate_te', emoji: '🌐', label: 'Telugu',  color: 'from-orange-500 to-amber-500',      bg: 'bg-orange-50 dark:bg-orange-900/20',    text: 'text-orange-700 dark:text-orange-400'    },
  { id: 'practice',  emoji: '🧪', label: 'Practice',  color: 'from-teal-500 to-cyan-500',      bg: 'bg-teal-50 dark:bg-teal-900/20',    text: 'text-teal-700 dark:text-teal-400'    },
] as const;

type Action = typeof ACTIONS[number]['id'];

interface SelectionState {
  text: string;
  rect: DOMRect;
}

// ── Custom hook: detect text selection ─────────────────────────────-
function useTextSelection(containerRef?: React.RefObject<HTMLElement | null>) {
  const [selection, setSelection] = useState<SelectionState | null>(null);

  useEffect(() => {
    const onMouseUp = () => {
      // Slight delay so the selection rect is finalized
      setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() ?? '';
        if (text.length < 3) {
          setSelection(null);
          return;
        }
        const range = sel?.getRangeAt(0);
        if (!range) return;
        const rect = range.getBoundingClientRect();
        setSelection({ text, rect });
      }, 60);
    };

    const onMouseDown = (e: MouseEvent) => {
      // If click is not inside the AI bubble, clear selection
      const bubble = document.getElementById('ai-selection-bubble');
      if (bubble && bubble.contains(e.target as Node)) return;
      const drawer = document.getElementById('ai-assist-drawer');
      if (drawer && drawer.contains(e.target as Node)) return;
      setSelection(null);
    };

    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, []);

  return selection;
}

// ── Floating Selection Bubble ───────────────────────────────────────
interface SelectionBubbleProps {
  selection: SelectionState;
  onAction: (action: Action) => void;
  loading: boolean;
}

const SelectionBubble: React.FC<SelectionBubbleProps> = ({ selection, onAction, loading }) => {
  const { rect } = selection;
  
  // Position bubble above selection
  const top = rect.top + window.scrollY - 68;
  const left = rect.left + rect.width / 2 + window.scrollX;

  return (
    <motion.div
      id="ai-selection-bubble"
      initial={{ opacity: 0, scale: 0.85, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.85, y: 8 }}
      transition={{ type: 'spring', stiffness: 400, damping: 28 }}
      className="fixed z-[9999] -translate-x-1/2"
      style={{ top, left }}
    >
      <div className="flex items-center gap-1 p-1.5 bg-white dark:bg-stone-900 rounded-2xl shadow-2xl border border-amber-200/60 dark:border-stone-700 backdrop-blur-xl"
           style={{ boxShadow: '0 8px 32px rgba(217,119,6,0.15), 0 2px 8px rgba(0,0,0,0.12)' }}>
        <div className="flex items-center gap-0.5 px-1">
          <Sparkles className="w-3 h-3 text-amber-500" />
          <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">Nexus AI</span>
        </div>
        <div className="w-px h-5 bg-amber-200/60 dark:bg-stone-700 mx-0.5" />
        {ACTIONS.map(action => (
          <button
            key={action.id}
            onClick={() => onAction(action.id)}
            disabled={loading}
            title={action.label}
            className={cn(
              "flex items-center gap-1 px-2 py-1.5 rounded-xl text-xs font-semibold transition-all hover:scale-105 active:scale-95 disabled:opacity-40",
              action.bg, action.text
            )}
          >
            <span>{action.emoji}</span>
            <span className="hidden sm:inline">{action.label}</span>
          </button>
        ))}
      </div>
      {/* Caret */}
      <div className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 bg-white dark:bg-stone-900 border-r border-b border-amber-200/60 dark:border-stone-700 rotate-45" />
    </motion.div>
  );
};

// ── AI Answer Drawer ────────────────────────────────────────────────
interface AIAssistDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedText: string;
  action: Action | null;
  context?: string;
}

// Simple markdown renderer (bold, bullet, numbered)
function renderMarkdown(text: string): React.ReactNode[] {
  const lines = text.split('\n');
  return lines.map((line, i) => {
    if (!line.trim()) return <br key={i} />;
    
    // Bold markers
    const parts = line.split(/(\*\*[^*]+\*\*)/g).map((p, j) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return <strong key={j} className="font-semibold text-stone-900 dark:text-stone-100">{p.slice(2, -2)}</strong>;
      }
      return <span key={j}>{p}</span>;
    });

    if (line.match(/^#{1,3} /)) {
      const level = line.match(/^(#+)/)?.[1].length || 1;
      const content = line.replace(/^#+\s/, '');
      const cls = level === 1 ? 'text-base font-bold text-stone-900 dark:text-stone-100 mt-3 mb-1'
                : level === 2 ? 'text-sm font-bold text-stone-800 dark:text-stone-200 mt-2 mb-0.5'
                : 'text-sm font-semibold text-stone-700 dark:text-stone-300 mt-1.5';
      return <p key={i} className={cls}>{content}</p>;
    }
    if (line.match(/^[•\-\*] /)) {
      return (
        <div key={i} className="flex items-start gap-2 text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
          <span className="text-amber-500 mt-0.5 flex-shrink-0">•</span>
          <span>{parts}</span>
        </div>
      );
    }
    if (line.match(/^\d+\. /)) {
      const num = line.match(/^(\d+)/)?.[1];
      const content = line.replace(/^\d+\. /, '');
      return (
        <div key={i} className="flex items-start gap-2 text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
          <span className="text-amber-600 font-bold flex-shrink-0 min-w-[1.2rem]">{num}.</span>
          <span>{content}</span>
        </div>
      );
    }
    return <p key={i} className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed">{parts}</p>;
  });
}

export const AIAssistDrawer: React.FC<AIAssistDrawerProps> = ({
  isOpen, onClose, selectedText, action, context
}) => {
  const [response, setResponse] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const currentAction = ACTIONS.find(a => a.id === action);

  const runAssist = useCallback(async () => {
    if (!action || !selectedText) return;
    setLoading(true);
    setResponse('');
    setError(null);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await authFetch(`${API_URL}/api/ai/assist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: selectedText, action, context: context || '' }),
        signal: controller.signal,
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
            if (data.error) { setError(data.error); return; }
            if (data.chunk) {
              setResponse(prev => prev + data.chunk);
              // Auto-scroll
              if (scrollRef.current) {
                scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              }
            }
          } catch { /* skip malformed */}
        }
      }
    } catch (e: any) {
      if (e.name !== 'AbortError') setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [action, selectedText, context]);

  useEffect(() => {
    if (isOpen && action) {
      runAssist();
    }
    return () => { abortRef.current?.abort(); };
  }, [isOpen, action]);

  const copyToClipboard = () => {
    navigator.clipboard.writeText(response);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9990] bg-black/10 backdrop-blur-[1px]"
            onClick={onClose}
          />

          {/* Drawer */}
          <motion.div
            id="ai-assist-drawer"
            initial={{ y: '100%', opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}
            className="fixed bottom-0 left-0 right-0 z-[9995] bg-white dark:bg-stone-900 rounded-t-3xl shadow-2xl border-t border-amber-200/50 dark:border-stone-800"
            style={{ maxHeight: '60vh' }}
          >
            {/* Handle */}
            <div className="flex justify-center pt-3 pb-1">
              <div className="w-10 h-1 bg-amber-200 dark:bg-stone-700 rounded-full" />
            </div>

            {/* Header */}
            <div className="flex items-center gap-3 px-5 py-3 border-b border-amber-100 dark:border-stone-800">
              <div className={cn("w-8 h-8 rounded-xl flex items-center justify-center text-base bg-gradient-to-br", currentAction?.color ?? 'from-amber-500 to-orange-500')}>
                {currentAction?.emoji}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-stone-900 dark:text-stone-100">{currentAction?.label ?? 'AI Assist'}</p>
                <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                  "{selectedText.slice(0, 60)}{selectedText.length > 60 ? '…' : ''}"
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {response && !loading && (
                  <button
                    onClick={copyToClipboard}
                    className="w-8 h-8 flex items-center justify-center rounded-xl bg-amber-50 dark:bg-stone-800 text-amber-600 dark:text-amber-400 hover:bg-amber-100 transition-colors"
                    title="Copy response"
                  >
                    {copied ? <CheckCheck className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </button>
                )}
                {!loading && response && (
                  <button
                    onClick={runAssist}
                    className="w-8 h-8 flex items-center justify-center rounded-xl bg-amber-50 dark:bg-stone-800 text-amber-600 dark:text-amber-400 hover:bg-amber-100 transition-colors"
                    title="Regenerate"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={onClose}
                  className="w-8 h-8 flex items-center justify-center rounded-xl bg-stone-100 dark:bg-stone-800 text-stone-500 hover:bg-stone-200 dark:hover:bg-stone-700 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div
              ref={scrollRef}
              className="px-5 py-4 overflow-y-auto scrollbar-thin space-y-1"
              style={{ maxHeight: 'calc(60vh - 100px)' }}
            >
              {loading && !response && (
                <div className="flex items-center gap-3 py-8 justify-center">
                  <Loader2 className="w-5 h-5 text-amber-500 animate-spin" />
                  <span className="text-sm text-stone-500">Nexus AI is thinking...</span>
                </div>
              )}

              {error && (
                <div className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl text-sm text-red-600 dark:text-red-400">
                  ⚠️ {error}
                </div>
              )}

              {response && (
                <div className="space-y-1">
                  {renderMarkdown(response)}
                  {loading && (
                    <span className="inline-block w-1 h-4 bg-amber-500 animate-pulse rounded-sm ml-0.5" />
                  )}
                </div>
              )}
            </div>

            {/* Action switcher at bottom */}
            <div className="px-4 py-3 border-t border-amber-100 dark:border-stone-800 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
              <span className="text-[10px] text-stone-400 font-medium uppercase tracking-wider whitespace-nowrap mr-1">Try:</span>
              {ACTIONS.filter(a => a.id !== action).map(a => (
                <button
                  key={a.id}
                  onClick={() => {
                    // The parent will update `action` and re-run
                    window.dispatchEvent(new CustomEvent('nexus-ai-action', { detail: { action: a.id } }));
                  }}
                  className={cn(
                    "flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all hover:scale-105",
                    a.bg, a.text
                  )}
                >
                  {a.emoji} {a.label}
                </button>
              ))}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

// ── Main Export: Combined selection + drawer experience ─────────────
interface AITextAssistProps {
  context?: string;
}

export const AITextAssist: React.FC<AITextAssistProps> = ({ context }) => {
  const selection = useTextSelection();
  const [activeAction, setActiveAction] = useState<Action | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [frozenText, setFrozenText] = useState('');

  // Listen for action switches from the drawer bottom bar
  useEffect(() => {
    const handler = (e: Event) => {
      const action = (e as CustomEvent).detail?.action as Action;
      if (action) setActiveAction(action);
    };
    window.addEventListener('nexus-ai-action', handler);
    return () => window.removeEventListener('nexus-ai-action', handler);
  }, []);

  const handleAction = (action: Action) => {
    if (!selection) return;
    setFrozenText(selection.text);
    setActiveAction(action);
    setDrawerOpen(true);
  };

  return (
    <>
      <AnimatePresence>
        {selection && !drawerOpen && (
          <SelectionBubble
            selection={selection}
            onAction={handleAction}
            loading={false}
          />
        )}
      </AnimatePresence>

      <AIAssistDrawer
        isOpen={drawerOpen}
        onClose={() => { setDrawerOpen(false); setActiveAction(null); }}
        selectedText={frozenText}
        action={activeAction}
        context={context}
      />
    </>
  );
};
