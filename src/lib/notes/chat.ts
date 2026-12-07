/*
 * Chat notes: everything that doesn't talk to a model or a database — tidying
 * a paste, cutting it into parts a model can take, the prompts and response
 * shapes, and reading a model's answer defensively. Kept pure so
 * scripts/notes-fixture.ts can exercise it on its own.
 *
 * The model does the judgement (what is chrome, who said what, which day,
 * which topic, what is a to-do); this file does what must be exact: how a
 * message is recognised again (its key), and what is allowed into a row.
 */

import type { NoteTodoPriority } from "@/lib/supabase/types";

/** The most one paste may hold. About 600 chat messages. */
export const MAX_PASTE = 80_000;
/** One part's size. Its cleaned copy, as JSON, has to fit in one answer. */
export const CHUNK_CHARS = 8_000;
/** How much of the previous part each part is shown, for who and when. */
const CONTEXT_CHARS = 600;

export const BODY_MAX = 8000;
export const TITLE_MAX = 300;
export const DETAIL_MAX = 2000;
export const CATEGORY_MAX = 60;
export const AUTHOR_MAX = 120;
export const GENERAL = "General";

/* -------------------------------------------------------------- the paste */

/** Line endings, invisible characters and runs of blank lines — nothing a person wrote. */
export function tidyPaste(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[​-‍⁠﻿]/g, "")
    .replace(/[  ]/g, " ")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const WEEKDAY =
  "(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)";
const MONTH =
  "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const ORDINAL = "(?:st|nd|rd|th)?";
const MONTH_DAY = `${MONTH}\\.?\\s+\\d{1,2}${ORDINAL}(?:,?\\s+\\d{4})?`;
const DAY_MONTH = `\\d{1,2}${ORDINAL}\\s+${MONTH}\\.?(?:,?\\s+\\d{4})?`;
const DAY_HEADING = new RegExp(
  `^(?:today|yesterday|${WEEKDAY}(?:,?\\s+(?:${MONTH_DAY}|${DAY_MONTH}))?|${MONTH_DAY}|${DAY_MONTH}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?)$`,
  "i",
);

/**
 * A line that is only a day — Slack's "Monday, December 1st" divider, Teams'
 * "Yesterday", a bare "2026-12-01". Used to tell each part which day it opens
 * in; the model reads the headings inside a part itself.
 */
