import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { API_URL } from '../config';
import { authFetch } from '../lib/api';

export type StudyStatus = 'Needs Review' | 'Mastered' | 'Review';

export interface MockNote {
  id: string;
  title: string;
  stream: string;
  subject: string;
  tags: string[];
  status: StudyStatus;
  lastModified: string;
  thumbnail: string;
  isPinned?: boolean;
  isTrash?: boolean;
}

const INITIAL_NOTES: MockNote[] = [
  { id: "1", title: "Integration Rules", stream: "Math", subject: "Calculus", tags: ["#exam", "#formulas"], status: "Review", lastModified: "2026-03-29", thumbnail: "https://picsum.photos/seed/math1/400/300", isPinned: true },
  { id: "2", title: "Organic Alkanes", stream: "Science", subject: "Chemistry", tags: ["#midterms", "#organic"], status: "Needs Review", lastModified: "2026-03-28", thumbnail: "https://picsum.photos/seed/chem1/400/300" },
  { id: "3", title: "Newton's Laws", stream: "Science", subject: "Physics", tags: ["#formulas"], status: "Mastered", lastModified: "2026-03-25", thumbnail: "https://picsum.photos/seed/phys1/400/300" },
  { id: "4", title: "Ledgers & Journals", stream: "Commerce", subject: "Accounting", tags: ["#review"], status: "Needs Review", lastModified: "2026-03-20", thumbnail: "https://picsum.photos/seed/acc1/400/300" },
  { id: "5", title: "Macroeconomics Basics", stream: "Commerce", subject: "Economics", tags: ["#midterms"], status: "Mastered", lastModified: "2026-03-15", thumbnail: "https://picsum.photos/seed/econ1/400/300" },
  { id: "6", title: "Probability Distributions", stream: "Math", subject: "Statistics", tags: ["#exam"], status: "Needs Review", lastModified: "2026-03-10", thumbnail: "https://picsum.photos/seed/stat1/400/300" },
];

interface NotesContextType {
  notes: MockNote[];
  setNotes: React.Dispatch<React.SetStateAction<MockNote[]>>;
  addNote: (note: MockNote) => void;
}

const NotesContext = createContext<NotesContextType | undefined>(undefined);

export const NotesProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [notes, setNotes] = useState<MockNote[]>(INITIAL_NOTES);
  const { user } = useAuth();

  const normalizeTags = (raw: unknown): string[] => {
    if (Array.isArray(raw)) {
      return raw.map((tag) => String(tag).replace(/^#/, '').trim()).filter(Boolean);
    }
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (!text) return [];
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          return parsed.map((tag) => String(tag).replace(/^#/, '').trim()).filter(Boolean);
        }
      } catch {
        // Fall back to comma-separated parsing below.
      }
      return text
        .split(',')
        .map((tag) => tag.replace(/^#/, '').trim())
        .filter(Boolean);
    }
    return [];
  };

  const normalizeNote = (raw: any): MockNote => ({
    id: String(raw?.id ?? crypto.randomUUID()),
    title: String(raw?.title ?? raw?.topic ?? 'Untitled Note'),
    stream: String(raw?.stream ?? 'General / Mix'),
    subject: String(raw?.subject ?? 'General'),
    tags: normalizeTags(raw?.tags),
    status:
      raw?.status === 'Needs Review' || raw?.status === 'Mastered' || raw?.status === 'Review'
        ? raw.status
        : 'Review',
    lastModified: String(raw?.lastModified ?? new Date().toISOString().split('T')[0]),
    thumbnail: String(raw?.thumbnail ?? `https://picsum.photos/seed/${raw?.id ?? 'note'}/400/300`),
    isPinned: Boolean(raw?.isPinned),
    isTrash: Boolean(raw?.isTrash),
  });

  useEffect(() => {
    // Backend now derives identity from the auth token, not a user_id query
    // param — and it requires a real token, so skip the call entirely while
    // logged out instead of firing an unauthenticated request that 401s.
    if (!user) {
      setNotes([]);
      return;
    }
    authFetch(`${API_URL}/api/notes/all`)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data) && data.length > 0) {
          setNotes(data.map(normalizeNote));
        } else {
            setNotes([]); // Handle blank state for newly logged in users
        }
      })
      .catch(err => console.error("Failed to load notes from backend:", err));
  }, [user]);

  const addNote = (note: MockNote) => {
    setNotes(prev => [note, ...prev]);
  };

  return (
    <NotesContext.Provider value={{ notes, setNotes, addNote }}>
      {children}
    </NotesContext.Provider>
  );
};

export const useNotes = () => {
  const context = useContext(NotesContext);
  if (context === undefined) {
    throw new Error('useNotes must be used within a NotesProvider');
  }
  return context;
};
