import { CloudError, ensure, object } from '../cloud/client';
import { documentFromAI, systemPrompt, validPrompt } from './document';
import { assistantMessages, decodeEditResult, type ChatText, type Message } from './editReply';
import type { AIEditContext } from '@/editor/commands/ai-edit';
import { efforts } from './server';

export type LocalAIErrorCode = 'replace' | 'providerAuth';
export class LocalAIError extends Error {
  constructor(readonly code: LocalAIErrorCode) { super(code); }
}
type Fields = { baseUrl: string; model: string; reasoningEffort: typeof efforts[number] };
export type AIProfile = Fields & { revision: string };
export type AIProfileDraft = Fields & { apiKey: string };
type Stored = AIProfile & { apiKey: string };
type Vault = { read(): Promise<string | null>; write(value: string | null): Promise<void> };
export type Transport = (url: string, init: {
  method: 'POST'; headers: Record<string, string>; body: string;
  credentials: 'omit'; redirect: 'error'; signal: AbortSignal;
}) => Promise<Pick<Response, 'status' | 'headers' | 'body' | 'redirected'>>;
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const maxResponse = 1 << 20;

export function endpointURL(input: string) {
  const base = input.trim().replace(/\/+$/, '');
  ensure(/^https:\/\/[^/]+(?:\/[a-zA-Z0-9._~/-]*)?$/i.test(base) && bytes(base) <= 700
    && !/[^\x21-\x7e]|[\\%?#@]/.test(base) && !base.split('/').some(p => p === '.' || p === '..'), 'https');
  let parsed: URL;
  try { parsed = new URL(base); } catch { throw new CloudError('https'); }
  ensure(parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password && parsed.port !== '0', 'https');
  return base.endsWith('/chat/completions') ? base : base + '/chat/completions';
}
function normalize(draft: AIProfileDraft): AIProfileDraft {
  const { model, reasoningEffort, apiKey } = draft;
  const baseUrl = endpointURL(draft.baseUrl);
  ensure(model.trim() && bytes(model.trim()) <= 200 && !/[\x00-\x1f\x7f]/.test(model)
    && efforts.includes(reasoningEffort) && apiKey.length <= 1024 && /^[\x21-\x7e]*$/.test(apiKey), 'unsupported');
  return { baseUrl, model: model.trim(), reasoningEffort, apiKey };
}
export function profileIssue(current: AIProfile | null, draft: AIProfileDraft) {
  try {
    const next = normalize(draft);
    if (!next.apiKey && (!current || next.baseUrl !== current.baseUrl)) return 'replace';
  } catch (e) { return e instanceof CloudError ? e.code : 'unsupported'; }
}
async function boundedText(response: Awaited<ReturnType<Transport>>, signal: AbortSignal) {
  ensure(response.body && Number(response.headers.get('content-length') ?? 0) <= maxResponse, 'tooLarge');
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel);
  try {
    const decoder = new TextDecoder();
    let length = 0;
    let text = '';
    while (true) {
      ensure(!signal.aborted, 'cancelled');
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      length += chunk.value.byteLength;
      ensure(length <= maxResponse, 'tooLarge');
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (e) { cancel(); throw e; } finally { signal.removeEventListener('abort', cancel); }
}
function parsedJSON(text: string): unknown {
  try { return JSON.parse(text); } catch { throw new CloudError('aiFailed'); }
}
function decodeCompletion(text: string) {
  const payload = parsedJSON(text);
  ensure(object(payload) && !payload.error && Array.isArray(payload.choices) && payload.choices.length === 1, 'aiFailed');
  const result: unknown = payload.choices[0];
  ensure(object(result) && object(result.message) && typeof result.message.content === 'string'
    && (result.finish_reason == null || result.finish_reason === 'stop')
    && result.message.function_call == null && result.message.refusal == null
    && (result.message.tool_calls == null || (Array.isArray(result.message.tool_calls) && result.message.tool_calls.length === 0)), 'aiFailed');
  const raw = result.message.content.trim();
  const fence = /^```(?:json)?\r?\n([\s\S]+)\r?\n```$/i.exec(raw);
  return parsedJSON(fence ? fence[1] : raw);
}
function withoutKey({ revision, baseUrl, model, reasoningEffort }: Stored): AIProfile {
  return { revision, baseUrl, model, reasoningEffort };
}
export class LocalAI {
  private writing = false;
  constructor(private readonly vault: Vault, private readonly transport: Transport,
    private readonly newRevision: () => string, private readonly timeout = 120_000) {}
  private async read(): Promise<Stored | null> {
    try {
      const raw = await this.vault.read();
      if (!raw) return null;
      ensure(bytes(raw) <= 1800, 'secure');
      const v: unknown = JSON.parse(raw);
      ensure(object(v) && typeof v.baseUrl === 'string' && typeof v.model === 'string' && typeof v.apiKey === 'string' && !!v.apiKey
        && typeof v.revision === 'string' && v.revision.length > 0 && v.revision.length <= 64
        && efforts.some(e => e === v.reasoningEffort), 'secure');
      return { ...normalize(v as AIProfileDraft), revision: v.revision };
    } catch { throw new CloudError('secure'); }
  }
  async profile() {
    const profile = await this.read();
    return profile ? withoutKey(profile) : null;
  }
  private async change<T>(task: () => Promise<T>) {
    ensure(!this.writing, 'busy');
    this.writing = true;
    try { return await task(); } finally { this.writing = false; }
  }
  async save(expected: AIProfile | null, draft: AIProfileDraft) {
    const next = normalize(draft);
    return this.change(async () => {
      const current = await this.read();
      ensure(expected?.revision === current?.revision, 'changed');
      const apiKey = next.apiKey || (next.baseUrl === current?.baseUrl ? current.apiKey : '');
      if (!apiKey) throw new LocalAIError('replace');
      const value = { ...next, apiKey, revision: this.newRevision() };
      const data = JSON.stringify(value);
      ensure(bytes(data) <= 1800, 'unsupported');
      try { await this.vault.write(data); } catch { throw new CloudError('secure'); }
      return withoutKey(value);
    });
  }
  async remove(expected: AIProfile) {
    await this.change(async () => {
      ensure(expected.revision === (await this.read())?.revision, 'changed');
      try { await this.vault.write(null); } catch { throw new CloudError('secure'); }
    });
  }
  async generate(expected: AIProfile, prompt: string, signal: AbortSignal) {
    const input = validPrompt(prompt);
    const result = await this.complete(expected, [{ role: 'user', content: '用户要求：\n' + input + '\n\n' + systemPrompt }], signal);
    return documentFromAI(result);
  }
  async edit(expected: AIProfile, context: AIEditContext, history: readonly ChatText[], prompt: string,
    allowEdits: boolean, signal: AbortSignal) {
    const result = decodeEditResult(await this.complete(expected, assistantMessages(context, history, prompt, allowEdits), signal), allowEdits);
    const current = await this.read();
    ensure(!signal.aborted && !this.writing && current?.revision === expected.revision, 'changed');
    return result;
  }
  private async complete(expected: AIProfile, messages: readonly Message[], signal: AbortSignal) {
    const current = await this.read();
    ensure(!this.writing && current && current.revision === expected.revision, 'changed');
    ensure(!signal.aborted, 'cancelled');
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, this.timeout);
    signal.addEventListener('abort', stop);
    try {
      const response = await this.transport(endpointURL(current.baseUrl), {
        method: 'POST', credentials: 'omit', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + current.apiKey },
        body: JSON.stringify({
          model: current.model, stream: false,
          ...(current.reasoningEffort ? { reasoning_effort: current.reasoningEffort } : {}),
          messages,
        }),
      });
      if (response.redirected || response.status < 200 || response.status >= 300) {
        if (response.body) void response.body.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) throw new LocalAIError('providerAuth');
        throw new CloudError(response.status === 429 ? 'limit' : 'network');
      }
      const text = await boundedText(response, controller.signal);
      ensure(!controller.signal.aborted, 'cancelled');
      return decodeCompletion(text);
    } catch (e) {
      if (signal.aborted) throw new CloudError('cancelled');
      if (controller.signal.aborted) throw new CloudError('network');
      if (e instanceof CloudError || e instanceof LocalAIError) throw e;
      throw new CloudError('network'); // Never disclose provider diagnostics, headers or payloads.
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      stop();
    }
  }
}