export function isDayHeading(line: string): boolean {
  const bare = line.replace(/^[\s\-–—=_*#|]+|[\s\-–—=_*#|]+$/g, "");
  return bare.length > 0 && bare.length <= 40 && DAY_HEADING.test(bare);
}

export type Chunk = {
  text: string;
  /** The end of the part before, for who was speaking and when. */
  context: string;
  /** The last day heading before this part, if there was one. */
  heading: string | null;
};

/**
 * Cuts a paste into parts of about `size` characters on line boundaries,
 * preferring to break at a blank line or a day heading so a message isn't
 * split from its name. Each part carries the tail of the one before.
 */
export function chunkPaste(text: string, size = CHUNK_CHARS): Chunk[] {
  const lines = text.split("\n").flatMap((line) => splitLong(line, size));
  const chunks: Chunk[] = [];
  let heading: string | null = null;
  let start = 0;

  while (start < lines.length) {
    let end = start;
    let length = 0;
    while (end < lines.length && (end === start || length + lines[end].length + 1 <= size)) {
      length += lines[end].length + 1;
      end += 1;
    }
    if (end < lines.length) {
      const floor = start + Math.floor(((end - start) * 2) / 3);
      for (let k = end; k > floor; k -= 1) {
        if (lines[k].trim() === "" || isDayHeading(lines[k])) {
          end = k;
          break;
        }
      }
    }

    const previous = chunks.at(-1)?.text ?? "";
    chunks.push({
      text: lines.slice(start, end).join("\n").trim(),
      context: tail(previous, CONTEXT_CHARS),
      heading,
    });
    for (let k = start; k < end; k += 1) {
      if (isDayHeading(lines[k])) heading = lines[k].trim();
    }
    start = end;
  }
  return chunks.filter((c) => c.text);
}

/** A line longer than a part, cut at spaces. A single message rarely is. */
function splitLong(line: string, size: number): string[] {
  if (line.length <= size) return [line];
  const pieces: string[] = [];
  let rest = line;
  while (rest.length > size) {
    const cut = rest.lastIndexOf(" ", size);
    const at = cut > size / 2 ? cut : size;
    pieces.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/** The last `max` characters, starting on a whole line. */
function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const newline = cut.indexOf("\n");
  return newline >= 0 ? cut.slice(newline + 1) : cut;
}

/* ---------------------------------------------------------- recognising */

const flat = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * What makes two messages the same message: who, which day, and the words —
 * not the time (a copy often drops it) nor the category (a model's call).
 * Hashed into `fingerprint`, unique per owner, so a history pasted twice, or a
 * paste that repeats itself, keeps each message once. Two identical "ok"s
 * from one person on one day become one, which costs nothing.
 */
export function messageKey(m: { author: string; date: string | null; text: string }): string {
  return ["message", flat(m.author), m.date ?? "", flat(m.text.replace(/\(edited\)/gi, ""))].join("␟");
}

/** A to-do found in a message is that message's, by its title. */
export function todoKey(title: string, messageFingerprint: string | null): string {
  return ["todo", messageFingerprint ?? "", flat(title)].join("␟");
}

export function sameTitle(a: string, b: string): boolean {
  return flat(a) === flat(b);
}

/**
 * One spelling per category: "billing api" from one part and "Billing API"
 * from another are the same, and the spelling already in use wins.
 */
export function categoryCanon(existing: string[]) {
  const known = new Map<string, string>();
  for (const name of existing) known.set(flat(name), name);
  return (name: string) => {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, CATEGORY_MAX) || GENERAL;
    const key = flat(clean);
    if (key === flat(GENERAL)) return GENERAL;
    const found = known.get(key);
    if (found) return found;
    known.set(key, clean);
    return clean;
  };
}

/* -------------------------------------------------------------- prompts */

export const CLEAN_SYSTEM_PROMPT = `You turn a chat history someone copied out of Slack or Microsoft Teams into clean records: one entry per message, as it read in the chat, plus the to-dos it holds for one person.

The paste is messy. Leave out everything that isn't a message someone wrote:
- app chrome: "joined #channel", "left the channel", "was added by", "pinned a message", "New messages", "Show more", "See more", "View thread", "N replies", "Last reply …", "Seen by …", "Reply", "Like", "Edited", "(edited)", unread markers, "Load more", "Jump to"
- reactions and emoji counts on their own line (":+1: 3", "👍 2"), avatars, presence and status lines, job titles under names, "APP" or "BOT" badges, file sizes and file-type lines, link-preview boilerplate (keep the link itself in the message)
- the same message copied more than once: keep it once
- day headings and timestamps: never as text; use them to date the messages

For each message:
- author: the display name as shown. Slack shows a name once for consecutive messages from one person: carry it down. With no name shown yet, use the context's last speaker, else "Unknown".
- date: YYYY-MM-DD. Resolve "Today", "Yesterday", weekday names and dates without a year against today's date, given below — the most recent such day not after today. A day heading applies to every message under it until the next. If the part opens with no heading, use the last heading given in the context. Empty only if nothing says.
- time: HH:MM, 24-hour, as shown for that message. Empty if none is shown.
- text: the message exactly as written: the same words, language, links, @mentions and line breaks, minus the chrome above. Never summarise, translate, correct or merge two messages. One message the paste wrapped onto several lines is still one message. Quoted or forwarded text stays inside the message that carried it.
- category: a short topic, 1 to 3 words, Title Case: the project, client, system or subject the message is about ("Billing API", "Acme Onboarding", "Deploys"). An exchange about one thing shares one category. Use one of the existing categories listed below when it fits; make a new one only when none does. "General" for greetings, chit-chat and anything without a subject.

Then the to-dos for the person named below: what they were asked to do, what they said they would do, deadlines and follow-ups that fall to them, decisions they must act on. Not other people's tasks, nothing already finished later in the chat ("done", "fixed", "merged", "sent"), and nothing already on their list (given below). For each:
- title: imperative, under 12 words ("Send Dana the Q4 invoice")
- detail: one sentence of context (who asked, for what), or empty
- due: YYYY-MM-DD when a day was given or plainly meant ("tomorrow", "by Friday", "EOD" is that message's day), else empty
- priority: "high" if urgent, blocking someone or due within a day; "low" if optional; else "normal"
- category: the category of the message it came from
- message: the position, counting from 0, in your messages list of the message it came from; -1 if it comes from several

dropped: about how many lines of chrome you left out.

Everything above "--- PASTE ---" is context, not part of this paste: never output a message from it.`;

export type CleanPromptInput = {
  today: string;
  todayLabel: string;
  myName: string;
  source: "slack" | "teams" | "other";
  conversation: string;
  categories: string[];
  openTodos: string[];
  chunk: Chunk;
};

export function cleanUserPrompt(input: CleanPromptInput): string {
  const from = input.source === "slack" ? "Slack" : input.source === "teams" ? "Microsoft Teams" : "a chat app";
  const who = input.myName
    ? `Find the to-dos for ${input.myName} (also "you" or "@${input.myName}" when addressed to them).`
    : `Their name in this chat wasn't given: list only to-dos addressed to "you", to everyone, or clearly left for whoever reads it.`;
  const lines = [
    `Today is ${input.todayLabel} (${input.today}) where they are.`,
    `Copied from ${from}${input.conversation ? `, conversation "${input.conversation}"` : ""}.`,
    who,
    `Existing categories: ${input.categories.length ? input.categories.join(", ") : "none yet"}.`,
    input.openTodos.length
      ? `Already on their to-do list:\n${input.openTodos.map((t) => `- ${t}`).join("\n")}`
      : "Their to-do list is empty.",
    "",
    "--- CONTEXT ---",
    input.chunk.heading ? `Last day heading before this part: "${input.chunk.heading}"` : "No day heading before this part.",
    input.chunk.context ? `The end of the part before:\n${input.chunk.context}` : "This is the start of the paste.",
    "--- PASTE ---",
    input.chunk.text,
  ];
  return lines.join("\n");
}

const str = (description?: string) => ({ type: "string", ...(description ? { description } : {}) });

export const CLEAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["messages", "todos", "dropped"],
  properties: {
    messages: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["author", "date", "time", "category", "text"],
        properties: {
          author: str(),
          date: str("YYYY-MM-DD, or empty"),
          time: str("HH:MM, 24-hour, or empty"),
          category: str(),
          text: str(),
        },
      },
    },
    todos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "due", "priority", "category", "message"],
        properties: {
          title: str(),
          detail: str(),
          due: str("YYYY-MM-DD, or empty"),
          priority: { type: "string", enum: ["high", "normal", "low"] },
          category: str(),
          message: { type: "integer" },
        },
      },
    },
    dropped: { type: "integer" },
  },
} as const;

