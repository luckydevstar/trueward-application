"use client";

import {
  CloseOutlined,
  EditOutlined,
  FlagFilled,
  MessageOutlined,
  PlusOutlined,
  StarFilled,
} from "@ant-design/icons";
import { Button, Card, Checkbox, Empty, Input, Segmented, Tag, Tooltip, Typography, theme } from "antd";
import { useMemo, useState } from "react";

import { DUE_GROUPS, dayLabel, dueGroup, dueLabel, type DueGroup } from "@/components/notes/dates";
import type { NoteTodo } from "@/lib/notes/view";

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 } as const;

type Props = {
  todos: NoteTodo[];
  today: string | null;
  /** The plan's "do first" picks, starred in the list. */
  focus: Set<string>;
  topic: string | null;
  onToggle: (todo: NoteTodo) => void;
  onEdit: (todo: NoteTodo | null) => void;
  onDismiss: (todo: NoteTodo) => void;
  onQuickAdd: (title: string) => Promise<boolean>;
};

/**
 * The to-do list, grouped by when each is due. Open ones by default; the
 * last two weeks' finished ones a click away.
 */
export function TodoPanel({ todos, today, focus, topic, onToggle, onEdit, onDismiss, onQuickAdd }: Props) {
  const { token } = theme.useToken();
  const [view, setView] = useState<"open" | "done">("open");
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);

  const inTopic = useMemo(() => todos.filter((t) => !topic || t.category === topic), [todos, topic]);
  const open = inTopic.filter((t) => t.status === "open");
  const done = inTopic.filter((t) => t.status === "done");

  const groups = useMemo(() => {
    const byGroup = new Map<DueGroup, NoteTodo[]>();
    for (const todo of open) {
      const key = dueGroup(todo.due, today);
      byGroup.set(key, [...(byGroup.get(key) ?? []), todo]);
    }
    for (const list of byGroup.values()) {
      list.sort(
        (a, b) =>
          Number(focus.has(b.id)) - Number(focus.has(a.id)) ||
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
          b.createdAt.localeCompare(a.createdAt),
      );
    }
    return DUE_GROUPS.map((g) => ({ ...g, items: byGroup.get(g.key) ?? [] })).filter((g) => g.items.length);
  }, [open, today, focus]);

  const add = async () => {
    const title = draft.trim();
    if (!title) return;
    setAdding(true);
    if (await onQuickAdd(title)) setDraft("");
    setAdding(false);
  };

  const row = (todo: NoteTodo) => {
    const finished = todo.status === "done";
    const overdue = !finished && !!todo.due && !!today && todo.due < today;
    return (
      <div
        key={todo.id}
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: 10,
          padding: "9px 10px",
          borderRadius: token.borderRadius,
          background: focus.has(todo.id) ? "rgba(129, 140, 248, 0.08)" : undefined,
        }}
      >
        <Checkbox checked={finished} onChange={() => onToggle(todo)} style={{ marginTop: 2 }} aria-label={finished ? "Mark as not done" : "Mark as done"} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              color: finished ? token.colorTextTertiary : token.colorText,
              textDecoration: finished ? "line-through" : undefined,
              lineHeight: 1.45,
              wordBreak: "break-word",
            }}
          >
            {focus.has(todo.id) && (
              <Tooltip title="Do first, says the plan">
                <StarFilled style={{ color: token.colorWarning, marginRight: 6, fontSize: 12 }} />
              </Tooltip>
            )}
            {todo.title}
          </div>
          {todo.detail && (
            <Typography.Text type="secondary" style={{ fontSize: 12.5, display: "block", marginTop: 2 }}>
              {todo.detail}
            </Typography.Text>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 6 }}>
            {todo.due && (
              <Typography.Text style={{ fontSize: 12, color: overdue ? token.colorError : token.colorTextSecondary }}>
                {overdue ? "Overdue · " : ""}
                {dueLabel(todo.due, today)}
              </Typography.Text>
            )}
            {todo.priority === "high" && (
              <Tag bordered={false} color="error" icon={<FlagFilled />} style={{ marginInlineEnd: 0, fontSize: 11.5 }}>
                High
              </Tag>
            )}
            {todo.priority === "low" && (
              <Tag bordered={false} style={{ marginInlineEnd: 0, fontSize: 11.5 }}>
                Low
              </Tag>
            )}
            <Tag bordered={false} color="processing" style={{ marginInlineEnd: 0, fontSize: 11.5 }}>
              {todo.category}
            </Tag>
            {todo.from && (
              <Tooltip
                title={
                  <div style={{ maxWidth: 320 }}>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                      {todo.from.author} · {dayLabel(todo.from.day, today)}
                    </div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{todo.from.body}</div>
                  </div>
                }
              >
                <MessageOutlined style={{ color: token.colorTextTertiary, fontSize: 12 }} aria-label="From a chat message" />
              </Tooltip>
            )}
            {todo.origin === "suggested" && (
              <Typography.Text type="secondary" style={{ fontSize: 11.5 }}>
                suggested
              </Typography.Text>
            )}
          </div>
        </div>
        {!finished && (
          <div style={{ display: "flex", gap: 2 }}>
            <Tooltip title="Edit">
              <Button type="text" size="small" icon={<EditOutlined />} onClick={() => onEdit(todo)} aria-label="Edit" />
            </Tooltip>
            <Tooltip title="Dismiss — it won't come back from the same chat">
              <Button type="text" size="small" icon={<CloseOutlined />} onClick={() => onDismiss(todo)} aria-label="Dismiss" />
            </Tooltip>
          </div>
        )}
      </div>
    );
  };

  return (
    <Card
      title={
        <span>
          To-dos{" "}
          <Typography.Text type="secondary" style={{ fontWeight: 400 }}>
            {open.length}
          </Typography.Text>
        </span>
      }
      extra={
        <Segmented
          size="small"
          value={view}
          onChange={(v) => setView(v as "open" | "done")}
          options={[
            { value: "open", label: "Open" },
            { value: "done", label: `Done (${done.length})` },
          ]}
        />
      }
      styles={{ body: { padding: 12 } }}
    >
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPressEnter={add}
          placeholder={topic ? `Add a to-do in ${topic}…` : "Add a to-do and press Enter"}
          maxLength={300}
          disabled={adding}
        />
        <Tooltip title="Add with a date, priority and detail">
          <Button icon={<PlusOutlined />} onClick={() => onEdit(null)} aria-label="Add with details" />
        </Tooltip>
      </div>

      <div style={{ maxHeight: "calc(100vh - 330px)", minHeight: 280, overflowY: "auto", marginInline: -4, paddingInline: 4 }}>
        {view === "open" ? (
          groups.length ? (
            groups.map((group) => (
              <div key={group.key} style={{ marginTop: 10 }}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: group.key === "overdue" ? token.colorError : token.colorTextSecondary,
                    padding: "0 10px 4px",
                  }}
                >
                  {group.label} · {group.items.length}
                </div>
                {group.items.map(row)}
              </div>
            ))
          ) : (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={topic ? `Nothing open in ${topic}.` : "Nothing open. Paste a chat and its to-dos land here."}
              style={{ margin: "40px 0" }}
            />
          )
        ) : done.length ? (
          done.map(row)
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing finished in the last two weeks." style={{ margin: "40px 0" }} />
        )}
      </div>
    </Card>
  );
}
