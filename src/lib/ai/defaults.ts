/**
 * What generation uses until the super admin chooses otherwise. Mirrored by
 * the column defaults on generation_setting in 01_tables.sql.
 *
 * Client-safe on purpose: the settings and lab pages show these as the
 * fallback, so they must not drift from what the server sends.
 */
export const DEFAULT_MODEL = "openai/gpt-6-luna";

/** Leave reasoning to the model. See reasoningParam() for the alternatives. */
export const DEFAULT_REASONING = "default";

/**
 * Resume generation's own model: Claude, through the Anthropic API
 * (src/lib/ai/claude-models.ts). The OpenRouter model above is for
 * everything else — follow-up answers, job-page cleaning, the assistant.
 */
export const DEFAULT_RESUME_MODEL = "claude-opus-5-5";
export const DEFAULT_RESUME_EFFORT = "high";

/** Background generations one person may have running at once. */
export const MAX_RUNNING_JOBS = 6;

/**
 * When a running job is given up on. The builder page's maxDuration (300s)
 * bounds the background work; a row still "running" after that was cut off,
 * and is shown — and counted — as timed out.
 */
export const JOB_STALE_MS = 6 * 60_000;
