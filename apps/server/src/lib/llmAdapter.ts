import type { z } from 'zod';
import type { ServerEnv } from '../config/env.js';

export type LlmAdapterKind = 'gemini' | 'groq' | 'local_test' | 'none';

export interface LlmJsonRequest<T> {
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
}

export type LlmJsonResult<T> =
  | {
      ok: true;
      data: T;
      provider: LlmAdapterKind;
      latencyMs: number;
    }
  | {
      ok: false;
      error: string;
      retryable: boolean;
      provider: LlmAdapterKind;
      latencyMs: number;
    };

export interface LlmAdapter {
  readonly kind: LlmAdapterKind;
  readonly isLiveProvider: boolean;
  readonly model: string;
  generateJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>>;
}

export interface LocalTestLlmOverrides {
  delayMs?: number;
  shouldFail?: boolean;
  failMessage?: string;
  customHandler?: (request: { systemPrompt: string; userPrompt: string }) => unknown;
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences if a provider wrapped JSON
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch && fenceMatch[1]) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error('Model response did not contain valid JSON');
  }
}

export function createLlmAdapter(
  env: Pick<ServerEnv, 'LLM_PROVIDER' | 'LLM_API_KEY' | 'LLM_MODEL'>,
  testOverrides?: LocalTestLlmOverrides,
): LlmAdapter {
  const provider = env.LLM_PROVIDER;
  const apiKey = env.LLM_API_KEY?.trim() ?? '';

  if (provider === 'local_test') {
    return {
      kind: 'local_test',
      isLiveProvider: false,
      model: env.LLM_MODEL || 'local-test-adapter',
      async generateJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>> {
        const started = Date.now();
        const timeoutMs = request.timeoutMs ?? 6000;
        const delayMs = testOverrides?.delayMs ?? 0;

        if (delayMs > 0) {
          if (delayMs > timeoutMs) {
            await new Promise((r) => setTimeout(r, Math.min(delayMs, timeoutMs)));
            return {
              ok: false,
              error: `Local test adapter timed out after ${timeoutMs}ms`,
              retryable: true,
              provider: 'local_test',
              latencyMs: Date.now() - started,
            };
          }
          await new Promise((r) => setTimeout(r, delayMs));
        }

        if (testOverrides?.shouldFail) {
          return {
            ok: false,
            error: testOverrides.failMessage ?? 'Simulated LLM provider failure',
            retryable: true,
            provider: 'local_test',
            latencyMs: Date.now() - started,
          };
        }

        try {
          const raw = testOverrides?.customHandler
            ? testOverrides.customHandler({
                systemPrompt: request.systemPrompt,
                userPrompt: request.userPrompt,
              })
            : {};
          const parsed = request.schema.parse(raw);
          return {
            ok: true,
            data: parsed,
            provider: 'local_test',
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Invalid local_test schema output',
            retryable: false,
            provider: 'local_test',
            latencyMs: Date.now() - started,
          };
        }
      },
    };
  }

  if (provider === 'gemini' && apiKey.length > 0) {
    const model = env.LLM_MODEL?.trim() || 'gemini-2.0-flash';
    return {
      kind: 'gemini',
      isLiveProvider: true,
      model,
      async generateJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>> {
        const started = Date.now();
        const timeoutMs = request.timeoutMs ?? 8000;
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: request.systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: request.userPrompt }] }],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json',
              },
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });

          if (!response.ok) {
            return {
              ok: false,
              error: `Gemini API returned HTTP ${response.status}`,
              retryable: response.status >= 500 || response.status === 429,
              provider: 'gemini',
              latencyMs: Date.now() - started,
            };
          }

          const json = (await response.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const text = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
          const parsed = request.schema.parse(extractJsonObject(text));
          return {
            ok: true,
            data: parsed,
            provider: 'gemini',
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Gemini request failed',
            retryable: true,
            provider: 'gemini',
            latencyMs: Date.now() - started,
          };
        }
      },
    };
  }

  if (provider === 'groq' && apiKey.length > 0) {
    const model = env.LLM_MODEL?.trim() || 'llama-3.1-8b-instant';
    return {
      kind: 'groq',
      isLiveProvider: true,
      model,
      async generateJson<T>(request: LlmJsonRequest<T>): Promise<LlmJsonResult<T>> {
        const started = Date.now();
        const timeoutMs = request.timeoutMs ?? 8000;

        try {
          const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              temperature: 0.1,
              response_format: { type: 'json_object' },
              messages: [
                { role: 'system', content: request.systemPrompt },
                { role: 'user', content: request.userPrompt },
              ],
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });

          if (!response.ok) {
            return {
              ok: false,
              error: `Groq API returned HTTP ${response.status}`,
              retryable: response.status >= 500 || response.status === 429,
              provider: 'groq',
              latencyMs: Date.now() - started,
            };
          }

          const json = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = json.choices?.[0]?.message?.content ?? '';
          const parsed = request.schema.parse(extractJsonObject(text));
          return {
            ok: true,
            data: parsed,
            provider: 'groq',
            latencyMs: Date.now() - started,
          };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'Groq request failed',
            retryable: true,
            provider: 'groq',
            latencyMs: Date.now() - started,
          };
        }
      },
    };
  }

  return {
    kind: 'none',
    isLiveProvider: false,
    model: 'none',
    async generateJson<T>(): Promise<LlmJsonResult<T>> {
      return {
        ok: false,
        error: 'No live LLM provider configured (LLM_PROVIDER=none or missing LLM_API_KEY)',
        retryable: false,
        provider: 'none',
        latencyMs: 0,
      };
    },
  };
}
