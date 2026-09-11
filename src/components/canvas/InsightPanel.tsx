import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useNote } from '../../contexts/NoteContext';
import {
  Brain, X, Wand2, ChevronDown, ChevronUp, Sparkles,
  Copy, Check, Volume2, Share2, ThumbsUp, ThumbsDown,
  RefreshCw, ChevronLeft, ChevronRight, BookOpen, Zap, FlaskConical,
  MessageCircle, Send, Sparkle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';
import rehypeKatex from 'rehype-katex';
import { cn } from '../../lib/utils';
import { MermaidChart } from '../MermaidChart';
import { FSRSFlashcardDeck } from './FSRSFlashcardDeck';

/* ──────────────────────────────────────────
   Typing dots
────────────────────────────────────────── */
const TypingDots = () => (
  <div className="flex items-center gap-1.5 py-1">
    {[0, 1, 2].map((i) => (
      <motion.div
        key={i}
        className="w-2 h-2 rounded-full bg-indigo-400 dark:bg-indigo-500"
        animate={{ y: [0, -5, 0], opacity: [0.4, 1, 0.4] }}
        transition={{ repeat: Infinity, duration: 0.9, delay: i * 0.15, ease: 'easeInOut' }}
      />
    ))}
  </div>
);

/* ──────────────────────────────────────────
   Copy button
────────────────────────────────────────── */
const CopyBtn = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
      title="Copy"
    >
      <AnimatePresence mode="wait">
        {copied
          ? <motion.div key="c" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}><Check className="w-3.5 h-3.5 text-emerald-500" /></motion.div>
          : <motion.div key="u" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}><Copy className="w-3.5 h-3.5 text-slate-400" /></motion.div>
        }
      </AnimatePresence>
    </button>
  );
};

/* ──────────────────────────────────────────
   Chat message bubble
────────────────────────────────────────── */
const ChatBubble = ({ role, content }: { role: 'user' | 'assistant'; content: string }) => {
  const isUser = role === 'user';
  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm',
          isUser
            ? 'bg-indigo-600 text-white rounded-br-md'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-md'
        )}
      >
        {content ? (
          <div className={cn('nexus-prose prose-sm max-w-none', isUser && 'prose-invert')}>
            <ReactMarkdown remarkPlugins={[remarkMath, remarkGfm]} rehypePlugins={[rehypeKatex]}>
              {content}
            </ReactMarkdown>
          </div>
        ) : (
          <TypingDots />
        )}
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────
   Chat with the whole canvas
