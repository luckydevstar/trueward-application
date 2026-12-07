"use client";

import {
  AlignLeftOutlined,
  MenuOutlined,
  SettingOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import {
  Button,
  Checkbox,
  Divider,
  Dropdown,
  Segmented,
  Select,
  Slider,
  Space,
  Tooltip,
  Typography,
} from "antd";

import { FONTS } from "@/lib/pdf/fonts";
import { ACCENT_CSS, ACCENT_NAMES } from "@/lib/pdf/resume-pdf";
import { TEMPLATES, templateSpec, type TemplateSpec } from "@/lib/pdf/templates";
import {
  HEADER_FIELD_LABELS,
  resolveHeaderFields,
} from "@/lib/resume-header";
import { DEFAULT_STYLE } from "@/lib/resume-style";
import type { ResumeStyle } from "@/lib/supabase/types";

/**
 * Re-exported so the builder keeps importing its style vocabulary from one
 * place. Imported above as well — a bare `export … from` re-exports without
 * binding the name locally, and this file uses both.
 */
export { TEMPLATES };
export const ACCENTS = ACCENT_NAMES;

/** Defined beside the server's style helpers, which need it too; re-exported for the builder. */
export { DEFAULT_STYLE };

type Props = {
  template: string;
  style: ResumeStyle;
  /** What this account may choose from — see src/lib/style-access.ts. */
  templates: TemplateSpec[];
  accents: string[];
  onTemplateChange: (template: string) => void;
  onStyleChange: (next: ResumeStyle) => void;
};

/**
 * A single horizontal control strip rather than a panel.
 *
 * These controls are adjusted while watching the preview, so the builder sets
 * it directly above the preview, in the column that stays pinned — a stacked
 * card pushed the preview down and made every adjustment a scroll. `flexWrap`
 * keeps it honest on narrow screens instead of overflowing.
 */
export function ResumeStyleToolbar({
  template,
  style,
  templates,
  accents,
  onTemplateChange,
  onStyleChange,
}: Props) {
  const patch = (values: Partial<ResumeStyle>) =>
    onStyleChange({ ...style, ...values });

  const fields = resolveHeaderFields(style.header);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 4,
        rowGap: 8,
        padding: "8px 12px",
        background: "var(--tw-surface)",
        border: "1px solid var(--tw-line-strong)",
        borderRadius: 8,
      }}
    >
      <Field label="Template">
        <Select
          size="small"
          value={template}
          onChange={onTemplateChange}
          style={{ width: 150 }}
          // A dropdown rather than a segmented control: two dozen templates
          // with a sentence each don't fit on one strip, and the hint is what
          // makes them choosable without rendering each in turn. Searchable by
          // name or hint ("serif", "icons", "timeline"), and wide enough for
          // the hint to read as a sentence.
          popupMatchSelectWidth={340}
          listHeight={420}
          showSearch={{ optionFilterProp: ["label", "title"] }}
          options={templates.map((t) => ({ value: t.id, label: t.label, title: t.hint }))}
          optionRender={(option) => (
            <div style={{ whiteSpace: "normal", lineHeight: 1.35, padding: "2px 0" }}>
              <div>{option.label}</div>
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {option.data.title}
              </Typography.Text>
            </div>
          )}
        />
      </Field>

      <Bar />

      <Field label="Header">
        <Space.Compact size="small">
          <Segmented
            size="small"
            value={style.headerPosition ?? "center"}
            onChange={(v) => patch({ headerPosition: v as "left" | "center" })}
            options={["left", "center"]}
          />
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            popupRender={() => (
              <div
                style={{
                  background: "var(--tw-elevated)",
                  border: "1px solid var(--tw-line-strong)",
                  borderRadius: 8,
                  padding: 12,
                  boxShadow: "0 6px 16px rgba(0, 0, 0, 0.45)",
                }}
              >
                <Typography.Text
                  type="secondary"
                  style={{ fontSize: 11, display: "block", marginBottom: 8 }}
                >
                  Show in header
                </Typography.Text>
                <Space orientation="vertical" size={4}>
                  {HEADER_FIELD_LABELS.map(({ key, label }) => (
                    <Checkbox
                      key={key}
                      checked={fields[key]}
                      onChange={(e) =>
                        patch({ header: { ...fields, [key]: e.target.checked } })
                      }
                    >
                      {label}
                    </Checkbox>
                  ))}
                </Space>
              </div>
            )}
          >
            <Button size="small" icon={<SettingOutlined />} />
          </Dropdown>
        </Space.Compact>
      </Field>

      <Bar />

      <Field label="Font">
        <Select
          size="small"
          // Unset follows the template, which is where each one's typeface
          // was chosen; picking one here overrides it.
          value={style.font ?? templateSpec(template).font}
          onChange={(font) => patch({ font })}
          style={{ width: 140 }}
          popupMatchSelectWidth={180}
          options={(["Sans", "Serif"] as const).map((kind) => ({
            label: kind,
            options: FONTS.filter((f) => f.kind === kind).map((f) => ({ value: f.id, label: f.label })),
          }))}
        />
      </Field>

      <Bar />

      <Field label="Accent">
        {/* Swatches rather than names: nine colours read faster than nine words. */}
        <div style={{ display: "flex", gap: 5, padding: "3px 2px" }}>
          {accents.map((name) => {
            const selected = (style.accent ?? "slate") === name;
            return (
              <Tooltip key={name} title={name}>
                <button
                  type="button"
                  aria-label={`Accent ${name}`}
                  aria-pressed={selected}
                  onClick={() => patch({ accent: name })}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 999,
                    border: "none",
                    padding: 0,
                    cursor: "pointer",
                    background: ACCENT_CSS[name],
                    // The swatch is the colour as printed; on the dark strip its
                    // ring is lifted toward white so the deep accents still show.
                    boxShadow: selected
                      ? `0 0 0 2px var(--tw-surface), 0 0 0 4px color-mix(in srgb, ${ACCENT_CSS[name]} 55%, #fff)`
                      : "inset 0 0 0 1px rgba(255, 255, 255, 0.14)",
                  }}
                />
              </Tooltip>
            );
          })}
        </div>
      </Field>

      <Bar />

      <Field label="Body text">
        <Segmented
          size="small"
          value={style.justify ? "justify" : "left"}
          onChange={(v) => patch({ justify: v === "justify" })}
          options={[
            { value: "left", icon: <AlignLeftOutlined /> },
            { value: "justify", icon: <MenuOutlined /> },
          ]}
        />
      </Field>

      <Bar />

      <Field label={`Size ${style.fontScale ?? 100}%`}>
        <Slider
          min={80}
          max={120}
          value={style.fontScale ?? 100}
          onChange={(v) => patch({ fontScale: v })}
          style={{ width: 96, margin: "0 8px" }}
          tooltip={{ open: false }}
        />
      </Field>

      <Bar />

      <Field label={`Leading ${(style.lineSpacing ?? 1.4).toFixed(2)}`}>
        <Slider
          min={1.1}
          max={1.8}
          step={0.05}
          value={style.lineSpacing ?? 1.4}
          onChange={(v) => patch({ lineSpacing: v })}
          style={{ width: 96, margin: "0 8px" }}
          tooltip={{ open: false }}
        />
      </Field>

      <div style={{ marginLeft: "auto" }}>
        <Tooltip title="Reset styling to defaults">
          <Button
            size="small"
            type="text"
            icon={<UndoOutlined />}
            onClick={() => onStyleChange(DEFAULT_STYLE)}
          />
        </Tooltip>
      </div>
    </div>
  );
}

/** Label above control, so the strip stays one row tall. */
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Typography.Text
        type="secondary"
        style={{ fontSize: 10, lineHeight: 1, paddingLeft: 2 }}
      >
        {label}
      </Typography.Text>
      {children}
    </div>
  );
}

const Bar = () => (
  <Divider orientation="vertical" style={{ height: 28, margin: "0 4px" }} />
);
