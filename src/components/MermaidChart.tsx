import React, { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { Loader2 } from 'lucide-react';

// Initialize mermaid
mermaid.initialize({
  startOnLoad: false,
  theme: 'default',
  // 'strict' (mermaid's own default): HTML in labels is encoded and click
  // handlers are disabled. This renders AI-generated diagrams, and AI output
  // can be steered by untrusted input (e.g. text inside a PDF imported from
  // any URL) — under 'loose', a prompt-injected diagram with an HTML label or
  // a `click ... "javascript:..."` handler would execute in this origin,
  // where the Firebase auth session lives, since the SVG goes straight into
  // dangerouslySetInnerHTML below.
  securityLevel: 'strict',
  fontFamily: 'var(--font-sans)',
  themeVariables: {
    primaryColor: '#eef2ff',
    primaryTextColor: '#312e81',
    primaryBorderColor: '#818cf8',
    lineColor: '#6366f1',
    secondaryColor: '#fef3c7',
    tertiaryColor: '#fff',
  }
});

export const MermaidChart: React.FC<{ chart: string }> = ({ chart }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let isMounted = true;
    
    // Clean up the markdown fencing if the AI accidentally left it
    const rawChart = chart.replace(/```mermaid\n?/g, '').replace(/```\n?/g, '').trim();
    
    if (rawChart) {
      const id = `mermaid-${Math.random().toString(36).substring(2, 9)}`;
      
      mermaid.render(id, rawChart)
        .then(({ svg }) => {
          if (isMounted) {
            setSvg(svg);
            setError('');
          }
        })
        .catch(err => {
          if (isMounted) {
            console.error("Mermaid parsing failed", err);
            setError(err.message || 'Failed to render flowchart');
          }
        });
    }

    return () => {
      isMounted = false;
    };
  }, [chart]);

  if (error) {
    // Show a silent, subtle warning — don't break the reading flow with a red bomb
    return (
      <details className="my-4 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        <summary className="px-4 py-2 text-xs text-slate-400 dark:text-slate-500 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 select-none">
          ⚠️ Diagram could not render — click to see raw code
        </summary>
        <pre className="p-4 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 overflow-x-auto whitespace-pre-wrap">
          {chart}
        </pre>
      </details>
    );
  }

  if (!svg) {
    return (
      <div className="py-12 flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
      </div>
    );
  }

  return (
    <div 
      className="mermaid-wrapper w-full overflow-x-auto overflow-y-hidden bg-white/50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 p-4"
      ref={containerRef} 
      dangerouslySetInnerHTML={{ __html: svg }} 
      style={{ minHeight: '200px' }}
    />
  );
};