────────────────────────────────────────── */
const ChatView: React.FC = () => {
  const { chatHistory, isChatLoading, sendChatMessage } = useNote();
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [chatHistory]);

  const submit = () => {
    const text = draft.trim();
    if (!text || isChatLoading) return;
    setDraft('');
    sendChatMessage(text);
  };

  return (
    <div className="flex flex-col h-full">
      <div ref={scrollRef} className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4 space-y-3">
        {chatHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center gap-3 px-4">
            <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center glow-brand-sm">
              <MessageCircle className="w-5 h-5 text-white" />
            </div>
            <p className="font-semibold text-slate-700 dark:text-slate-200">Chat with this canvas</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Ask about anything on this note — formulas, diagrams, the video it came from. I'll answer using
              everything written here, not just what's selected.
            </p>
          </div>
        ) : (
          chatHistory.map((m, i) => <ChatBubble key={i} role={m.role} content={m.content} />)
        )}
      </div>

      <div className="flex-shrink-0 p-3 border-t border-slate-100 dark:border-slate-700/50 bg-slate-50/50 dark:bg-slate-800/10">
        <div className="flex items-end gap-2 bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 px-3 py-2 focus-within:ring-2 focus-within:ring-indigo-500/40">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask about this canvas…"
            rows={1}
            className="flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-slate-400 max-h-28 py-1"
            style={{ scrollbarWidth: 'none' }}
          />
          <button
            onClick={submit}
            disabled={!draft.trim() || isChatLoading}
            className={cn(
              'w-8 h-8 flex-shrink-0 rounded-xl flex items-center justify-center transition-all',
              draft.trim() && !isChatLoading
                ? 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-95'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-300 dark:text-slate-600 cursor-not-allowed'
            )}
            title="Send"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────
   Page splitter — splits content by H2 (##) headings into "pages"
────────────────────────────────────────── */
function splitIntoPages(markdown: string): { title: string; content: string }[] {
  const lines = markdown.split('\n');
  const pages: { title: string; content: string }[] = [];
  let current: { title: string; lines: string[] } | null = null;

  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (current) pages.push({ title: current.title, content: current.lines.join('\n') });
      current = { title: line.replace(/^##\s+/, '').replace(/[🧠📌⚠️📅🏆💡📋🎯🔬📐🔑🪄✨🌊⚡🎨🇮🇳🇬🇧🤖]/g, '').trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      // Before first H2
      if (!pages.length) {
        if (!current) current = { title: '📄 Overview', lines: [] };
        current.lines.push(line);
      }
    }
  }
  if (current && (current.lines.join('').trim() || !pages.length)) {
    pages.push({ title: current.title, content: current.lines.join('\n') });
  }
  return pages.filter(p => p.content.trim());
}

/* ──────────────────────────────────────────
   Rich segment renderer — handles mixed mermaid/markdown/LaTeX
────────────────────────────────────────── */
const RichContent: React.FC<{ markdown: string }> = ({ markdown }) => {
  // Split on mermaid code blocks
  const parts = useMemo(() => {
    const segments: { type: 'mermaid' | 'md'; content: string }[] = [];
    const mermaidRegex = /```mermaid([\s\S]*?)```/g;
    let lastIndex = 0; let m;
    while ((m = mermaidRegex.exec(markdown)) !== null) {
      if (m.index > lastIndex) segments.push({ type: 'md', content: markdown.slice(lastIndex, m.index) });
      segments.push({ type: 'mermaid', content: m[1].trim() });
      lastIndex = m.index + m[0].length;
    }
    if (lastIndex < markdown.length) segments.push({ type: 'md', content: markdown.slice(lastIndex) });
    return segments;
  }, [markdown]);

  return (
    <div className="space-y-4">
      {parts.map((seg, i) =>
        seg.type === 'mermaid' ? (
          <div key={i} className="rounded-2xl overflow-hidden border border-indigo-200/40 dark:border-indigo-800/40 bg-slate-50 dark:bg-slate-800/40 p-3">
            <div className="flex items-center gap-1.5 mb-2">
              <div className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
              <span className="text-[9px] font-bold text-indigo-500 uppercase tracking-widest">Diagram</span>
            </div>
            <MermaidChart chart={'```mermaid\n' + seg.content + '\n```'} />
          </div>
        ) : (
          <div key={i} className="nexus-prose text-sm leading-relaxed w-full overflow-hidden text-slate-700 dark:text-slate-300">
            <ReactMarkdown
              remarkPlugins={[remarkMath, remarkGfm]}
              rehypePlugins={[rehypeKatex]}
              components={{
                h1: ({ children }) => (
                  <h1 className="text-lg font-black text-slate-900 dark:text-slate-100 mb-3 mt-4 pb-2 border-b-2 border-indigo-200 dark:border-indigo-800 flex items-center gap-2">
                    {children}
                  </h1>
                ),
                h2: ({ children }) => (
                  <h2 className="text-base font-bold text-indigo-700 dark:text-indigo-300 mb-2 mt-4 flex items-center gap-2">
                    <span className="w-1 h-4 rounded-full bg-indigo-400 inline-block flex-shrink-0" />
                    {children}
                  </h2>
                ),
                h3: ({ children }) => (
                  <h3 className="text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5 mt-3">{children}</h3>
                ),
                // Formula highlight blocks (blockquotes used as callouts)
                blockquote: ({ children }) => (
                  <div className="my-2 pl-3 border-l-4 border-amber-400 bg-amber-50/60 dark:bg-amber-900/10 rounded-r-xl py-2 pr-3">
                    {children}
                  </div>
                ),
                // Tables
                table: ({ children }) => (
                  <div className="overflow-x-auto my-3 rounded-xl border border-slate-200 dark:border-slate-700">
                    <table className="w-full text-xs">{children}</table>
                  </div>
                ),
                th: ({ children }) => (
                  <th className="px-3 py-2 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 font-bold text-left border-b border-slate-200 dark:border-slate-700">{children}</th>
                ),
                td: ({ children }) => (
                  <td className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-400">{children}</td>
                ),
                // Code & formula inline
                code: ({ node, inline, className, children, ...props }: any) => (
                  inline
                    ? <code className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 px-1.5 py-0.5 rounded-md text-[0.8em] font-mono" {...props}>{children}</code>
                    : <pre className="bg-slate-900 text-slate-100 p-3 rounded-xl overflow-x-auto text-xs my-2"><code className={className} {...props}>{children}</code></pre>
                ),
                // Formula box for display math — styled as a callout
                strong: ({ children }) => <strong className="font-bold text-slate-900 dark:text-slate-100">{children}</strong>,
                // Styled list items
                li: ({ children }) => (
                  <li className="flex items-start gap-2 mb-1">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-400 flex-shrink-0" />
                    <span>{children}</span>
                  </li>
                ),
                ul: ({ children }) => <ul className="space-y-0.5 my-2 list-none pl-0">{children}</ul>,
              }}
            >
              {seg.content}
            </ReactMarkdown>
          </div>
        )
      )}
    </div>
  );
};

/* ──────────────────────────────────────────
   Paged note view
────────────────────────────────────────── */
const PagedNoteView: React.FC<{ markdown: string }> = ({ markdown }) => {
  const pages = useMemo(() => splitIntoPages(markdown), [markdown]);
  const [pageIdx, setPageIdx] = useState(0);

  // If only 1 page or no H2 headings, render flat
  if (pages.length <= 1) {
    return <RichContent markdown={markdown} />;
  }

  const page = pages[pageIdx];

  return (
    <div>
      {/* Page tabs */}
      <div className="flex gap-1 mb-4 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
        {pages.map((p, i) => (
          <button
            key={i}
            onClick={() => setPageIdx(i)}
            className={cn(
              "flex-shrink-0 px-2.5 py-1.5 rounded-xl text-[10px] font-bold transition-all whitespace-nowrap",
              pageIdx === i
                ? "bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800"
                : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
            )}
          >
            {i + 1}. {p.title.slice(0, 18)}{p.title.length > 18 ? '…' : ''}
          </button>
        ))}
      </div>

      {/* Page content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={pageIdx}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -16 }}
          transition={{ duration: 0.22 }}
          className="min-h-[200px]"
        >
          {/* Page header */}
          <div className="flex items-center gap-2 mb-3 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="w-5 h-5 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center flex-shrink-0">
              <BookOpen className="w-3 h-3 text-indigo-500" />
            </div>
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">{page.title}</h2>
            <span className="ml-auto text-[9px] text-slate-400 font-mono">{pageIdx + 1} / {pages.length}</span>
          </div>
          <RichContent markdown={page.content} />
        </motion.div>
      </AnimatePresence>

      {/* Prev / Next */}
      <div className="flex items-center justify-between mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
        <button
          onClick={() => setPageIdx(Math.max(0, pageIdx - 1))}
          disabled={pageIdx === 0}
          className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all",
            pageIdx === 0
              ? "opacity-30 cursor-not-allowed text-slate-400"
              : "bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
          )}
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Prev
        </button>
        <div className="flex gap-1">
          {pages.map((_, i) => (
            <button
              key={i}
              onClick={() => setPageIdx(i)}
              className={cn(
                "w-2 h-2 rounded-full transition-all",
                i === pageIdx ? "bg-indigo-500 scale-125" : "bg-slate-300 dark:bg-slate-600 hover:bg-slate-400"
              )}
            />
          ))}
        </div>
        <button
          onClick={() => setPageIdx(Math.min(pages.length - 1, pageIdx + 1))}
          disabled={pageIdx === pages.length - 1}
          className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all",
            pageIdx === pages.length - 1
              ? "opacity-30 cursor-not-allowed text-slate-400"
              : "bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
          )}
        >
          Next <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────
   Flashcard deck viewer
