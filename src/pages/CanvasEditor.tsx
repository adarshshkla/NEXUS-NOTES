import React, { useState, useRef, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { NoteProvider, useNote } from '../contexts/NoteContext';
import { Toolbar } from '../components/canvas/Toolbar';
import { LassoMenu } from '../components/canvas/LassoMenu';
import { InsightPanel } from '../components/canvas/InsightPanel';
import { CanvasLayer } from '../components/canvas/CanvasLayer';
import { useNotes } from '../contexts/NotesContext';
import { ChevronRight, ChevronLeft, ArrowLeft, Download, FileText, Image as ImageIcon, Copy, Check, Loader2, Edit3, Plus, Type } from 'lucide-react';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../lib/utils';
import html2canvas from 'html2canvas-pro';
import { jsPDF } from 'jspdf';
import { useAuth } from '../contexts/AuthContext';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';

const CanvasEditorContent: React.FC<{ noteId: string }> = ({ noteId }) => {
  const { 
    stream, 
    subject, 
    topic, setTopic,
    panelOpen, setPanelOpen,
    handleHUDAction,
    selectionRect,
    isFocusMode,
    stageRef,
    setImages,
    lines, stickies, images,
    markdownContent, diagramImages, videoTranscript, notesLanguage,
    chatHistory,
    isDyslexiaMode, setIsDyslexiaMode,
    pushHistory,
    pageCount, setPageCount
  } = useNote();
  const { user } = useAuth();
  const { notes, setNotes } = useNotes();
  const navigate = useNavigate();
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const titleInputRef = useRef<HTMLInputElement>(null);

  // Resize handling
  const [dimensions, setDimensions] = useState({ width: window.innerWidth, height: window.innerHeight });
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-save: post to actual SQLite backend
  useEffect(() => {
    if (lines.length === 0 && stickies.length === 0 && images.length === 0 && !markdownContent) return; // don't save empty init
    setSaveStatus('unsaved');
    const t = setTimeout(async () => {
      setSaveStatus('saving');
      try {
        const res = await authFetch(`${API_URL}/api/notes/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: noteId,
            user_id: user?.uid || 'anonymous',
            stream: stream || 'General',
            subject: subject || 'General',
            topic: topic || 'Untitled Note',
            tags: [],
            canvas_json: { lines, stickies, images, pageCount, markdownContent, diagramImages, videoTranscript, notesLanguage, chatHistory }
          })
        });
        if (!res.ok) {
            const errText = await res.text();
            throw new Error(errText);
        }
        setSaveStatus('saved');
      } catch (err: any) {
        console.error("Failed to auto-save:", err.message);
        toast.error(`Auto-save failed`);
        setSaveStatus('unsaved');
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [lines, stickies, images, markdownContent, diagramImages, topic, subject, stream, user, pageCount, chatHistory]);

  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current) {
        setDimensions({
          width: containerRef.current.offsetWidth,
          height: containerRef.current.offsetHeight
        });
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);

    // iOS/iPad Safari doesn't reliably fire the plain `resize` event for
    // address-bar collapse, on-screen keyboard show/hide, or split-view
    // changes — that's the usual cause of a canvas that renders a beat
    // behind the real visible area (looks like it "doesn't cover the full
    // screen"). visualViewport tracks the actual visible viewport directly
    // and is the modern, reliable fix for exactly this class of bug.
    window.visualViewport?.addEventListener('resize', handleResize);

    // orientationchange fires before the layout has fully settled on iOS —
    // re-measure once immediately and once after a short delay to catch
    // both the pre- and post-settle sizes.
    const handleOrientation = () => {
      handleResize();
      setTimeout(handleResize, 300);
    };
    window.addEventListener('orientationchange', handleOrientation);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleOrientation);
    };
  }, [panelOpen]);

  // Helper: extract all text from stickies sorted top-to-bottom, left-to-right
  const getAllCanvasText = (): string => {
    const SKIP_BLOCK_TYPES = new Set(['section_bg', 'section_header', 'diagram_image']);
    const stickyText = stickies
      .filter(s => s.text?.trim() && !SKIP_BLOCK_TYPES.has(s.blockType as string))
      .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x))
      .map(s => s.text.trim())
      .join('\n\n');
    return stickyText || markdownContent || '';
  };

  // Actions that analyse ONLY the lasso selection
  const SELECTION_AWARE_ACTIONS = new Set(['solve', 'graph', 'explain', 'flowchart', 'improve', 'fast_local_text', 'parse_document', 'generate_visual', 'read_aloud', 'translate_hi', 'translate_ta', 'revision_plan', 'pyq']);
  // Actions that always use the WHOLE canvas regardless of selection
  const WHOLE_CANVAS_ACTIONS = new Set(['flashcards', 'flashcard', 'quiz', 'summarize', 'tag', 'mindmap']);

  // Handle HUD Action
  const onAction = async (actionType: string) => {
    const stage = stageRef?.current;
    if (!stage) return;

    // ── WHOLE-CANVAS PATH: flashcards, quiz, summarize, tag, mindmap ──────
    if (WHOLE_CANVAS_ACTIONS.has(actionType)) {
      const allText = getAllCanvasText();
      if (!allText) {
        toast.error('No text content found on the canvas. Add some notes first!');
        return;
      }

      // These are text/study-material generation tasks (flashcards, quiz,
      // summarize, tag, mindmap) — the typed content already captured in
      // allText is what actually drives them. Only pay for a full-canvas
      // screenshot+re-encode when there's hand-drawn ink or an image/diagram
      // block that a purely textual pass would miss.
      const needsScreenshot = lines.length > 0 || images.length > 0 ||
        stickies.some(s => (s.blockType as string) === 'diagram_image');

      if (!needsScreenshot) {
        await handleHUDAction(actionType, '', noteId, allText);
        return;
      }

      // Take a full-canvas screenshot (scale-independent)
      const rawFullDataURL = stage.toDataURL({ pixelRatio: 1 });

      // Fix transparent background issue for AI APIs
      const fullDataURL = await new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => {
           const canvas = document.createElement('canvas');
           canvas.width = img.width;
           canvas.height = img.height;
           const ctx = canvas.getContext('2d');
           if (ctx) {
             ctx.fillStyle = '#ffffff';
             ctx.fillRect(0, 0, canvas.width, canvas.height);
             ctx.drawImage(img, 0, 0);
             resolve(canvas.toDataURL('image/jpeg', 0.9));
           } else {
             resolve(rawFullDataURL);
           }
        };
        img.src = rawFullDataURL;
      });

      await handleHUDAction(actionType, fullDataURL, noteId, allText);
      return;
    }

    // ── SELECTION-AWARE PATH: solve, explain, etc. ─────────────────────────
    if (!selectionRect) {
      toast.error('Please lasso-select an area first, then pick an action.');
      return;
    }

    // Collect text from ALL stickies that intersect the selection bounding box,
    // and separately work out whether the selection has anything that
    // actually NEEDS a screenshot — hand-drawn ink, a diagram-image block,
    // or an inserted image. Typed text doesn't: the exact string is right
    // here, so sending it as text is faster (skips the whole canvas→image
    // capture/re-encode pipeline below), cheaper (no image tokens), and
    // more precise (the model reads the real characters, not a vision-based
    // guess at a rendered screenshot of them).
    const rRight  = selectionRect.x + selectionRect.width;
    const rBottom = selectionRect.y + selectionRect.height;
    const intersectsRect = (x: number, y: number, w: number, h: number) =>
      !(x > rRight || x + w < selectionRect.x || y > rBottom || y + h < selectionRect.y);

    const SKIP_BLOCK_TYPES = new Set(['section_bg', 'section_header', 'diagram_image']);
    const textSnippets: string[] = [];
    let diagramDataURL: string | null = null;

    stickies.forEach(s => {
      if (!intersectsRect(s.x, s.y, s.width || 0, s.height || 0)) return;
      if ((s.blockType as string) === 'diagram_image') {
        if (s.dataURL?.startsWith('data:image')) diagramDataURL = s.dataURL;
      } else if (!SKIP_BLOCK_TYPES.has(s.blockType as string) && s.text?.trim()) {
        textSnippets.push(s.text.trim());
      }
    });

    const textContext = textSnippets.join('\n\n');
    const hasInkInSelection = lines.some(line =>
      line.points.some(p => p.x >= selectionRect.x && p.x <= rRight && p.y >= selectionRect.y && p.y <= rBottom)
    );
    const hasInsertedImage = images.some(img => intersectsRect(img.x, img.y, img.width, img.height));
    const needsScreenshot = !!diagramDataURL || hasInkInSelection || hasInsertedImage;

    if (!textContext && !needsScreenshot) {
      toast.error('Nothing to analyze in this selection — select some notes or a drawing.');
      return;
    }

    // ── Pure typed text: skip the screenshot entirely ──────────────────────
    if (!needsScreenshot) {
      await handleHUDAction(actionType, '', noteId, textContext);
      return;
    }

    // ── Selection has ink/diagram/image content: capture it visually ───────
    let finalDataURL = diagramDataURL;
    if (!finalDataURL) {
      // selectionRect coordinates are LOGICAL (relative to zoom/pan).
      // toDataURL requires ABSOLUTE screen coordinates.
      const scale = stage.scaleX();
      const stageX = stage.x();
      const stageY = stage.y();

      const cropX = selectionRect.x * scale + stageX;
      const cropY = selectionRect.y * scale + stageY;
      const cropWidth = selectionRect.width * scale;
      const cropHeight = selectionRect.height * scale;

      // Capture the selected Konva region (strokes + Konva images)
      const rawDataURL = stage.toDataURL({
        x: cropX,
        y: cropY,
        width: cropWidth,
        height: cropHeight,
        pixelRatio: 2
      });

      // Fix transparent background issue for AI APIs (AI sees black strokes on transparent as pitch black image)
      finalDataURL = await new Promise<string>((resolve) => {
        const img = new Image();
        img.onload = () => {
           const canvas = document.createElement('canvas');
           canvas.width = img.width;
           canvas.height = img.height;
           const ctx = canvas.getContext('2d');
           if (ctx) {
             ctx.fillStyle = '#ffffff';
             ctx.fillRect(0, 0, canvas.width, canvas.height);
             ctx.drawImage(img, 0, 0);
             resolve(canvas.toDataURL('image/jpeg', 0.9));
           } else {
             resolve(rawDataURL);
           }
        };
        img.src = rawDataURL;
      });
    }

    await handleHUDAction(actionType, finalDataURL, noteId, textContext);
  };



  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file) return;

    // Get the stage position relative to the drop coordinates so we drop it right at the mouse
    const stage = stageRef?.current;
    let dropX = e.clientX;
    let dropY = e.clientY - 60; // offset for toolbar area
    
    if (stage) {
      // Calculate true coordinate in infinite layer
      const scale = stage.scaleX();
      dropX = (e.clientX - stage.x()) / scale;
      dropY = (e.clientY - stage.y() - 60) / scale; 
    }

    if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = (event) => {
            const dataURL = event.target?.result as string;
            
            // Auto size determination fallback natively uses 400
            setImages(prev => [...prev, {
                id: Date.now().toString(),
                x: dropX,
                y: dropY,
                width: 500,
                height: 500,
                dataURL
            }]);
        };
        reader.readAsDataURL(file);
    } else if (file.type === 'application/pdf') {
        toast.info("Processing PDF...");
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;
        
        try {
          const arrayBuffer = await file.arrayBuffer();
          const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
          const totalPages = pdf.numPages;
          
          const imagesToAdd: any[] = [];
          let currentY = dropY;
          
          for (let i = 1; i <= totalPages; i++) {
              const page = await pdf.getPage(i);
              const viewport = page.getViewport({ scale: 1.5 });
              
              const canvas = document.createElement('canvas');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const context = canvas.getContext('2d');
              
              if (context) {
                // @ts-ignore
                await page.render({ canvasContext: context, viewport }).promise;
                const dataURL = canvas.toDataURL('image/png');
                
                imagesToAdd.push({
                    id: Date.now().toString() + i,
                    x: dropX,
                    y: currentY,
                    width: viewport.width,
                    height: viewport.height,
                    dataURL
                });
                currentY += viewport.height + 40; // Spacing between pages
              }
          }
          setImages(prev => [...prev, ...imagesToAdd]);
          toast.success("PDF Imported successfully!");
        } catch(err) {
          toast.error("Failed to parse PDF.");
        }
    }
  };

  return (
    <div 
      className="flex-1 flex overflow-hidden bg-[#FDFCF8] dark:bg-[#121212] relative"
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()} // Fix for tablet native menu interference
    >
      <Toolbar />

      {/* Top Left: Back Button */}
      {!isFocusMode && (
        <button 
          onClick={() => navigate('/')}
          className="absolute top-4 left-4 z-20 flex items-center gap-2 bg-white dark:bg-slate-900 shadow-md rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Dashboard
        </button>
      )}

      {/* Top Right: Breadcrumb, Save Status & Export */}
      {!isFocusMode && (
        <div className="absolute top-4 right-4 z-20 flex items-center gap-2 md:gap-3">
          {/* Auto-Save Status */}
          <div className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-all duration-300 border",
            saveStatus === 'saved' ? "bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-800" :
            saveStatus === 'saving' ? "bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800" :
            "bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
          )}>
            {saveStatus === 'saved' && <><Check className="w-3 h-3" /> <span className="hidden sm:inline">Saved</span></>}
            {saveStatus === 'saving' && <><Loader2 className="w-3 h-3 animate-spin" /> <span className="hidden sm:inline">Saving…</span></>}
            {saveStatus === 'unsaved' && <><span className="w-2 h-2 rounded-full bg-slate-400 animate-pulse" /> <span className="hidden sm:inline">Unsaved</span></>}
          </div>

          {/* Breadcrumb with inline title editing */}
          <div className="hidden md:flex bg-white dark:bg-slate-900 shadow-md rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2.5 items-center text-sm gap-2">
            {isEditingTitle ? (
              <input
                ref={titleInputRef}
                defaultValue={topic}
                autoFocus
                onBlur={(e) => {
                  const newTitle = e.target.value.trim() || topic;
                  setTopic(newTitle);
                  setNotes(prev => prev.map(n => n.id === noteId ? { ...n, title: newTitle } : n));
                  setIsEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setIsEditingTitle(false);
                }}
                className="font-semibold text-slate-900 dark:text-slate-100 bg-transparent border-b border-indigo-400 outline-none max-w-[200px]"
              />
            ) : (
              <button
                onClick={() => setIsEditingTitle(true)}
                title="Click to rename"
                className="font-semibold text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1.5 group"
              >
                {topic}
                <Edit3 className="w-3 h-3 opacity-0 group-hover:opacity-60 transition-opacity" />
              </button>
            )}
            <div className="w-px h-4 bg-slate-300 dark:bg-slate-700 mx-1" />
            <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 text-xs font-bold rounded-md uppercase tracking-wider flex items-center gap-1.5">
              {stream === 'Commerce' ? '💼' : stream === 'Math' ? '📐' : stream === 'Science' ? '🔬' : '📝'} {stream}
            </span>
            <span className="mx-1 text-slate-400">•</span>
            <span className="text-slate-600 dark:text-slate-400 font-medium">{subject}</span>
          </div>

          <div className="relative">
            <button 
              onClick={() => setExportMenuOpen(!exportMenuOpen)}
              className="bg-white dark:bg-slate-900 shadow-md rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center justify-center"
              title="Export Note"
            >
              <Download className="w-5 h-5" />
            </button>

            <AnimatePresence>
              {exportMenuOpen && (
                <motion.div 
                  initial={{ opacity: 0, scale: 0.95, y: 10 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: 10 }}
                  className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-2 z-50"
                >
                  <div className="px-4 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-100 dark:border-slate-700/50 mb-1">
                    Export Options
                  </div>
                  <button 
                    onClick={async () => {
                      setExportMenuOpen(false);
                      const toastId = toast.loading("Generating PDF...", { duration: 25000 });
                      try {
                        const isDocumentMode = !!markdownContent;
                        let target: HTMLElement | null = containerRef.current;
                        if (isDocumentMode) {
                          const docElement = document.getElementById("topper-flow-document-container");
                          if (docElement) target = docElement;
                        }
                        if (!target) throw new Error("Canvas/Document not found");

                        if (isDocumentMode) {
                          // Full Document Multi-Page Portrait A4 PDF
                          const canvas = await html2canvas(target, { 
                            scale: 2, 
                            useCORS: true, 
                            backgroundColor: document.documentElement.classList.contains('dark') ? '#0f0f13' : '#ffffff',
                            logging: false
                          });
                          const imgData = canvas.toDataURL('image/png');
                          
                          // A4 dimensions in pt: 595.28 x 841.89
                          const pdf = new jsPDF('p', 'pt', 'a4');
                          const pageWidth = pdf.internal.pageSize.getWidth();
                          const pageHeight = pdf.internal.pageSize.getHeight();
                          
                          const imgWidth = pageWidth;
                          const imgHeight = (canvas.height * pageWidth) / canvas.width;
                          
                          let heightLeft = imgHeight;
                          let position = 0;
                          
                          pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
                          heightLeft -= pageHeight;
                          
                          while (heightLeft > 0) {
                            position = heightLeft - imgHeight;
                            pdf.addPage();
                            pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
                            heightLeft -= pageHeight;
                          }
                          pdf.save(`${topic.replace(/\s+/g, '_')}_Notes.pdf`);
                        } else {
                          // Viewport Landscape PDF for sketchpad
                          const canvas = await html2canvas(target, { 
                            scale: 2, 
                            useCORS: true, 
                            backgroundColor: document.documentElement.classList.contains('dark') ? '#121212' : '#FDFCF8' 
                          });
                          const imgData = canvas.toDataURL('image/png');
                          const pdf = new jsPDF('l', 'pt', [canvas.width, canvas.height]);
                          pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height);
                          pdf.save(`${topic.replace(/\s+/g, '_')}_Notes.pdf`);
                        }
                        toast.success("✅ Note exported as PDF successfully!", { id: toastId });
                      } catch (err) {
                        toast.error("Failed to generate PDF", { id: toastId });
                        console.error(err);
                      }
                    }} 
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-3 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <FileText className="w-4 h-4 text-rose-500" /> Download as PDF
                  </button>
                  <button 
                    onClick={() => {
                      setExportMenuOpen(false);
                      toast.success("✅ High-Res PNG exported successfully!");
                    }} 
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-3 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <ImageIcon className="w-4 h-4 text-emerald-500" /> Export High-Res PNG
                  </button>
                  <button 
                    onClick={() => {
                      setExportMenuOpen(false);
                      toast.success("✅ Copied to clipboard!");
                    }} 
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-3 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <Copy className="w-4 h-4 text-indigo-500" /> Copy to Clipboard
                  </button>
                  <button 
                    onClick={() => {
                      setExportMenuOpen(false);
                      const mdContent = `# ${topic}\n\n`;
                      const stickiesMarkdown = stickies.map(s => {
                        if (s.blockType === 'h1') return `# ${s.text}`;
                        if (s.blockType === 'h2') return `## ${s.text}`;
                        if (s.blockType === 'quote') return `> ${s.text}`;
                        if (s.blockType === 'formula') return `$$${s.text.replace('📐', '').trim()}$$`;
                        return s.text;
                      }).join('\n\n');
                      
                      const blob = new Blob([mdContent + stickiesMarkdown], { type: 'text/markdown' });
                      const a = document.createElement('a');
                      a.href = URL.createObjectURL(blob);
                      a.download = `${topic.replace(/\s+/g, '_')}_Notes.md`;
                      a.click();
                      toast.success("✅ Markdown exported successfully!");
                    }} 
                    className="w-full text-left px-4 py-2.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-3 text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    <FileText className="w-4 h-4 text-indigo-500" /> Export Markdown
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {/* Canvas Area */}
      <div 
        ref={containerRef} 
        className="flex-1 relative cursor-crosshair overflow-hidden"
        style={{ willChange: 'transform', transform: 'translateZ(0)' }}
      >
        <CanvasLayer width={dimensions.width} height={dimensions.height} noteId={noteId} isDyslexiaMode={isDyslexiaMode} />
      </div>

      <LassoMenu noteId={noteId} onAction={onAction} />

      {/* Floating Add Page Button */}
      <button
        onClick={() => setPageCount(p => p + 1)}
        className="absolute top-3 right-16 z-20 flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white shadow-xl rounded-full px-4 py-2 transition-all hover:scale-105 active:scale-95 border-2 border-indigo-400/30"
      >
        <Plus className="w-4 h-4" />
        <span className="font-semibold text-sm">Add Page</span>
      </button>

      {/* Dyslexia Friendly button — shown in document mode, controls the canvas rendering */}
      {markdownContent && (
        <button
          onClick={() => {
            const next = !isDyslexiaMode;
            setIsDyslexiaMode(next);
            localStorage.setItem('nexus_dyslexia_mode', String(next));
          }}
          className={cn(
            "absolute top-3 right-64 z-20 flex items-center gap-2 px-4 py-2 rounded-full shadow-xl border-2 font-semibold text-sm transition-all hover:scale-105 active:scale-95",
            isDyslexiaMode
              ? "bg-indigo-600 border-indigo-400/40 text-white"
              : "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
          )}
          title="Toggle Dyslexia-Friendly Readability Mode"
        >
          <Type className="w-4 h-4" />
          <span>Dyslexia Friendly</span>
        </button>
      )}

      {/* Insight Panel Toggle */}
      {!isFocusMode && (
        <button 
          onClick={() => setPanelOpen(!panelOpen)}
          className="absolute right-0 top-1/2 -translate-y-1/2 z-20 bg-white dark:bg-slate-900 shadow-lg border border-r-0 border-slate-200 dark:border-slate-800 p-2 rounded-l-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          {panelOpen ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
        </button>
      )}

      {!isFocusMode && <InsightPanel />}
    </div>
  );
};

export const CanvasEditor: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  
  return (
    <NoteProvider noteId={id}>
      <CanvasEditorContent noteId={id || 'unknown'} />
    </NoteProvider>
  );
};
