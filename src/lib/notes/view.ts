import type { NoteSource, NoteTodoOrigin, NoteTodoPriority, NoteTodoStatus } from "@/lib/supabase/types";

/*
 * What the notes page sends to the browser, and the columns it reads them
 * from. Shared by the page loader and the actions, so a list loaded either
 * way has the same shape.
 */

export const MESSAGE_PAGE = 300;

export const MESSAGE_COLUMNS =
  "id, import_id, source, conversation, category, author, sent_on, sent_time, seq, body, created_at";

export const TODO_COLUMNS =
  "id, message_id, title, detail, category, due_on, priority, status, source, done_at, created_at, message:message_id(author, sent_on, body)";

export type NoteMessage = {
  id: string;
  importId: string | null;
  source: NoteSource;
  conversation: string | null;
  category: string;
  author: string;
  /** "2026-12-07", or null when the chat didn't say. */
  day: string | null;
  /** "09:15", or null. */
  time: string | null;
  seq: number;
  body: string;
};

export type NoteTodo = {
  id: string;
  title: string;
  detail: string | null;
  category: string;
  due: string | null;
  priority: NoteTodoPriority;
  status: NoteTodoStatus;
  origin: NoteTodoOrigin;
  doneAt: string | null;
  createdAt: string;
  /** The message it was found in, while that message is kept. */
  from: { author: string; day: string | null; body: string } | null;
};

type MessageRow = {
  id: string;
  import_id: string | null;
  source: NoteSource;
  conversation: string | null;
  category: string;
  author: string;
  sent_on: string | null;
  sent_time: string | null;
  seq: number;
  body: string;
};

export function toNoteMessage(row: MessageRow): NoteMessage {
  return {
    id: row.id,
    importId: row.import_id,
    source: row.source,
    conversation: row.conversation,
    category: row.category,
    author: row.author,
    day: row.sent_on,
    time: row.sent_time ? row.sent_time.slice(0, 5) : null,
    seq: row.seq,
    body: row.body,
  };
}

type TodoRow = {
  id: string;
  title: string;
  detail: string | null;
  category: string;
  due_on: string | null;
  priority: NoteTodoPriority;
  status: NoteTodoStatus;
  source: NoteTodoOrigin;
  done_at: string | null;
  created_at: string;
  message?: unknown;
};

export function toNoteTodo(row: TodoRow): NoteTodo {
  // The embed is typed loosely by the hand-written Database type.
  const raw = (Array.isArray(row.message) ? row.message[0] : row.message) as
    | { author: string; sent_on: string | null; body: string }
    | null
    | undefined;
  return {
    id: row.id,
    title: row.title,
    detail: row.detail,
    category: row.category,
    due: row.due_on,
    priority: row.priority,
    status: row.status,
    origin: row.source,
    doneAt: row.done_at,
    createdAt: row.created_at,
    from: raw ? { author: raw.author, day: raw.sent_on, body: raw.body.slice(0, 600) } : null,
  };
}

export type NotePaste = {
  id: string;
  source: NoteSource;
  conversation: string | null;
  kept: number;
  duplicates: number;
  todos: number;
  createdAt: string;
};

/** Topics and conversations, with how many messages each holds. */
export type NoteFacets = {
  categories: Array<{ name: string; count: number }>;
  conversations: Array<{ name: string; count: number }>;
  total: number;
};
