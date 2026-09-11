export interface UserProfile {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  stream: 'Science' | 'Commerce' | 'Math';
}

export type Stream = 'Math' | 'Science' | 'Commerce';
export type Subject = 'Calculus' | 'Physics' | 'Chemistry' | 'Biology' | 'Accounting' | 'Economics';
export type Tool = 'pen' | 'highlighter' | 'lasso' | 'lasso-eraser' | 'eraser' | 'hand' | 'sticky' | 'calligraphy';

export interface CanvasImage {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  dataURL: string;
}

export type BlockType = 'text' | 'h1' | 'h2' | 'h3' | 'todo' | 'code' | 'quote' | 'formula' | 'definition' | 'table' | 'section_bg' | 'section_header' | 'diagram_image' | 'structured_section';

export interface StickyNoteType {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  dataURL?: string;
  isEditing?: boolean;
  isExamImportant?: boolean;
  blockType?: BlockType;
  completed?: boolean;
}

export interface Point {
  x: number;
  y: number;
  pressure?: number;
}

export interface StrokeData {
  id: string;
  points: Point[];
  tool: Tool;
  color: string;
  strokeWidth: number;
  opacity: number;
  pointerType?: string;
}

export interface NoteMetadata {
  stream: Stream;
  subject: Subject | string;
  topic: string;
}

export interface Note {
  id: string;
  title: string;
  metadata: NoteMetadata;
  createdAt: number;
  updatedAt: number;
  userId: string;
}

export interface ActionPayload {
  user_id: string;
  note_id: string;
  metadata: NoteMetadata;
  action: string;
  image_blob: string;
}
