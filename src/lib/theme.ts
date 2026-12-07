import { theme as antdTheme, type ThemeConfig } from "antd";

/**
 * The few brand values antd tokens can't carry — a gradient, the sidebar's
 * night tone — shared by the shell and the sign-in page so they cannot drift.
 * The suite's dark palette: every Trueward app uses the same values (and
 * globals.css carries them as variables for inline styles).
 */
export const BRAND = {
  primary: "#6366f1",
  /** The mark, the avatar and the sign-in glow. */
  gradient: "linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)",
  /** Slightly lifted at the bottom so a long sidebar doesn't read as a slab. */
  sider: "linear-gradient(180deg, #0b1120 0%, #111936 100%)",
  ink: "#e7ebf5",
  line: "#1d2640",
} as const;

const FONT =
  'var(--font-sans), -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

/**
 * One source of truth for design tokens.
 *
 * Antd derives its entire palette from `colorPrimary`, so overriding tokens
 * here is preferable to writing CSS against `.ant-*` class names — those are
 * hashed by cssinjs and change between minor versions.
 *
 * The direction: dark slate surfaces, one indigo accent, soft depth instead
 * of borders. Tables and cards lose their heavy lines; the eye lands on data.
 * antd runs its dark algorithm; the tokens below pin it to the suite's values.
 */
export const theme: ThemeConfig = {
  algorithm: antdTheme.darkAlgorithm,
  token: {
    colorPrimary: BRAND.primary,
    colorInfo: BRAND.primary,
    colorLink: "#818cf8",
    colorSuccess: "#22c55e",
    colorWarning: "#f59e0b",
    colorError: "#ef4444",
    colorText: BRAND.ink,
    colorTextSecondary: "#8f99b3",
    colorTextTertiary: "#6b7591",
    colorBorder: "#29344f",
    colorBorderSecondary: BRAND.line,
    colorBgBase: "#0a0f1d",
    colorBgLayout: "#0a0f1d",
    colorBgContainer: "#111729",
    colorBgElevated: "#182036",
    // Tooltips: a neutral slate rather than the blue antd derives from the base.
    colorBgSpotlight: "#29344f",
    // Disabled fields: the same slate, not a derived blue.
    colorBorderDisabled: "#29344f",
    borderRadius: 10,
    borderRadiusLG: 14,
    borderRadiusSM: 6,
    controlHeight: 36,
    fontFamily: FONT,
    boxShadowTertiary:
      "0 1px 2px rgba(0, 0, 0, 0.35), 0 2px 8px -2px rgba(0, 0, 0, 0.45)",
  },
  components: {
    Layout: {
      headerBg: "rgba(10, 15, 29, 0.78)",
      siderBg: "#0b1120",
      triggerBg: "#0e1530",
      bodyBg: "#0a0f1d",
      headerHeight: 60,
    },
    Menu: {
      darkItemBg: "transparent",
      darkSubMenuItemBg: "transparent",
      darkItemColor: "rgba(226, 232, 240, 0.7)",
      darkItemHoverBg: "rgba(148, 163, 184, 0.12)",
      darkItemSelectedBg: "rgba(129, 140, 248, 0.2)",
      darkItemSelectedColor: "#ffffff",
      itemBorderRadius: 10,
      itemMarginInline: 10,
      itemHeight: 42,
      // Section names in the sidebar: small, quiet, there to scan by.
      darkGroupTitleColor: "rgba(143, 153, 179, 0.7)",
      groupTitleFontSize: 11,
      groupTitleLineHeight: "28px",
    },
    Table: {
      headerBg: "#141b2f",
      headerColor: "#8f99b3",
      headerSplitColor: "transparent",
      rowHoverBg: "#161e36",
      borderColor: BRAND.line,
    },
    Card: {
      headerFontSize: 15,
    },
    Button: {
      fontWeight: 500,
      primaryShadow: "0 6px 16px -8px rgba(99, 102, 241, 0.7)",
    },
    Segmented: {
      itemSelectedColor: "#e7ebf5",
      itemSelectedBg: "#29344f",
      trackBg: "#0d1325",
    },
    Statistic: {
      titleFontSize: 13,
      contentFontSize: 28,
    },
    Tag: {
      defaultBg: "#1e2742",
    },
    Modal: {
      titleFontSize: 17,
      contentBg: "#141b2f",
      headerBg: "#141b2f",
      footerBg: "#141b2f",
    },
  },
};

/**
 * For what stands for paper — the resume sheet in the builder. The app is
 * dark, but a resume prints dark on white, so whatever stands for one stays
 * light: antd's default algorithm with the suite's light values, set on a
 * nested ConfigProvider around the sheet. Every token the dark theme above
 * overrides is overridden back here, since a nested theme inherits the rest.
 */
export const paperTheme: ThemeConfig = {
  algorithm: antdTheme.defaultAlgorithm,
  token: {
    colorPrimary: "#4f46e5",
    colorInfo: "#4f46e5",
    colorLink: "#4f46e5",
    colorSuccess: "#16a34a",
    colorWarning: "#d97706",
    colorError: "#dc2626",
    colorText: "#0f172a",
    colorTextSecondary: "#64748b",
    colorTextTertiary: "#94a3b8",
    colorBorder: "#e2e8f0",
    colorBorderSecondary: "#edf0f5",
    colorBgBase: "#ffffff",
    colorBgLayout: "#f5f7fb",
    colorBgContainer: "#ffffff",
    colorBgElevated: "#ffffff",
    colorBgSpotlight: "rgba(0, 0, 0, 0.85)",
  },
  components: {
    Tag: { defaultBg: "#f1f5f9" },
  },
};
