"use client";

import { HistoryOutlined, SearchOutlined, TagOutlined } from "@ant-design/icons";
import { AutoComplete, Avatar, Button, Card, Empty, Input, Popover, Select, Spin, Tag, Tooltip, Typography, theme } from "antd";
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { dayLabel } from "@/components/notes/dates";
import type { NoteFacets, NoteMessage } from "@/lib/notes/view";

/** Fixed order, so a name keeps its colour from one visit to the next. */
const AVATAR_COLORS = ["#6366f1", "#0ea5e9", "#14b8a6", "#f59e0b", "#ec4899", "#8b5cf6", "#22c55e", "#f97316"];

function avatarColor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";

const URL_PATTERN = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

/** The text as written, with its links clickable. */
function Body({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.55 }}>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noreferrer noopener">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </div>
  );
}

type Props = {
  messages: NoteMessage[];
  more: boolean;
  loading: boolean;
  today: string | null;
  facets: NoteFacets;
  topic: string | null;
  conversation: string | null;
  search: string;
  /** Bumped when the list is replaced rather than extended, to scroll to the newest. */
  resetKey: number;
  onConversation: (value: string | null) => void;
  onSearch: (value: string) => void;
  onTopic: (value: string | null) => void;
  onLoadEarlier: () => void;
  onMove: (message: NoteMessage, category: string) => Promise<boolean>;
  extra?: ReactNode;
};

/**
 * The cleaned chat: oldest at the top, newest at the bottom, a divider per
 * day, one name over a run of messages from the same person — the way the
 * chat itself reads.
 */
export function ChatTimeline(props: Props) {
  const { messages, more, loading, today, facets, topic, conversation, resetKey } = props;
  const { token } = theme.useToken();
  const scroller = useRef<HTMLDivElement>(null);

  // Oldest first for reading; the server sends newest first for paging.
  const ordered = useMemo(() => [...messages].reverse(), [messages]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [resetKey]);

  const items: ReactNode[] = [];
  let lastDay: string | null | undefined;
  let lastAuthor: string | null = null;
  let lastTime: string | null = null;
  for (const m of ordered) {
    if (m.day !== lastDay) {
      items.push(
        <div
          key={`day-${m.day ?? "none"}-${m.id}`}
          style={{ display: "flex", alignItems: "center", gap: 12, margin: "18px 0 8px", position: "sticky", top: 0, zIndex: 1 }}
        >
          <div style={{ flex: 1, height: 1, background: token.colorBorderSecondary }} />
          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: token.colorTextSecondary,
              background: token.colorBgElevated,
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: 999,
              padding: "2px 12px",
            }}
          >
            {dayLabel(m.day, today)}
          </span>
          <div style={{ flex: 1, height: 1, background: token.colorBorderSecondary }} />
        </div>,
      );
      lastAuthor = null;
    }
    // A new header when the speaker changes, or after a pause of a while.
    const continued = m.author === lastAuthor && (!m.time || !lastTime || minutesBetween(lastTime, m.time) < 10);
    items.push(
      <MessageRow
        key={m.id}
        message={m}
        continued={continued}
        showConversation={!conversation && facets.conversations.length > 1}
        categories={facets.categories.map((c) => c.name)}
        activeTopic={topic}
        onTopic={props.onTopic}
        onMove={props.onMove}
      />,
    );
    lastDay = m.day;
    lastAuthor = m.author;
    lastTime = m.time ?? lastTime;
  }

  return (
    <Card
      title={
        <span>
          Conversations{" "}
          <Typography.Text type="secondary" style={{ fontWeight: 400 }}>
            {facets.total.toLocaleString()} messages
          </Typography.Text>
        </span>
      }
      extra={props.extra}
      styles={{ body: { padding: 0 } }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "12px 16px", borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          placeholder="Search messages"
          defaultValue={props.search}
          onPressEnter={(e) => props.onSearch((e.target as HTMLInputElement).value)}
          onClear={() => props.onSearch("")}
          style={{ flex: "1 1 200px" }}
        />
        {facets.conversations.length > 0 && (
          <Select
            allowClear
            placeholder="All conversations"
            value={conversation ?? undefined}
            onChange={(value) => props.onConversation(value ?? null)}
            options={facets.conversations.map((c) => ({ value: c.name, label: `${c.name} · ${c.count}` }))}
            style={{ flex: "0 1 220px", minWidth: 160 }}
            popupMatchSelectWidth={false}
          />
        )}
      </div>

      <div ref={scroller} style={{ height: "calc(100vh - 330px)", minHeight: 360, overflowY: "auto", padding: "0 16px 16px", position: "relative" }}>
        {more && (
          <div style={{ textAlign: "center", paddingTop: 12 }}>
            <Button size="small" icon={<HistoryOutlined />} onClick={props.onLoadEarlier} loading={loading}>
              Load earlier
            </Button>
          </div>
        )}
        {loading && !messages.length ? (
          <div style={{ display: "grid", placeItems: "center", height: "100%" }}>
            <Spin />
          </div>
        ) : messages.length ? (
          items
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              props.search || topic || conversation
                ? "No messages match."
                : "No conversations yet. Copy a Slack or Teams thread and paste it here."
            }
            style={{ marginTop: 80 }}
          />
        )}
      </div>
    </Card>
  );
}

