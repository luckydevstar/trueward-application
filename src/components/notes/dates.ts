"use client";

import { useSyncExternalStore } from "react";

/*
 * Days as the person sees them. A note's day is a calendar day ("2026-12-07"),
 * so all arithmetic here is on dates in UTC — no offset can move one — and
 * "today" is the browser's, read only after hydration: the server doesn't
 * know where the person is, and guessing would flash the wrong grouping.
 */

const pad = (n: number) => String(n).padStart(2, "0");

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const subscribe = (onChange: () => void) => {
  const timer = setInterval(onChange, 60_000);
  return () => clearInterval(timer);
};

/** Today where the browser is, or null while rendering on the server. */
export function useToday(): string | null {
  return useSyncExternalStore(subscribe, localDay, () => null);
}

export function timeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const SHORT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const SHORT_YEAR = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
const WEEKDAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

const at = (day: string) => new Date(`${day}T00:00:00Z`);

/** A chat day's divider: "Today", "Yesterday", "Mon, Dec 1", "Dec 1, 2025". */
export function dayLabel(day: string | null, today: string | null): string {
  if (!day) return "Undated";
  if (today) {
    if (day === today) return "Today";
    if (day === addDays(today, -1)) return "Yesterday";
    if (day.slice(0, 4) !== today.slice(0, 4)) return SHORT_YEAR.format(at(day));
  }
  return SHORT.format(at(day));
}

/** A due date, as short as it can be: "Today", "Tomorrow", "Friday", "Dec 12". */
export function dueLabel(due: string, today: string | null): string {
  if (!today) return MONTH_DAY.format(at(due));
  if (due === today) return "Today";
  if (due === addDays(today, 1)) return "Tomorrow";
  if (due === addDays(today, -1)) return "Yesterday";
  if (due > today && due <= addDays(today, 6)) return WEEKDAY.format(at(due));
  if (due.slice(0, 4) !== today.slice(0, 4)) return SHORT_YEAR.format(at(due));
  return MONTH_DAY.format(at(due));
}

export type DueGroup = "overdue" | "today" | "tomorrow" | "week" | "later" | "none";

export const DUE_GROUPS: Array<{ key: DueGroup; label: string }> = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "week", label: "This week" },
  { key: "later", label: "Later" },
  { key: "none", label: "No date" },
];

export function dueGroup(due: string | null, today: string | null): DueGroup {
  if (!due) return "none";
  if (!today) return "later";
  if (due < today) return "overdue";
  if (due === today) return "today";
  if (due === addDays(today, 1)) return "tomorrow";
  if (due <= addDays(today, 7)) return "week";
  return "later";
}
