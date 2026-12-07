/**
 * Checks the chat-notes helpers that must be exact — tidying, cutting into
 * parts, day headings, message keys, and reading a model's answer — without
 * a model or a database.
 *
 *   npx tsx scripts/notes-fixture.ts
 */

import assert from "node:assert/strict";

import {
  categoryCanon,
  chunkPaste,
  isDayHeading,
  messageKey,
  readCleaned,
  readPlan,
  tidyPaste,
  todoKey,
} from "../src/lib/notes/chat";
import { addDays, todayIn } from "../src/lib/time-zone";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
};

const SLACK = `Monday, December 1st


Dana Lee  9:14 AM
Can you rerun the billing migration tomorrow?​
:+1: 2
Sam Ortiz  9:20 AM
joined #backend.
Dana Lee  9:31 AM
Also the invoice PDF is off by a cent (edited)
Today
Ben  10:02 AM
On it`;

check("tidyPaste drops zero-width characters and runs of blank lines", () => {
  const tidy = tidyPaste(SLACK);
  assert.ok(!tidy.includes("​"));
  assert.ok(!/\n{3,}/.test(tidy));
  assert.ok(tidy.startsWith("Monday, December 1st\n\nDana Lee"));
});

check("isDayHeading knows Slack and Teams dividers, and nothing else", () => {
  for (const yes of ["Today", "Yesterday", "Monday, December 1st", "December 1st", "Dec 1, 2025", "1 December 2025", "2026-12-01", "Friday", "--- Today ---", "12/1"]) {
    assert.ok(isDayHeading(yes), yes);
  }
  for (const no of ["Dana Lee  9:14 AM", "On it", "Today we ship the release", "Monday works for me", ":+1: 2", ""]) {
    assert.ok(!isDayHeading(no), no);
  }
});

check("chunkPaste keeps a short paste whole", () => {
  const chunks = chunkPaste(tidyPaste(SLACK));
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].heading, null);
  assert.equal(chunks[0].context, "");
});

check("chunkPaste cuts a long paste at day headings and carries the day forward", () => {
  const day = (heading: string, n: number) =>
    [heading, ...Array.from({ length: n }, (_, i) => `Dana Lee  9:${String(i % 60).padStart(2, "0")} AM\nMessage ${heading} ${i} ${"x".repeat(60)}`)].join("\n");
  const text = [day("Monday, December 1st", 60), day("Tuesday, December 2nd", 60), day("Today", 60)].join("\n");
  const chunks = chunkPaste(text, 4000);
  assert.ok(chunks.length >= 3, `${chunks.length} parts`);
  assert.ok(chunks.every((c) => c.text.length <= 4000));
  // Every line survives, in order.
  assert.equal(chunks.map((c) => c.text).join("\n").replace(/\n+/g, "\n"), text.replace(/\n+/g, "\n"));
  // A part that opens mid-day knows which day it is in.
  const mid = chunks.find((c, i) => i > 0 && !isDayHeading(c.text.split("\n")[0]));
  assert.ok(mid?.heading, "a mid-day part has a heading");
  assert.ok(chunks.slice(1).every((c) => c.context.length > 0));
});

check("chunkPaste splits a single enormous line", () => {
  const chunks = chunkPaste("word ".repeat(5000).trim(), 3000);
  assert.ok(chunks.length >= 8);
  assert.ok(chunks.every((c) => c.text.length <= 3000));
});

check("messageKey ignores case, spacing, (edited) and the time", () => {
  const a = messageKey({ author: "Dana Lee", date: "2026-12-01", text: "Also the invoice PDF is off by a cent (edited)" });
  const b = messageKey({ author: "dana  lee", date: "2026-12-01", text: "Also the invoice PDF\nis off by a cent" });
  const c = messageKey({ author: "Dana Lee", date: "2026-12-02", text: "Also the invoice PDF is off by a cent" });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(todoKey("Rerun migration", "f1"), todoKey("Rerun migration", "f2"));
  assert.equal(todoKey("Rerun  migration", "f1"), todoKey("rerun migration", "f1"));
});

check("categoryCanon keeps one spelling, the existing one first", () => {
  const canon = categoryCanon(["Billing API"]);
  assert.equal(canon("billing api"), "Billing API");
  assert.equal(canon("Deploys"), "Deploys");
  assert.equal(canon("DEPLOYS"), "Deploys");
  assert.equal(canon("  "), "General");
  assert.equal(canon("general"), "General");
});