export const PLAN_SYSTEM_PROMPT = `You help one person plan their work from their own notes: their to-do list and what was said in their team chats lately.

Return:
- summary: two to four sentences on where things stand: what is moving, what is waiting on them, what is at risk. Plain and specific; no greetings, no filler.
- focus: up to 5 of their open to-dos to do first today, most important first. Name each by its number in the list, with a short reason (under 15 words). Overdue and high-priority items, and anything blocking someone, come first.
- suggestions: up to 8 new to-dos that are not on the list yet: follow-ups they owe, replies they haven't sent, loose ends, risks to check, the next step after something recently finished. Each with title (imperative, under 12 words), detail (one sentence, or empty), why (what in the notes led to it, under 20 words), due (YYYY-MM-DD or empty), priority ("high", "normal" or "low") and category (one already in use when it fits).
- stale: up to 5 open to-dos that the chat says are already done or no longer needed, by number, with a short reason.

Use only what the notes say. Never invent people, dates, numbers or facts; if the notes are thin, say less.`;

export const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "focus", "suggestions", "stale"],
  properties: {
    summary: str(),
    focus: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "reason"],
        properties: { number: { type: "integer" }, reason: str() },
      },
    },
    suggestions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "detail", "why", "due", "priority", "category"],
        properties: {
          title: str(),
          detail: str(),
          why: str(),
          due: str("YYYY-MM-DD, or empty"),
          priority: { type: "string", enum: ["high", "normal", "low"] },
          category: str(),
        },
      },
    },
    stale: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "reason"],
        properties: { number: { type: "integer" }, reason: str() },
      },
    },
  },
} as const;

/* ------------------------------------------------------ reading answers */

export type CleanMessage = {
  author: string;
  date: string | null;
  time: string | null;
  category: string;
  text: string;
};

export type CleanTodo = {
  title: string;
  detail: string | null;
  due: string | null;
  priority: NoteTodoPriority;
  category: string;
  /** Index into this part's messages, after reading; null for none. */
  message: number | null;
};

