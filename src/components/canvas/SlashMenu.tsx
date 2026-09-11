import React from 'react';
import { Type, Heading1, Heading2, Heading3, CheckSquare, Code, Quote, Sigma, BookMarked, Table2 } from 'lucide-react';
import { BlockType } from '../../types';

interface SlashMenuProps {
  x: number;
  y: number;
  onSelect: (type: BlockType) => void;
  onClose: () => void;
}

export const SlashMenu: React.FC<SlashMenuProps> = ({ x, y, onSelect, onClose }) => {
  const options: { type: BlockType; label: string; icon: React.ReactNode; desc: string }[] = [
    { type: 'text', label: 'Text', icon: <Type className="w-4 h-4" />, desc: 'Just start writing with plain text.' },
    { type: 'h1', label: 'Heading 1', icon: <Heading1 className="w-4 h-4" />, desc: 'Big section heading.' },
    { type: 'h2', label: 'Heading 2', icon: <Heading2 className="w-4 h-4" />, desc: 'Medium section heading.' },
    { type: 'h3', label: 'Heading 3', icon: <Heading3 className="w-4 h-4" />, desc: 'Small section heading.' },
    { type: 'todo', label: 'To-do List', icon: <CheckSquare className="w-4 h-4" />, desc: 'Track tasks with a to-do list.' },
    { type: 'code', label: 'Code', icon: <Code className="w-4 h-4" />, desc: 'Capture a code snippet.' },
    { type: 'quote', label: 'Quote', icon: <Quote className="w-4 h-4" />, desc: 'Capture a quote.' },
    { type: 'formula', label: 'Formula', icon: <Sigma className="w-4 h-4" />, desc: 'A LaTeX formula, rendered large and centered.' },
    { type: 'definition', label: 'Definition', icon: <BookMarked className="w-4 h-4" />, desc: 'Term + definition, highlighted.' },
    { type: 'table', label: 'Table', icon: <Table2 className="w-4 h-4" />, desc: 'A markdown table.' },
  ];

  return (
    <div 
      className="absolute bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 w-72 overflow-hidden z-[100] animate-in fade-in zoom-in-95 duration-200"
      style={{ left: x, top: y + 20 }}
    >
      <div className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wider bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-700">
        Basic Blocks
      </div>
      <div className="max-h-[300px] overflow-y-auto p-1">
        {options.map((option) => (
          <button
            key={option.type}
            onClick={() => {
              onSelect(option.type);
              onClose();
            }}
            className="w-full text-left flex items-start gap-3 p-2 min-h-[44px] hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
          >
            <div className="p-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-600 rounded-md text-slate-600 dark:text-slate-300">
              {option.icon}
            </div>
            <div>
              <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">{option.label}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400">{option.desc}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};
