import React, { useRef, useEffect } from 'react';
import { useNote } from '../../contexts/NoteContext';
import { 
  Calculator, Beaker, Briefcase, Map as MapIcon, Wand2, Volume2, 
  Languages, ListFilter, Hash, HelpCircle, FileText, Sparkles, X, Zap
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../../lib/utils';

interface LassoMenuProps {
  noteId: string;
  onAction: (actionType: string) => void;
}

// Action definitions with categories 
const STREAM_ACTIONS: Record<string, { id: string; label: string; icon: any; color: string }[]> = {
  Math: [
    { id: 'solve', label: 'Solve / Graph', icon: Calculator, color: 'text-blue-500 bg-blue-50 dark:bg-blue-900/30' },
    { id: 'revision_plan', label: 'Revise (ML)', icon: Beaker, color: 'text-rose-500 bg-rose-50 dark:bg-rose-900/30' },
  ],
  Science: [
    { id: 'explain', label: 'Explain', icon: Beaker, color: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-900/30' },
    { id: 'flashcards', label: 'Flashcards', icon: MapIcon, color: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-900/30' },
    { id: 'pyq', label: 'Mock PYQs', icon: Briefcase, color: 'text-cyan-500 bg-cyan-50 dark:bg-cyan-900/30' },
  ],
  Commerce: [
    { id: 'solve', label: 'Analyze Ledger', icon: Briefcase, color: 'text-amber-500 bg-amber-50 dark:bg-amber-900/30' },
    { id: 'pyq', label: 'AI Forecast', icon: Calculator, color: 'text-orange-500 bg-orange-50 dark:bg-orange-900/30' },
  ],
  'General / Mix': [
    { id: 'explain', label: 'Explain', icon: Beaker, color: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-900/30' },
    { id: 'flashcards', label: 'Flashcards', icon: MapIcon, color: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-900/30' },
    { id: 'revision_plan', label: 'Revise (ML)', icon: Beaker, color: 'text-rose-500 bg-rose-50 dark:bg-rose-900/30' },
  ],
};

const GENERAL_ACTIONS = [
  { id: 'summarize', label: 'Summarize', icon: ListFilter, color: 'text-emerald-500 bg-emerald-50 dark:bg-emerald-900/30' },
  { id: 'quiz', label: 'Quiz Me', icon: HelpCircle, color: 'text-amber-500 bg-amber-50 dark:bg-amber-900/30' },
  { id: 'tag', label: 'Gen Tags', icon: Hash, color: 'text-blue-500 bg-blue-50 dark:bg-blue-900/30' },
  { id: 'read_aloud', label: 'Read Aloud', icon: Volume2, color: 'text-purple-500 bg-purple-50 dark:bg-purple-900/30' },
  { id: 'translate_hi', label: '🇮🇳 Hindi', icon: Languages, color: 'text-pink-500 bg-pink-50 dark:bg-pink-900/30' },
  { id: 'translate_te', label: '🇮🇳 Telugu', icon: Languages, color: 'text-orange-500 bg-orange-50 dark:bg-orange-900/30' },
  { id: 'parse_document', label: 'Read Layout', icon: FileText, color: 'text-slate-500 bg-slate-100 dark:bg-slate-800' },
];

const PREMIUM_ACTIONS = [
  { id: 'flowchart', label: 'Gemini Flowchart', icon: Sparkles, color: 'text-emerald-600', bg: 'from-emerald-50 to-teal-50 dark:from-emerald-900/30 dark:to-teal-900/30 border-emerald-100 dark:border-emerald-800/30' },
  { id: 'improve', label: 'AI Magic Improve', icon: Wand2, color: 'text-indigo-600 dark:text-indigo-300', bg: 'from-indigo-50 to-purple-50 dark:from-indigo-900/30 dark:to-purple-900/30 border-indigo-100 dark:border-indigo-800/30' },
  { id: 'fast_local_text', label: 'Quick Answer', icon: Zap, color: 'text-amber-600 dark:text-amber-400', bg: 'from-amber-50 to-orange-50 dark:from-amber-900/30 dark:to-orange-900/30 border-amber-100 dark:border-amber-800/30' },
];

// Individual Action Button
const ActionBtn = ({ action, onAction, compact = false }: { 
  action: { id: string; label: string; icon: any; color: string }; 
  onAction: (id: string) => void;
  compact?: boolean;
}) => {
  const Icon = action.icon;
  return (
    <button
      onClick={() => onAction(action.id)}
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 rounded-xl transition-all active:scale-95",
        "border border-transparent hover:border-slate-200 dark:hover:border-slate-700",
        compact ? "p-2 min-h-[56px] min-w-[60px]" : "p-3 min-h-[64px] min-w-[72px]",
        "hover:shadow-sm"
      )}
    >
      <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center", action.color.split(' ').slice(1).join(' '))}>
        <Icon className={cn("w-4 h-4", action.color.split(' ')[0])} />
      </div>
      <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 text-center leading-tight max-w-[70px]">
        {action.label}
      </span>
    </button>
  );
};

export const LassoMenu: React.FC<LassoMenuProps> = ({ noteId, onAction }) => {
  const { showHUD, hudPosition, stream, setShowHUD } = useNote();
  const menuRef = useRef<HTMLDivElement>(null);

  // Smart repositioning: keep menu within screen bounds
  const getClampedPosition = () => {
    const menuW = 340;
    const menuH = 420;
    const padding = 12;
    
    let x = hudPosition.x;
    let y = hudPosition.y;
    
    // Clamp X
    x = Math.min(x, window.innerWidth - menuW - padding);
    x = Math.max(x, padding);
    
    // Clamp Y — if near bottom, flip upward
    if (y + menuH > window.innerHeight - padding) {
      y = y - menuH - 20;
    }
    y = Math.max(y, padding);
    
    return { x, y };
  };

  const pos = getClampedPosition();
  const streamActions = STREAM_ACTIONS[stream] || STREAM_ACTIONS['General / Mix'] || [];

  return (
    <AnimatePresence>
      {showHUD && (
        <motion.div
          ref={menuRef}
          initial={{ opacity: 0, scale: 0.88, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.88, y: 12 }}
          transition={{ type: 'spring', stiffness: 380, damping: 28 }}
          className="absolute z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl rounded-2xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden"
          style={{ 
            left: pos.x, 
            top: pos.y, 
            width: 340,
            boxShadow: '0 25px 60px -10px rgba(0,0,0,0.2), 0 0 0 1px rgba(99,102,241,0.08)'
          }}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-gradient-to-r from-indigo-500/5 to-purple-500/5 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.6)] animate-pulse" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">Nexus AI</span>
              <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-300 rounded-md">PRO</span>
            </div>
            <button 
              onClick={() => setShowHUD(false)}
              className="w-6 h-6 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-3 space-y-3 max-h-[70dvh] overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
            {/* Stream-specific actions */}
            {streamActions.length > 0 && (
              <div>
                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest px-1 mb-2">{stream} Tools</p>
                <div className="grid grid-cols-3 gap-1">
                  {streamActions.map(action => (
                    <ActionBtn key={action.id} action={action} onAction={onAction} />
                  ))}
                </div>
              </div>
            )}

            {/* General actions grid */}
            <div>
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest px-1 mb-2">General</p>
              <div className="grid grid-cols-3 gap-1">
                {GENERAL_ACTIONS.map(action => (
                  <ActionBtn key={action.id} action={action} onAction={onAction} />
                ))}
              </div>
            </div>

            {/* Premium actions */}
            <div className="space-y-1.5">
              <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest px-1">✨ Premium</p>
              {PREMIUM_ACTIONS.map(action => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    onClick={() => onAction(action.id)}
                    className={cn(
                      "w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition-all active:scale-[0.98] hover:shadow-md bg-gradient-to-r border",
                      action.bg
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className={cn("w-4 h-4", action.color)} />
                      <span className={action.color}>{action.label}</span>
                    </div>
                    <Sparkles className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600" />
                  </button>
                );
              })}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
