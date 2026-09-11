import React, { useState, useMemo, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';

import { 
  Search, Grid, List as ListIcon, MoreVertical, 
  Clock, Pin, Trash2, Folder, ChevronRight, ChevronDown, 
  Tag, Plus, Edit3, Copy, BookOpen, FileText, Filter, Trash,
  Calculator, Beaker, Briefcase, FileSignature, X, Target, CheckCircle2, Circle, Menu, Video, Upload
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { cn } from '../lib/utils';
import { useNotes, MockNote, StudyStatus } from '../contexts/NotesContext';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';

export const Dashboard: React.FC = () => {
  const { notes, setNotes, addNote } = useNotes();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isPdfImporting, setIsPdfImporting] = useState(false);
  const [isNcertModalOpen, setIsNcertModalOpen] = useState(false);
  const [ncertUrl, setNcertUrl] = useState('');
  const [ncertUrlError, setNcertUrlError] = useState('');
  const pdfInputRef = useRef<HTMLInputElement>(null);



  // Popular NCERT shortcuts
  const NCERT_QUICK = [
    { label: 'Physics XI Ch1', url: 'https://ncert.nic.in/textbook/pdf/leph101.pdf' },
    { label: 'Physics XII Ch1', url: 'https://ncert.nic.in/textbook/pdf/leph201.pdf' },
    { label: 'Chemistry XI Ch1', url: 'https://ncert.nic.in/textbook/pdf/lech101.pdf' },
    { label: 'Chemistry XII Ch1', url: 'https://ncert.nic.in/textbook/pdf/lech201.pdf' },
    { label: 'Maths XI Ch1', url: 'https://ncert.nic.in/textbook/pdf/lemh101.pdf' },
    { label: 'Maths XII Ch1', url: 'https://ncert.nic.in/textbook/pdf/lemh201.pdf' },
    { label: 'Biology XI Ch1', url: 'https://ncert.nic.in/textbook/pdf/lebo101.pdf' },
    { label: 'Economics XI Ch1', url: 'https://ncert.nic.in/textbook/pdf/leec101.pdf' },
  ];

  const importFromUrl = async (url: string, customTitle?: string) => {
    setNcertUrlError('');
    if (!url.trim() || !url.startsWith('http')) {
      setNcertUrlError('Please enter a valid URL starting with http:// or https://');
      return;
    }
    setIsPdfImporting(true);
    try {
      const res = await authFetch(`${API_URL}/api/import-pdf-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), title: customTitle || '' }),
      });
      const data = await res.json();
      if (data.error) { setNcertUrlError('Import failed: ' + data.error); return; }
      const newId = uuidv4();
      addNote({ id: newId, title: data.title || 'NCERT Import', stream: 'Science', subject: 'NCERT', tags: ['ncert', 'pdf'], status: 'Review', lastModified: new Date().toISOString().split('T')[0], thumbnail: `https://picsum.photos/seed/${newId}/400/300` });
      sessionStorage.setItem(`video-notes-${newId}`, JSON.stringify({ markdownContent: data.markdown, notesLanguage: 'English' }));
      setIsNcertModalOpen(false);
      setNcertUrl('');
      navigate(`/editor/${newId}`);
    } catch (err: any) {
      setNcertUrlError('Network error: ' + err.message);
    } finally {
      setIsPdfImporting(false);
    }
  };

  const handlePdfImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsPdfImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await authFetch(`${API_URL}/api/import-pdf`, { method: 'POST', body: form });
      const data = await res.json();
      if (data.error) { alert('PDF import failed: ' + data.error); return; }
      const newId = uuidv4();
      addNote({ id: newId, title: data.title || file.name, stream: 'General / Mix', subject: 'PDF Import', tags: ['pdf'], status: 'Review', lastModified: new Date().toISOString().split('T')[0], thumbnail: `https://picsum.photos/seed/${newId}/400/300` });
      sessionStorage.setItem(`video-notes-${newId}`, JSON.stringify({ markdownContent: data.markdown, notesLanguage: 'English' }));
      navigate(`/editor/${newId}`);
    } catch (err: any) {
      alert('PDF import error: ' + err.message);
    } finally {
      setIsPdfImporting(false);
      if (pdfInputRef.current) pdfInputRef.current.value = '';
    }
  };
  
  // Filters
  const [selectedStream, setSelectedStream] = useState<string | ''>('');
  const [selectedSubject, setSelectedSubject] = useState<string | ''>('');
  const [selectedStatus, setSelectedStatus] = useState<StudyStatus | ''>('');
  
  // Navigation State
  const [currentFolder, setCurrentFolder] = useState<{stream: string, subject?: string} | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'recent' | 'pinned' | 'trash'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // Sidebar state
  const [expandedStreams, setExpandedStreams] = useState<Record<string, boolean>>({
    Science: true,
    Math: true,
    Commerce: true
  });

  const toggleStream = (stream: string) => {
    setExpandedStreams(prev => ({ ...prev, [stream]: !prev[stream] }));
  };

  // Derived data
  const streams = useMemo(() => {
    const streamMap: Record<string, Set<string>> = {};
    notes.forEach(note => {
      if (!note.isTrash) {
        if (!streamMap[note.stream]) streamMap[note.stream] = new Set();
        streamMap[note.stream].add(note.subject);
      }
    });
    return Object.entries(streamMap).map(([stream, subjects]) => ({
      name: stream,
      subjects: Array.from(subjects)
    }));
  }, [notes]);

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    notes.forEach(n => !n.isTrash && n.tags.forEach(t => tags.add(t)));
    return Array.from(tags);
  }, [notes]);

  const allSubjects = useMemo(() => {
    const subjects = new Set<string>();
    notes.forEach(n => !n.isTrash && subjects.add(n.subject));
    return Array.from(subjects);
  }, [notes]);

  // Filtering logic
  const filteredNotes = useMemo(() => {
    return notes.filter(note => {
      // Tab filter
      if (activeTab === 'trash') return note.isTrash;
      if (note.isTrash) return false;
      if (activeTab === 'pinned' && !note.isPinned) return false;
      
      // Folder filter
      if (currentFolder) {
        if (note.stream !== currentFolder.stream) return false;
        if (currentFolder.subject && note.subject !== currentFolder.subject) return false;
      }

      // Tag filter
      if (selectedTag && !note.tags.includes(selectedTag)) return false;

      // Dropdown filters
      if (selectedStream && note.stream !== selectedStream) return false;
      if (selectedSubject && note.subject !== selectedSubject) return false;
      if (selectedStatus && note.status !== selectedStatus) return false;

      // Search query
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        return note.title.toLowerCase().includes(query) || 
               note.subject.toLowerCase().includes(query) ||
               note.tags.some(t => t.toLowerCase().includes(query));
      }

      return true;
    });
  }, [notes, activeTab, currentFolder, selectedStream, selectedSubject, selectedStatus, selectedTag, searchQuery]);

  // Actions
  const togglePin = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setNotes(notes.map(n => n.id === id ? { ...n, isPinned: !n.isPinned } : n));
  };

  const moveToTrash = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setNotes(notes.map(n => n.id === id ? { ...n, isTrash: true, isPinned: false } : n));
  };

  const deleteNotePermanently = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (window.confirm('Permanently delete this note? This cannot be undone.')) {
      setNotes(notes.filter(n => n.id !== id));
    }
  };

  const restoreFromTrash = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setNotes(notes.map(n => n.id === id ? { ...n, isTrash: false } : n));
  };

  const duplicateNote = (note: MockNote, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const newNote = { ...note, id: uuidv4(), title: `${note.title} (Copy)`, isPinned: false, lastModified: new Date().toISOString().split('T')[0] };
    setNotes([...notes, newNote]);
  };

  const handleFolderClick = (stream: string, subject?: string) => {
    setCurrentFolder({ stream, subject });
    setActiveTab('all');
    setSelectedTag(null);
    setIsMobileSidebarOpen(false);
  };

  const handleTagClick = (tag: string) => {
    setSelectedTag(tag);
    setCurrentFolder(null);
    setActiveTab('all');
    setIsMobileSidebarOpen(false);
  };

  const handleNavClick = (tab: 'all' | 'recent' | 'pinned' | 'trash') => {
    setActiveTab(tab);
    setCurrentFolder(null);
    setSelectedTag(null);
    setIsMobileSidebarOpen(false);
  };

  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isTargetExamModalOpen, setIsTargetExamModalOpen] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteStream, setNewNoteStream] = useState<string>('General / Mix');
  const [newNoteSubject, setNewNoteSubject] = useState('');

  // Target Exam State
  const [targetExamTitle, setTargetExamTitle] = useState('Midterms 2026');
  const [syllabusMilestones, setSyllabusMilestones] = useState([
    { id: 1, title: 'Calculus Fundamentals', completed: true },
    { id: 2, title: 'Organic Chemistry Basics', completed: true },
    { id: 3, title: 'Macroeconomics Intro', completed: false },
    { id: 4, title: 'Physics: Kinematics', completed: false },
  ]);
  const [newMilestone, setNewMilestone] = useState('');

  const toggleMilestone = (id: number) => {
    setSyllabusMilestones(prev => prev.map(m => m.id === id ? { ...m, completed: !m.completed } : m));
  };

  const addMilestone = () => {
    if (!newMilestone.trim()) return;
    setSyllabusMilestones(prev => [...prev, { id: Date.now(), title: newMilestone, completed: false }]);
    setNewMilestone('');
  };

  const removeMilestone = (id: number) => {
    setSyllabusMilestones(prev => prev.filter(m => m.id !== id));
  };

  const toggleMenu = (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveMenu(activeMenu === id ? null : id);
  };

  // Close menu when clicking outside
  React.useEffect(() => {
    const closeMenu = () => setActiveMenu(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  const handleLaunchCanvas = () => {
    if (!newNoteTitle.trim()) return;
    const newId = uuidv4();
    addNote({
      id: newId,
      title: newNoteTitle,
      stream: newNoteStream,
      subject: newNoteSubject || 'General',
      tags: [],
      status: 'Review',
      lastModified: new Date().toISOString().split('T')[0],
      thumbnail: `https://picsum.photos/seed/${newId}/400/300`
    });
    setIsCreateModalOpen(false);
    navigate(`/editor/${newId}`);
  };

  const streamOptions = [
    { id: 'Math', icon: Calculator, desc: 'Engineering grid', color: 'text-blue-500', bg: 'bg-blue-50 dark:bg-blue-900/20', border: 'border-blue-200 dark:border-blue-800' },
    { id: 'Science', icon: Beaker, desc: 'Hexagonal/Dot grid', color: 'text-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-900/20', border: 'border-emerald-200 dark:border-emerald-800' },
    { id: 'Commerce', icon: Briefcase, desc: 'Ledger lines', color: 'text-amber-500', bg: 'bg-amber-50 dark:bg-amber-900/20', border: 'border-amber-200 dark:border-amber-800' },
    { id: 'General / Mix', icon: FileSignature, desc: 'Standard lined paper', color: 'text-indigo-500', bg: 'bg-indigo-50 dark:bg-indigo-900/20', border: 'border-indigo-200 dark:border-indigo-800' },
  ];

  const completedMilestones = syllabusMilestones.filter(m => m.completed).length;
  const progressPercentage = syllabusMilestones.length > 0 ? Math.round((completedMilestones / syllabusMilestones.length) * 100) : 0;

  return (
    <div className="flex h-[calc(100dvh-64px)] overflow-hidden bg-[#FDFCF8] dark:bg-[#121212]">
      {/* NCERT / PDF URL Import Modal */}
      <AnimatePresence>
        {isNcertModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
            onClick={() => !isPdfImporting && setIsNcertModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0, y: 16 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 16 }}
              onClick={e => e.stopPropagation()}
              className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg overflow-hidden"
            >
              <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">📚 Import NCERT / Any PDF</h2>
                  <p className="text-xs text-slate-500 mt-0.5">Paste any public PDF link — NCERT, textbooks, question papers</p>
                </div>
                <button onClick={() => setIsNcertModalOpen(false)} className="p-2 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-5">
                {/* Quick NCERT shortcuts */}
                <div>
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Quick NCERT Chapters</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {NCERT_QUICK.map(item => (
                      <button
                        key={item.url}
                        onClick={() => setNcertUrl(item.url)}
                        className={`text-left px-3 py-2 rounded-xl text-xs font-medium border transition-all ${
                          ncertUrl === item.url
                            ? 'bg-emerald-100 dark:bg-emerald-900/40 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-emerald-300 hover:text-emerald-700 dark:hover:text-emerald-300'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Manual URL input */}
                <div>
                  <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Or paste any PDF URL</label>
                  <input
                    type="url"
                    value={ncertUrl}
                    onChange={e => { setNcertUrl(e.target.value); setNcertUrlError(''); }}
                    onKeyDown={e => e.key === 'Enter' && importFromUrl(ncertUrl)}
                    placeholder="https://ncert.nic.in/textbook/pdf/leph101.pdf"
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all font-mono"
                    autoFocus
                  />
                  {ncertUrlError && (
                    <p className="mt-1.5 text-xs text-red-500 font-medium">{ncertUrlError}</p>
                  )}
                  <p className="mt-1.5 text-[10px] text-slate-400">Works with any public PDF: NCERT, state boards, JEE/NEET papers, research PDFs</p>
                </div>
              </div>

              <div className="px-6 pb-5 flex justify-end gap-3">
                <button onClick={() => setIsNcertModalOpen(false)} className="px-4 py-2.5 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors">
                  Cancel
                </button>
                <button
                  onClick={() => importFromUrl(ncertUrl)}
                  disabled={!ncertUrl.trim() || isPdfImporting}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-sm flex items-center gap-2"
                >
                  {isPdfImporting ? (
                    <><span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Importing…</>
                  ) : (
                    <><BookOpen className="w-3.5 h-3.5" /> Import & Open</>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Workspace Modal */}
      <AnimatePresence>
        {isCreateModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl overflow-hidden flex flex-col"
            >
              <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Create Workspace</h2>
                <button onClick={() => setIsCreateModalOpen(false)} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-6 space-y-6 overflow-y-auto">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Note Title</label>
                  <input 
                    type="text" 
                    placeholder="e.g., Introduction to Macroeconomics" 
                    value={newNoteTitle}
                    onChange={(e) => setNewNoteTitle(e.target.value)}
                    className="w-full px-4 py-3 text-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-3">Stream / Template Type</label>
                  <div className="grid grid-cols-2 gap-4">
                    {streamOptions.map(option => (
                      <button
                        key={option.id}
                        onClick={() => setNewNoteStream(option.id)}
                        className={cn(
                          "flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all",
                          newNoteStream === option.id 
                            ? `border-indigo-500 ${option.bg} shadow-sm` 
                            : "border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/50"
                        )}
                      >
                        <div className={cn("p-2 rounded-lg mb-3", newNoteStream === option.id ? "bg-white dark:bg-slate-800 shadow-sm" : "bg-slate-100 dark:bg-slate-800")}>
                          <option.icon className={cn("w-5 h-5", newNoteStream === option.id ? option.color : "text-slate-500 dark:text-slate-400")} />
                        </div>
                        <h3 className="font-semibold text-slate-900 dark:text-slate-100">{option.id}</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{option.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Subject (Optional)</label>
                  <input 
                    type="text" 
                    placeholder="e.g., Economics" 
                    value={newNoteSubject}
                    onChange={(e) => setNewNoteSubject(e.target.value)}
                    className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                  />
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/30 flex justify-end gap-3">
                <button 
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button 
                  onClick={handleLaunchCanvas}
                  disabled={!newNoteTitle.trim()}
                  className="px-6 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-sm flex items-center gap-2"
                >
                  <Plus className="w-4 h-4" /> Launch Canvas
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Target Exam Modal */}
      <AnimatePresence>
        {isTargetExamModalOpen && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
          >
            <motion.div 
              initial={{ scale: 0.95, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 20 }}
              className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg overflow-hidden flex flex-col"
            >
              <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Set Target Exam</h2>
                <button onClick={() => setIsTargetExamModalOpen(false)} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="p-6 space-y-6 overflow-y-auto max-h-[60dvh]">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2">Exam Title</label>
                  <input 
                    type="text" 
                    placeholder="e.g., Finals 2026" 
                    value={targetExamTitle}
                    onChange={(e) => setTargetExamTitle(e.target.value)}
                    className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-3">Syllabus Milestones</label>
                  <div className="space-y-2 mb-3">
                    {syllabusMilestones.map(milestone => (
                      <div key={milestone.id} className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/50 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                        <div className="flex items-center gap-3">
                          <button onClick={() => toggleMilestone(milestone.id)} className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
                            {milestone.completed ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <Circle className="w-5 h-5" />}
                          </button>
                          <span className={cn("text-sm", milestone.completed ? "text-slate-400 line-through" : "text-slate-700 dark:text-slate-200")}>{milestone.title}</span>
                        </div>
                        <button onClick={() => removeMilestone(milestone.id)} className="text-slate-400 hover:text-red-500 transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input 
                      type="text" 
                      placeholder="Add new milestone..." 
                      value={newMilestone}
                      onChange={(e) => setNewMilestone(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addMilestone()}
                      className="flex-1 px-4 py-2 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-sm"
                    />
                    <button 
                      onClick={addMilestone}
                      disabled={!newMilestone.trim()}
                      className="px-4 py-2 bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 hover:bg-indigo-200 dark:hover:bg-indigo-900/50 disabled:opacity-50 rounded-xl font-medium text-sm transition-colors"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/30 flex justify-end">
                <button 
                  onClick={() => setIsTargetExamModalOpen(false)}
                  className="px-6 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all shadow-sm"
                >
                  Save Changes
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Overlay */}
      {isMobileSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-30 lg:hidden backdrop-blur-sm transition-opacity" 
          onClick={() => setIsMobileSidebarOpen(false)} 
        />
      )}

      {/* Responsive Sidebar */}
      <aside className={cn(
        "fixed inset-y-0 left-0 z-40 transform transition-transform duration-300 ease-in-out lg:relative lg:translate-x-0 w-72 lg:w-64 flex-shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#181818] overflow-y-auto flex flex-col h-full shadow-2xl lg:shadow-none top-16 lg:top-0",
        isMobileSidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        <div className="p-4 flex items-center justify-between lg:block">
          <button 
            onClick={() => { setIsCreateModalOpen(true); setIsMobileSidebarOpen(false); }}
            className="flex items-center justify-center gap-2 w-full gradient-brand hover:opacity-90 text-white px-4 py-3 rounded-xl font-semibold transition-all shadow-md glow-brand-sm min-h-[44px] press-effect"
          >
            <Plus className="w-5 h-5" />
            <span>New Note</span>
          </button>
          
          <button 
            onClick={() => setIsMobileSidebarOpen(false)}
            className="lg:hidden ml-4 p-2.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg min-h-[44px] min-w-[44px] flex items-center justify-center"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        <div className="px-3 py-2">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2 px-3">Quick Links</div>
          <nav className="space-y-1">
            <button 
              onClick={() => handleNavClick('recent')}
              className={cn("w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors", activeTab === 'recent' ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800")}
            >
              <Clock className="w-4 h-4" /> Recent Notes
            </button>
            <button 
              onClick={() => handleNavClick('pinned')}
              className={cn("w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors", activeTab === 'pinned' ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800")}
            >
              <Pin className="w-4 h-4" /> Pinned Notes
            </button>
            <button 
              onClick={() => handleNavClick('trash')}
              className={cn("w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors", activeTab === 'trash' ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800")}
            >
              <Trash2 className="w-4 h-4" /> Trash
            </button>

            <button 
              onClick={() => navigate('/graph')}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors text-indigo-800 dark:text-indigo-200 hover:bg-slate-200/50 dark:hover:bg-slate-800 mt-4 border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-900/20"
            >
              <Target className="w-4 h-4 text-indigo-500" /> Knowledge Graph
            </button>

            <button 
              onClick={() => navigate('/video-notes')}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-bold transition-all mt-2 border border-purple-300 dark:border-purple-600/40 bg-gradient-to-r from-purple-50 to-pink-50 dark:from-purple-900/20 dark:to-pink-900/20 text-purple-800 dark:text-purple-200 hover:shadow-md hover:scale-[1.02] press-effect"
            >
              <Video className="w-4 h-4 text-purple-500" /> Lecture → Notes ✨
            </button>
            
            {/* PDF Import buttons */}
            <input ref={pdfInputRef} type="file" accept=".pdf" className="hidden" onChange={handlePdfImport} />
            {/* NCERT URL import */}
            <button
              onClick={() => { setNcertUrl(''); setNcertUrlError(''); setIsNcertModalOpen(true); }}
              disabled={isPdfImporting}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-bold transition-all mt-2 border border-emerald-300 dark:border-emerald-600/40 bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-900/20 dark:to-teal-900/20 text-emerald-800 dark:text-emerald-200 hover:shadow-md hover:scale-[1.02] press-effect disabled:opacity-50"
            >
              <BookOpen className="w-4 h-4 text-emerald-500" /> NCERT / PDF URL 📚
            </button>
            {/* Local file import */}
            <button
              onClick={() => pdfInputRef.current?.click()}
              disabled={isPdfImporting}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-bold transition-all mt-1 border border-amber-300 dark:border-amber-600/40 bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 text-amber-800 dark:text-amber-200 hover:shadow-md hover:scale-[1.02] press-effect disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Upload className="w-4 h-4 text-amber-500" /> {isPdfImporting ? 'Importing…' : 'Upload PDF 📄'}
            </button>
          </nav>
        </div>

        <div className="px-3 py-4 flex-1">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2 px-3">Streams</div>
          <div className="space-y-1">
            {streams.map(stream => (
              <div key={stream.name} className="flex flex-col">
                <button 
                  onClick={() => toggleStream(stream.name)}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="flex items-center gap-2" onClick={(e) => { e.stopPropagation(); handleFolderClick(stream.name); }}>
                    <Folder className="w-4 h-4 text-indigo-500" />
                    <span className={cn(currentFolder?.stream === stream.name && !currentFolder.subject ? "text-indigo-600 dark:text-indigo-400 font-semibold" : "")}>{stream.name}</span>
                  </div>
                  <ChevronRight className={cn("w-4 h-4 transition-transform", expandedStreams[stream.name] ? "rotate-90" : "")} />
                </button>
                <AnimatePresence>
                  {expandedStreams[stream.name] && (
                    <motion.div 
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      className="overflow-hidden ml-4 pl-2 border-l border-slate-200 dark:border-slate-700 mt-1 space-y-1"
                    >
                      {stream.subjects.map(subject => (
                        <button 
                          key={subject}
                          onClick={() => handleFolderClick(stream.name, subject)}
                          className={cn(
                            "w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm transition-colors",
                            currentFolder?.subject === subject ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/20 dark:text-indigo-300 font-medium" : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800"
                          )}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span className="truncate">{subject}</span>
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>
        </div>

        <div className="px-3 py-4 border-t border-slate-200 dark:border-slate-800">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2 px-3">Tags</div>
          <div className="flex flex-wrap gap-1.5 px-3">
            {allTags.map(tag => (
              <button 
                key={tag}
                onClick={() => handleTagClick(tag)}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-medium transition-colors flex items-center gap-1",
                  selectedTag === tag 
                    ? "bg-indigo-600 text-white" 
                    : "bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                )}
              >
                <Tag className="w-3 h-3" />
                {tag}
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#121212]">
        {/* Command Center (Search & Filters) */}
        <div className="p-6 border-b border-slate-200 dark:border-slate-800">
          
          {/* Target Exam Progress Card */}
        <div className="mb-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 shadow-lg relative overflow-hidden card-shadow">
          {/* Subtle gradient background on card */}
          <div className="absolute inset-0 gradient-brand-subtle opacity-60 pointer-events-none" />
          <div className="relative">
          <button 
            onClick={() => setIsTargetExamModalOpen(true)}
            className="absolute top-0 right-0 p-2 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-900/20 transition-colors"
            title="Edit Target Exam"
          >
            <Edit3 className="w-4 h-4" />
          </button>
            
            <div className="flex items-center gap-4 min-w-[200px]">
              <div className="p-3 bg-indigo-50 dark:bg-indigo-900/30 rounded-xl text-indigo-600 dark:text-indigo-400">
                <Target className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 dark:text-slate-100">Target Exam Progress</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400">{targetExamTitle || 'No Target Exam Set'}</p>
              </div>
            </div>
            
            <div className="flex-1 w-full">
              <div className="flex justify-between text-sm font-medium mb-2">
                <span className="text-slate-700 dark:text-slate-300">Syllabus Coverage</span>
                <span className="text-indigo-600 dark:text-indigo-400">{progressPercentage}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercentage}%` }}
                  transition={{ duration: 1, ease: "easeOut" }}
                  className="h-full bg-indigo-500 rounded-full"
                />
              </div>
            </div>
            
            <div className="flex flex-wrap gap-2 w-full md:w-auto">
              {syllabusMilestones.map(milestone => (
                <div 
                  key={milestone.id} 
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                    milestone.completed 
                      ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-400" 
                      : "bg-slate-50 border-slate-200 text-slate-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400"
                  )}
                >
                  {milestone.completed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />}
                  {milestone.title}
                </div>
              ))}
          </div>
        </div>
        </div>

          <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center mb-6">
            <div className="flex items-center gap-3">
              <button 
                onClick={() => setIsMobileSidebarOpen(true)}
                className="lg:hidden w-11 h-11 flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                <Menu className="w-5 h-5" />
              </button>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
                {activeTab === 'trash' ? 'Trash' : 
                 activeTab === 'pinned' ? 'Pinned Notes' : 
                 activeTab === 'recent' ? 'Recent Notes' : 
                 currentFolder?.subject ? currentFolder.subject : 
                 currentFolder?.stream ? `${currentFolder.stream} Notes` : 
                 selectedTag ? `Tag: ${selectedTag}` : 'All Notes'}
              </h1>
            </div>
            
            <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button 
                onClick={() => setViewMode('grid')}
                className={cn("w-10 h-10 flex items-center justify-center rounded-lg transition-colors", viewMode === 'grid' ? "bg-white dark:bg-slate-700 shadow-sm" : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300")}
                title="Grid View"
              >
                <Grid className="w-5 h-5" />
              </button>
              <button 
                onClick={() => setViewMode('list')}
                className={cn("w-10 h-10 flex items-center justify-center rounded-lg transition-colors", viewMode === 'list' ? "bg-white dark:bg-slate-700 shadow-sm" : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300")}
                title="List View"
              >
                <ListIcon className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
              <input 
                type="text" 
                placeholder="Search notes, subjects, or tags..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
              />
            </div>
            
            <div className="flex flex-wrap gap-2">
              <select 
                value={selectedStream} 
                onChange={(e) => setSelectedStream(e.target.value)}
                className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All Streams</option>
                {streams.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
              </select>
              
              <select 
                value={selectedSubject} 
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">All Subjects</option>
                {allSubjects.map(s => <option key={s} value={s}>{s}</option>)}
              </select>

              <select 
                value={selectedStatus} 
                onChange={(e) => setSelectedStatus(e.target.value as StudyStatus | '')}
                className="px-3 py-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Any Status</option>
                <option value="Needs Review">Needs Review</option>
                <option value="Review">Review</option>
                <option value="Mastered">Mastered</option>
              </select>
            </div>
          </div>
        </div>

        {/* Notes Display Area */}
        <div className="flex-1 overflow-y-auto p-6">
          {filteredNotes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500">
              <BookOpen className="w-16 h-16 mb-4 text-slate-300 dark:text-slate-700" />
              <h3 className="text-lg font-medium text-slate-900 dark:text-slate-100 mb-1">No notes found</h3>
              <p className="text-sm">
                {currentFolder?.subject 
                  ? `No notes here yet. Create your first ${currentFolder.subject} note.` 
                  : currentFolder?.stream 
                    ? `No notes here yet. Create your first ${currentFolder.stream} note.`
                    : "Try adjusting your filters or search query."}
              </p>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {filteredNotes.map((note, idx) => {
                const memScore = note.id.length % 3 === 0 ? 25 : note.id.length % 2 === 0 ? 65 : 95;
                const memLabel = memScore < 40 ? 'Needs Review' : memScore < 75 ? 'Good' : 'Fresh';
                const memColor = memScore < 40 ? 'from-red-500 to-orange-400' : memScore < 75 ? 'from-amber-400 to-emerald-400' : 'from-emerald-400 to-teal-400';
                const streamColor = note.stream === 'Math' ? 'from-blue-500/80 to-indigo-600/80' : note.stream === 'Science' ? 'from-emerald-500/80 to-teal-600/80' : note.stream === 'Commerce' ? 'from-amber-500/80 to-orange-600/80' : 'from-indigo-500/80 to-purple-600/80';
                return (
                <motion.div
                  key={note.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.04, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="group relative bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden hover:shadow-2xl hover:-translate-y-1.5 hover:border-indigo-200 dark:hover:border-indigo-700/60 transition-all duration-300 flex flex-col note-card-hover card-shadow"
                >
                  <Link to={`/editor/${note.id}`} className="block aspect-[4/3] bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                    <img src={note.thumbnail} alt={note.title} className="w-full h-full object-cover scale-100 group-hover:scale-105 transition-transform duration-500" referrerPolicy="no-referrer" />
                    {/* Gradient overlay */}
                    <div className={`absolute inset-0 bg-gradient-to-br ${streamColor} opacity-0 group-hover:opacity-30 transition-opacity duration-300`} />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />
                    {/* Stream badge */}
                    <div className="absolute top-3 left-3 flex gap-1.5">
                      <span className="px-2.5 py-1 glass-sm text-xs font-bold rounded-lg shadow-sm text-slate-800 dark:text-slate-100">
                        {note.stream === 'Math' ? '📐' : note.stream === 'Science' ? '🔬' : note.stream === 'Commerce' ? '💼' : '📝'} {note.stream}
                      </span>
                      {note.status === 'Needs Review' && (
                        <span className="px-2 py-1 bg-amber-400/90 text-white text-[10px] font-bold rounded-lg shadow-sm uppercase tracking-wide">
                          Review
                        </span>
                      )}
                    </div>
                    {note.isPinned && (
                      <div className="absolute top-3 right-3 p-1.5 bg-indigo-500 rounded-full shadow-md text-white glow-brand-sm">
                        <Pin className="w-3 h-3 fill-current" />
                      </div>
                    )}
                    {/* Quick open overlay */}
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                      <div className="glass-sm px-4 py-2 rounded-xl font-semibold text-sm text-slate-800 dark:text-white shadow-lg">
                        Open Canvas →
                      </div>
                    </div>
                  </Link>
                  
                  <div className="p-4 flex-1 flex flex-col">
                    <div className="flex justify-between items-start mb-1.5">
                      <Link to={`/editor/${note.id}`} className="font-display font-bold text-base line-clamp-1 text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">
                        {note.title}
                      </Link>
                      <div className="relative flex-shrink-0 ml-2 flex items-center gap-1">
                        {/* Direct delete/restore button — always visible on hover */}
                        {note.isTrash ? (
                          <>
                            <button
                              onClick={(e) => restoreFromTrash(note.id, e)}
                              title="Restore note"
                              className="p-1.5 text-emerald-400 hover:text-emerald-600 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors opacity-0 group-hover:opacity-100"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            <button
                              onClick={(e) => deleteNotePermanently(note.id, e)}
                              title="Delete permanently"
                              className="p-1.5 text-red-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors opacity-0 group-hover:opacity-100"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={(e) => moveToTrash(note.id, e)}
                            title="Delete note"
                            className="p-1.5 text-red-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors opacity-0 group-hover:opacity-100"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        <button 
                          onClick={(e) => toggleMenu(note.id, e)}
                          className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors opacity-0 group-hover:opacity-100"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                        <AnimatePresence>
                          {activeMenu === note.id && (
                            <motion.div 
                              initial={{ opacity: 0, scale: 0.93, y: 8 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.93, y: 8 }}
                              transition={{ type: 'spring', stiffness: 380, damping: 25 }}
                              className="absolute right-0 top-full mt-1.5 w-48 glass-sm rounded-2xl card-shadow-lg border overflow-hidden z-30"
                            >
                              <div className="p-1.5 space-y-0.5">
                                <button onClick={(e) => togglePin(note.id, e)} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl flex items-center gap-2.5 transition-colors">
                                  <Pin className="w-3.5 h-3.5 text-indigo-500" /> {note.isPinned ? 'Unpin' : 'Pin to Top'}
                                </button>
                                <button onClick={(e) => { e.stopPropagation(); setActiveMenu(null); }} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl flex items-center gap-2.5 transition-colors">
                                  <Edit3 className="w-3.5 h-3.5 text-slate-400" /> Edit Metadata
                                </button>
                                <button onClick={(e) => duplicateNote(note, e)} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl flex items-center gap-2.5 transition-colors">
                                  <Copy className="w-3.5 h-3.5 text-slate-400" /> Duplicate
                                </button>
                                <div className="h-px bg-slate-200 dark:bg-slate-700 my-1 mx-2" />
                                <button onClick={(e) => moveToTrash(note.id, e)} className="w-full text-left px-3 py-2 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl flex items-center gap-2.5 transition-colors">
                                  <Trash className="w-3.5 h-3.5" /> Move to Trash
                                </button>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    <div className="text-xs text-slate-400 dark:text-slate-500 mb-3 flex items-center gap-1.5">
                      <Folder className="w-3 h-3" />
                      <span className="truncate">{note.subject}</span>
                    </div>

                    {/* Memory Health */}
                    <div className="mt-auto">
                      <div className="pt-3 border-t border-slate-100/70 dark:border-slate-800/70">
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">Memory</span>
                          <span className={cn(
                            'text-[10px] font-semibold px-1.5 py-0.5 rounded-md',
                            memScore < 40 ? 'bg-red-50 dark:bg-red-900/20 text-red-500' :
                            memScore < 75 ? 'bg-amber-50 dark:bg-amber-900/20 text-amber-500' :
                            'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-500'
                          )}>
                            {memLabel}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div className={`h-full bg-gradient-to-r ${memColor} rounded-full transition-all duration-700`} style={{ width: `${memScore}%` }} />
                        </div>
                      </div>

                      <div className="flex items-center justify-between mt-2.5">
                        <div className="flex gap-1 overflow-hidden">
                          {note.tags.slice(0, 2).map(tag => (
                            <span key={tag} className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 text-[10px] font-semibold rounded-md truncate">
                              #{tag}
                            </span>
                          ))}
                          {note.tags.length > 2 && (
                            <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px] font-medium rounded-md">+{note.tags.length - 2}</span>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 font-medium flex-shrink-0">{note.lastModified}</span>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )})}
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                    <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider w-1/3">Title</th>
                    <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Subject</th>
                    <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Tags</th>
                    <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider">Last Modified</th>
                    <th className="px-6 py-4 text-xs font-semibold text-slate-500 uppercase tracking-wider text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredNotes.map(note => (
                    <tr key={note.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors group">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          {note.isPinned && <Pin className="w-4 h-4 text-indigo-500 fill-current flex-shrink-0" />}
                          <Link to={`/editor/${note.id}`} className="font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors line-clamp-1">
                            {note.title}
                          </Link>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
                          <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-md text-xs font-medium">{note.stream}</span>
                          <span className="truncate">{note.subject}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap gap-1">
                          {note.tags.map(tag => (
                            <span key={tag} className="px-2 py-0.5 bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 text-[11px] font-medium rounded-md">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-500">
                        {note.lastModified}
                      </td>
                      <td className="px-6 py-4 text-right relative">
                        <div className="flex items-center justify-end gap-1">
                          {note.isTrash ? (
                            <>
                              <button
                                onClick={(e) => restoreFromTrash(note.id, e)}
                                title="Restore"
                                className="p-1.5 text-emerald-400 hover:text-emerald-600 rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors opacity-0 group-hover:opacity-100"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                              <button
                                onClick={(e) => deleteNotePermanently(note.id, e)}
                                title="Delete permanently"
                                className="p-1.5 text-red-400 hover:text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors opacity-0 group-hover:opacity-100"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={(e) => moveToTrash(note.id, e)}
                              title="Delete note"
                              className="p-1.5 text-red-400 hover:text-red-600 rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors opacity-0 group-hover:opacity-100"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                          <button 
                            onClick={(e) => toggleMenu(note.id, e)}
                            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors opacity-0 group-hover:opacity-100"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>
                        
                        {/* Context Menu */}
                        <AnimatePresence>
                          {activeMenu === note.id && (
                            <motion.div 
                              initial={{ opacity: 0, scale: 0.95, y: 10 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.95, y: 10 }}
                              className="absolute right-8 top-1/2 -translate-y-1/2 w-48 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-1 z-10 text-left"
                            >
                              <button onClick={(e) => togglePin(note.id, e)} className="w-full text-left px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                <Pin className="w-4 h-4" /> {note.isPinned ? 'Unpin Note' : 'Pin to Top'}
                              </button>
                              <button onClick={(e) => { e.stopPropagation(); setActiveMenu(null); /* Open Edit Modal */ }} className="w-full text-left px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                <Edit3 className="w-4 h-4" /> Edit Metadata
                              </button>
                              <button onClick={(e) => duplicateNote(note, e)} className="w-full text-left px-4 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2">
                                <Copy className="w-4 h-4" /> Duplicate
                              </button>
                              <div className="h-px bg-slate-200 dark:bg-slate-700 my-1"></div>
                              <button onClick={(e) => moveToTrash(note.id, e)} className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 flex items-center gap-2">
                                <Trash className="w-4 h-4" /> Move to Trash
                              </button>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

