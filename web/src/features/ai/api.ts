import { api } from '@/lib/api/client';
import type { SiteConfig } from '@/lib/api/types';
import { REMOTE_API_BASE } from '@/lib/desktop';

export const AI_REASONING_EFFORTS = ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AIReasoningEffort = typeof AI_REASONING_EFFORTS[number];

export type AIProtocol = 'chat' | 'responses';
export interface AIConfiguration {
  enabled: boolean;
  baseUrl: string;
  apiKeySet: boolean;
  model: string;
  reasoningEffort: AIReasoningEffort;
  protocol?: AIProtocol;
  reasoningSummary?: boolean;
  systemPrompt: string;
}
export interface AIConfigurationInput {
  enabled: boolean;
  baseUrl: string;
  apiKey?: string;
  model: string;
  reasoningEffort: AIReasoningEffort;
  protocol?: AIProtocol;
  reasoningSummary?: boolean;
  clearApiKey?: boolean;
}
export interface AISource {
  name: string;
  text: string;
  images: string[];
}
export interface AINode {
  title: string;
  children: AINode[];
}
export type DesktopAIAddress = { scope: string; serverUrl: string };

function remoteOptions(target?: DesktopAIAddress) {
  // Local cookie stays on loopback; Go injects the matching native cloud token.
  return target ? { base: REMOTE_API_BASE, headers: { 'X-Wmind-AI-Scope': target.scope },
    auth: false, retryAuth: false, redirect: 'error' as const } : undefined;
}

export const aiKeys = { configuration: (scope?: string) => ['admin', 'ai', scope ?? 'local'] as const };
export const aiApi = {
  available: async (target: DesktopAIAddress, signal: AbortSignal) =>
    (await api.get<SiteConfig>('/site/config', { ...remoteOptions(target), signal })).aiEnabled === true,
  configuration: (target?: DesktopAIAddress) => api.get<AIConfiguration>('/admin/ai', remoteOptions(target)),
  save: (input: AIConfigurationInput, target?: DesktopAIAddress) =>
    api.put<AIConfiguration>('/admin/ai', input, remoteOptions(target)),
  generate: (input: { prompt: string; sources: AISource[] }, signal: AbortSignal, target?: DesktopAIAddress) =>
    api.post<AINode>('/ai/generate', input, { ...remoteOptions(target), signal }),
};


// Older servers reject unknown fields. Only opt in when the configuration
// endpoint advertises protocol selection; omitting both fields is still chat.
export function aiSettingsDraft(config: AIConfiguration): AIConfigurationInput {
  return { enabled: config.enabled, baseUrl: config.baseUrl, model: config.model, apiKey: '',
    reasoningEffort: config.reasoningEffort ?? '',
    ...((config.protocol === 'chat' || config.protocol === 'responses') ? {
      protocol: config.protocol, reasoningSummary: config.protocol === 'responses' && !!config.reasoningSummary } : {}) };
}

export function aiSettingsPatch(config: AIConfiguration, draft: AIConfigurationInput): AIConfigurationInput {
  if (!draft.enabled) return { ...aiSettingsDraft(config), enabled: false, clearApiKey: !!draft.clearApiKey };
  return { ...draft, ...(draft.protocol ? { reasoningSummary: draft.protocol === 'responses' && !!draft.reasoningSummary } : {}) };
}
