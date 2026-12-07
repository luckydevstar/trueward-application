"use server";

import { revalidatePath } from "next/cache";

import { requireActor } from "@/lib/actor";
import { CATEGORY_MAX, DETAIL_MAX, GENERAL, TITLE_MAX, isDay } from "@/lib/notes/chat";
import { importChat, planNext, type ImportInput } from "@/lib/notes/run";
import { MESSAGE_COLUMNS, MESSAGE_PAGE, toNoteMessage, toNoteTodo, TODO_COLUMNS, type NoteMessage, type NoteTodo } from "@/lib/notes/view";
import { createClient } from "@/lib/supabase/server";
import type { NoteTodoPriority, NoteTodoRow, NoteTodoStatus } from "@/lib/supabase/types";

/*
 * Every action here runs under the caller's own session. The notes' policies
 * are owner-only, so an id that isn't the caller's matches nothing — there is
 * no other check to forget.
 */

const PATH = "/dashboard/notes";

export async function pasteChat(input: ImportInput) {
  const actor = await requireActor();
  const db = await createClient();
  const result = await importChat(db, actor, input);
  if (result.ok) revalidatePath(PATH);
  return result;
}

export async function planMyDay(timeZone: string | null) {
  const actor = await requireActor();
  const db = await createClient();
  return planNext(db, actor, timeZone);
}

/* ---------------------------------------------------------------- to-dos */

type TodoFields = {
  title?: string;
  detail?: string | null;
  category?: string;
  due_on?: string | null;
  priority?: NoteTodoPriority;
};

type TodoValues = Partial<Pick<NoteTodoRow, "title" | "detail" | "category" | "due_on" | "priority">>;
type Checked = { ok: true; value: TodoValues } | { ok: false; error: string };

