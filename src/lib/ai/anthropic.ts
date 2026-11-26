import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { claudePrice, type ClaudeEffort } from "@/lib/ai/claude-models";

/*
 * Resume generation through the Anthropic API — Claude, called directly, with
 * thinking on. Everything else the app asks a model (follow-up answers,
 * job-page cleaning, the assistant) still goes through OpenRouter.
 *
 * One call per attempt, shaped for writing a resume well:
 *   - adaptive thinking, with the super admin's effort setting;
 *   - structured output against the resume content schema, so the answer is
 *     JSON of the right shape (it is still validated against the profile);
 *   - the base prompt and the candidate's profile marked for the prompt
 *     cache, so a batch for one profile pays full price for them once;
 *   - streamed, so a long think never hits an HTTP timeout;
 *   - server-side fallback ("default"): if Claude declines on policy grounds,
 *     Anthropic re-runs the request on its recommended substitute inside the
 *     same call. Where a model has no fallback it simply runs alone.
 */

export function anthropicConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

let client: Anthropic | null = null;

function anthropic(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set, so resume generation is off.");
  client ??= new Anthropic({ apiKey });
  return client;
}

/** Room for the thinking and the resume JSON together. */
const MAX_TOKENS = 32_000;

/** Under the builder page's maxDuration, so a slow call fails here with a sentence. */
const TIMEOUT_MS = 130_000;

export type ClaudeCompletion = {
  /** The JSON text of the answer. */
  content: string;
  /** The model that answered — a fallback's, if the requested one declined. */
  model: string;
  /** Everything the model read, cached or not. */
  promptTokens: number;
  /** Everything it wrote, thinking included. */
  completionTokens: number;
  /** Of the prompt, how much was read from the cache. */
  cachedTokens: number;
  costUsd: number | null;
  /** The answer as sent, to hand back unchanged in a repair turn. */
  turn: Anthropic.Beta.BetaContentBlock[];
};

export async function completeClaudeJson(options: {
  model: string;
  /** null leaves the effort to the model. */
  effort: ClaudeEffort | null;
  system: string;
  /** The candidate's profile — the same for every job in a batch, so cached. */
  profile: string;
  /** The job description. */
  job: string;
  /** Earlier turns of this generation — a repair after output that didn't validate. */
  history?: Anthropic.Beta.BetaMessageParam[];
  schema: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<ClaudeCompletion> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;

  let message: Anthropic.Beta.BetaMessage;
  try {
    const stream = anthropic().beta.messages.stream(
      {
        model: options.model,
        max_tokens: MAX_TOKENS,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: {
          ...(options.effort ? { effort: options.effort } : {}),
          format: { type: "json_schema", schema: options.schema },
        },
        system: [{ type: "text", text: options.system, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: options.profile, cache_control: { type: "ephemeral" } },
              { type: "text", text: options.job },
            ],
          },
          ...(options.history ?? []),
        ],
      },
      // The abort bounds retries too, so one call never outlives its budget.
      { timeout: timeoutMs, maxRetries: 1, signal: AbortSignal.timeout(timeoutMs) },
    );
    message = await stream.finalMessage();
  } catch (error) {
    throw new Error(describe(error));
  }

  if (message.stop_reason === "refusal") {
    const category = message.stop_details?.category;
    throw new Error(`Claude declined to write this resume${category ? ` (${category})` : ""}. Try again, or check the job description.`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error("Claude ran out of room before finishing the resume — try a lower effort.");
  }

  const content = message.content
    .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  const usage = message.usage;
  const written = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const price = claudePrice(message.model);
  const costUsd = price
    ? (usage.input_tokens * price.input +
        written * price.input * 1.25 +
        read * price.cacheRead +
        usage.output_tokens * price.output) /
      1e6
    : null;

  return {
    content,
    model: message.model,
    promptTokens: usage.input_tokens + written + read,
    completionTokens: usage.output_tokens,
    cachedTokens: read,
    costUsd,
    turn: message.content,
  };
}

/** A sentence for the builder, from the SDK's typed errors. */
function describe(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return "The Anthropic API key was refused — check ANTHROPIC_API_KEY.";
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return "The Anthropic API key can't use this model.";
  }
  if (error instanceof Anthropic.NotFoundError) {
    return "Anthropic doesn't know that model — pick another on the Generation page.";
  }
  if (error instanceof Anthropic.RateLimitError) {
    return "Anthropic is rate-limiting the account — try again in a minute.";
  }
  if (error instanceof Anthropic.BadRequestError) {
    return `Anthropic refused the request: ${error.message}`;
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return "Claude took too long — try a lower effort.";
  }
  if (error instanceof Anthropic.APIError) {
    return `Anthropic error${error.status ? ` ${error.status}` : ""}: ${error.message}`;
  }
  if (error instanceof Error && error.name === "AbortError") return "Claude took too long — try a lower effort.";
  return error instanceof Error ? error.message : "The call to Claude failed.";
}
