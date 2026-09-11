import React, { useRef, useState, useEffect, useCallback } from 'react';
import { Stage, Layer, Path, Rect, Line, Image as KonvaImage } from 'react-konva';
import useImage from 'use-image';
import { useNote } from '../../contexts/NoteContext';
import { useNotes } from '../../contexts/NotesContext';
import { useNavigate } from 'react-router-dom';
import { getStroke } from 'perfect-freehand';
import { StrokeData, Point } from '../../types';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { GripVertical } from 'lucide-react';
import { SlashMenu } from './SlashMenu';
import { BlockType } from '../../types';
import { useTabletDetect } from '../../hooks/useTabletDetect';
import { BackgroundTemplates } from './BackgroundTemplates';
import { toast } from 'sonner';
import { RefreshCw, X } from 'lucide-react';
import { TopperFlowDocument } from './TopperFlowDocument';
import { cn } from '../../lib/utils';

// Helper to convert perfect-freehand points to SVG path
function getSvgPathFromStroke(stroke: number[][]) {
  if (!stroke.length) return '';
  const d = stroke.reduce(
    (acc, [x0, y0], i, arr) => {
      const [x1, y1] = arr[(i + 1) % arr.length];
      acc.push(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      return acc;
    },
    ['M', ...stroke[0], 'Q']
  );
  d.push('Z');
  return d.join(' ');
}

// Helper component for asynchronous image loading
const URLImage = ({ imageProps }: { imageProps: any }) => {
  const [img] = useImage(imageProps.dataURL);
  return (
    <KonvaImage
      x={imageProps.x}
      y={imageProps.y}
      width={imageProps.width}
      height={imageProps.height}
      image={img}
      draggable
    />
  );
};

// Eraser cursor — round circle that follows the pointer
const EraserCursor: React.FC<{ eraserWidth: number; scale: number; tool: string }> = ({ eraserWidth, scale, tool }) => {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => setPos({ x: e.clientX, y: e.clientY });
    const leave = () => setPos(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerleave', leave);
    };
  }, []);
  if (!pos) return null;
  // Eraser is decoupled from pen strokeWidth
  const size = eraserWidth * scale;
  return (
    <div
      className="pointer-events-none fixed z-[100] flex items-center justify-center"
      style={{
        left: pos.x,
        top: pos.y,
        width: size,
        height: size,
        transform: 'translate(-50%, -50%)',
      }}
    >
      <div 
        className="w-full h-full rounded-full border-2 border-slate-400/80 shadow-[0_0_10px_rgba(0,0,0,0.1),inset_0_0_5px_rgba(255,255,255,0.5)] flex items-center justify-center bg-white/10 backdrop-blur-[1px]"
      >
        <div className="w-[10%] h-[10%] rounded-full bg-slate-500/30" />
      </div>
      {/* Width Label */}
      <div className="absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-slate-900/80 text-[10px] font-bold text-white whitespace-nowrap shadow-xl border border-white/10">
        {Math.round(eraserWidth)}px
      </div>
    </div>
  );
};