function minutesBetween(a: string, b: string) {
  const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return Math.abs(toMinutes(b) - toMinutes(a));
}

function MessageRow({
  message,
  continued,
  showConversation,
  categories,
  activeTopic,
  onTopic,
  onMove,
}: {
  message: NoteMessage;
  continued: boolean;
  showConversation: boolean;
  categories: string[];
  activeTopic: string | null;
  onTopic: (value: string | null) => void;
  onMove: (message: NoteMessage, category: string) => Promise<boolean>;
}) {
  const { token } = theme.useToken();
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState(message.category);

  const move = async () => {
    const name = target.trim();
    if (!name || name === message.category) return setMoving(false);
    if (await onMove(message, name)) setMoving(false);
  };

  const topicTag = (
    <Tag
      bordered={false}
      color={activeTopic === message.category ? "processing" : undefined}
      style={{ marginInlineEnd: 0, fontSize: 11.5, cursor: "pointer" }}
      onClick={() => onTopic(activeTopic === message.category ? null : message.category)}
    >
      {message.category}
    </Tag>
  );

  return (
    <div style={{ display: "flex", gap: 12, paddingTop: continued ? 2 : 12 }}>
      <div style={{ width: 34, flex: "0 0 34px", textAlign: "right" }}>
        {continued ? (
          message.time && (
            <Typography.Text type="secondary" style={{ fontSize: 10.5, lineHeight: "22px", opacity: 0.7 }}>
              {message.time}
            </Typography.Text>
          )
        ) : (
          <Avatar size={34} style={{ background: avatarColor(message.author), fontSize: 13, fontWeight: 600 }}>
            {initials(message.author)}
          </Avatar>
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {!continued && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8, marginBottom: 2 }}>
            <span style={{ fontWeight: 600, color: token.colorText }}>{message.author}</span>
            {message.time && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {message.time}
              </Typography.Text>
            )}
            {showConversation && message.conversation && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                in {message.conversation}
              </Typography.Text>
            )}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0, color: token.colorText }}>
            <Body text={message.body} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 4, flex: "0 0 auto" }}>
            {topicTag}
            <Popover
              trigger="click"
              open={moving}
              onOpenChange={(open) => {
                setMoving(open);
                if (open) setTarget(message.category);
              }}
              title="Move to topic"
              content={
                <div style={{ display: "flex", gap: 8, width: 280 }}>
                  <AutoComplete
                    value={target}
                    onChange={setTarget}
                    options={categories.filter((c) => c !== message.category).map((c) => ({ value: c }))}
                    filterOption={(input, option) => String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
                    style={{ flex: 1 }}
                    maxLength={60}
                    autoFocus
                  />
                  <Button type="primary" onClick={move}>
                    Move
                  </Button>
                </div>
              }
            >
              <Tooltip title="Move to another topic">
                <Button type="text" size="small" icon={<TagOutlined />} aria-label="Move to another topic" style={{ color: token.colorTextTertiary }} />
              </Tooltip>
            </Popover>
          </div>
        </div>
      </div>
    </div>
  );
}
