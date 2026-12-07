"use client";

import {
  BulbOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  InboxOutlined,
  SnippetsOutlined,
  UnorderedListOutlined,
} from "@ant-design/icons";
import { Alert, App, Button, Col, Drawer, Empty, Input, Popconfirm, Popover, Row, Tag, Typography, theme } from "antd";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";

import {
  addTodo,
  deletePaste,
  loadMessages,
  planMyDay,
  renameCategory,
  setMessageCategory,
  setTodoStatus,
  updateTodo,
} from "@/app/dashboard/notes/actions";
import { ChatTimeline } from "@/components/notes/chat-timeline";
import { addDays, timeZone, useToday } from "@/components/notes/dates";
import { PasteModal } from "@/components/notes/paste-modal";
import { PlanCard } from "@/components/notes/plan-card";
import { TodoEditor, type TodoDraft } from "@/components/notes/todo-editor";
import { TodoPanel } from "@/components/notes/todo-panel";
import { PageHeader } from "@/components/page-header";
import type { Plan, PlanSuggestion } from "@/lib/notes/chat";
import type { NoteFacets, NoteMessage, NotePaste, NoteTodo } from "@/lib/notes/view";
import type { NoteTodoStatus } from "@/lib/supabase/types";

type Props = {
  ready: boolean;
  aiReady: boolean;
  defaultName: string;
  todos: NoteTodo[];
  messages: NoteMessage[];
  moreMessages: boolean;
  facets: NoteFacets;
  pastes: NotePaste[];
};

/** Topics shown as chips; the rest are a click away. */
const TOPIC_CHIPS = 12;

