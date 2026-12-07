"use client";

import { BulbOutlined, CheckOutlined, CloseOutlined, PlusOutlined, StarFilled } from "@ant-design/icons";
import { Button, Card, Col, Row, Tag, Tooltip, Typography, theme } from "antd";
import type { ReactNode } from "react";

import { dueLabel } from "@/components/notes/dates";
import type { Plan, PlanSuggestion } from "@/lib/notes/chat";
import type { NoteTodo } from "@/lib/notes/view";

type Props = {
  plan: Plan;
  todos: NoteTodo[];
  today: string | null;
  /** Suggestions already added, by title. */
  added: Set<string>;
  onAdd: (suggestion: PlanSuggestion) => void;
  onAddAll: () => void;
  onDone: (todo: NoteTodo) => void;
  onClose: () => void;
};

/** What the model makes of the notes: where things stand, what first, what's missing. */
export function PlanCard({ plan, todos, today, added, onAdd, onAddAll, onDone, onClose }: Props) {
  const { token } = theme.useToken();
  const byId = new Map(todos.map((t) => [t.id, t]));
  const focus = plan.focus.flatMap((f) => {
    const todo = byId.get(f.id);
    return todo && todo.status === "open" ? [{ todo, reason: f.reason }] : [];
  });
  const stale = plan.stale.flatMap((s) => {
    const todo = byId.get(s.id);
    return todo && todo.status === "open" ? [{ todo, reason: s.reason }] : [];
  });
  const remaining = plan.suggestions.filter((s) => !added.has(s.title));

  const section = (title: ReactNode, body: ReactNode, extra?: ReactNode) => (
    <div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, minHeight: 24 }}>
        <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.06em", textTransform: "uppercase", color: token.colorTextSecondary }}>
          {title}
        </span>
        {extra}
      </div>
      {body}
    </div>
  );

  const line = (key: string, main: ReactNode, sub: ReactNode, action?: ReactNode) => (
    <div key={key} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "6px 0", borderTop: `1px solid ${token.colorBorderSecondary}` }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ lineHeight: 1.45 }}>{main}</div>
        <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
          {sub}
        </Typography.Text>
      </div>
      {action}
    </div>
  );

  const quiet = (text: string) => (
    <Typography.Text type="secondary" style={{ fontSize: 13 }}>
      {text}
    </Typography.Text>
  );

  return (
    <Card
      style={{ marginBottom: 16, borderColor: "rgba(129, 140, 248, 0.35)" }}
      title={
        <span>
          <BulbOutlined style={{ color: token.colorPrimary, marginRight: 8 }} />
          Your plan for today
        </span>
      }
      extra={<Button type="text" size="small" icon={<CloseOutlined />} onClick={onClose} aria-label="Close the plan" />}
    >
      {plan.summary && <Typography.Paragraph style={{ fontSize: 14.5, marginBottom: 20 }}>{plan.summary}</Typography.Paragraph>}
      <Row gutter={[24, 20]}>
        <Col xs={24} lg={8}>
          {section(
            "Do first",
            focus.length
              ? focus.map(({ todo, reason }, i) =>
                  line(
                    todo.id,
                    <span>
                      <span style={{ color: token.colorTextTertiary, marginRight: 6 }}>{i + 1}.</span>
                      {todo.title}
                    </span>,
                    reason,
                    <StarFilled style={{ color: token.colorWarning, marginTop: 4 }} aria-hidden />,
                  ),
                )
              : quiet("Nothing on your list stands out."),
          )}
        </Col>
        <Col xs={24} lg={10}>
          {section(
            "Suggested next",
            remaining.length
              ? remaining.map((s) =>
                  line(
                    s.title,
                    <span>
                      {s.title}
                      {s.priority === "high" && (
                        <Tag bordered={false} color="error" style={{ marginInlineStart: 6, fontSize: 11 }}>
                          High
                        </Tag>
                      )}
                      {s.due && (
                        <Typography.Text type="secondary" style={{ fontSize: 12, marginInlineStart: 6 }}>
                          {dueLabel(s.due, today)}
                        </Typography.Text>
                      )}
                    </span>,
                    s.why || s.detail,
                    <Tooltip title="Add to my to-dos">
                      <Button size="small" icon={<PlusOutlined />} onClick={() => onAdd(s)} aria-label={`Add “${s.title}”`} />
                    </Tooltip>,
                  ),
                )
              : quiet(plan.suggestions.length ? "All added." : "Nothing missing from your list."),
            remaining.length > 1 ? (
              <Button size="small" type="link" onClick={onAddAll} style={{ paddingInline: 0 }}>
                Add all
              </Button>
            ) : undefined,
          )}
        </Col>
        <Col xs={24} lg={6}>
          {section(
            "Looks finished",
            stale.length
              ? stale.map(({ todo, reason }) =>
                  line(
                    todo.id,
                    todo.title,
                    reason,
                    <Tooltip title="Mark done">
                      <Button size="small" icon={<CheckOutlined />} onClick={() => onDone(todo)} aria-label={`Mark “${todo.title}” done`} />
                    </Tooltip>,
                  ),
                )
              : quiet("Nothing to close."),
          )}
        </Col>
      </Row>
    </Card>
  );
}