const today = "2026-12-07";

check("readCleaned keeps good rows, fixes the fixable and drops the rest", () => {
  const answer = JSON.stringify({
    messages: [
      { author: "Dana Lee", date: "2026-12-01", time: "9:14", category: "Billing", text: "Can you rerun the billing migration tomorrow?" },
      { author: "", date: "2026-02-30", time: "25:00", category: "", text: "no author, bad date and time" },
      { author: "Sam", date: "2026-12-01", time: "09:20", category: "Billing", text: "   " },
      { author: "Dana Lee", date: "2026-12-28", time: "21:05", category: "Billing", text: "Last year's December, dated this year" },
      { author: "Ben", date: "2031-01-01", time: "", category: "General", text: "Far future" },
    ],
    todos: [
      { title: "Rerun the billing migration", detail: "Dana asked", due: "2026-12-02", priority: "high", category: "Billing", message: 0 },
      { title: "From the dropped message", detail: "", due: "", priority: "urgent", category: "Billing", message: 2 },
      { title: "From the one after it", detail: "", due: "nope", priority: "low", category: "Billing", message: 3 },
      { title: "", detail: "", due: "", priority: "normal", category: "", message: -1 },
    ],
    dropped: 3,
  });
  const cleaned = readCleaned(answer, today);
  assert.equal(cleaned.messages.length, 4);
  assert.deepEqual(cleaned.messages[0], { author: "Dana Lee", date: "2026-12-01", time: "09:14", category: "Billing", text: "Can you rerun the billing migration tomorrow?" });
  assert.deepEqual(cleaned.messages[1], { author: "Unknown", date: null, time: null, category: "General", text: "no author, bad date and time" });
  assert.equal(cleaned.messages[2].date, "2025-12-28");
  assert.equal(cleaned.messages[3].date, null);
  assert.equal(cleaned.todos.length, 3);
  assert.equal(cleaned.todos[0].message, 0);
  assert.equal(cleaned.todos[1].message, null, "the message it named was dropped");
  assert.equal(cleaned.todos[1].priority, "normal");
  assert.equal(cleaned.todos[2].message, 2, "indices follow the rows kept");
  assert.equal(cleaned.todos[2].due, null);
  assert.equal(cleaned.dropped, 3);
});

check("readCleaned takes a fenced answer, and refuses one that isn't an object", () => {
  assert.equal(readCleaned('```json\n{"messages":[],"todos":[],"dropped":0}\n```', today).messages.length, 0);
  assert.throws(() => readCleaned("[]", today));
  assert.throws(() => readCleaned("not json", today));
});

check("readPlan maps numbers back to to-dos and drops what's already listed", () => {
  const plan = readPlan(
    JSON.stringify({
      summary: "Billing is blocked on the migration.",
      focus: [{ number: 2, reason: "Due today" }, { number: 2, reason: "again" }, { number: 9, reason: "no such" }],
      suggestions: [
        { title: "Rerun the migration", detail: "", why: "", due: "", priority: "high", category: "Billing" },
        { title: "Reply to Sam", detail: "", why: "He asked twice", due: "2026-12-08", priority: "normal", category: "General" },
        { title: "reply to sam", detail: "", why: "", due: "", priority: "normal", category: "General" },
      ],
      stale: [{ number: 1, reason: "Merged" }],
    }),
    ["id-1", "id-2"],
    ["Rerun the migration", "Fix the cent"],
  );
  assert.deepEqual(plan.focus, [{ id: "id-2", reason: "Due today" }]);
  assert.deepEqual(plan.stale, [{ id: "id-1", reason: "Merged" }]);
  assert.equal(plan.suggestions.length, 1);
  assert.equal(plan.suggestions[0].title, "Reply to Sam");
});

check("todayIn and addDays work in calendar days", () => {
  const instant = new Date("2026-12-07T23:30:00Z");
  assert.equal(todayIn("UTC", instant), "2026-12-07");
  assert.equal(todayIn("Asia/Shanghai", instant), "2026-12-08");
  assert.equal(todayIn("America/Los_Angeles", instant), "2026-12-07");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

console.log(`\n${passed} checks passed`);
