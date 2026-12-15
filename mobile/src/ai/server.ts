import { type CloudClient, ensure, object } from '../cloud/client';

export const efforts = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
type Effort = typeof efforts[number];
const validEffort = (value: unknown): value is Effort => efforts.some(e => e === value);
export type AIProtocol = 'chat' | 'responses';
export type ProtocolSettings = { protocol?: AIProtocol; reasoningSummary?: boolean };
export function protocolHint(value: string): AIProtocol | undefined {
  try {
    const path = new URL(value.trim()).pathname.replace(/\/+$/, '');
    return path.endsWith('/responses') ? 'responses' : path.endsWith('/chat/completions') ? 'chat' : undefined;
  } catch { return undefined; }
}
export function protocolChange(url: string, current: ProtocolSettings): ProtocolSettings {
  const protocol = protocolHint(url) ?? current.protocol;
  return protocol ? { protocol, reasoningSummary: protocol === 'responses' && !!current.reasoningSummary } : {};
}
type Fields = ProtocolSettings & { enabled: boolean; baseUrl: string; model: string; reasoningEffort: Effort };
export type AIConfiguration = Fields & { apiKeySet: boolean };
export type Draft = Fields & { apiKey: string; clearApiKey: boolean };
type Admin = AIConfiguration & { admin: true; generation: number };
export type SiteAI = Admin | { admin: false; generation: number; enabled: boolean };

const endpoint = '/api/v1/admin/ai';
const cleanURL = (base: string) => base.trim().replace(/\/+$/, '');
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function editSettings({ enabled, baseUrl, model, reasoningEffort, protocol, reasoningSummary }: AIConfiguration): Draft {
  return { enabled, baseUrl, model, reasoningEffort, apiKey: '', clearApiKey: false,
    ...(protocol ? { protocol, reasoningSummary: !!reasoningSummary } : {}) };
}

// Only these fields can become component state. The fixed prompt belongs to the server.
function readAdmin(data: unknown, generation: number): Admin {
  ensure(object(data) && typeof data.enabled === 'boolean' && typeof data.apiKeySet === 'boolean'
    && typeof data.model === 'string' && typeof data.baseUrl === 'string' && validEffort(data.reasoningEffort)
    && (data.protocol === undefined || data.protocol === 'chat' || data.protocol === 'responses')
    && (data.reasoningSummary === undefined || typeof data.reasoningSummary === 'boolean')
    && !('apiKey' in data));
  return { generation, admin: true, enabled: data.enabled, apiKeySet: data.apiKeySet,
    ...(data.protocol ? { protocol: data.protocol, reasoningSummary: data.protocol === 'responses' && !!data.reasoningSummary } : {}),
    model: data.model, baseUrl: data.baseUrl, reasoningEffort: data.reasoningEffort };
}

export async function loadSiteAI(client: CloudClient, signal?: AbortSignal): Promise<SiteAI> {
  const user = client.identity();
  const generation = client.generation;
  ensure(user, 'reauth');
  const me = await client.request('/api/v1/auth/me', 'GET', undefined, false, signal);
  ensure(object(me) && me.uid === user.uid && generation === client.generation, 'wrongAccount');
  ensure(me.role === 'user' || me.role === 'admin', 'denied');
  const data = await client.request(me.role === 'admin' ? endpoint : '/api/v1/site/config', 'GET', undefined, false, signal);
  ensure(generation === client.generation, 'wrongAccount');
  if (me.role === 'admin') return readAdmin(data, generation);
  ensure(object(data) && typeof data.aiEnabled === 'boolean');
  return { admin: false, generation, enabled: data.aiEnabled };
}

export function settingsProblem(initial: AIConfiguration, draft: Draft) {
  const base = cleanURL(draft.baseUrl);
  const model = draft.model.trim();
  const key = draft.apiKey.trim();
  if (draft.protocol !== undefined && (!initial.protocol || !['chat', 'responses'].includes(draft.protocol))) return 'invalid';
  if (draft.reasoningSummary && draft.protocol !== 'responses') return 'invalid';
  if (base) {
    if (!/^https?:\/\/[^/]/i.test(base) || /[\s\\@?#]/.test(base)) return 'invalid';
    try { if (!new URL(base).hostname) return 'invalid'; } catch { return 'invalid'; }
  }
  if (!validEffort(draft.reasoningEffort) || /[\r\n]/.test(draft.apiKey) || (draft.clearApiKey && key)
    || bytes(base) > 2048 || bytes(model) > 200 || bytes(key) > 8192) return 'invalid';
  if (initial.apiKeySet && base !== cleanURL(initial.baseUrl) && !draft.clearApiKey && !key) return 'replace';
  if (draft.enabled && (!model || !base || draft.clearApiKey || (!key && !initial.apiKeySet))) return 'required';
}

export async function saveSiteAI(client: CloudClient, initial: SiteAI, draft: Draft): Promise<Admin> {
  ensure(initial.admin, 'denied');
  ensure(initial.generation === client.generation && client.identity(), 'wrongAccount');
  ensure(!settingsProblem(initial, draft), 'unsupported');
  // Re-read immediately before PUT. A second admin may have changed the endpoint since the form
  // opened. Never restore a stale address with a key meant for a different provider.
  const current = readAdmin(await client.request(endpoint), initial.generation);
  ensure(current.baseUrl === initial.baseUrl && current.apiKeySet === initial.apiKeySet
    && current.model === initial.model && current.enabled === initial.enabled
    && current.protocol === initial.protocol && current.reasoningSummary === initial.reasoningSummary
    && current.reasoningEffort === initial.reasoningEffort, 'changed');
  ensure(initial.generation === client.generation, 'wrongAccount');
  const key = draft.apiKey.trim();
  const result = await client.request(endpoint, 'PUT', {
    enabled: draft.enabled, baseUrl: cleanURL(draft.baseUrl), model: draft.model.trim(),
    reasoningEffort: draft.reasoningEffort,
    ...(initial.protocol && draft.protocol ? { protocol: draft.protocol, reasoningSummary: !!draft.reasoningSummary } : {}),
    ...(draft.clearApiKey ? { clearApiKey: true } : key ? { apiKey: key } : {}),
  });
  return readAdmin(result, initial.generation);
}