────────────────────────────────────────── */
const FlashcardDeck: React.FC<{ cards: { front: string; back: string }[] }> = ({ cards }) => {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const card = cards[idx];
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-bold text-slate-500">{idx + 1} / {cards.length} cards</span>
        <div className="flex gap-1">
          {cards.map((_, i) => (
            <button key={i} onClick={() => { setIdx(i); setFlipped(false); }}
              className={cn("w-2 h-2 rounded-full transition-all", i === idx ? "bg-indigo-500" : "bg-slate-300 dark:bg-slate-600")} />
          ))}
        </div>
      </div>
      <motion.div
        onClick={() => setFlipped(!flipped)}
        whileTap={{ scale: 0.97 }}
        className={cn(
          "relative rounded-2xl p-5 text-center cursor-pointer min-h-[130px] flex flex-col items-center justify-center transition-all shadow-lg",
          flipped
            ? "bg-gradient-to-br from-indigo-500 to-purple-600 text-white"
            : "bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
        )}
      >
        <div className={cn("text-[9px] font-bold uppercase tracking-widest mb-3 opacity-60", flipped ? "text-white" : "text-indigo-500")}>
          {flipped ? 'Answer' : 'Question / Term'}
        </div>
        <AnimatePresence mode="wait">
          <motion.p key={String(flipped)} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
            className={cn("text-sm font-semibold leading-relaxed", flipped ? "text-white" : "text-slate-800 dark:text-slate-100")}>
            {flipped ? card.back : card.front}
          </motion.p>
        </AnimatePresence>
        <div className={cn("absolute bottom-2 right-2 text-[9px] font-bold", flipped ? "text-white/50" : "text-slate-400")}>
          Tap to {flipped ? 'flip back' : 'reveal'}
        </div>
      </motion.div>
      <div className="flex gap-2 mt-3">
        <button onClick={() => { setIdx(Math.max(0, idx - 1)); setFlipped(false); }}
          disabled={idx === 0}
          className="flex-1 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold disabled:opacity-30 hover:bg-slate-200 dark:hover:bg-slate-700 transition-all">
          ← Prev
        </button>
        <button onClick={() => { setIdx(Math.min(cards.length - 1, idx + 1)); setFlipped(false); }}
          disabled={idx === cards.length - 1}
          className="flex-1 py-2 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 text-xs font-semibold disabled:opacity-30 hover:bg-indigo-200 dark:hover:bg-indigo-900/60 transition-all">
          Next →
        </button>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────
   Empty state
────────────────────────────────────────── */
const EmptyState = () => (
  <div className="flex flex-col items-center justify-center h-full text-center px-6 gap-5">
    <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 15, delay: 0.1 }}>
      <div className="w-20 h-20 rounded-3xl gradient-brand-subtle border border-indigo-200/60 dark:border-indigo-700/40 flex items-center justify-center">
        <Wand2 className="w-9 h-9 text-indigo-400 dark:text-indigo-500" />
      </div>
    </motion.div>
    <div>
      <h3 className="font-display font-bold text-slate-800 dark:text-slate-200 mb-1.5">Nexus AI is ready</h3>
      <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
        Use the <kbd className="px-1.5 py-0.5 text-xs font-mono bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-md">Lasso</kbd> tool to select content, then choose an AI action.
      </p>
    </div>
    <div className="flex flex-wrap justify-center gap-2">
      {['✨ Improve', '🧮 Solve', '💡 Explain', '🃏 Flashcards', '📋 Summarize', '🎨 Visual'].map(label => (
        <span key={label} className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700">{label}</span>
      ))}
    </div>
  </div>
);

