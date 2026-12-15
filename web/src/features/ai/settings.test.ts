import { describe, expect, it } from 'vitest';
import { aiSettingsDraft, aiSettingsPatch, type AIConfiguration } from './api';

const config: AIConfiguration = {
  enabled: true, apiKeySet: true, model: 'original', baseUrl: 'https://ai.example/v1', systemPrompt: 'private', reasoningEffort: '',
};
describe('AI settings contract', () => {
  it('remains writable with legacy strict JSON servers', () => {
    const payload = aiSettingsPatch(config, aiSettingsDraft(config));
    expect(payload).not.toHaveProperty('protocol');
    expect(payload).not.toHaveProperty('reasoningSummary');
    expect(payload).not.toHaveProperty('systemPrompt');
  });
  it('never sends hidden edits on disable or infers consent to drop a key', () => {
    const saved = { ...config, protocol: 'responses' as const, reasoningSummary: true };
    const payload = aiSettingsPatch(saved, { ...aiSettingsDraft(saved), enabled: false, baseUrl: 'invalid', apiKey: 'new' });
    expect(payload).toEqual({ ...aiSettingsDraft(saved), enabled: false, clearApiKey: false });
    expect(aiSettingsPatch(saved, { ...payload, clearApiKey: true }).clearApiKey).toBe(true);
    expect(aiSettingsPatch(saved, { ...payload, enabled: true, protocol: 'chat' }).reasoningSummary).toBe(false);
  });
});
