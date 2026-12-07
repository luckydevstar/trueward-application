import "server-only";

import { createHash } from "node:crypto";

import type { CurrentActor } from "@/lib/actor";
import { modelCatalog, reasoningParam } from "@/lib/ai/models";
import { completeJson, openRouterConfigured, type Completion } from "@/lib/ai/openrouter";
import { loadGenerationConfig } from "@/lib/ai/settings";
import { HOURLY_LIMIT } from "@/lib/jobs/work";
import {
  CLEAN_SCHEMA,
  CLEAN_SYSTEM_PROMPT,
  GENERAL,
  MAX_PASTE,
  PLAN_SCHEMA,
  PLAN_SYSTEM_PROMPT,
  categoryCanon,
  chunkPaste,
  cleanUserPrompt,
  messageKey,
  readCleaned,
  readPlan,
  sameTitle,
  tidyPaste,
  todoKey,
  type Cleaned,
  type Plan,
} from "@/lib/notes/chat";
import { teamIdFor } from "@/lib/scope";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/supabase/request";
import type { NoteSource, NoteTodoRow } from "@/lib/supabase/types";
import { addDays, longDay, todayIn, validZone } from "@/lib/time-zone";

/*
 * Chat notes, the parts that talk to the model and the database.
 *
 * Every read and write here goes through the caller's own client, so the
 * owner-only policies decide everything — no service role touches a note.
 * The service role writes one thing: the generation log, as every model call
 * does, and that row holds the model, tokens and cost only. No chat text, no
 * to-do, no conversation name: the notes are private to their owner, and the
 * log is read by admins on the Usage page.
 */

/** Parts cleaned at once, after the first. */
const CONCURRENCY = 6;
/**
 * Per call. A full paste (80k characters, ten parts of 8k) is one part, then
 * two waves of six at most: three calls end to end, inside the notes page's
 * 300s with room for the saves. A part's answer is about as long as the part,
 * so a smaller part is a faster call.
 */
const CALL_TIMEOUT_MS = 85_000;
const SOURCES = ["notes-clean", "notes-plan"];

type Log = ReturnType<typeof logger>;

function logger(actor: CurrentActor, model: string, reasoning: string, source: "notes-clean" | "notes-plan") {
  const admin = createAdminClient();
  return async (started: number, outcome: { completion: Completion } | { error: string }) => {
    const c = "completion" in outcome ? outcome.completion : null;
    await admin.from("resume_generation").insert({
      profile_id: null,
      team_id: teamIdFor(actor) ?? actor.id,
      created_by: actor.id,
      model: c?.model ?? model,
      source,
      reasoning,
      attempts: 1,
      latency_ms: Date.now() - started,
      ok: !!c,
      error: "error" in outcome ? outcome.error : null,
      prompt_tokens: c?.promptTokens ?? null,
      completion_tokens: c?.completionTokens ?? null,
      cached_tokens: c?.cachedTokens ?? null,
      reasoning_tokens: c?.reasoningTokens ?? null,
      cost_usd: c?.costUsd ?? null,
    });
  };
}