/* ──────────────────────────────────────────
   Main InsightPanel
────────────────────────────────────────── */
export const InsightPanel: React.FC = () => {
  const { panelOpen, setPanelOpen, isProcessing, panelContent, language, setLanguage, noteId, chatMode, setChatMode } = useNote();
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (panelContent && contentRef.current) {
      contentRef.current.scrollTop = 0;
      setFeedback(null);
    }
  }, [panelContent]);

  const getTextContent = (): string => {
    if (!panelContent) return '';
    if (panelContent.type === 'markdown') return panelContent.data;
    if (panelContent.type === 'accordion') return panelContent.data.map((s: any) => `${s.title}\n${s.content}`).join('\n\n');
    return '';
  };

  // Detect content type for badge
  const getActionBadge = () => {
    if (!panelContent) return '';
    const d: string = panelContent.type === 'markdown' ? panelContent.data : '';
    if (d.includes('## ') && d.split('## ').length > 2) return '📚 Structured Notes';
    if (d.includes('```mermaid')) return '🌊 Diagram Included';
    if (d.includes('$$')) return '🧮 Formula Rich';
    if (panelContent.type === 'accordion') return '📋 Step-by-Step';
    if (panelContent.type === 'audio') return '🔊 Audio Note';
    return '✨ AI Insight';
  };

  // Try to detect flashcard JSON
  const tryParseFlashcards = (data: string): { front: string; back: string }[] | null => {
    try {
      const clean = data.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
      if (!clean.startsWith('[')) return null;
      const cards = JSON.parse(clean);
      if (Array.isArray(cards) && cards[0]?.front) return cards;
    } catch {}
    return null;
  };

  return (
    <AnimatePresence>
      {panelOpen && (
        <motion.aside
          key="insight-panel"
          initial={{ x: 384, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 384, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
          className="w-96 flex-shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-l border-slate-200/60 dark:border-slate-700/60 shadow-2xl flex flex-col z-30 h-full absolute right-0 top-0"
          style={{ boxShadow: '-4px 0 40px rgba(0,0,0,0.08)' }}
        >
          {/* ─── Header ─── */}
          <div className="flex-shrink-0">
            <div className="flex items-center justify-between px-5 pt-4 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg gradient-brand flex items-center justify-center glow-brand-sm flex-shrink-0">
                  <Brain className="w-3.5 h-3.5 text-white" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-sm text-slate-900 dark:text-slate-100 leading-tight">
                    Nexus AI <span className="ml-1 px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-400 text-[10px] uppercase font-bold tracking-wider">PRO</span>
                  </h2>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse" />
                    <span className="text-[10px] text-slate-500 font-medium">GPT-4o · Gemini · Groq</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {!chatMode && panelContent && <CopyBtn text={getTextContent()} />}
                <button
                  onClick={() => setPanelOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Results / Chat tabs */}
            <div className="px-5 pb-3">
              <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl w-full border border-slate-200/60 dark:border-slate-700/60">
                <button
                  onClick={() => setChatMode(false)}
                  className={cn(
                    'flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-xl transition-all duration-200',
                    !chatMode
                      ? 'bg-white dark:bg-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  )}
                >
                  <Sparkle className="w-3.5 h-3.5" /> Results
                </button>
                <button
                  onClick={() => setChatMode(true)}
                  className={cn(
                    'flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-xl transition-all duration-200',
                    chatMode
                      ? 'bg-white dark:bg-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                  )}
                >
                  <MessageCircle className="w-3.5 h-3.5" /> Chat
                </button>
              </div>
            </div>

            {/* Language toggle */}
            <div className="px-5 pb-3">
              <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl w-full border border-slate-200/60 dark:border-slate-700/60">
                {(['English', 'Hinglish', 'Telugu'] as const).map((lang) => (
                  <button
                    key={lang}
                    onClick={() => setLanguage(lang)}
                    className={cn(
                      'flex-1 py-1.5 text-xs font-semibold rounded-xl transition-all duration-200',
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
            <div className="h-px bg-gradient-to-r from-transparent via-slate-200 dark:via-slate-700 to-transparent mx-5" />
          </div>

          {chatMode ? (
            <ChatView />
          ) : (
          <>
          {/* ─── Content ─── */}
          <div ref={contentRef} className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4">
            {isProcessing ? (
              <div className="flex flex-col items-center justify-center h-full gap-5">
                <div className="relative w-16 h-16">
                  <div className="absolute inset-0 rounded-full border-4 border-indigo-100 dark:border-indigo-900/40" />
                  <div className="absolute inset-0 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin" />
                  <div className="absolute inset-2 rounded-full border-4 border-purple-300 dark:border-purple-700 border-t-transparent animate-spin" style={{ animationDuration: '0.75s', animationDirection: 'reverse' }} />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Sparkles className="w-4 h-4 text-indigo-500 animate-pulse" />
                  </div>
                </div>
                <div className="text-center">
                  <p className="font-semibold text-slate-700 dark:text-slate-200 animate-pulse mb-1.5">Generating rich notes…</p>
                  <TypingDots />
                </div>
                <div className="w-full space-y-3 mt-2">
                  {[100, 85, 70, 55, 40].map((w) => (
                    <div key={w} className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 animate-pulse" style={{ width: `${w}%` }} />
                  ))}
                </div>
              </div>
            ) : panelContent ? (
              <motion.div
                key={panelContent.type + String(Date.now())}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
              >
                {/* Action badge */}
                <div className="flex items-center gap-2 mb-4">
                  <div className="flex-1 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800/40">
                    <Sparkles className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0" />
                    <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">{getActionBadge()}</span>
                  </div>
                  <button className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors text-slate-400" title="Regenerate">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Markdown content → paged view */}
                {panelContent.type === 'markdown' && (() => {
                  const data = language === 'Hinglish'
                    ? panelContent.data + '\n\n---\n*Samajh aaya? Aur details chahiye toh lasso se dobara select karo.*'
                    : language === 'Telugu'
                    ? panelContent.data + '\n\n---\n*అర్థమైందా? మరిన్ని వివరాల కోసం లాస్సోతో మళ్లీ ఎంచుకోండి.*'
                    : panelContent.data;
                  // Try flashcard JSON
                  const cards = tryParseFlashcards(data);
                  if (cards) return <FSRSFlashcardDeck cards={cards} deckId={noteId || "anonymous"} />;
                  // Paged structured notes
                  return <PagedNoteView markdown={data} />;
                })()}

                {/* Audio */}
                {panelContent.type === 'audio' && (
                  <div className="flex flex-col gap-4">
                    <div className="nexus-prose text-sm">
                      <ReactMarkdown remarkPlugins={[remarkMath, remarkGfm]} rehypePlugins={[rehypeKatex]}>
                        {panelContent.data.text}
                      </ReactMarkdown>
                    </div>
                    <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700">
                      <div className="flex items-center gap-2 mb-3">
                        <Volume2 className="w-4 h-4 text-indigo-500" />
                        <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wider">Audio Playback</p>
                      </div>
                      <audio
                        controls autoPlay
                        src={`data:audio/${panelContent.data.audio_format || 'mp3'};base64,${panelContent.data.audio_b64}`}
                        className="w-full rounded-lg"
                      />
                    </div>
                  </div>
                )}

                {/* Accordion steps */}
                {panelContent.type === 'accordion' && (
                  <div>
                    <h3 className="font-display font-bold text-base text-slate-900 dark:text-slate-100 mb-4">Step-by-Step Solution</h3>
                    {panelContent.data.map((step: any, i: number) => (
                      <div key={i} className="mb-2 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700">
                        <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                          <span className="text-sm font-bold text-slate-800 dark:text-slate-200">{i + 1}. {step.title}</span>
                        </div>
                        <div className="px-4 py-3">
                          <RichContent markdown={step.content} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Feedback */}
                <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between">
                  <p className="text-[11px] text-slate-400 font-medium">Helpful?</p>
                  <div className="flex items-center gap-1.5">
                    {[
                      { key: 'up', Icon: ThumbsUp, on: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600' },
                      { key: 'down', Icon: ThumbsDown, on: 'bg-red-100 dark:bg-red-900/30 text-red-500' }
                    ].map(({ key, Icon, on }) => (
                      <button key={key} onClick={() => setFeedback(key as any)}
                        className={cn("p-1.5 rounded-lg transition-all", feedback === key ? on : "hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400")}>
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                    <button className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-400 transition-colors">
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : (
              <EmptyState />
            )}
          </div>

          {/* Footer */}
          {!isProcessing && !panelContent && (
            <div className="flex-shrink-0 px-5 py-4 bg-slate-50/50 dark:bg-slate-800/10 border-t border-slate-100 dark:border-slate-700/50">
              <div className="flex items-center justify-center gap-2 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                <Sparkles className="w-3 h-3 text-indigo-400" />
                <span>GPT-4o · Gemini 2.0 · Groq Llama 4</span>
              </div>
            </div>
          )}
          </>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