export const CanvasLayer: React.FC<{ width: number; height: number; noteId: string; isDyslexiaMode: boolean }> = ({ width, height, noteId, isDyslexiaMode }) => {
  const { 
    tool, color, strokeWidth, eraserWidth, recentColors, setRecentColors, shapeSnap, setTool,
    lines, setLines, 
    images, setImages,
    stickies, setStickies,
    markdownContent, diagramImages,
    selectionRect, setSelectionRect, 
    lassoPath, setLassoPath,
    setShowHUD, setHudPosition,
    isFocusMode, pageCount, setStageRef,
    pushHistory, penStyle
  } = useNote();
  const { notes } = useNotes();
  const navigate = useNavigate();

  const isDrawingTool = tool === 'pen' || tool === 'highlighter';
  
  const stageRef = useRef<any>(null);
  const { isTablet, hasStylusSupport, isHighRefreshRate } = useTabletDetect();

  // Sticky Dragging State
  const [draggingSticky, setDraggingSticky] = useState<{ id: string, startX: number, startY: number, initialX: number, initialY: number } | null>(null);

  useEffect(() => {
    if (stageRef) {
      setStageRef(stageRef);
    }
  }, [setStageRef]);
  const isDrawing = useRef(false);
  const [currentLine, setCurrentLine] = useState<StrokeData | null>(null);

  // Stylus hover cursor (shows precision dot before pen touches screen)
  const [hoverCursor, setHoverCursor] = useState<{ x: number; y: number } | null>(null);
  const hoverRafId = useRef<number | null>(null);
  
  // Infinite Canvas State
  const [stagePos, setStagePos] = useState({ 
    x: width > 800 ? (width - 800) / 2 : 20, 
    y: 40 
  });
  const [scale, setScale] = useState(1);

  const A4_WIDTH = 800;
  const A4_HEIGHT = 1131;
  const PAGE_GAP = 40;

  const isInsideAnyPage = useCallback((pos: { x: number, y: number }) => {
    if (pos.x < 0 || pos.x > A4_WIDTH) return false;
    for (let i = 0; i < pageCount; i++) {
        const pageTop = i * (A4_HEIGHT + PAGE_GAP);
        const pageBottom = pageTop + A4_HEIGHT;
        if (pos.y >= pageTop && pos.y <= pageBottom) return true;
    }
    return false;
  }, [pageCount]);

  useEffect(() => {
    const handleReset = () => {
      setStagePos({ x: width > 800 ? (width - 800) / 2 : 20, y: 40 });
      setScale(1);
    };
    window.addEventListener('reset-canvas-view', handleReset);
    return () => window.removeEventListener('reset-canvas-view', handleReset);
  }, [width]);

  const handleWheel = (e: any) => {
    e.evt.preventDefault();
    
    const stage = stageRef.current;
    if (!stage) return;

    // Pan (two fingers on trackpad or shift+scroll)
    if (e.evt.ctrlKey || e.evt.metaKey) {
      // Zoom
      const scaleBy = 1.05;
      const oldScale = stage.scaleX();
      const pointer = stage.getPointerPosition();

      const mousePointTo = {
        x: (pointer.x - stage.x()) / oldScale,
        y: (pointer.y - stage.y()) / oldScale,
      };

      const newScale = e.evt.deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy;
      
      // Limit zoom
      if (newScale < 0.1 || newScale > 5) return;

      setScale(newScale);
      setStagePos({
        x: pointer.x - mousePointTo.x * newScale,
        y: pointer.y - mousePointTo.y * newScale,
      });
    } else {
      // Pan
      setStagePos((prev) => ({
        x: prev.x - e.evt.deltaX,
        y: prev.y - e.evt.deltaY,
      }));
    }
  };

  // Two-finger Pan/Zoom State
  const activePointers = useRef<Map<number, {x: number, y: number}>>(new Map());
  const lastCenter = useRef<{x: number, y: number} | null>(null);
  const lastDist = useRef<number | null>(null);

  const getDistance = (p1: any, p2: any) => Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
  const getCenter = (p1: any, p2: any) => ({ x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 });

  const handlePointerDown = (e: any) => {
    const pointerType: string = e.evt.pointerType || 'mouse';
    const stage = e.target.getStage();

    // Hide hover cursor when pen touches down
    if (pointerType === 'pen') {
      setHoverCursor(null);
    }

    const clientX = e.evt.touches && e.evt.touches.length > 0 ? e.evt.touches[0].clientX : e.evt.clientX;
    const clientY = e.evt.touches && e.evt.touches.length > 0 ? e.evt.touches[0].clientY : e.evt.clientY;

    // Track pointer
    activePointers.current.set(e.pointerId, { x: clientX, y: clientY });

    // Multi-touch: cancel drawing, start pan/zoom
    if (activePointers.current.size > 1) {
      isDrawing.current = false;
      setCurrentLine(null);
      const pts = Array.from(activePointers.current.values());
      lastDist.current = getDistance(pts[0], pts[1]);
      lastCenter.current = getCenter(pts[0], pts[1]);
      return;
    }

    // Prevent drawing with middle mouse or hand tool
    if (e.evt.button === 1 || (e.evt.button === 0 && e.evt.spaceKey) || tool === 'hand') {
      isDrawing.current = false;
      lastCenter.current = { x: clientX, y: clientY };
      return;
    }

    isDrawing.current = true;
    const pos = stage.getRelativePointerPosition();
    const isOnPage = isInsideAnyPage(pos);

    // Restricted Writing: If not on page and trying to draw/lasso/eraser, don't start.
    if (!isOnPage) {
      isDrawing.current = false;
      // Allow manual single-finger background panning
      lastCenter.current = { x: clientX, y: clientY };
      return;
    }
    
    // Stop any unexpected drags just in case
    if (isOnPage && (isDrawingTool || tool === 'eraser' || tool === 'lasso' || tool === 'lasso-eraser' || tool === 'sticky')) {
      stage.stopDrag();
    }
    
    // Sticky Note Placement
    if (tool === 'sticky') {
      if (!isOnPage) return; // Only place stickies on page
      setStickies(prev => [...prev, {
        id: Date.now().toString(),
        x: pos.x,
        y: pos.y,
        width: 350,
        height: 50,
        text: '',
        color: '#fef08a',
        blockType: 'text',
        isEditing: true
      }]);
      setTool('pen');
      isDrawing.current = false;
      return;
    }

    if (tool === 'lasso' || tool === 'lasso-eraser') {
      setLassoPath([{ x: pos.x, y: pos.y }]);
      setSelectionRect(null);
      setShowHUD(false);
      return;
    }

    setCurrentLine({
      id: Date.now().toString(),
      points: [{ x: pos.x, y: pos.y, pressure: e.evt.pressure || 0.5 }],
      tool,
      color: tool === 'eraser' ? '#ffffff' : color,
      strokeWidth: tool === 'eraser' ? eraserWidth : (penStyle === 'marker' ? strokeWidth * 2.5 : strokeWidth),
      opacity: (penStyle === 'marker' || tool === 'highlighter') ? 0.4 : 1,
      style: penStyle,
      pointerType
    } as any);
  };

  const handlePointerMove = (e: any) => {
    const clientX = e.evt.touches && e.evt.touches.length > 0 ? e.evt.touches[0].clientX : e.evt.clientX;
    const clientY = e.evt.touches && e.evt.touches.length > 0 ? e.evt.touches[0].clientY : e.evt.clientY;
    const newPos = { x: clientX, y: clientY };

    // Update active pointers
    if (activePointers.current.has(e.pointerId)) {
      activePointers.current.set(e.pointerId, newPos);
    }

    if (activePointers.current.size > 1) {
      // Two-finger: pinch to zoom + pan simultaneously
      const stage = e.target.getStage();
      const pts = Array.from(activePointers.current.values());
      const dist = getDistance(pts[0], pts[1]);
      const center = getCenter(pts[0], pts[1]);

      if (lastDist.current !== null && lastCenter.current !== null) {
        const distDiff = dist - lastDist.current;
        const centerDiff = {
          x: center.x - lastCenter.current.x,
          y: center.y - lastCenter.current.y
        };

        const oldScale = stage.scaleX();
        const scaleBy = 1 + distDiff * 0.005;
        let newScale = oldScale * scaleBy;
        newScale = Math.max(0.1, Math.min(newScale, 5));

        const pointer = {
          x: center.x - stage.x(),
          y: center.y - stage.y(),
        };
        const mousePointTo = {
          x: pointer.x / oldScale,
          y: pointer.y / oldScale,
        };
        const newPos = {
          x: center.x - mousePointTo.x * newScale + centerDiff.x,
          y: center.y - mousePointTo.y * newScale + centerDiff.y,
        };

        setStagePos({ x: newPos.x, y: newPos.y });
        setScale(newScale);
      }

      lastDist.current = dist;
      lastCenter.current = center;
      return;
    }

    if (!isDrawing.current) {
        // Single finger manual panning (on background or with hand tool)
        if (lastCenter.current && activePointers.current.size === 1) {
           const dx = newPos.x - lastCenter.current.x;
           const dy = newPos.y - lastCenter.current.y;
           setStagePos(prev => ({ x: prev.x + dx, y: prev.y + dy }));
           lastCenter.current = newPos;
        }
        return;
    }
    
    // Ignore multi-touch while drawing
    if (e.evt.touches && e.evt.touches.length > 1) return;
    const stage = e.target.getStage();
    const point = stage.getRelativePointerPosition();

    if ((tool === 'lasso' || tool === 'lasso-eraser') && lassoPath) {
      setLassoPath(prev => prev ? [...prev, point] : [point]);
      return;
    }

    if (currentLine) {
      requestAnimationFrame(() => {
        setCurrentLine(prev => {
          if (!prev) return prev;
          
          // Spatial Decimation: ignore points that are too close to the last one (tablet 120Hz optimization)
          const lastPoint = prev.points[prev.points.length - 1];
          const dist = Math.sqrt(Math.pow(point.x - lastPoint.x, 2) + Math.pow(point.y - lastPoint.y, 2));
          if (dist < 1.5) return prev; // Skip point if moved very little
          
          return {
            ...prev,
            points: [...prev.points, { x: point.x, y: point.y, pressure: e.evt.pressure || e.evt.force || 0.5 }]
          };
        });
      });
    }
  };

  const handlePointerUp = (e: any) => {
    activePointers.current.delete(e.pointerId);

    if (activePointers.current.size < 1) {
      lastDist.current = null;
      lastCenter.current = null;
    } else if (activePointers.current.size === 1) {
      // If we dropped from two fingers to one, reset lastCenter to the remaining finger for single-touch panning
      const pts = Array.from(activePointers.current.values());
      lastCenter.current = pts[0];
      lastDist.current = null;
    }

    isDrawing.current = false;
    
    // Lasso / Lasso Eraser Finished
    if ((tool === 'lasso' || tool === 'lasso-eraser') && lassoPath && lassoPath.length > 5) {
      const xs = lassoPath.map(p => p.x);
      const ys = lassoPath.map(p => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      
      const w = maxX - minX;
      const h = maxY - minY;
      
      if (w > 10 && h > 10) {
        if (tool === 'lasso-eraser') {
            // Bulk Delete Logic
            pushHistory();
            setLines(prev => prev.filter(line => {
                // Keep lines that have any point outside the lasso bounds
                // (or implement full polygon intersection if needed, but bounding box is faster)
                return !line.points.every(p => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY);
            }));
            setStickies(prev => prev.filter(s => {
                return !(s.x >= minX && s.x <= maxX && s.y >= minY && s.y <= maxY);
            }));
            setImages(prev => prev.filter(img => {
                return !(img.x >= minX && img.x <= maxX && img.y >= minY && img.y <= maxY);
            }));
            toast.success("Area cleared!");
        } else {
            setSelectionRect({ x: minX, y: minY, width: w, height: h });
            const stage = e.target.getStage();
            const pointer = stage.getPointerPosition();
            setHudPosition({ 
              x: Math.max(20, Math.min(pointer.x, width - 200)), 
              y: Math.max(20, Math.min(pointer.y - 60, height - 100)) 
            });
            setShowHUD(true);
        }
      }
      setLassoPath(null);
      return;
    }

    if (tool === 'lasso' || tool === 'lasso-eraser') {
      setLassoPath(null);
      setSelectionRect(null);
      return;
    }

    if (currentLine) {
      // Shape Snap Logic (Straight line and grid snapping)
      let finalLine = currentLine;
      if (shapeSnap && tool === 'pen') {
        const pts = currentLine.points;
        if (pts.length > 5) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          // Determine if line is roughly straight
          const dx = last.x - first.x;
          const dy = last.y - first.y;
          const dist = Math.sqrt(dx*dx + dy*dy);
          
          let maxDeviation = 0;
          pts.forEach(p => {
             // cross product to find perpendicular distance to the line segment
             const deviation = Math.abs(dy * p.x - dx * p.y + last.x * first.y - last.y * first.x) / dist;
             if (deviation > maxDeviation) maxDeviation = deviation;
          });
          
          if (maxDeviation < dist * 0.15) { // 15% tolerance for "straightness"
             const angle = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
             let snapFirst = { ...first };
             let snapLast = { ...last };
             
             // Horizontal Snap
             if (angle < 15 || angle > 165) {
               snapFirst.y = snapLast.y = (first.y + last.y) / 2;
             } 
             // Vertical Snap
             else if (Math.abs(angle - 90) < 15) {
               snapFirst.x = snapLast.x = (first.x + last.x) / 2;
             }

             finalLine = {
               ...currentLine,
               points: [
                 snapFirst, 
                 { x: (snapFirst.x + snapLast.x)/2, y: (snapFirst.y + snapLast.y)/2, pressure: 0.5 },
                 snapLast
               ] // simplified straight line
             };
          }
        }
      }
      pushHistory(); // snapshot before we commit
      setLines(prev => [...prev, finalLine]);
      setCurrentLine(null);
    }
  };

  // Render a single stroke using perfect-freehand
  const renderStroke = (line: StrokeData) => {
    const rawPoints = line.points.map(p => [p.x, p.y, p.pressure || 0.5]);
    
    // perfect-freehand options
    const isCalligraphy = (line as any).style === 'calligraphy';
    const isBrush = (line as any).style === 'brush';
    const isMarker = (line as any).style === 'marker' || line.tool === 'highlighter';
    const isRealStylus = (line as any).pointerType === 'pen';
    
    const options = {
      size: line.strokeWidth,
      thinning: isBrush ? 0.95 : (isCalligraphy ? 0.92 : (line.tool === 'pen' ? 0.35 : 0.05)),
      smoothing: isBrush ? 0.82 : (isHighRefreshRate ? 0.72 : 0.58),
      streamline: isBrush ? 0.85 : (isHighRefreshRate ? 0.75 : 0.62),
      simulatePressure: !isRealStylus && !isMarker && line.tool !== 'eraser',
      easing: (isBrush || isCalligraphy) ? (t: number) => t * t * t : (t: number) => t,
    };

    const strokeOutline = getStroke(rawPoints, options);
    const pathData = getSvgPathFromStroke(strokeOutline);

    return (
      <Path
        key={line.id}
        data={pathData}
        fill={line.color}
        opacity={line.opacity}
        globalCompositeOperation={line.tool === 'eraser' ? 'destination-out' : 'source-over'}
      />
    );
  };

  const handleDragEnd = (e: any) => {
    setStagePos({
      x: e.target.x(),
      y: e.target.y()
    });
  };

  // Minimap Calculations
  const totalHeight = (A4_HEIGHT + PAGE_GAP) * pageCount;
  const totalWidth = A4_WIDTH * 2; // Arbitrary buffer
  
  const minimapScale = 0.05; // 5% of actual size
  const minimapWidth = totalWidth * minimapScale;
  const minimapHeight = totalHeight * minimapScale;
  
  // Viewport box on minimap
  const viewportWidth = (width / scale) * minimapScale;
  const viewportHeight = (height / scale) * minimapScale;
  
  // Center of the canvas in minimap coordinates
  const centerX = minimapWidth / 2;
  
  // Page origin on minimap (where stage coord 0,0 maps to)
  const pageOriginX = centerX - (A4_WIDTH * minimapScale) / 2;
  
  // Viewport position on minimap — maps visible stage area to minimap coords
  const viewportX = pageOriginX - (stagePos.x / scale) * minimapScale;
  const viewportY = -(stagePos.y / scale) * minimapScale;

  // Minimap dragging
  const isDraggingMinimap = useRef(false);
  const lastMousePos = useRef({ x: 0, y: 0 });

  const handleMinimapPointerDown = (e: React.PointerEvent) => {
    isDraggingMinimap.current = true;
    lastMousePos.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleMinimapPointerMove = (e: React.PointerEvent) => {
    if (!isDraggingMinimap.current) return;
    const dx = e.clientX - lastMousePos.current.x;
    const dy = e.clientY - lastMousePos.current.y;
    
    // Convert minimap delta to stage delta
    // dx on minimap = -(dStageX / scale) * minimapScale
    // dStageX = -(dx / minimapScale) * scale
    
    setStagePos(prev => ({
      x: prev.x - (dx / minimapScale) * scale,
      y: prev.y - (dy / minimapScale) * scale
    }));
    
    lastMousePos.current = { x: e.clientX, y: e.clientY };
  };

  const handleMinimapPointerUp = (e: React.PointerEvent) => {
    isDraggingMinimap.current = false;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // Stylus hover cursor: track pointer position before it touches down
  const handlePointerHover = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'pen') return;
    if (isDrawing.current) return;
    if (hoverRafId.current) cancelAnimationFrame(hoverRafId.current);
    hoverRafId.current = requestAnimationFrame(() => {
      setHoverCursor({ x: e.clientX, y: e.clientY });
    });
  }, []);

  const handlePointerLeave = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'pen') return;
    setHoverCursor(null);
  }, []);

  return (
    <>
      {!markdownContent && <BackgroundTemplates stagePos={stagePos} scale={scale} />}
      {markdownContent && (
        <div 
          className="absolute inset-0 pointer-events-auto overflow-hidden bg-white dark:bg-slate-900 transition-colors duration-500 z-0"
        >
          <div 
            style={{
              transformOrigin: '0 0',
              transform: `translate(${stagePos.x}px, ${stagePos.y}px) scale(${scale})`,
              position: 'absolute',
              left: 0,
              top: 0,
              width: `${A4_WIDTH * 1.2}px`,
            }}
          >
            <TopperFlowDocument markdownContent={markdownContent} diagramImages={diagramImages} isDyslexiaMode={isDyslexiaMode} />
          </div>
        </div>
      )}

      {/* Stylus Hover Cursor — shows a precision dot before the pen touches */}
      {hoverCursor && (
        <div
          className="pointer-events-none absolute z-50"
          style={{
            left: hoverCursor.x - 4,
            top: hoverCursor.y - 4,
            width: 8,
            height: 8,
            borderRadius: '50%',
            border: '2px solid #6366f1',
            boxShadow: '0 0 6px rgba(99,102,241,0.5)',
            transition: 'opacity 0.1s',
          }}
        />
      )}

      {/* Eraser cursor — circle matching eraser size with px indicator */}
      {tool === 'eraser' && !hoverCursor && (
        <EraserCursor eraserWidth={eraserWidth} scale={scale} tool={tool} />
      )}


      <div style={{ pointerEvents: tool === 'hand' && !selectionRect ? 'none' : 'auto' }} className="absolute z-10 w-full h-full inset-0">
      <Stage
      width={width}
      height={height}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      onDragEnd={handleDragEnd}
      ref={stageRef}
      x={stagePos.x}
      y={stagePos.y}
      scaleX={scale}
      scaleY={scale}
      draggable={false}
      className="touch-none"
      style={{
        cursor: hoverCursor ? 'none' :
                tool === 'eraser' ? 'none' :  // we'll show a custom circle
                tool === 'hand' ? (activePointers.current.size > 0 ? 'grabbing' : 'grab') :
                tool === 'lasso' || tool === 'lasso-eraser' ? 'crosshair' :
                tool === 'sticky' ? 'cell' : 'crosshair',
        touchAction: 'none',
        willChange: 'transform',
      }}
    >
      <Layer>
        {/* Render PDF Pages and Images first so they sit UNDER strokes */}
        {images.map(img => (
          <URLImage key={img.id} imageProps={img} />
        ))}
        
        {/* Render all completed lines */}
        {lines.map(renderStroke)}
        
        {/* Render the line currently being drawn */}
        {currentLine && renderStroke(currentLine)}
        
        {/* Lasso Path — shown while drawing */}
        {lassoPath && (tool === 'lasso' || tool === 'lasso-eraser') && (
          <Line
            points={lassoPath.flatMap(p => [p.x, p.y])}
            stroke={tool === 'lasso-eraser' ? "#ef4444" : "#6366f1"}
            strokeWidth={2 / scale}
            dash={[6 / scale, 3 / scale]}
            lineJoin="round"
            lineCap="round"
            closed={true}
            fill={tool === 'lasso-eraser' ? "rgba(239, 68, 68, 0.12)" : "rgba(99, 102, 241, 0.12)"}
          />
        )}

        {/* Lasso Selection Rect — shown after path is closed */}
        {selectionRect && tool === 'lasso' && (
          <>
            {/* Fill */}
            <Rect
              x={selectionRect.x}
              y={selectionRect.y}
              width={selectionRect.width}
              height={selectionRect.height}
              fill="rgba(99, 102, 241, 0.08)"
            />
            {/* Animated dashed border */}
            <Rect
              x={selectionRect.x}
              y={selectionRect.y}
              width={selectionRect.width}
              height={selectionRect.height}
              stroke="#6366f1"
              strokeWidth={1.5 / scale}
              dash={[6 / scale, 3 / scale]}
              fill="transparent"
              shadowColor="#6366f1"
              shadowBlur={8 / scale}
              shadowOpacity={0.4}
            />
            {/* Corner handles */}
            {[
              [selectionRect.x, selectionRect.y],
              [selectionRect.x + selectionRect.width, selectionRect.y],
              [selectionRect.x, selectionRect.y + selectionRect.height],
              [selectionRect.x + selectionRect.width, selectionRect.y + selectionRect.height],
            ].map(([cx, cy], i) => (
              <Rect
                key={i}
                x={cx - 4 / scale}
                y={cy - 4 / scale}
                width={8 / scale}
                height={8 / scale}
                fill="white"
                stroke="#6366f1"
                strokeWidth={1.5 / scale}
                cornerRadius={2 / scale}
              />
            ))}
          </>
        )}
      </Layer>
    </Stage>
    </div>

    {/* Global Drag Handler for Stickies */}
    {draggingSticky && (
      <div 
        className="fixed inset-0 z-50 cursor-grabbing" 
        onPointerMove={(e) => {
          e.preventDefault();
          const dx = (e.clientX - draggingSticky.startX) / scale;
          const dy = (e.clientY - draggingSticky.startY) / scale;
          
          setStickies(prev => prev.map(s => {
            if (s.id === draggingSticky.id) {
              let newY = draggingSticky.initialY + dy;
              
              // Smart Grid Snapping (28px for lined paper, 30px for grid)
              const gridSize = 28; // Defaulting to typical lined paper height
              if (Math.abs(newY % gridSize) < 8) { // 8px tolerance
                newY = Math.round(newY / gridSize) * gridSize; 
              }

              return { ...s, x: draggingSticky.initialX + dx, y: newY };
            }
            return s;
          }));
        }}
        onPointerUp={() => setDraggingSticky(null)}
        onPointerCancel={() => setDraggingSticky(null)}
      />
    )}

    {/* DOM Overlay for Stickies mathematically transformed to match the canvas viewport */}
    <div 
      className="absolute top-0 left-0 w-full h-full pointer-events-none z-10 overflow-hidden"
    >
      <div 
        style={{
          position: 'absolute',
          transformOrigin: '0 0',
          transform: `translate(${stagePos.x}px, ${stagePos.y}px) scale(${scale})`
        }}
      >
        {stickies.map(sticky => {
          // Process markdown for Smart Links (Second Brain)
          let processedText = sticky.text;
          if (!sticky.isEditing) {
            const matches = [...sticky.text.matchAll(/\[\[(.*?)\]\]/g)];
            for (const match of matches) {
              const title = match[1];
              const targetNote = notes.find(n => n.title.toLowerCase() === title.toLowerCase());
              if (targetNote) {
                  processedText = processedText.replace(`[[${title}]]`, `[${title}](/note/${targetNote.id})`);
              } else {
                  processedText = processedText.replace(`[[${title}]]`, `**[[${title}]]**`); // Dead link
              }
            }
          }
          
          const isShowSlash = sticky.text === '/';
          
          const getBlockClasses = (sticky: any) => {
            const bType = sticky.blockType;
            const isVideoNote = sticky.id?.startsWith('vn_');
            
            let classes = 'glass card-shadow rounded-2xl transition-all duration-300 ';
            if (isVideoNote) classes += 'handwritten notebook-entry ';
            
            switch(bType) {
              case 'h1': classes += 'text-5xl font-black bg-transparent border-none shadow-none focus:ring-0 gradient-text-soft'; break;
              case 'h2': classes += 'text-3xl font-bold bg-transparent border-none shadow-none focus:ring-0 text-slate-800 dark:text-slate-100 underline decoration-indigo-500/30 underline-offset-8'; break;
              case 'h3': classes += 'text-2xl font-semibold bg-transparent border-none shadow-none focus:ring-0 text-indigo-600 dark:text-indigo-400'; break;
              case 'code': classes += 'font-mono text-sm bg-slate-900/90 text-slate-100 p-6 border-none shadow-2xl'; break;
              case 'formula': classes += 'formula-box p-8 flex items-center justify-center text-3xl font-display'; break;
              case 'quote': classes += 'text-xl italic border-l-4 border-indigo-400 pl-6 bg-indigo-50/30 dark:bg-indigo-900/10 shadow-none focus:ring-0 py-4'; break;
              case 'definition': classes += 'border-l-4 border-emerald-400 pl-6 py-4 bg-emerald-50/40 dark:bg-emerald-900/10 shadow-none focus:ring-0 text-base'; break;
              case 'table': classes += 'text-sm bg-white/70 dark:bg-slate-800/50 p-5'; break;
              case 'todo': classes += 'bg-white/60 dark:bg-slate-800/40 border-none shadow-none focus:ring-0 text-lg py-3'; break;
              default: classes += 'text-slate-800 dark:text-slate-200 leading-relaxed';
            }

            if (sticky.isExamImportant) classes += ' exam-important scale-[1.02] shadow-amber-200/50 dark:shadow-amber-900/20';
            return classes;
          };

          return sticky.isEditing ? (
            <React.Fragment key={sticky.id}>
              {/* Close button for card */}
              <button 
                onClick={(e) => {
                  e.stopPropagation();
                  setStickies(prev => prev.filter(s => s.id !== sticky.id));
                  toast.success("Card removed");
                }}
                className="absolute w-7 h-7 rounded-full bg-rose-500 text-white shadow-lg border-2 border-white flex items-center justify-center pointer-events-auto z-[60] hover:bg-rose-600 transition-colors"
                style={{ left: sticky.x + (sticky.width || 350) - 10, top: sticky.y - 15 }}
                title="Remove Card"
              >
                <X className="w-4 h-4" />
              </button>
              {sticky.blockType === 'todo' && (
                 <input 
                   disabled
                   type="checkbox" 
                   className="absolute w-5 h-5 pointer-events-none opacity-50 z-[60] ml-4 mt-5"
                   style={{ left: sticky.x, top: sticky.y }} 
                 />
              )}
              <textarea
                autoFocus
                value={sticky.text}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const currentHeight = e.currentTarget.scrollHeight || 50;
                    setStickies(prev => {
                      const newId = Date.now().toString();
                      return [...prev.map(s => s.id === sticky.id ? { ...s, isEditing: false } : s), {
                        id: newId,
                        x: sticky.x,
                        y: sticky.y + currentHeight + 10,
                        width: sticky.width,
                        height: 50,
                        text: '',
                        color: sticky.color,
                        blockType: 'text',
                        isEditing: true
                      }];
                    });
                  }
                  if (e.key === 'Backspace' && sticky.text === '') {
                    e.preventDefault();
                    setStickies(prev => {
                      const idx = prev.findIndex(s => s.id === sticky.id);
                      if (idx > 0) {
                        const newArray = [...prev];
                        newArray.splice(idx, 1);
                        newArray[idx - 1].isEditing = true;
                        return newArray;
                      }
                      return prev.filter(s => s.id !== sticky.id);
                    });
                  }
                }}
                onChange={(e) => {
                  setStickies(stickies.map(s => s.id === sticky.id ? { ...s, text: e.target.value, height: Math.max(50, e.target.scrollHeight) } : s));
                }}
                onBlur={() => {
                   // Slight timeout to allow slash menu clicks
                   setTimeout(() => {
                     setStickies(old => old.map(s => s.id === sticky.id ? { ...s, isEditing: false } : s));
                   }, 200);
                }}
                placeholder={
                  sticky.blockType === 'text' || !sticky.blockType ? "Type '/' for commands" :
                  sticky.blockType === 'formula' ? 'Enter LaTeX, e.g. $$F = ma$$' :
                  sticky.blockType === 'definition' ? '**Term** — definition goes here' :
                  sticky.blockType === 'table' ? '| Column 1 | Column 2 |\n|---|---|\n| a | b |' :
                  'Type something...'
                }
                className={`pointer-events-auto absolute resize-none rounded-xl focus:outline-none overflow-hidden hover:shadow-lg transition-all z-50 p-4 ${getBlockClasses(sticky)} ${
                  sticky.blockType && sticky.blockType !== 'text' ? '' : 'border border-amber-300 shadow-xl focus:ring-4 focus:ring-blue-500/50'
                } ${sticky.blockType === 'todo' ? 'pl-11' : ''}`}
                style={{
                  left: sticky.x,
                  top: sticky.y,
                  width: sticky.width || 350,
                  minHeight: 50,
                  backgroundColor: sticky.isExamImportant ? '#fffbeb' : (sticky.blockType === 'code' ? '#0f172a' : (sticky.color || '#ffffff')),
                }}
              />
              {isShowSlash && (
                <SlashMenu 
                  x={sticky.x} 
                  y={sticky.y + sticky.height} 
                  onSelect={(type) => {
                    setStickies(prev => prev.map(s => s.id === sticky.id ? { ...s, blockType: type, text: '' } : s));
                  }}
                  onClose={() => {}}
                />
              )}
            </React.Fragment>
          ) : (
            <div
              key={sticky.id}
              className={`absolute group pointer-events-auto ${getBlockClasses(sticky)}`}
              style={{
                left: sticky.x,
                top: sticky.y,
                width: sticky.width,
                height: sticky.height,
                backgroundColor: 'transparent',
                boxShadow: (sticky.blockType && sticky.blockType !== 'text') ? 'none' : undefined,
                transform: sticky.id?.startsWith('vn_') ? `rotate(${(sticky.id.charCodeAt(0) % 2 ? 0.5 : -0.5)}deg)` : 'none'
              }}
            >
              {/* Close button for view mode card */}
              <button 
                onClick={(e) => {
                  e.stopPropagation();
                  setStickies(prev => prev.filter(s => s.id !== sticky.id));
                  toast.success("Card removed");
                }}
                className="absolute opacity-0 group-hover:opacity-100 transition-opacity w-6 h-6 rounded-full bg-rose-500 text-white shadow-lg border-2 border-white flex items-center justify-center pointer-events-auto z-[60] hover:bg-rose-600"
                style={{ right: -8, top: -8 }}
                title="Remove Card"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <div 
                className="opacity-30 lg:opacity-0 lg:group-hover:opacity-100 absolute -left-6 md:-left-8 top-1/2 -translate-y-1/2 p-1.5 cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-md transition-all z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setDraggingSticky({
                    id: sticky.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    initialX: sticky.x,
                    initialY: sticky.y
                  });
                }}
              >
                <GripVertical className="w-4 h-4" />
              </div>
              
              <div className={`w-full flex items-start gap-3 ${getBlockClasses(sticky)}`}>
                {sticky.blockType === 'todo' && (
                  <input 
                    type="checkbox" 
                    checked={sticky.completed}
                    onChange={(e) => setStickies(stickies.map(s => s.id === sticky.id ? { ...s, completed: e.target.checked } : s))}
                    className="w-5 h-5 mt-1 align-top pointer-events-auto rounded-md border-2 border-slate-300"
                    onClick={e => e.stopPropagation()}
                  />
                )}
                <div className={`flex-1 prose prose-slate dark:prose-invert max-w-none ${sticky.blockType === 'h1' ? 'prose-h1:m-0 prose-h1:text-4xl' : ''}`}>
                  {sticky.text ? (
                    <ReactMarkdown 
                      remarkPlugins={[remarkGfm, remarkMath]}
                      rehypePlugins={[rehypeKatex]}
                      components={{
                        a: ({node, ...props}) => (
                          <a 
                            {...props} 
                            onClick={(e) => {
                              e.preventDefault();
                              if (props.href) navigate(props.href);
                            }} 
                            className="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 underline font-semibold cursor-pointer z-50 relative pointer-events-auto"
                          />
                        )
                      }}
                    >
                      {sticky.blockType === 'h1' ? `# ${processedText}` : 
                       sticky.blockType === 'h2' ? `## ${processedText}` : 
                       sticky.blockType === 'h3' ? `### ${processedText}` : 
                       sticky.blockType === 'quote' ? `> ${processedText}` : processedText}
                    </ReactMarkdown>
                  ) : (
                    <span className="text-slate-400 italic">Empty {sticky.blockType || 'block'}</span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>

    {/* Minimap Widget */}
    <div 
      className="absolute bottom-6 right-6 lg:bottom-10 lg:right-10 bg-slate-900/80 dark:bg-black/80 backdrop-blur-md border border-slate-700/50 rounded-xl shadow-2xl overflow-hidden z-20 transition-opacity lg:hover:opacity-100 opacity-80 lg:opacity-60 pointer-events-auto"
      style={{ 
        width: Math.max(120, minimapWidth + 20), 
        height: Math.max(160, minimapHeight + 20),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <div 
        className="relative bg-slate-800/50 rounded-sm border border-slate-700/50"
        style={{ width: minimapWidth, height: minimapHeight }}
      >
        {/* Pages representation */}
        {Array.from({ length: pageCount }).map((_, i) => (
          <div 
            key={i}
            className="absolute bg-white/20 rounded-sm"
            style={{
              width: A4_WIDTH * minimapScale,
              height: A4_HEIGHT * minimapScale,
              left: centerX - (A4_WIDTH * minimapScale) / 2,
              top: i * (A4_HEIGHT + PAGE_GAP) * minimapScale
            }}
          />
        ))}
        
        {/* Viewport Bounding Box */}
        <div 
          className="absolute border-2 border-indigo-500 bg-indigo-500/20 shadow-[0_0_10px_rgba(99,102,241,0.5)] cursor-move rounded-sm transition-colors hover:bg-indigo-500/30"
          style={{
            width: viewportWidth,
            height: viewportHeight,
            left: viewportX,
            top: viewportY,
            touchAction: 'none'
          }}
          onPointerDown={handleMinimapPointerDown}
          onPointerMove={handleMinimapPointerMove}
          onPointerUp={handleMinimapPointerUp}
          onPointerCancel={handleMinimapPointerUp}
        />
      </div>
      <div className="absolute bottom-1 right-2 text-[8px] font-bold text-slate-400 uppercase tracking-widest">
        Radar
      </div>
    </div>
    </>
  );
};
