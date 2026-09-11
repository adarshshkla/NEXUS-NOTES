import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { cn } from '../../lib/utils';

interface Props {
  markdownContent: string;
  diagramImages: Record<string, string>;
  isDyslexiaMode?: boolean;
}

export const TopperFlowDocument: React.FC<Props> = React.memo(({ markdownContent, diagramImages, isDyslexiaMode = false }) => {
  return (
    <div id="topper-flow-document-container" className="w-full max-w-4xl mx-auto px-8 py-16 relative bg-white dark:bg-slate-900 transition-colors duration-500">
      <div className={cn(
        "prose prose-indigo prose-lg dark:prose-invert max-w-none transition-all duration-300",
        isDyslexiaMode && "dyslexia-mode"
      )}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
          components={{
            img: ({ src, alt, ...props }) => {
              // Extract the diagram index even if the LLM adds text like "frame_1.jpg"
              let imgSrc = src;
              if (src) {
                const match = src.match(/\d+/);
                if (match && diagramImages) {
                  const idx = match[0];
                  if (diagramImages[idx]) {
                    imgSrc = diagramImages[idx];
                  }
                }
              }
              
              // Only render if we resolved to a real, displayable source —
              // either an inline data URI (base64, no object storage
              // configured) or a real hosted URL (object storage is
              // configured — see backend/services/object_storage.py).
              // Otherwise it's an unresolved reference and would just be a
              // broken image.
              const isDisplayable = !!imgSrc && (
                imgSrc.startsWith('data:') || imgSrc.startsWith('http://') || imgSrc.startsWith('https://')
              );
              if (!isDisplayable) {
                return null;
              }

              return (
                <div className="my-8 bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 flex justify-center">
                  <img
                    src={imgSrc}
                    alt={alt || "Lecture Diagram"}
                    className="max-h-[500px] object-contain rounded-lg"
                    {...props}
                  />
                </div>
              );
            },
            h1: ({ children }) => <h1 className="text-4xl font-extrabold text-slate-900 dark:text-white mb-8 border-b border-slate-200 dark:border-slate-800 pb-4">{children}</h1>,
            h2: ({ children }) => <h2 className="text-2xl font-bold text-indigo-600 dark:text-indigo-400 mt-12 mb-6 flex items-center gap-2"><span className="w-2 h-8 bg-indigo-500 rounded-full inline-block"></span>{children}</h2>,
            h3: ({ children }) => <h3 className="text-xl font-semibold text-slate-800 dark:text-slate-200 mt-8 mb-4">{children}</h3>,
            blockquote: ({ children }) => (
              <blockquote className="border-l-4 border-amber-400 bg-amber-50 dark:bg-amber-900/20 text-amber-900 dark:text-amber-200 py-3 px-5 rounded-r-xl italic my-6 font-medium shadow-sm">
                {children}
              </blockquote>
            ),
            ul: ({ children }) => <ul className="space-y-2 my-6 list-disc list-inside marker:text-indigo-400">{children}</ul>,
            li: ({ children }) => <li className="pl-2 leading-relaxed">{children}</li>,
          }}
        >
          {markdownContent}
        </ReactMarkdown>
      </div>
    </div>
  );
}, (prevProps, nextProps) => {
  return prevProps.markdownContent === nextProps.markdownContent && 
         JSON.stringify(prevProps.diagramImages) === JSON.stringify(nextProps.diagramImages) &&
         prevProps.isDyslexiaMode === nextProps.isDyslexiaMode;
});
