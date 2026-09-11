import React from 'react';
import { useNote } from '../../contexts/NoteContext';
import { Plus } from 'lucide-react';

export const BackgroundTemplates: React.FC<{ stagePos?: { x: number, y: number }, scale?: number }> = ({ stagePos = { x: 0, y: 0 }, scale = 1 }) => {
  const { stream, subject, pageCount, setPageCount, backgroundType } = useNote();

  const A4_WIDTH = 800;
  const A4_HEIGHT = 1131;
  const PAGE_GAP = 40;

  const containerStyle: React.CSSProperties = {
    pointerEvents: 'none',
    paddingBottom: `${100 * scale}px`,
    transformOrigin: '0 0',
    transform: `translate(${stagePos.x}px, ${stagePos.y}px)`,
    position: 'absolute',
    left: 0,
    top: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: `${PAGE_GAP * scale}px`
  };

  const pageStyle: React.CSSProperties = {
    width: `${A4_WIDTH * scale}px`,
    height: `${A4_HEIGHT * scale}px`,
    backgroundColor: '#ffffff',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 10px 40px -5px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0,0,0,0.02)',
    position: 'relative',
    overflow: 'hidden',
    flexShrink: 0,
    borderRadius: `${8 * scale}px`, // Softened corners
  };

  const bgStyle = {
    backgroundPosition: `0 0`,
    backgroundSize: `${20 * scale}px ${20 * scale}px`,
    width: '100%',
    height: '100%',
    position: 'absolute' as const,
    top: 0,
    left: 0
  };

  const renderContent = () => {
    const isDark = document.documentElement.classList.contains('dark');
    const color = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(79, 70, 229, 0.15)';
    const gridColor = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(79, 70, 229, 0.08)';

    // Explicit Background Overrides
    if (backgroundType === 'grid') {
      return (
        <div style={{ backgroundImage: `linear-gradient(${gridColor} 1px, transparent 1px), linear-gradient(90deg, ${gridColor} 1px, transparent 1px)`, ...bgStyle, backgroundSize: `${30 * scale}px ${30 * scale}px` }} />
      );
    }
    if (backgroundType === 'dotted') {
      return (
        <div style={{ backgroundImage: `radial-gradient(${color} 1px, transparent 1px)`, ...bgStyle, backgroundSize: `${30 * scale}px ${30 * scale}px` }} />
      );
    }
    if (backgroundType === 'lined') {
      return (
        <div style={{ backgroundImage: `linear-gradient(${color} 1px, transparent 1px)`, ...bgStyle, backgroundSize: `100% ${28 * scale}px` }}>
          <div className="absolute top-0 bottom-0 w-0.5 bg-red-400/20" style={{ left: `${80 * scale}px` }}></div>
        </div>
      );
    }

    // Default Stream-based Backgrounds
    if (stream === 'Math' || (stream === 'Science' && subject === 'Physics')) {
      return (
        <div 
             style={{ 
               backgroundImage: `linear-gradient(${color} 1px, transparent 1px), linear-gradient(90deg, ${color} 1px, transparent 1px)`, 
               ...bgStyle,
               backgroundSize: `${30 * scale}px ${30 * scale}px`,
             }}>
          <div className="absolute top-0 bottom-0 w-0.5 bg-red-400 opacity-20" style={{ left: `${80 * scale}px` }}></div>
        </div>
      );
    } else if (stream === 'Science' && subject === 'Chemistry') {
       return (
        <div style={{ 
                backgroundImage: 'url("data:image/svg+xml,%3Csvg width=\'60\' height=\'103.92304845413264\' viewBox=\'0 0 60 103.92304845413264\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cpath d=\'M30 103.92304845413264L0 86.60254037844386V51.96152422706632L30 34.64101615137754L60 51.96152422706632V86.60254037844386L30 103.92304845413264ZM30 69.28203230275508L15 60.6217782649107V43.30127018922193L30 34.64101615137754L45 43.30127018922193V60.6217782649107L30 69.28203230275508Z\' fill=\'%23000000\' fill-opacity=\'0.05\' fill-rule=\'evenodd\'/%3E%3C/svg%3E")',
                backgroundSize: `${60 * scale}px`,
                backgroundPosition: `0 0`,
                width: '100%',
                height: '100%',
                position: 'absolute',
                top: 0,
                left: 0
              }}>
        </div>
      );
    } else if (stream === 'Commerce') {
      return (
        <div className="flex" style={{ transform: `scale(${scale})`, transformOrigin: '0 0', width: `${A4_WIDTH}px`, height: `${A4_HEIGHT}px`, opacity: 0.2 }}>
          <div className="w-[15%] border-r-2 border-slate-400 h-full"></div>
          <div className="w-[42.5%] border-r border-slate-300 h-full"></div>
          <div className="w-[42.5%] h-full"></div>
          <div className="absolute top-16 left-0 right-0 h-0.5 bg-slate-400 w-full"></div>
        </div>
      );
    }
    
    // Default Lined Paper for "Science/Biology" or others
    return (
      <div 
           style={{ 
             backgroundImage: `linear-gradient(${color} 1px, transparent 1px)`, 
             ...bgStyle,
             backgroundSize: `100% ${28 * scale}px`,
           }}>
        <div className="absolute top-0 bottom-0 w-0.5 bg-red-400 opacity-20" style={{ left: `${80 * scale}px` }}></div>
      </div>
    );
  };

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden bg-[#f1f5f9] dark:bg-[#020617] transition-colors duration-500">
      <div style={containerStyle} className="pointer-events-none">
        {Array.from({ length: pageCount }).map((_, index) => (
          <div key={index} style={pageStyle} className="relative">
            {renderContent()}
            <div className="absolute bottom-2 right-4 text-xs font-medium text-slate-400 opacity-50">
              Page {index + 1}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
