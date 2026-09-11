import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type RecordLogItem } from 'ts-fsrs';
import { cn } from '../../lib/utils';
import { Brain, RotateCcw, CheckCircle2, Zap, ThumbsDown, Clock } from 'lucide-react';
import { API_URL } from '../../config';
import { authFetch } from '../../lib/api';

/* ── Types ── */
interface RawCard { front: string; back: string }
interface StoredFSRSCard {
  raw: RawCard;
  card: Card;
  reviewCount: number;
  lastReview?: string;
}

const RATING_CONFIG = [
  { rating: Rating.Again, label: 'Again',  emoji: '🔁', color: 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 border-red-200 dark:border-red-800',    desc: 'Forgot it' },
  { rating: Rating.Hard,  label: 'Hard',   emoji: '😓', color: 'bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800', desc: 'Barely' },
  { rating: Rating.Good,  label: 'Good',   emoji: '👍', color: 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800', desc: 'Got it' },
  { rating: Rating.Easy,  label: 'Easy',   emoji: '⚡', color: 'bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800',   desc: 'Perfect' },
];

function getDueLabel(card: Card): string {
  const due = new Date(card.due);
  const now = new Date();
  const diffMs = due.getTime() - now.getTime();
  const diffMins = Math.round(diffMs / 60000);
  if (diffMins <= 0) return 'Due now';
  if (diffMins < 60) return `${diffMins}m`;
  const diffHrs = Math.round(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h`;
  return `${Math.round(diffHrs / 24)}d`;
}

/* ── Main component ── */
export const FSRSFlashcardDeck: React.FC<{ cards: RawCard[]; deckId: string }> = ({ cards, deckId }) => {
  const storageKey = `fsrs_deck_${deckId}`;
  const f = fsrs(generatorParameters({ enable_fuzz: true }));

  // Load or init card states
  const [deck, setDeck] = useState<StoredFSRSCard[]>(() => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed: StoredFSRSCard[] = JSON.parse(stored);
        // Merge new cards that may have been added
        const existing = new Map(parsed.map(c => [c.raw.front, c]));
        return cards.map(raw => existing.get(raw.front) ?? { raw, card: createEmptyCard(), reviewCount: 0 });
      }
    } catch {}
    return cards.map(raw => ({ raw, card: createEmptyCard(), reviewCount: 0 }));
  });

  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [sessionStats, setSessionStats] = useState({ again: 0, hard: 0, good: 0, easy: 0 });
  const [done, setDone] = useState(false);

  // Sort by due date so overdue cards come first
  const sortedDeck = [...deck].sort((a, b) =>
    new Date(a.card.due).getTime() - new Date(b.card.due).getTime()
  );

  const current = sortedDeck[idx];
  const dueCount = deck.filter(c => new Date(c.card.due) <= new Date()).length;

  const persist = useCallback((updated: StoredFSRSCard[]) => {
    setDeck(updated);
    try { localStorage.setItem(storageKey, JSON.stringify(updated)); } catch {}
  }, [storageKey]);

  const handleRating = (rating: Rating) => {
    if (!current) return;
    const now = new Date();
    const log: RecordLogItem = f.repeat(current.card, now)[rating];
    const updatedCard: StoredFSRSCard = {
      ...current,
      card: log.card,
      reviewCount: current.reviewCount + 1,
      lastReview: now.toISOString(),
    };
    const updated = deck.map(c => c.raw.front === current.raw.front ? updatedCard : c);
    persist(updated);

    // Call backend endpoint to log review!
    authFetch(`${API_URL}/api/review/log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topic: deckId,
        quality: rating, // Rating enum: Again=1, Hard=2, Good=3, Easy=4
        repetitions: log.card.reps,
        easiness: log.card.difficulty,
        interval: log.card.scheduled_days,
      }),
    }).catch(err => console.error("Failed to log review to backend:", err));

    setSessionStats(prev => ({
      ...prev,
      [Rating[rating].toLowerCase()]: prev[Rating[rating].toLowerCase() as keyof typeof prev] + 1
    }));

    setFlipped(false);
    setTimeout(() => {
      if (idx < sortedDeck.length - 1) {
        setIdx(i => i + 1);
      } else {
        setDone(true);
      }
    }, 150);
  };

  const reset = () => { setIdx(0); setFlipped(false); setDone(false); setSessionStats({ again: 0, hard: 0, good: 0, easy: 0 }); };

  if (done) {
    return (
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="text-center py-6 px-4">
        <div className="w-16 h-16 rounded-2xl bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="w-8 h-8 text-emerald-500" />
        </div>
        <h3 className="font-bold text-slate-800 dark:text-slate-200 mb-1">Session Complete! 🎉</h3>
        <p className="text-xs text-slate-500 mb-4">FSRS will schedule your next review optimally.</p>
        <div className="grid grid-cols-4 gap-1.5 mb-4">
          {[['Again', sessionStats.again, 'text-red-500'], ['Hard', sessionStats.hard, 'text-orange-500'], ['Good', sessionStats.good, 'text-emerald-500'], ['Easy', sessionStats.easy, 'text-indigo-500']].map(([l, v, c]) => (
            <div key={String(l)} className="bg-slate-50 dark:bg-slate-800 rounded-xl py-2 text-center">
              <p className={`text-lg font-bold ${c}`}>{v}</p>
              <p className="text-[9px] text-slate-400 font-medium">{l}</p>
            </div>
          ))}
        </div>
        <button onClick={reset} className="flex items-center gap-2 mx-auto px-4 py-2 rounded-xl bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 text-xs font-semibold hover:bg-indigo-200 dark:hover:bg-indigo-900/60 transition-all">
          <RotateCcw className="w-3.5 h-3.5" /> Review Again
        </button>
      </motion.div>
    );
  }

  return (
    <div>
      {/* Header stats */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-1.5">
          <Brain className="w-3.5 h-3.5 text-indigo-400" />
          <span className="text-xs font-bold text-slate-500">{idx + 1} / {sortedDeck.length}</span>
          {dueCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 text-[9px] font-bold">{dueCount} due</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {current && (
            <span className="flex items-center gap-1 text-[9px] text-slate-400 font-mono">
              <Clock className="w-2.5 h-2.5" /> {getDueLabel(current.card)}
            </span>
          )}
          <div className="flex gap-0.5">
            {sortedDeck.map((_, i) => (
              <div key={i} className={cn('w-1.5 h-1.5 rounded-full transition-all', i === idx ? 'bg-indigo-500 scale-125' : i < idx ? 'bg-emerald-400' : 'bg-slate-300 dark:bg-slate-600')} />
            ))}
          </div>
        </div>
      </div>

      {/* Card */}
      <motion.div
        onClick={() => setFlipped(!flipped)}
        whileTap={{ scale: 0.97 }}
        className={cn(
          'relative rounded-2xl p-5 text-center cursor-pointer min-h-[140px] flex flex-col items-center justify-center transition-all shadow-lg border-2',
          flipped
            ? 'bg-gradient-to-br from-indigo-500 to-purple-600 text-white border-indigo-400'
            : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
        )}
      >
        <div className={cn('text-[9px] font-bold uppercase tracking-widest mb-3', flipped ? 'text-white/60' : 'text-indigo-500')}>
          {flipped ? '📖 Answer' : '❓ Question'}
        </div>
        <AnimatePresence mode="wait">
          <motion.p
            key={String(flipped) + idx}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={cn('text-sm font-semibold leading-relaxed', flipped ? 'text-white' : 'text-slate-800 dark:text-slate-100')}
          >
            {flipped ? current?.raw.back : current?.raw.front}
          </motion.p>
        </AnimatePresence>
        <div className={cn('absolute bottom-2 right-3 text-[8px] font-bold', flipped ? 'text-white/40' : 'text-slate-300')}>
          tap to {flipped ? 'flip back' : 'reveal'}
        </div>
        {current && current.reviewCount > 0 && (
          <div className={cn('absolute top-2 left-2 text-[8px] font-mono', flipped ? 'text-white/40' : 'text-slate-400')}>
            ×{current.reviewCount}
          </div>
        )}
      </motion.div>

      {/* Rating buttons — only show after flip */}
      <AnimatePresence>
        {flipped && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="grid grid-cols-4 gap-1.5 mt-3"
          >
            {RATING_CONFIG.map(({ rating, label, emoji, color, desc }) => (
              <button
                key={rating}
                onClick={(e) => { e.stopPropagation(); handleRating(rating); }}
                className={cn('flex flex-col items-center gap-0.5 py-2 rounded-xl border text-xs font-semibold transition-all hover:scale-105 active:scale-95', color)}
              >
                <span className="text-base leading-none">{emoji}</span>
                <span>{label}</span>
                <span className="text-[8px] opacity-60">{desc}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {!flipped && (
        <p className="text-center text-[10px] text-slate-400 mt-2">Tap card to reveal answer, then rate your recall</p>
      )}
    </div>
  );
};
