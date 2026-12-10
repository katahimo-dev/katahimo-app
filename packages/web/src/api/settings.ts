import {
  adminSettingsResponseSchema,
  openAiModelListResponseSchema,
  type SaveAiSettingsRequest,
  saveSettingsResponseSchema,
} from '@katahimo/shared';
import { api } from './client';

/** 管理者設定API(doc/04_API仕様.md 2.8)。 */
export const settingsApi = {
  get: (signal?: AbortSignal) =>
    api.get('/api/settings/admin', adminSettingsResponseSchema, undefined, { signal }),
  saveGeminiApiKey: (apiKey: string) =>
    api.post('/api/settings/admin/gemini-key', saveSettingsResponseSchema, { apiKey }),
  saveAiSettings: (input: SaveAiSettingsRequest) =>
    api.post('/api/settings/admin/ai', saveSettingsResponseSchema, input),
  /** apiKey は入力中のキー(伏せ字のまま・空なら保存済みのキーで読む)。 */
  listOpenAiModels: (apiKey: string) =>
    api.post('/api/settings/admin/openai-models', openAiModelListResponseSchema, { apiKey }),
  saveGchatWebhooks: (reportWebhookUrl: string, receiptWebhookUrl: string) =>
    api.post('/api/settings/admin/gchat-webhooks', saveSettingsResponseSchema, {
      reportWebhookUrl,
      receiptWebhookUrl,
    }),
};