async function withinLimit(actor: CurrentActor): Promise<boolean> {
  const { count } = await createAdminClient()
    .from("resume_generation")
    .select("id", { count: "exact", head: true })
    .eq("created_by", actor.id)
    .in("source", SOURCES)
    .gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  return (count ?? 0) < HOURLY_LIMIT;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/* ---------------------------------------------------------------- import */

export type ImportInput = {
  text: string;
  source: NoteSource;
  conversation: string;
  myName: string;
  timeZone: string | null;
};

export type ImportResult =
  | {
      ok: true;
      importId: string;
      kept: number;
      duplicates: number;
      dropped: number;
      todos: number;
      parts: number;
      failedParts: number;
      categories: string[];
      /** The earliest and latest day among the messages kept. */
      from: string | null;
      to: string | null;
    }
  | { ok: false; error: string };

export async function importChat(db: Db, actor: CurrentActor, input: ImportInput): Promise<ImportResult> {
  if (!openRouterConfigured()) return { ok: false, error: "The AI model isn't set up on this site, so a chat can't be cleaned yet." };

  const text = tidyPaste(input.text ?? "");
  if (!text) return { ok: false, error: "Paste a conversation first." };
  if (text.length > MAX_PASTE) {
    return { ok: false, error: `That's ${text.length.toLocaleString()} characters; up to ${MAX_PASTE.toLocaleString()} at a time. Paste it in two goes — repeats are skipped.` };
  }
  const source: NoteSource = ["slack", "teams", "other"].includes(input.source) ? input.source : "other";
  const conversation = (input.conversation ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const myName = (input.myName ?? "").replace(/\s+/g, " ").trim().slice(0, 120);

  if (!(await withinLimit(actor))) {
    return { ok: false, error: `That's ${HOURLY_LIMIT} AI requests in the last hour — the limit. Try again shortly.` };
  }

  const zone = validZone(input.timeZone);
  const today = todayIn(zone);

  const [categoryRows, openRows, config, catalog] = await Promise.all([
    db.from("note_message").select("category").order("created_at", { ascending: false }).limit(3000),
    db.from("note_todo").select("title").eq("status", "open").order("created_at", { ascending: false }).limit(80),
    loadGenerationConfig(createAdminClient()),
    modelCatalog(),
  ]);
  if (categoryRows.error || openRows.error) {
    return { ok: false, error: "Couldn't read your notes. Has the database been updated for chat notes?" };
  }

  // The categories in use, most used first.
  const usage = new Map<string, number>();
  for (const row of categoryRows.data ?? []) usage.set(row.category, (usage.get(row.category) ?? 0) + 1);
  const existing = [...usage.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 40);
  const openTitles = (openRows.data ?? []).map((row) => row.title);

  // Cleaning is transcription and sorting, not reasoning: the cheapest effort
  // the model allows keeps a long paste inside the page's time.
  const reasoning = reasoningParam("lowest", catalog.get(config.model));
  const log: Log = logger(actor, config.model, "lowest", "notes-clean");

  const chunks = chunkPaste(text);
  const canon = categoryCanon(existing);

  const cleanPart = async (chunk: (typeof chunks)[number], categories: string[]): Promise<Cleaned | null> => {
    const started = Date.now();
    try {
      const completion = await completeJson({
        model: config.model,
        reasoning,
        timeoutMs: CALL_TIMEOUT_MS,
        schemaName: "cleaned_chat",
        schema: CLEAN_SCHEMA as unknown as Record<string, unknown>,
        messages: [
          { role: "system", content: CLEAN_SYSTEM_PROMPT },
          {
            role: "user",
            content: cleanUserPrompt({
              today,
              todayLabel: longDay(today),
              myName,
              source,
              conversation,
              categories,
              openTodos: openTitles.slice(0, 60),
              chunk,
            }),
          },
        ],
      });
      const cleaned = readCleaned(completion.content, today);
      await log(started, { completion });
      return cleaned;
    } catch (error) {
      await log(started, { error: error instanceof Error ? error.message.slice(0, 500) : "Cleaning failed." });
      return null;
    }
  };

  // The first part names the topics; the rest are shown its names, so one
  // paste doesn't come back as "Deploys" here and "Deployment" there.
  const first = await cleanPart(chunks[0], existing);
  const named = first ? [...new Set([...existing, ...first.messages.map((m) => canon(m.category))])].slice(0, 60) : existing;
  const rest = await mapLimit(chunks.slice(1), CONCURRENCY, (chunk) => cleanPart(chunk, named));
  const parts = [first, ...rest];
  const failedParts = parts.filter((p) => !p).length;
  if (failedParts === parts.length) {
    return { ok: false, error: "The model couldn't read that paste. Try again, or paste a smaller piece." };
  }

  /* Merge: one list in paste order, each message once. */
  type Pending = {
    row: {
      owner_id: string;
      source: NoteSource;
      conversation: string | null;
      category: string;
      author: string;
      sent_on: string | null;
      sent_time: string | null;
      seq: number;
      body: string;
      fingerprint: string;
    };
    todos: Cleaned["todos"];
  };
  const pending = new Map<string, Pending>();
  const looseTodos: Cleaned["todos"] = [];
  let total = 0;
  let dropped = 0;
  let seq = 0;
  for (const part of parts) {
    if (!part) continue;
    dropped += part.dropped;
    const fingerprints = part.messages.map((m) => {
      total += 1;
      const fingerprint = sha256(messageKey(m));
      if (!pending.has(fingerprint)) {
        pending.set(fingerprint, {
          row: {
            owner_id: actor.id,
            source,
            conversation: conversation || null,
            category: canon(m.category),
            author: m.author,
            sent_on: m.date,
            sent_time: m.time,
            seq: seq++,
            body: m.text,
            fingerprint,
          },
          todos: [],
        });
      }
      return fingerprint;
    });
    for (const todo of part.todos) {
      // A to-do from a repeated copy belongs to the first copy; the first
      // copy's own answer usually holds the same to-do, which its key catches.
      if (todo.message === null) looseTodos.push(todo);
      else pending.get(fingerprints[todo.message])?.todos.push(todo);
    }
  }

  const { data: importRow, error: importError } = await db
    .from("note_import")
    .insert({ owner_id: actor.id, source, conversation: conversation || null, pasted_chars: text.length })
    .select("id")
    .single();
  if (importError || !importRow) return { ok: false, error: "Couldn't save the paste. Has the database been updated for chat notes?" };

  // Upserted with ignore-duplicates: what comes back is only what was new.
  // A message already in the notes from an earlier paste is skipped, and so
  // are its to-dos — they were found, and kept or dismissed, the first time.
  const rows = [...pending.values()].map((p) => ({ ...p.row, import_id: importRow.id }));
  const inserted = new Map<string, string>();
  for (let i = 0; i < rows.length; i += 400) {
    const { data, error } = await db
      .from("note_message")
      .upsert(rows.slice(i, i + 400), { onConflict: "owner_id,fingerprint", ignoreDuplicates: true })
      .select("id, fingerprint");
    if (error) return { ok: false, error: "Couldn't save the cleaned messages. Try again — what was saved is kept, and repeats are skipped." };
    for (const row of data ?? []) inserted.set(row.fingerprint, row.id);
  }

  type TodoInsert = Pick<NoteTodoRow, "owner_id" | "title" | "detail" | "category" | "due_on" | "priority" | "source" | "fingerprint" | "message_id">;
  const todoRows: TodoInsert[] = [];
  const takeTodo = (todo: Cleaned["todos"][number], messageFingerprint: string | null, category: string) => {
    if (openTitles.some((open) => sameTitle(open, todo.title))) return;
    if (todoRows.some((row) => sameTitle(row.title, todo.title))) return;
    todoRows.push({
      owner_id: actor.id,
      title: todo.title,
      detail: todo.detail,
      category,
      due_on: todo.due && todo.due >= addDays(today, -30) ? todo.due : null,
      priority: todo.priority,
      source: "chat",
      fingerprint: sha256(todoKey(todo.title, messageFingerprint)),
      message_id: messageFingerprint ? (inserted.get(messageFingerprint) ?? null) : null,
    });
  };
  for (const [fingerprint, p] of pending) {
    if (!inserted.has(fingerprint)) continue;
    for (const todo of p.todos) takeTodo(todo, fingerprint, p.row.category);
  }
  if (inserted.size) for (const todo of looseTodos) takeTodo(todo, null, canon(todo.category));

  let todos = 0;
  if (todoRows.length) {
    const { data } = await db
      .from("note_todo")
      .upsert(todoRows, { onConflict: "owner_id,fingerprint", ignoreDuplicates: true })
      .select("id");
    todos = data?.length ?? 0;
  }

  const kept = inserted.size;
  const duplicates = total - kept;
  await db.from("note_import").update({ kept, duplicates, todos }).eq("id", importRow.id);

  const days = [...pending.values()]
    .filter((p) => inserted.has(p.row.fingerprint) && p.row.sent_on)
    .map((p) => p.row.sent_on as string)
    .sort();
  const categories = [
    ...new Set([...pending.values()].filter((p) => inserted.has(p.row.fingerprint)).map((p) => p.row.category)),
  ];

  return {
    ok: true,
    importId: importRow.id,
    kept,
    duplicates,
    dropped,
    todos,
    parts: parts.length,
    failedParts,
    categories: categories.length ? categories : kept ? [GENERAL] : [],
    from: days[0] ?? null,
    to: days.at(-1) ?? null,
  };
}

/* ------------------------------------------------------------------ plan */

export type PlanResult = { ok: true; plan: Plan; model: string } | { ok: false; error: string };

/** Messages shown to the planner, newest first, up to this much text. */
const PLAN_CHAT_CHARS = 40_000;
const PLAN_DAYS = 7;

export async function planNext(db: Db, actor: CurrentActor, timeZone: string | null): Promise<PlanResult> {
  if (!openRouterConfigured()) return { ok: false, error: "The AI model isn't set up on this site, so planning is off." };
  if (!(await withinLimit(actor))) {
    return { ok: false, error: `That's ${HOURLY_LIMIT} AI requests in the last hour — the limit. Try again shortly.` };
  }

  const zone = validZone(timeZone);
  const today = todayIn(zone);
  const since = addDays(today, -PLAN_DAYS);

  const [open, done, messages, config, catalog] = await Promise.all([
    db
      .from("note_todo")
      .select("id, title, detail, category, due_on, priority, created_at")
      .eq("status", "open")
      .order("due_on", { ascending: true, nullsFirst: false })
      .limit(120),
    db
      .from("note_todo")
      .select("title, category, done_at")
      .eq("status", "done")
      .gte("done_at", `${since}T00:00:00Z`)
      .order("done_at", { ascending: false })
      .limit(60),
    db
      .from("note_message")
      .select("conversation, category, author, sent_on, sent_time, body")
      .gte("sent_on", since)
      .order("sent_on", { ascending: false })
      .order("sent_time", { ascending: false, nullsFirst: false })
      .order("seq", { ascending: false })
      .limit(800),
    loadGenerationConfig(createAdminClient()),
    modelCatalog(),
  ]);
  if (open.error || done.error || messages.error) return { ok: false, error: "Couldn't read your notes." };

  const openTodos = open.data ?? [];
  if (!openTodos.length && !(messages.data ?? []).length) {
    return { ok: false, error: "Nothing to plan from yet — paste a conversation or add a to-do first." };
  }

  // Newest first until the budget is spent, then put back in reading order.
  const chat: string[] = [];
  let budget = PLAN_CHAT_CHARS;
  for (const m of messages.data ?? []) {
    const line = `[${m.sent_on ?? "?"}${m.sent_time ? ` ${m.sent_time.slice(0, 5)}` : ""}] (${m.category}${m.conversation ? `, ${m.conversation}` : ""}) ${m.author}: ${m.body.replace(/\s+/g, " ").slice(0, 600)}`;
    if (line.length > budget) break;
    budget -= line.length;
    chat.push(line);
  }
  chat.reverse();

  const prompt = [
    `Today is ${longDay(today)} (${today}) where they are.`,
    actor.name ? `Their name: ${actor.name}.` : "",
    "",
    "Open to-dos:",
    openTodos.length
      ? openTodos
          .map(
            (t, i) =>
              `${i + 1}. ${t.title}${t.detail ? ` — ${t.detail}` : ""} [${t.category}; ${t.priority}${t.due_on ? `; due ${t.due_on}${t.due_on < today ? " (overdue)" : ""}` : ""}]`,
          )
          .join("\n")
      : "(none)",
    "",
    `Done in the last ${PLAN_DAYS} days:`,
    (done.data ?? []).length ? (done.data ?? []).map((t) => `- ${t.title} [${t.category}]`).join("\n") : "(none)",
    "",
    `Chat from the last ${PLAN_DAYS} days:`,
    chat.length ? chat.join("\n") : "(none)",
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");

  const log = logger(actor, config.model, config.reasoning, "notes-plan");
  const started = Date.now();
  try {
    const completion = await completeJson({
      model: config.model,
      reasoning: reasoningParam(config.reasoning, catalog.get(config.model)),
      schemaName: "next_steps",
      schema: PLAN_SCHEMA as unknown as Record<string, unknown>,
      messages: [
        { role: "system", content: PLAN_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    });
    const plan = readPlan(
      completion.content,
      openTodos.map((t) => t.id),
      openTodos.map((t) => t.title),
    );
    await log(started, { completion });
    return { ok: true, plan, model: completion.model };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Planning failed.";
    await log(started, { error: message.slice(0, 500) });
    return { ok: false, error: message };
  }
}
