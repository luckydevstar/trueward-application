"use client";

import { CheckCircleFilled, LockOutlined } from "@ant-design/icons";
import { Alert, AutoComplete, Button, Form, Input, Modal, Segmented, Statistic, Tag, Typography, theme } from "antd";
import { useEffect, useState } from "react";

import { pasteChat } from "@/app/dashboard/notes/actions";
import { dayLabel, timeZone } from "@/components/notes/dates";
import { CHUNK_CHARS, MAX_PASTE } from "@/lib/notes/chat";
import type { NoteSource } from "@/lib/supabase/types";

const NAME_KEY = "trueward.notes.myName";
const SOURCE_KEY = "trueward.notes.source";

type Result = Extract<Awaited<ReturnType<typeof pasteChat>>, { ok: true }>;

type Props = {
  open: boolean;
  conversations: string[];
  defaultName: string;
  today: string | null;
  onClose: (saved: boolean) => void;
};

export function PasteModal({ open, onClose, ...rest }: Props) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <Modal
      open={open}
      title="Paste a chat"
      width={760}
      footer={null}
      destroyOnHidden
      mask={{ closable: !busy }}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => onClose(saved)}
      afterOpenChange={(visible) => {
        if (!visible) setSaved(false);
      }}
    >
      {open && <PasteForm {...rest} onBusy={setBusy} onSaved={() => setSaved(true)} onDone={() => onClose(true)} onCancel={() => onClose(saved)} />}
    </Modal>
  );
}

/** Mounted only while the dialog is open, so it can read localStorage as it starts. */
function PasteForm({
  conversations,
  defaultName,
  today,
  onBusy,
  onSaved,
  onDone,
  onCancel,
}: Omit<Props, "open" | "onClose"> & { onBusy: (busy: boolean) => void; onSaved: () => void; onDone: () => void; onCancel: () => void }) {
  const { token } = theme.useToken();
  const [source, setSource] = useState<NoteSource>(() => (localStorage.getItem(SOURCE_KEY) as NoteSource | null) ?? "slack");
  const [conversation, setConversation] = useState("");
  const [myName, setMyName] = useState(() => localStorage.getItem(NAME_KEY) ?? defaultName);
  const [text, setText] = useState("");
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!running) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  const parts = Math.max(1, Math.ceil(text.length / CHUNK_CHARS));

  const submit = async () => {
    if (!text.trim()) return setError("Paste a conversation first.");
    localStorage.setItem(NAME_KEY, myName.trim());
    localStorage.setItem(SOURCE_KEY, source);
    setError(null);
    setElapsed(0);
    setRunning(true);
    onBusy(true);
    try {
      const outcome = await pasteChat({ text, source, conversation, myName, timeZone: timeZone() });
      if (outcome.ok) {
        setResult(outcome);
        onSaved();
      } else setError(outcome.error);
    } catch {
      setError("That took too long or the connection dropped. What was saved is kept; paste it again and repeats are skipped.");
    } finally {
      setRunning(false);
      onBusy(false);
    }
  };

  if (result) {
    const range =
      result.from && result.to
        ? result.from === result.to
          ? dayLabel(result.from, today)
          : `${dayLabel(result.from, today)} – ${dayLabel(result.to, today)}`
        : null;
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
          <CheckCircleFilled style={{ color: token.colorSuccess, fontSize: 22 }} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>
              {result.kept ? "Saved and filed" : "Nothing new in that paste"}
            </div>
            <Typography.Text type="secondary">
              {result.kept
                ? `${range ? `${range}. ` : ""}Read in ${result.parts} part${result.parts === 1 ? "" : "s"}.`
                : "Every message in it was already in your notes."}
            </Typography.Text>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginBottom: 16 }}>
          <Tile label="Messages kept" value={result.kept} />
          <Tile label="Repeats skipped" value={result.duplicates} />
          <Tile label="Clutter lines removed" value={result.dropped} />
          <Tile label="New to-dos" value={result.todos} />
        </div>
        {result.failedParts > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            title={`${result.failedParts} of ${result.parts} parts couldn't be read.`}
            description="Paste the same text again in a minute: what was saved is skipped and only the missing part is added."
          />
        )}
        {result.categories.length > 0 && (
          <div style={{ marginBottom: 20 }}>
            <Typography.Text type="secondary" style={{ display: "block", marginBottom: 6 }}>
              Topics
            </Typography.Text>
            {result.categories.map((c) => (
              <Tag key={c} bordered={false} color="processing" style={{ marginBottom: 6 }}>
                {c}
              </Tag>
            ))}
          </div>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button
            onClick={() => {
              setResult(null);
              setText("");
            }}
          >
            Paste another
          </Button>
          <Button type="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Form layout="vertical" requiredMark={false} onFinish={submit} disabled={running}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <Form.Item label="From" style={{ marginBottom: 12 }}>
          <Segmented
            value={source}
            onChange={(v) => setSource(v as NoteSource)}
            options={[
              { value: "slack", label: "Slack" },
              { value: "teams", label: "Teams" },
              { value: "other", label: "Other" },
            ]}
          />
        </Form.Item>
        <Form.Item label="Conversation" style={{ flex: "1 1 180px", marginBottom: 12 }} tooltip="The channel, chat or person. Optional; lets you filter by it later.">
          <AutoComplete
            value={conversation}
            onChange={setConversation}
            options={conversations.map((c) => ({ value: c }))}
            filterOption={(input, option) => String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
            placeholder="#backend, Dana Lee…"
            maxLength={200}
          />
        </Form.Item>
        <Form.Item label="Your name in this chat" style={{ flex: "1 1 180px", marginBottom: 12 }} tooltip="How the chat shows you, so the to-dos found are yours. Remembered on this device.">
          <Input value={myName} onChange={(e) => setMyName(e.target.value)} placeholder="As it appears in the chat" maxLength={120} />
        </Form.Item>
      </div>
      <Form.Item style={{ marginBottom: 8 }}>
        <Input.TextArea
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoSize={{ minRows: 10, maxRows: 18 }}
          placeholder="Select the messages in Slack or Teams, copy, and paste here — timestamps, reactions, “joined the channel” lines and all. Repeats of what you've pasted before are skipped."
          showCount
          maxLength={MAX_PASTE}
          autoFocus
        />
      </Form.Item>
      <Typography.Text type="secondary" style={{ fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
        <LockOutlined /> Only you can see your notes. The text is sent to the AI model to be cleaned, and is not kept in any log.
      </Typography.Text>
      {error && <Alert type="error" showIcon title={error} style={{ marginTop: 12 }} />}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginTop: 16 }}>
        {running && (
          <Typography.Text type="secondary">
            Cleaning{parts > 1 ? ` ${parts} parts` : ""}… {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </Typography.Text>
        )}
        <Button onClick={onCancel} disabled={running}>
          Cancel
        </Button>
        <Button type="primary" htmlType="submit" loading={running} disabled={!text.trim()}>
          Clean and save
        </Button>
      </div>
    </Form>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  const { token } = theme.useToken();
  return (
    <div style={{ background: token.colorFillQuaternary, borderRadius: token.borderRadius, padding: "10px 14px" }}>
      <Statistic title={label} value={value} styles={{ content: { fontSize: 22, fontWeight: 600 } }} />
    </div>
  );
}
