/**
 * Shared server-side AI integration for Buy-U AI Assist.
 * Primary: Google Gemini (gemini-3.5-flash-lite).
 * Backup: OpenRouter (openai/gpt-5-mini) for eligible provider failures when enabled.
 * NEVER import this module from client components.
 */

export type AiFeature = "listing_description" | "help_chatbot";
export type AiProvider = "gemini" | "openrouter";
export type AiFallbackReason = "gemini_429" | "gemini_5xx" | "gemini_network" | "gemini_timeout";

export interface AiUsageMetadata {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

export interface GeminiConfig {
  configured: boolean;
  apiKey: string;
  model: string;
}

export interface OpenRouterFallbackConfig {
  enabled: boolean;
  configured: boolean;
  apiKey: string;
  model: string;
}

export interface GeminiGenerateInput {
  feature?: AiFeature;
  systemInstruction: string;
  contents: Array<{ role: "user" | "model"; text: string }>;
  maxOutputTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
  thinkingLevel?: "minimal" | "low";
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type GeminiGenerateResult =
  | {
      ok: true;
      text: string;
      model: string;
      modelVersion?: string;
      provider: AiProvider;
      fallbackReason?: AiFallbackReason;
      usage?: AiUsageMetadata;
    }
  | {
      ok: false;
      code: "unconfigured" | "rate_limited" | "timeout" | "unavailable" | "bad_response";
      message: string;
    };

// API: GEMINI & OPENROUTER FALLBACK — Primary Google Gemini model + optional OpenRouter fallback configuration
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-5-mini";
const OPENROUTER_RESERVED_MS = 18_000;
const MIN_OPENROUTER_BUDGET_MS = 3_000;

export function getGeminiConfig(): GeminiConfig {
  if (typeof window !== "undefined") {
    throw new Error("Gemini AI service cannot be used in the browser.");
  }
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  const rawModel = (process.env.GEMINI_MODEL ?? "").trim();
  const model = /^[a-z0-9][a-z0-9._-]{1,63}$/i.test(rawModel) ? rawModel : DEFAULT_GEMINI_MODEL;
  return { configured: apiKey.length > 0, apiKey, model };
}

export function getOpenRouterFallbackConfig(): OpenRouterFallbackConfig {
  if (typeof window !== "undefined") {
    throw new Error("OpenRouter AI service cannot be used in the browser.");
  }
  const enabled = (process.env.AI_FALLBACK_ENABLED ?? "").trim().toLowerCase() === "true";
  const apiKey = (process.env.OPENROUTER_API_KEY ?? "").trim();
  const rawModel = (process.env.OPENROUTER_MODEL ?? "").trim();
  const model = /^[a-z0-9][a-z0-9._/-]{1,80}$/i.test(rawModel) ? rawModel : DEFAULT_OPENROUTER_MODEL;
  return { enabled, configured: enabled && apiKey.length > 0, apiKey, model };
}

// shortcut: in-memory per-instance rate limiter and in-flight lock; upgrade to durable DB/Redis limiter before multi-instance production scaling.
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const FEATURE_LIMITS: Record<AiFeature, number> = {
  listing_description: 15,
  help_chatbot: 25,
};
const usageLog = new Map<string, number[]>();
const inFlightKeys = new Set<string>();

export function acquireAiSlot(
  userId: string,
  feature: AiFeature
): { ok: true; release: () => void } | { ok: false; message: string; status: number } {
  const key = `${userId}:${feature}`;
  if (inFlightKeys.has(key)) {
    return { ok: false, status: 429, message: "A request is already in progress. Please wait for it to finish." };
  }
  const now = Date.now();
  const recent = (usageLog.get(key) ?? []).filter((ts) => now - ts < WINDOW_MS);
  if (recent.length >= FEATURE_LIMITS[feature]) {
    usageLog.set(key, recent);
    return { ok: false, status: 429, message: "You have reached the temporary AI usage limit. Please try again in a few minutes." };
  }
  recent.push(now);
  usageLog.set(key, recent);
  inFlightKeys.add(key);
  let released = false;
  return {
    ok: true,
    release: () => {
      if (!released) {
        released = true;
        inFlightKeys.delete(key);
      }
    },
  };
}

export function resetAiQuotaForTests(): void {
  usageLog.clear();
  inFlightKeys.clear();
}

function logAiTelemetry(entry: {
  feature?: AiFeature;
  provider: AiProvider;
  requestedModel: string;
  actualModel?: string;
  fallbackTriggered: boolean;
  fallbackReason?: AiFallbackReason;
  latencyMs: number;
  status: "ok" | "error";
  errorCode?: string;
  usage?: AiUsageMetadata;
}): void {
  console.info("[ai]", JSON.stringify(entry));
}

async function callOpenRouterBackup(
  input: GeminiGenerateInput,
  fallback: OpenRouterFallbackConfig,
  fallbackReason: AiFallbackReason,
  deadline: number,
  doFetch: typeof fetch
): Promise<GeminiGenerateResult> {
  const startedAt = Date.now();
  const remainingMs = deadline - startedAt;
  if (remainingMs < MIN_OPENROUTER_BUDGET_MS) {
    logAiTelemetry({
      feature: input.feature,
      provider: "openrouter",
      requestedModel: fallback.model,
      fallbackTriggered: true,
      fallbackReason,
      latencyMs: 0,
      status: "error",
      errorCode: "timeout",
    });
    return { ok: false, code: "timeout", message: "AI request timed out. Please try again." };
  }

  const endpoint = "https://openrouter.ai/api/v1/chat/completions";
  const payload: Record<string, unknown> = {
    model: fallback.model,
    messages: [
      { role: "system", content: input.systemInstruction },
      ...input.contents.map((turn) => ({
        role: turn.role === "model" ? "assistant" : "user",
        content: turn.text,
      })),
    ],
    max_tokens: Math.min(Math.max(input.maxOutputTokens ?? 480, 128), 1024),
    reasoning: { effort: "minimal", exclude: true },
    provider: { data_collection: "deny", zdr: true, allow_fallbacks: false },
    usage: { include: true },
    ...(input.jsonMode ? { response_format: { type: "json_object" } } : {}),
  };

  try {
    const res = await doFetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fallback.apiKey}`,
        "X-Title": "Buy-U UMSKAL",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(remainingMs),
    });

    const latencyMs = Date.now() - startedAt;
    if (res.status === 429) {
      logAiTelemetry({
        feature: input.feature,
        provider: "openrouter",
        requestedModel: fallback.model,
        fallbackTriggered: true,
        fallbackReason,
        latencyMs,
        status: "error",
        errorCode: "rate_limited",
      });
      return { ok: false, code: "rate_limited", message: "AI service is temporarily busy. Please try again shortly." };
    }
    if (!res.ok) {
      logAiTelemetry({
        feature: input.feature,
        provider: "openrouter",
        requestedModel: fallback.model,
        fallbackTriggered: true,
        fallbackReason,
        latencyMs,
        status: "error",
        errorCode: `http_${res.status}`,
      });
      return { ok: false, code: "unavailable", message: "AI service is currently unavailable. Please try again later." };
    }

    const body = (await res.json().catch(() => null)) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; cost?: number };
    } | null;

    const text = typeof body?.choices?.[0]?.message?.content === "string"
      ? body.choices[0].message.content.trim()
      : "";
    if (!text) {
      logAiTelemetry({
        feature: input.feature,
        provider: "openrouter",
        requestedModel: fallback.model,
        actualModel: body?.model,
        fallbackTriggered: true,
        fallbackReason,
        latencyMs,
        status: "error",
        errorCode: "empty_response",
      });
      return { ok: false, code: "bad_response", message: "AI returned an empty response. Please try again." };
    }

    const usage: AiUsageMetadata | undefined = body?.usage
      ? {
          promptTokens: body.usage.prompt_tokens,
          completionTokens: body.usage.completion_tokens,
          totalTokens: body.usage.total_tokens,
          costUsd: typeof body.usage.cost === "number" ? body.usage.cost : undefined,
        }
      : undefined;

    logAiTelemetry({
      feature: input.feature,
      provider: "openrouter",
      requestedModel: fallback.model,
      actualModel: body?.model ?? fallback.model,
      fallbackTriggered: true,
      fallbackReason,
      latencyMs,
      status: "ok",
      usage,
    });

    return {
      ok: true,
      text,
      model: fallback.model,
      modelVersion: body?.model ?? fallback.model,
      provider: "openrouter",
      fallbackReason,
      usage,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    logAiTelemetry({
      feature: input.feature,
      provider: "openrouter",
      requestedModel: fallback.model,
      fallbackTriggered: true,
      fallbackReason,
      latencyMs,
      status: "error",
      errorCode: isTimeout ? "timeout" : "network",
    });
    if (isTimeout) {
      return { ok: false, code: "timeout", message: "AI request timed out. Please try again." };
    }
    return { ok: false, code: "unavailable", message: "Could not reach the AI service. Please check your connection and try again." };
  }
}

export async function generateGeminiText(input: GeminiGenerateInput): Promise<GeminiGenerateResult> {
  const config = getGeminiConfig();
  if (!config.configured) {
    return {
      ok: false,
      code: "unconfigured",
      message: "Buy-U AI Assist is not configured yet. Add GEMINI_API_KEY to the server environment to enable AI generation.",
    };
  }

  const fallback = getOpenRouterFallbackConfig();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`;
  const totalTimeoutMs = input.timeoutMs ?? 45_000;
  const totalDeadline = Date.now() + totalTimeoutMs;
  const geminiDeadline = fallback.configured
    ? Math.min(totalDeadline, Date.now() + Math.max(5_000, totalTimeoutMs - OPENROUTER_RESERVED_MS))
    : totalDeadline;
  const doFetch = input.fetchImpl ?? fetch;
  const thinkingLevel = input.thinkingLevel ?? "minimal";
  const geminiStartedAt = Date.now();

  const payload: Record<string, unknown> = {
    system_instruction: { parts: [{ text: input.systemInstruction }] },
    contents: input.contents.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    })),
    generationConfig: {
      temperature: input.temperature ?? 0.4,
      maxOutputTokens: Math.min(Math.max(input.maxOutputTokens ?? 480, 64), 1024),
      ...(config.model.startsWith("gemini-3") ? { thinkingConfig: { thinkingLevel } } : {}),
      ...(input.jsonMode ? { responseMimeType: "application/json" } : {}),
    },
  };

  let fallbackReason: AiFallbackReason | null = null;
  let primaryFailure: GeminiGenerateResult | null = null;

  try {
    let res: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remainingMs = geminiDeadline - Date.now();
      if (remainingMs <= 0) {
        fallbackReason = "gemini_timeout";
        primaryFailure = { ok: false, code: "timeout", message: "AI request timed out. Please try again." };
        break;
      }
      res = await doFetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(remainingMs),
      });
      // Retry once on transient 503 on the same model only if enough bounded Gemini budget remains.
      if (res.status !== 503 || attempt === 1 || geminiDeadline - Date.now() < 5_000) break;
      await new Promise((r) => setTimeout(r, 800));
    }

    if (!primaryFailure && !res) {
      fallbackReason = "gemini_5xx";
      primaryFailure = { ok: false, code: "unavailable", message: "AI service is currently unavailable. Please try again later." };
    } else if (!primaryFailure && res) {
      if (res.status === 429) {
        fallbackReason = "gemini_429";
        primaryFailure = { ok: false, code: "rate_limited", message: "AI service is temporarily busy. Please try again shortly." };
      } else if (res.status >= 500) {
        fallbackReason = "gemini_5xx";
        primaryFailure = { ok: false, code: "unavailable", message: "AI service is currently unavailable. Please try again later." };
      } else if (res.status === 401 || res.status === 403 || res.status === 404) {
        // Non-eligible credential/config error: never fall back.
        primaryFailure = { ok: false, code: "unavailable", message: "AI service is currently unavailable. Please try again later." };
      } else if (!res.ok) {
        primaryFailure = { ok: false, code: "bad_response", message: "Could not complete AI generation. Please try again." };
      } else {
        const body = (await res.json().catch(() => null)) as {
          modelVersion?: string;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        } | null;

        const text = body?.candidates?.[0]?.content?.parts
          ?.map((p) => (typeof p.text === "string" ? p.text : ""))
          .join("")
          .trim();

        if (!text) {
          // Safety/empty response: never fall back.
          primaryFailure = { ok: false, code: "bad_response", message: "AI returned an empty response. Please try again." };
        } else {
          const usage: AiUsageMetadata | undefined = body?.usageMetadata
            ? {
                promptTokens: body.usageMetadata.promptTokenCount,
                completionTokens: body.usageMetadata.candidatesTokenCount,
                totalTokens: body.usageMetadata.totalTokenCount,
              }
            : undefined;
          logAiTelemetry({
            feature: input.feature,
            provider: "gemini",
            requestedModel: config.model,
            actualModel: body?.modelVersion ?? config.model,
            fallbackTriggered: false,
            latencyMs: Date.now() - geminiStartedAt,
            status: "ok",
            usage,
          });
          return {
            ok: true,
            text,
            model: config.model,
            modelVersion: body?.modelVersion,
            provider: "gemini",
            usage,
          };
        }
      }
    }
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    fallbackReason = isTimeout ? "gemini_timeout" : "gemini_network";
    primaryFailure = isTimeout
      ? { ok: false, code: "timeout", message: "AI request timed out. Please try again." }
      : { ok: false, code: "unavailable", message: "Could not reach the AI service. Please check your connection and try again." };
  }

  logAiTelemetry({
    feature: input.feature,
    provider: "gemini",
    requestedModel: config.model,
    fallbackTriggered: Boolean(fallback.configured && fallbackReason),
    fallbackReason: fallbackReason ?? undefined,
    latencyMs: Date.now() - geminiStartedAt,
    status: "error",
    errorCode: primaryFailure?.ok === false ? primaryFailure.code : "unavailable",
  });

  if (fallback.configured && fallbackReason) {
    return callOpenRouterBackup(input, fallback, fallbackReason, totalDeadline, doFetch);
  }

  return primaryFailure ?? {
    ok: false,
    code: "unavailable",
    message: "AI service is currently unavailable. Please try again later.",
  };
}