function checkTodo(fields: TodoFields, complete: boolean): Checked {
  const value: TodoValues = {};
  if (complete || fields.title !== undefined) {
    const title = (fields.title ?? "").replace(/\s+/g, " ").trim();
    if (!title) return { ok: false, error: "A to-do needs a title." };
    if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title under ${TITLE_MAX} characters.` };
    value.title = title;
  }
  if (fields.detail !== undefined) {
    const detail = (fields.detail ?? "").trim();
    if (detail.length > DETAIL_MAX) return { ok: false, error: `Keep the detail under ${DETAIL_MAX} characters.` };
    value.detail = detail || null;
  }
  if (complete || fields.category !== undefined) {
    value.category = (fields.category ?? "").replace(/\s+/g, " ").trim().slice(0, CATEGORY_MAX) || GENERAL;
  }
  if (fields.due_on !== undefined) {
    if (fields.due_on && !isDay(fields.due_on)) return { ok: false, error: "That due date isn't a day." };
    value.due_on = fields.due_on || null;
  }
  if (fields.priority !== undefined) {
    if (!["high", "normal", "low"].includes(fields.priority)) return { ok: false, error: "Unknown priority." };
    value.priority = fields.priority as NoteTodoPriority;
  }
  return { ok: true, value };
}

export async function addTodo(fields: TodoFields & { suggested?: boolean }): Promise<{ ok: true; todo: NoteTodo } | { ok: false; error: string }> {
  const actor = await requireActor();
  const checked = checkTodo(fields, true);
  if (!checked.ok) return checked;
  const db = await createClient();
  const { data, error } = await db
    .from("note_todo")
    .insert({
      ...checked.value,
      title: checked.value.title as string,
      owner_id: actor.id,
      source: fields.suggested ? "suggested" : "manual",
    })
    .select(TODO_COLUMNS)
    .single();
  if (error || !data) return { ok: false, error: "Couldn't add it. Try again." };
  revalidatePath(PATH);
  return { ok: true, todo: toNoteTodo(data) };
}

export async function updateTodo(id: string, fields: TodoFields): Promise<{ ok: true; todo: NoteTodo } | { ok: false; error: string }> {
  await requireActor();
  const checked = checkTodo(fields, false);
  if (!checked.ok) return checked;
  const db = await createClient();
  const { data, error } = await db.from("note_todo").update(checked.value).eq("id", id).select(TODO_COLUMNS).maybeSingle();
  if (error || !data) return { ok: false, error: "Couldn't save it. Try again." };
  revalidatePath(PATH);
  return { ok: true, todo: toNoteTodo(data) };
}

/**
 * Done, back to open, or dismissed. A dismissed to-do is kept, out of sight:
 * its fingerprint is what stops the same chat, pasted again, bringing it back.
 */
export async function setTodoStatus(ids: string[], status: NoteTodoStatus): Promise<{ ok: true; todos: NoteTodo[] } | { ok: false; error: string }> {
  await requireActor();
  if (!["open", "done", "dropped"].includes(status)) return { ok: false, error: "Unknown status." };
  if (!ids.length || ids.length > 200) return { ok: false, error: "Nothing to change." };
  const db = await createClient();
  const { data, error } = await db
    .from("note_todo")
    .update({ status, done_at: status === "done" ? new Date().toISOString() : null })
    .in("id", ids)
    .select(TODO_COLUMNS);
  if (error) return { ok: false, error: "Couldn't change it. Try again." };
  revalidatePath(PATH);
  return { ok: true, todos: (data ?? []).map(toNoteTodo) };
}

/* -------------------------------------------------------------- messages */

export type MessageFilter = {
  category?: string | null;
  conversation?: string | null;
  search?: string | null;
  /** How many newer messages are already showing. */
  offset?: number;
};

/** A page of messages, newest first, for the filters given. */
export async function loadMessages(filter: MessageFilter): Promise<{ ok: true; messages: NoteMessage[]; more: boolean } | { ok: false; error: string }> {
  await requireActor();
  const db = await createClient();
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  let query = db
    .from("note_message")
    .select(MESSAGE_COLUMNS)
    .order("sent_on", { ascending: false, nullsFirst: false })
    .order("sent_time", { ascending: false, nullsFirst: false })
    .order("seq", { ascending: false })
    .order("created_at", { ascending: false })
    .range(offset, offset + MESSAGE_PAGE);
  if (filter.category) query = query.eq("category", filter.category);
  if (filter.conversation) query = query.eq("conversation", filter.conversation);
  const search = (filter.search ?? "").trim().slice(0, 200);
  if (search) query = query.ilike("body", `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const { data, error } = await query;
  if (error) return { ok: false, error: "Couldn't load messages." };
  const rows = data ?? [];
  return { ok: true, messages: rows.slice(0, MESSAGE_PAGE).map(toNoteMessage), more: rows.length > MESSAGE_PAGE };
}

/** Moves one message to another topic. */
export async function setMessageCategory(id: string, category: string) {
  await requireActor();
  const name = category.replace(/\s+/g, " ").trim().slice(0, CATEGORY_MAX);
  if (!name) return { ok: false as const, error: "Name the topic." };
  const db = await createClient();
  const { error } = await db.from("note_message").update({ category: name }).eq("id", id);
  if (error) return { ok: false as const, error: "Couldn't move it." };
  revalidatePath(PATH);
  return { ok: true as const };
}

/** Renames a topic everywhere — its messages and its to-dos — or merges it into another. */
export async function renameCategory(from: string, to: string) {
  await requireActor();
  const name = to.replace(/\s+/g, " ").trim().slice(0, CATEGORY_MAX);
  if (!name) return { ok: false as const, error: "Name the topic." };
  if (name === from) return { ok: true as const };
  const db = await createClient();
  const [messages, todos] = await Promise.all([
    db.from("note_message").update({ category: name }).eq("category", from),
    db.from("note_todo").update({ category: name }).eq("category", from),
  ]);
  if (messages.error || todos.error) return { ok: false as const, error: "Couldn't rename it." };
  revalidatePath(PATH);
  return { ok: true as const };
}

/**
 * Removes one paste: the messages it brought in, and the record of it. Its
 * to-dos stay — they're the person's list now — and lose their link back.
 */
export async function deletePaste(id: string) {
  await requireActor();
  const db = await createClient();
  const { error: messagesError } = await db.from("note_message").delete().eq("import_id", id);
  if (messagesError) return { ok: false as const, error: "Couldn't remove its messages." };
  const { error } = await db.from("note_import").delete().eq("id", id);
  if (error) return { ok: false as const, error: "Couldn't remove it." };
  revalidatePath(PATH);
  return { ok: true as const };
}