export function NotesView(props: Props) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const router = useRouter();
  const today = useToday();

  // The server's lists, until it sends new ones (after a paste, a refresh);
  // edits in between are made here first and confirmed by the action.
  const [from, setFrom] = useState({ todos: props.todos, messages: props.messages });
  const [todos, setTodos] = useState(props.todos);
  const [messages, setMessages] = useState(props.messages);
  const [more, setMore] = useState(props.moreMessages);
  const [resetKey, setResetKey] = useState(0);
  const [filter, setFilter] = useState<{ topic: string | null; conversation: string | null; search: string }>({
    topic: null,
    conversation: null,
    search: "",
  });
  if (from.todos !== props.todos || from.messages !== props.messages) {
    setFrom({ todos: props.todos, messages: props.messages });
    setTodos(props.todos);
    if (from.messages !== props.messages) {
      setMessages(props.messages);
      setMore(props.moreMessages);
      setFilter({ topic: null, conversation: null, search: "" });
      setResetKey((k) => k + 1);
    }
  }

  const [loadingMessages, setLoadingMessages] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [editing, setEditing] = useState<NoteTodo | null | undefined>(undefined);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [showPastes, setShowPastes] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const categories = useMemo(() => {
    const names = new Set(props.facets.categories.map((c) => c.name));
    for (const t of todos) names.add(t.category);
    return [...names];
  }, [props.facets.categories, todos]);
  const focus = useMemo(() => new Set(plan?.focus.map((f) => f.id) ?? []), [plan]);

  /* ---------------------------------------------------------- messages */

  const reload = async (next: typeof filter, offset = 0) => {
    setLoadingMessages(true);
    const result = await loadMessages({
      category: next.topic,
      conversation: next.conversation,
      search: next.search,
      offset,
    });
    setLoadingMessages(false);
    if (!result.ok) return void message.error(result.error);
    setMessages((current) => (offset ? [...current, ...result.messages] : result.messages));
    setMore(result.more);
    if (!offset) setResetKey((k) => k + 1);
  };

  const applyFilter = (patch: Partial<typeof filter>) => {
    const next = { ...filter, ...patch };
    setFilter(next);
    void reload(next);
  };

  const moveMessage = async (m: NoteMessage, category: string) => {
    const result = await setMessageCategory(m.id, category);
    if (!result.ok) {
      message.error(result.error);
      return false;
    }
    setMessages((list) =>
      filter.topic && filter.topic !== category
        ? list.filter((x) => x.id !== m.id)
        : list.map((x) => (x.id === m.id ? { ...x, category } : x)),
    );
    message.success(`Moved to ${category}.`);
    router.refresh();
    return true;
  };

  /* ------------------------------------------------------------ to-dos */

  const replace = (changed: NoteTodo[]) =>
    setTodos((list) => {
      const byId = new Map(changed.map((t) => [t.id, t]));
      return list.map((t) => byId.get(t.id) ?? t);
    });

  const changeStatus = async (todo: NoteTodo, status: NoteTodoStatus, undo?: string) => {
    const before = todos;
    replace([{ ...todo, status, doneAt: status === "done" ? new Date().toISOString() : null }]);
    const result = await setTodoStatus([todo.id], status);
    if (!result.ok) {
      setTodos(before);
      return void message.error(result.error);
    }
    replace(result.todos);
    if (undo) {
      message.open({
        type: "success",
        content: (
          <span>
            {undo}{" "}
            <a
              onClick={async () => {
                const back = await setTodoStatus([todo.id], "open");
                if (back.ok) replace(back.todos);
                message.destroy(todo.id);
              }}
            >
              Undo
            </a>
          </span>
        ),
        key: todo.id,
      });
    }
  };

  const quickAdd = async (title: string) => {
    const result = await addTodo({ title, category: filter.topic ?? undefined });
    if (!result.ok) {
      message.error(result.error);
      return false;
    }
    setTodos((list) => [result.todo, ...list]);
    return true;
  };

  const save = async (draft: TodoDraft) => {
    const result = editing ? await updateTodo(editing.id, draft) : await addTodo(draft);
    if (!result.ok) {
      message.error(result.error);
      return false;
    }
    setTodos((list) => (editing ? list.map((t) => (t.id === result.todo.id ? result.todo : t)) : [result.todo, ...list]));
    return true;
  };

  /* -------------------------------------------------------------- plan */

  const runPlan = async () => {
    setPlanning(true);
    try {
      const result = await planMyDay(timeZone());
      if (!result.ok) return void message.error(result.error);
      setPlan(result.plan);
      setAdded(new Set());
    } catch {
      message.error("Planning took too long. Try again.");
    } finally {
      setPlanning(false);
    }
  };

  const addSuggestion = async (s: PlanSuggestion) => {
    const result = await addTodo({ ...s, due_on: s.due, suggested: true });
    if (!result.ok) return void message.error(result.error);
    setTodos((list) => [result.todo, ...list]);
    setAdded((set) => new Set(set).add(s.title));
  };

  /* ------------------------------------------------------------- stats */

  const open = todos.filter((t) => t.status === "open");
  const dueToday = today ? open.filter((t) => t.due === today).length : null;
  const overdue = today ? open.filter((t) => t.due && t.due < today).length : null;
  const doneThisWeek = today ? todos.filter((t) => t.status === "done" && t.doneAt && t.doneAt.slice(0, 10) >= addDays(today, -6)).length : null;

  const topicChips = props.facets.categories.slice(0, TOPIC_CHIPS);
  const extraTopics = props.facets.categories.slice(TOPIC_CHIPS);
  const selectedHidden = filter.topic && !topicChips.some((c) => c.name === filter.topic);

  return (
    <>
      <PageHeader
        title="Chat notes"
        description="Paste a Slack or Teams conversation: it's cleaned, filed by day and topic, and its to-dos land on your list. Only you can see your notes."
        extra={
          <>
            <Button icon={<BulbOutlined />} onClick={runPlan} loading={planning} disabled={!props.ready || !props.aiReady}>
              Plan my day
            </Button>
            <Button type="primary" icon={<SnippetsOutlined />} onClick={() => setPasting(true)} disabled={!props.ready || !props.aiReady}>
              Paste a chat
            </Button>
          </>
        }
      />

      {!props.ready && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          title="Chat notes need a database update"
          description="Run supabase/schema parts 1 to 4 in the Supabase SQL editor; this page works once the note tables exist."
        />
      )}
      {props.ready && !props.aiReady && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }} title="The AI model isn't set up on this site, so chats can't be cleaned yet. Your to-dos still work." />
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 16 }}>
        <StatTile icon={<UnorderedListOutlined />} label="Open to-dos" value={open.length} />
        <StatTile icon={<ClockCircleOutlined />} label="Due today" value={dueToday} />
        <StatTile
          icon={<ExclamationCircleOutlined />}
          label="Overdue"
          value={overdue}
          tone={overdue ? token.colorError : undefined}
        />
        <StatTile icon={<CheckCircleOutlined />} label="Done in the last 7 days" value={doneThisWeek} />
      </div>

      {plan && (
        <PlanCard
          plan={plan}
          todos={todos}
          today={today}
          added={added}
          onAdd={addSuggestion}
          onAddAll={async () => {
            for (const s of plan.suggestions.filter((x) => !added.has(x.title))) await addSuggestion(s);
          }}
          onDone={(todo) => changeStatus(todo, "done")}
          onClose={() => setPlan(null)}
        />
      )}

      {props.facets.categories.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 14 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12.5, marginRight: 4 }}>
            Topics
          </Typography.Text>
          <Chip active={!filter.topic} onClick={() => applyFilter({ topic: null })} label="All" count={props.facets.total} />
          {topicChips.map((c) => (
            <Chip
              key={c.name}
              active={filter.topic === c.name}
              onClick={() => applyFilter({ topic: filter.topic === c.name ? null : c.name })}
              label={c.name}
              count={c.count}
            />
          ))}
          {selectedHidden && <Chip active onClick={() => applyFilter({ topic: null })} label={filter.topic as string} />}
          {extraTopics.length > 0 && (
            <Popover
              trigger="click"
              title="More topics"
              content={
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxWidth: 360 }}>
                  {extraTopics.map((c) => (
                    <Chip key={c.name} active={filter.topic === c.name} onClick={() => applyFilter({ topic: c.name })} label={c.name} count={c.count} />
                  ))}
                </div>
              }
            >
              <Button size="small" type="text">
                +{extraTopics.length} more
              </Button>
            </Popover>
          )}
          {filter.topic && (
            <RenameTopic
              key={filter.topic}
              name={filter.topic}
              open={renaming === filter.topic}
              onOpenChange={(open) => setRenaming(open ? filter.topic : null)}
              categories={categories}
              onRename={async (to) => {
                const result = await renameCategory(filter.topic as string, to);
                if (!result.ok) return void message.error(result.error);
                setRenaming(null);
                message.success(`Renamed to ${to}.`);
                setFilter((f) => ({ ...f, topic: to }));
                router.refresh();
              }}
            />
          )}
        </div>
      )}

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <TodoPanel
            todos={todos}
            today={today}
            focus={focus}
            topic={filter.topic}
            onToggle={(todo) => changeStatus(todo, todo.status === "done" ? "open" : "done")}
            onEdit={(todo) => setEditing(todo)}
            onDismiss={(todo) => changeStatus(todo, "dropped", "Dismissed.")}
            onQuickAdd={quickAdd}
          />
        </Col>
        <Col xs={24} xl={15}>
          <ChatTimeline
            messages={messages}
            more={more}
            loading={loadingMessages}
            today={today}
            facets={props.facets}
            topic={filter.topic}
            conversation={filter.conversation}
            search={filter.search}
            resetKey={resetKey}
            onConversation={(conversation) => applyFilter({ conversation })}
            onSearch={(search) => applyFilter({ search })}
            onTopic={(topic) => applyFilter({ topic })}
            onLoadEarlier={() => reload(filter, messages.length)}
            onMove={moveMessage}
            extra={
              <Button size="small" type="text" icon={<InboxOutlined />} onClick={() => setShowPastes(true)}>
                Pastes
              </Button>
            }
          />
        </Col>
      </Row>

      <PasteModal
        open={pasting}
        conversations={props.facets.conversations.map((c) => c.name)}
        defaultName={props.defaultName}
        today={today}
        onClose={(saved) => {
          setPasting(false);
          if (saved) router.refresh();
        }}
      />

      <TodoEditor todo={editing} categories={categories} defaultCategory={filter.topic} onSave={save} onClose={() => setEditing(undefined)} />

      <Drawer title="Your pastes" open={showPastes} onClose={() => setShowPastes(false)} size={420}>
        {props.pastes.length ? (
          props.pastes.map((p) => (
            <div key={p.id} style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "12px 0", borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {p.conversation || "Untitled conversation"}{" "}
                  <Tag bordered={false} style={{ marginInlineStart: 4 }}>
                    {p.source === "slack" ? "Slack" : p.source === "teams" ? "Teams" : "Other"}
                  </Tag>
                </div>
                <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
                  {new Date(p.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ·{" "}
                  {p.kept} kept · {p.duplicates} repeats · {p.todos} to-dos
                </Typography.Text>
              </div>
              <Popconfirm
                title="Remove this paste?"
                description="Its messages go; the to-dos it found stay on your list."
                okText="Remove"
                okButtonProps={{ danger: true }}
                onConfirm={async () => {
                  const result = await deletePaste(p.id);
                  if (!result.ok) return void message.error(result.error);
                  message.success("Removed.");
                  router.refresh();
                }}
              >
                <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Remove this paste" />
              </Popconfirm>
            </div>
          ))
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing pasted yet." />
        )}
      </Drawer>
    </>
  );
}

