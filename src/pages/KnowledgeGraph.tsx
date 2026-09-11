import React, { useMemo, useCallback, useState, useEffect, useRef } from 'react';
import ForceGraph2D from 'react-force-graph-2d';
import { useNavigate } from 'react-router-dom';
import { useNotes } from '../contexts/NotesContext';
import { ArrowLeft } from 'lucide-react';

export const KnowledgeGraph = () => {
  const { notes } = useNotes();
  const navigate = useNavigate();
  const fgRef = useRef<any>(null);
  const [dimensions, setDimensions] = useState({ width: window.innerWidth, height: window.innerHeight });

  useEffect(() => {
    const handleResize = () => setDimensions({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const graphData = useMemo(() => {
    const nodes: any[] = [];
    const links: any[] = [];

    // Add all Note Nodes
    notes.forEach(note => {
      nodes.push({ id: note.id, name: note.title, type: 'note', val: 6, color: '#6366f1' });
      
      links.push({ source: note.id, target: `stream-${note.stream}` });
      links.push({ source: note.id, target: `subject-${note.subject}` });
      note.tags.forEach(tag => {
        links.push({ source: note.id, target: `tag-${tag}` });
      });
    });

    const streams = [...new Set(notes.map(n => n.stream))];
    streams.forEach(s => nodes.push({ id: `stream-${s}`, name: s, type: 'stream', val: 12, color: '#ec4899' }));

    const subjects = [...new Set(notes.map(n => n.subject))];
    subjects.forEach(s => nodes.push({ id: `subject-${s}`, name: s, type: 'subject', val: 9, color: '#f59e0b' }));

    const tags = [...new Set(notes.flatMap(n => n.tags))];
    tags.forEach(t => nodes.push({ id: `tag-${t}`, name: t, type: 'tag', val: 4, color: '#10b981' }));

    return { nodes, links };
  }, [notes]);

  const handleNodeClick = useCallback((node: any) => {
    if (node.type === 'note') {
      navigate(`/note/${node.id}`);
    } else {
      // Center and zoom slightly into the clicked cluster
      const distance = 100;
      const distRatio = 1 + distance/Math.hypot(node.x, node.y, node.z);
      if (fgRef.current) {
        fgRef.current.centerAt(node.x, node.y, 1000);
        fgRef.current.zoom(2, 2000);
      }
    }
  }, [navigate]);

  return (
    <div className="w-full h-dvh bg-[#FDFCF8] dark:bg-[#121212] relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full p-4 z-10 pointer-events-none flex justify-between items-start">
        <button 
          onClick={() => navigate('/')}
          className="pointer-events-auto flex items-center gap-2 bg-white dark:bg-slate-900 shadow-md rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Dashboard
        </button>
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 p-4 pointer-events-auto">
          <h1 className="text-xl font-bold bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-transparent bg-clip-text">Second Brain</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Interactive Knowledge Graph</p>
          <div className="flex gap-4 mt-4 text-xs font-medium">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#6366f1]"></span> Notes</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#ec4899]"></span> Streams</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#f59e0b]"></span> Subjects</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[#10b981]"></span> Tags</span>
          </div>
        </div>
      </div>
      
      <ForceGraph2D
        ref={fgRef}
        width={dimensions.width}
        height={dimensions.height}
        graphData={graphData}
        nodeLabel="name"
        nodeColor="color"
        nodeVal="val"
        onNodeClick={handleNodeClick}
        linkColor={() => document.documentElement.className.includes('dark') ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}
        linkWidth={1}
        backgroundColor={document.documentElement.className.includes('dark') ? '#121212' : '#FDFCF8'}
      />
    </div>
  );
};
