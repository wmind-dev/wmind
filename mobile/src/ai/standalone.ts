import { CloudError, ensure, object } from '../cloud/client';
import { documentFromAI, systemPrompt, validPrompt } from './document';
import { assistantMessages, decodeEditResult, publicSummary, type ChatText, type Message } from './editReply';
import type { AIEditContext } from '@/editor/commands/ai-edit';
import { efforts, protocolHint, type ProtocolSettings, type AIProtocol } from './server';

export type LocalAIErrorCode = 'replace' | 'providerAuth';
export class LocalAIError extends Error {
  constructor(readonly code: LocalAIErrorCode) { super(code); }
}
type Fields = ProtocolSettings & { baseUrl: string; model: string; reasoningEffort: typeof efforts[number] };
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

export function endpointURL(input: string, protocol?: AIProtocol) {
  const base = input.trim().replace(/\/+$/, '');
  ensure(/^https:\/\/[^/]+(?:\/[a-zA-Z0-9._~/-]*)?$/i.test(base) && bytes(base) <= 700
    && !/[^\x21-\x7e]|[\\%?#@]/.test(base) && !base.split('/').some(p => p === '.' || p === '..'), 'https');
  let parsed: URL;
  try { parsed = new URL(base); } catch { throw new CloudError('https'); }
  ensure(parsed.protocol === 'https:' && parsed.hostname && !parsed.username && !parsed.password && parsed.port !== '0', 'https');
  const hint = protocolHint(base);
  const prefix = !hint ? base : base.slice(0, -(hint === 'responses' ? '/responses' : '/chat/completions').length);
  return prefix + ((protocol ?? hint) === 'responses' ? '/responses' : '/chat/completions');
}
function normalize(draft: AIProfileDraft): AIProfileDraft {
  const { model, reasoningEffort, apiKey } = draft;
  ensure((draft.protocol === undefined || draft.protocol === 'chat' || draft.protocol === 'responses')
    && (draft.reasoningSummary === undefined || typeof draft.reasoningSummary === 'boolean'), 'unsupported');
  const protocol = draft.protocol ?? protocolHint(draft.baseUrl) ?? 'chat';
  const baseUrl = endpointURL(draft.baseUrl, protocol);
  ensure(model.trim() && bytes(model.trim()) <= 200 && !/[\x00-\x1f\x7f]/.test(model)
    && efforts.includes(reasoningEffort) && apiKey.length <= 1024 && /^[\x21-\x7e]*$/.test(apiKey), 'unsupported');
  return { baseUrl, model: model.trim(), reasoningEffort, apiKey, protocol,
    reasoningSummary: protocol === 'responses' && !!draft.reasoningSummary };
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
  return parseStructured(result.message.content);
}
function parseStructured(content: string) {
  const raw = content.trim();
  const fence = /^```(?:json)?\r?\n([\s\S]+)\r?\n```$/i.exec(raw);
  return parsedJSON(fence ? fence[1] : raw);
}
function decodeResponses(text: string, includeSummary: boolean) {
  const payload = parsedJSON(text);
  ensure(object(payload) && payload.error == null && (payload.status === undefined || payload.status === 'completed')
    && Array.isArray(payload.output), 'aiFailed');
  const chunks: string[] = [], summary: string[] = [];
  for (const item of payload.output) {
    ensure(object(item), 'aiFailed');
    if (item.type === 'reasoning') {
      if (includeSummary && Array.isArray(item.summary)) for (const part of item.summary) {
        if (object(part) && part.type === 'summary_text' && typeof part.text === 'string' && part.text.trim()
          && !part.text.includes('\0')) summary.push(part.text.trim());
      }
      continue;
    }
    ensure(item.type === 'message' && item.role === 'assistant' && (item.status === undefined || item.status === 'completed')
      && Array.isArray(item.content), 'aiFailed');
    for (const part of item.content) {
      ensure(object(part) && part.type === 'output_text' && typeof part.text === 'string', 'aiFailed');
      chunks.push(part.text);
    }
  }
  ensure(chunks.length > 0, 'aiFailed');
  return { data: parseStructured(chunks.join('')), ...publicSummary(summary.join('\n\n')) };
}
function withoutKey({ revision, baseUrl, model, reasoningEffort, protocol, reasoningSummary }: Stored): AIProfile {
  return { revision, baseUrl, model, reasoningEffort, protocol, reasoningSummary };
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
    return documentFromAI(result.data);
  }
  async edit(expected: AIProfile, context: AIEditContext, history: readonly ChatText[], prompt: string,
    allowEdits: boolean, signal: AbortSignal) {
    const completion = await this.complete(expected, assistantMessages(context, history, prompt, allowEdits), signal, true);
    const result = decodeEditResult(completion.data, allowEdits);
    const current = await this.read();
    ensure(!signal.aborted && !this.writing && current?.revision === expected.revision, 'changed');
    return { ...result, ...publicSummary(completion.reasoningSummary) };
  }
  private async complete(expected: AIProfile, messages: readonly Message[], signal: AbortSignal, conversation = false):
    Promise<{ data: unknown; reasoningSummary?: string }> {
    const current = await this.read();
    ensure(!this.writing && current && current.revision === expected.revision, 'changed');
    ensure(!signal.aborted, 'cancelled');
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, this.timeout);
    signal.addEventListener('abort', stop);
    try {
      const responses = current.protocol === 'responses';
      const askSummary = responses && conversation && !!current.reasoningSummary;
      const reasoning = { ...(askSummary ? { summary: 'auto' } : {}), ...(current.reasoningEffort ? { effort: current.reasoningEffort } : {}) };
      const response = await this.transport(endpointURL(current.baseUrl, current.protocol), {
        method: 'POST', credentials: 'omit', redirect: 'error', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + current.apiKey },
        body: JSON.stringify(responses ? {
          model: current.model, stream: false, store: false, input: messages,
          ...(Object.keys(reasoning).length ? { reasoning } : {}),
        } : {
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
      return responses ? decodeResponses(text, askSummary) : { data: decodeCompletion(text) };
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