/** A KPI tile: label, value, and an icon so a coloured value never stands alone. */
function StatTile({ icon, label, value, tone }: { icon: ReactNode; label: string; value: number | null; tone?: string }) {
  const { token } = theme.useToken();
  return (
    <div
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        padding: "14px 16px",
        display: "flex",
        alignItems: "center",
        gap: 14,
      }}
    >
      <div
        style={{
          width: 38,
          height: 38,
          borderRadius: 10,
          display: "grid",
          placeItems: "center",
          background: tone ? "rgba(239, 68, 68, 0.12)" : "rgba(129, 140, 248, 0.12)",
          color: tone ?? "#818cf8",
          fontSize: 17,
        }}
      >
        {icon}
      </div>
      <div>
        <div style={{ fontSize: 12.5, color: token.colorTextSecondary }}>{label}</div>
        <div style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.2, color: token.colorText, fontVariantNumeric: "tabular-nums" }}>
          {value === null ? "–" : value.toLocaleString()}
        </div>
      </div>
    </div>
  );
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <Tag.CheckableTag checked={active} onChange={onClick} style={{ marginInlineEnd: 0, padding: "2px 10px", borderRadius: 999 }}>
      {label}
      {count !== undefined && <span style={{ opacity: 0.6, marginInlineStart: 6 }}>{count}</span>}
    </Tag.CheckableTag>
  );
}

function RenameTopic({
  name,
  open,
  onOpenChange,
  categories,
  onRename,
}: {
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: string[];
  onRename: (to: string) => Promise<void>;
}) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const merging = categories.some((c) => c !== name && c.toLowerCase() === value.trim().toLowerCase());
  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={onOpenChange}
      title={`Rename “${name}”`}
      content={
        <div style={{ width: 280 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={60} autoFocus />
            <Button
              type="primary"
              loading={saving}
              disabled={!value.trim() || value.trim() === name}
              onClick={async () => {
                setSaving(true);
                // Merging into an existing topic keeps that topic's spelling.
                const target = categories.find((c) => c !== name && c.toLowerCase() === value.trim().toLowerCase()) ?? value.trim();
                await onRename(target);
                setSaving(false);
              }}
            >
              {merging ? "Merge" : "Rename"}
            </Button>
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12, display: "block", marginTop: 6 }}>
            {merging ? "That topic exists: its messages and these become one." : "Renames it on every message and to-do."}
          </Typography.Text>
        </div>
      }
    >
      <Button size="small" type="text" icon={<EditOutlined />}>
        Rename
      </Button>
    </Popover>
  );
}
