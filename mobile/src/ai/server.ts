import { type CloudClient, ensure, object } from '../cloud/client';

export const efforts = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
type Effort = typeof efforts[number];
const validEffort = (value: unknown): value is Effort => efforts.some(e => e === value);
type Fields = { enabled: boolean; baseUrl: string; model: string; reasoningEffort: Effort };
export type AIConfiguration = Fields & { apiKeySet: boolean };
export type Draft = Fields & { apiKey: string; clearApiKey: boolean };
type Admin = AIConfiguration & { admin: true; generation: number };
export type SiteAI = Admin | { admin: false; generation: number; enabled: boolean };

const endpoint = '/api/v1/admin/ai';
const cleanURL = (base: string) => base.trim().replace(/\/+$/, '');
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function editSettings({ enabled, baseUrl, model, reasoningEffort }: AIConfiguration): Draft {
  return { enabled, baseUrl, model, reasoningEffort, apiKey: '', clearApiKey: false };
}

// Only these fields can become component state. The fixed prompt belongs to the server.
function readAdmin(data: unknown, generation: number): Admin {
  ensure(object(data) && typeof data.enabled === 'boolean' && typeof data.apiKeySet === 'boolean'
    && typeof data.model === 'string' && typeof data.baseUrl === 'string' && validEffort(data.reasoningEffort)
    && !('apiKey' in data));
  return { generation, admin: true, enabled: data.enabled, apiKeySet: data.apiKeySet,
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
    && current.reasoningEffort === initial.reasoningEffort, 'changed');
  ensure(initial.generation === client.generation, 'wrongAccount');
  const key = draft.apiKey.trim();
  const result = await client.request(endpoint, 'PUT', {
    enabled: draft.enabled, baseUrl: cleanURL(draft.baseUrl), model: draft.model.trim(),
    reasoningEffort: draft.reasoningEffort,
    ...(draft.clearApiKey ? { clearApiKey: true } : key ? { apiKey: key } : {}),
  });
  return readAdmin(result, initial.generation);
}