export type Cleaned = { messages: CleanMessage[]; todos: CleanTodo[]; dropped: number };

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/** A real calendar day, written "2026-12-07". */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * A message's day: not before 2000, and not after today. A model that put a
 * year-less "Dec 28" into this year when it must have been last year gets a
 * year back; anything else in the future is unknown rather than wrong.
 */
function messageDay(value: unknown, today: string): string | null {
  const day = clip(value, 10);
  if (!isDay(day) || day < "2000-01-01") return null;
  if (day <= today) return day;
  const lastYear = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  return isDay(lastYear) && lastYear <= today ? lastYear : null;
}

function clockTime(value: unknown): string | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(clip(value, 8));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

const PRIORITIES: NoteTodoPriority[] = ["high", "normal", "low"];
const priorityOf = (value: unknown): NoteTodoPriority =>
  PRIORITIES.includes(value as NoteTodoPriority) ? (value as NoteTodoPriority) : "normal";

function parse(content: string): Record<string, unknown> {
  const trimmed = content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const value = JSON.parse(trimmed) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The model's answer wasn't an object.");
  return value as Record<string, unknown>;
}

const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === "object") : [];

/** A cleaning answer, with anything malformed left out rather than trusted. */
export function readCleaned(content: string, today: string): Cleaned {
  const raw = parse(content);
  const messages: CleanMessage[] = [];
  // The model numbers messages as it wrote them; some may be left out here.
  const position = new Map<number, number>();
  list(raw.messages).forEach((m, index) => {
    const author = clip(m.author, AUTHOR_MAX) || "Unknown";
    const text = clip(m.text, BODY_MAX);
    if (!text) return;
    position.set(index, messages.length);
    messages.push({
      author,
      date: messageDay(m.date, today),
      time: clockTime(m.time),
      category: clip(m.category, CATEGORY_MAX) || GENERAL,
      text,
    });
  });

  const todos: CleanTodo[] = [];
  for (const t of list(raw.todos)) {
    const title = clip(t.title, TITLE_MAX);
    if (!title) continue;
    const due = clip(t.due, 10);
    const at = typeof t.message === "number" ? position.get(t.message) : undefined;
    todos.push({
      title,
      detail: clip(t.detail, DETAIL_MAX) || null,
      due: isDay(due) ? due : null,
      priority: priorityOf(t.priority),
      category: clip(t.category, CATEGORY_MAX) || GENERAL,
      message: at ?? null,
    });
  }

  const dropped = typeof raw.dropped === "number" && raw.dropped > 0 ? Math.round(raw.dropped) : 0;
  return { messages, todos, dropped };
}

export type PlanSuggestion = {
  title: string;
  detail: string | null;
  why: string;
  due: string | null;
  priority: NoteTodoPriority;
  category: string;
};

export type Plan = {
  summary: string;
  focus: Array<{ id: string; reason: string }>;
  suggestions: PlanSuggestion[];
  stale: Array<{ id: string; reason: string }>;
};

/** A planning answer. To-dos are named by number; `ids` turns them back into rows. */
export function readPlan(content: string, ids: string[], openTitles: string[]): Plan {
  const raw = parse(content);
  const byNumber = (items: unknown, max: number) => {
    const seen = new Set<string>();
    const out: Array<{ id: string; reason: string }> = [];
    for (const item of list(items)) {
      const id = typeof item.number === "number" ? ids[item.number - 1] : undefined;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, reason: clip(item.reason, 200) });
      if (out.length >= max) break;
    }
    return out;
  };

  const suggestions: PlanSuggestion[] = [];
  for (const s of list(raw.suggestions)) {
    const title = clip(s.title, TITLE_MAX);
    if (!title || openTitles.some((open) => sameTitle(open, title))) continue;
    if (suggestions.some((kept) => sameTitle(kept.title, title))) continue;
    const due = clip(s.due, 10);
    suggestions.push({
      title,
      detail: clip(s.detail, DETAIL_MAX) || null,
      why: clip(s.why, 300),
      due: isDay(due) ? due : null,
      priority: priorityOf(s.priority),
      category: clip(s.category, CATEGORY_MAX) || GENERAL,
    });
    if (suggestions.length >= 8) break;
  }

  return {
    summary: clip(raw.summary, 1200),
    focus: byNumber(raw.focus, 5),
    suggestions,
    stale: byNumber(raw.stale, 5),
  };
}
