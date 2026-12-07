import { NotesView } from "@/components/notes/notes-view";
import { requireActor } from "@/lib/actor";
import { openRouterConfigured } from "@/lib/ai/openrouter";
import {
  MESSAGE_COLUMNS,
  MESSAGE_PAGE,
  TODO_COLUMNS,
  toNoteMessage,
  toNoteTodo,
  type NoteFacets,
  type NotePaste,
} from "@/lib/notes/view";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Chat notes" };

/** Cleaning a long paste is several model calls; see src/lib/notes/run.ts. */
export const maxDuration = 300;

/** Done and dismissed to-dos stay in view this long. */
const RECENT_DONE_DAYS = 14;

/** The instant `days` days ago. Outside the component: the page renders once per request. */
function daysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

/**
 * The person's chat notes: their to-do list, and the conversations they've
 * pasted, cleaned and filed by day and topic. Owner-only by policy — this
 * page reads with the person's own session and gets nobody else's.
 */
export default async function NotesPage() {
  const actor = await requireActor();
  const db = await createClient();
  const recent = daysAgo(RECENT_DONE_DAYS);

  const [open, done, messages, facetRows, pastes] = await Promise.all([
    db.from("note_todo").select(TODO_COLUMNS).eq("status", "open").order("created_at", { ascending: false }).limit(500),
    db
      .from("note_todo")
      .select(TODO_COLUMNS)
      .eq("status", "done")
      .gte("done_at", recent)
      .order("done_at", { ascending: false })
      .limit(100),
    db
      .from("note_message")
      .select(MESSAGE_COLUMNS)
      .order("sent_on", { ascending: false, nullsFirst: false })
      .order("sent_time", { ascending: false, nullsFirst: false })
      .order("seq", { ascending: false })
      .order("created_at", { ascending: false })
      .range(0, MESSAGE_PAGE),
    db.from("note_message").select("category, conversation").limit(10_000),
    db
      .from("note_import")
      .select("id, source, conversation, kept, duplicates, todos, created_at")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  // Before the schema has been run, every read fails: say so rather than
  // showing an empty page that looks like it works.
  const ready = !open.error && !messages.error;

  const count = (values: Array<string | null>) => {
    const counts = new Map<string, number>();
    for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  const facetData = facetRows.data ?? [];
  const facets: NoteFacets = {
    categories: count(facetData.map((r) => r.category)),
    conversations: count(facetData.map((r) => r.conversation)),
    total: facetData.length,
  };

  const messageRows = messages.data ?? [];
  const pasteList: NotePaste[] = (pastes.data ?? []).map((p) => ({
    id: p.id,
    source: p.source,
    conversation: p.conversation,
    kept: p.kept,
    duplicates: p.duplicates,
    todos: p.todos,
    createdAt: p.created_at,
  }));

  return (
    <NotesView
      ready={ready}
      aiReady={openRouterConfigured()}
      defaultName={actor.name ?? ""}
      todos={[...(open.data ?? []), ...(done.data ?? [])].map((row) => toNoteTodo(row as never))}
      messages={messageRows.slice(0, MESSAGE_PAGE).map(toNoteMessage)}
      moreMessages={messageRows.length > MESSAGE_PAGE}
      facets={facets}
      pastes={pasteList}
    />
  );
}
