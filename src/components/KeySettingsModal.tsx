import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { KeyRound, X, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';

export const KeySettingsModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const [keys, setKeys] = useState<string[]>([]);
  const [newKey, setNewKey] = useState('');

  useEffect(() => {
    const saved = localStorage.getItem('nexus_gemini_keys');
    if (saved) {
      try { setKeys(JSON.parse(saved)); } catch (e) {}
    }
  }, [isOpen]);

  const saveKeys = (newKeys: string[]) => {
    setKeys(newKeys);
    localStorage.setItem('nexus_gemini_keys', JSON.stringify(newKeys));
  };

  const handleAdd = () => {
    const cleaned = newKey.trim();
    if (!cleaned) return;
    if (keys.includes(cleaned)) {
      toast.error("Key already added");
      return;
    }
    saveKeys([...keys, cleaned]);
    setNewKey('');
    toast.success("API Key added for Rotation");
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm" onClick={onClose} />
          <motion.div initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }} className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md z-[101] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-500 flex items-center justify-center shadow-lg shadow-indigo-500/20">
                  <KeyRound className="w-5 h-5 text-white" />
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">API Key Rotation</h2>
              </div>
              <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 font-medium leading-relaxed">
              Add multiple API keys. Nexus AI will automatically cycle through them to distribute load and optimize credit usage! ✨
            </p>

            <div className="flex items-center gap-2 mb-6">
              <input 
                type="password" 
                value={newKey} 
                onChange={e => setNewKey(e.target.value)} 
                onKeyDown={e => e.key === 'Enter' && handleAdd()} 
                placeholder="Paste API Key here..." 
                className="flex-1 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all text-slate-900 dark:text-white" 
              />
              <button onClick={handleAdd} className="bg-indigo-600 hover:bg-indigo-700 text-white p-2.5 rounded-xl transition-colors shrink-0">
                <Plus className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-[200px] overflow-y-auto pr-1">
              {keys.length === 0 ? (
                <div className="text-center py-6 text-slate-400 text-sm italic">No keys added. Backend default will be used.</div>
              ) : keys.map((key, i) => (
                <div key={i} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-700/50 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors group">
                  <div className="flex items-center gap-3 overflow-hidden">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span className="text-sm font-mono text-slate-600 dark:text-slate-300 truncate">
                      {key.substring(0, 8)}...{key.substring(key.length - 4)}
                    </span>
                  </div>
                  <button onClick={() => saveKeys(keys.filter((_, idx) => idx !== i))} className="p-1.5 text-slate-400 opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-all" title="Remove Key">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            
            <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button onClick={onClose} className="px-5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors">Done</button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
