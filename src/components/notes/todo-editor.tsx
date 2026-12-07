"use client";

import { AutoComplete, Button, DatePicker, Form, Input, Modal, Segmented } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useState } from "react";

import type { NoteTodo } from "@/lib/notes/view";
import type { NoteTodoPriority } from "@/lib/supabase/types";

export type TodoDraft = {
  title: string;
  detail: string | null;
  category: string;
  due_on: string | null;
  priority: NoteTodoPriority;
};

type Props = {
  /** The to-do being edited; null for a new one; undefined when closed. */
  todo: NoteTodo | null | undefined;
  categories: string[];
  defaultCategory: string | null;
  onSave: (draft: TodoDraft) => Promise<boolean>;
  onClose: () => void;
};

export function TodoEditor({ todo, categories, defaultCategory, onSave, onClose }: Props) {
  return (
    <Modal open={todo !== undefined} title={todo ? "Edit to-do" : "New to-do"} footer={null} destroyOnHidden onCancel={onClose} width={520}>
      {todo !== undefined && (
        <EditorForm key={todo?.id ?? "new"} todo={todo} categories={categories} defaultCategory={defaultCategory} onSave={onSave} onClose={onClose} />
      )}
    </Modal>
  );
}

type Values = { title: string; detail?: string; category?: string; due?: Dayjs | null; priority: NoteTodoPriority };

function EditorForm({ todo, categories, defaultCategory, onSave, onClose }: Omit<Props, "todo"> & { todo: NoteTodo | null }) {
  const [form] = Form.useForm<Values>();
  const [saving, setSaving] = useState(false);

  const submit = async (values: Values) => {
    setSaving(true);
    const ok = await onSave({
      title: values.title,
      detail: values.detail?.trim() || null,
      category: values.category?.trim() || "General",
      due_on: values.due ? values.due.format("YYYY-MM-DD") : null,
      priority: values.priority,
    });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Form
      form={form}
      layout="vertical"
      requiredMark={false}
      onFinish={submit}
      initialValues={{
        title: todo?.title ?? "",
        detail: todo?.detail ?? "",
        category: todo?.category ?? defaultCategory ?? "General",
        due: todo?.due ? dayjs(todo.due) : null,
        priority: todo?.priority ?? "normal",
      }}
    >
      <Form.Item name="title" label="What" rules={[{ required: true, whitespace: true, message: "Say what to do." }]}>
        <Input maxLength={300} autoFocus />
      </Form.Item>
      <Form.Item name="detail" label="Detail">
        <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} />
      </Form.Item>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <Form.Item name="category" label="Topic" style={{ flex: "1 1 180px" }}>
          <AutoComplete
            options={categories.map((c) => ({ value: c }))}
            filterOption={(input, option) => String(option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
            maxLength={60}
          />
        </Form.Item>
        <Form.Item name="due" label="Due" style={{ flex: "0 1 170px" }}>
          <DatePicker format="ddd, MMM D" style={{ width: "100%" }} />
        </Form.Item>
      </div>
      <Form.Item name="priority" label="Priority">
        <Segmented
          options={[
            { value: "high", label: "High" },
            { value: "normal", label: "Normal" },
            { value: "low", label: "Low" },
          ]}
        />
      </Form.Item>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="primary" htmlType="submit" loading={saving}>
          {todo ? "Save" : "Add"}
        </Button>
      </div>
    </Form>
  );
}
