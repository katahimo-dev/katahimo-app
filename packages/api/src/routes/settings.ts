import type { SaveSettingsResult } from '@katahimo/core/usecases';
import {
  getAdminSettings,
  listAiPromptsForAdmin,
  listOpenAiModelsForAdmin,
  saveAiSettings,
  saveGeminiApiKey,
  saveGoogleChatWebhookSettings,
  updateAiPrompts,
} from '@katahimo/core/usecases';
import {
  adminSettingsResponseSchema,
  aiPromptListResponseSchema,
  listOpenAiModelsRequestSchema,
  openAiModelListResponseSchema,
  saveAiSettingsRequestSchema,
  saveGchatWebhooksRequestSchema,
  saveGeminiApiKeyRequestSchema,
  saveSettingsResponseSchema,
  updateAiPromptsRequestSchema,
} from '@katahimo/shared';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Container } from '../container';
import { enforceStaffQuota } from '../http/quota';
import { apiError, jsonOk, parseJsonBody } from '../http/responses';
import type { SessionEnv } from '../session';
import { actorOf, requireAdmin } from '../session';

function respondSave(c: Context, result: SaveSettingsResult) {
  if (!result.ok) return apiError(c, 400, 'validation_failed', result.message);
  return jsonOk(c, saveSettingsResponseSchema, result);
}

/**
 * 管理者設定(GAS版の設定モーダル「管理者設定」)。全て管理者専用で、管理者以外・未ログインの
 * アクセスはrequireAdminがWARNログに残す(GAS版logAdminAccessDenied_)。
 */
export function createSettingsRoutes(container: Container) {
  const app = new Hono<SessionEnv>();

  /** Gemini / OpenAI へ問い合わせる操作(キーの保存・AI の設定の保存・モデルの一覧)の管理者ごとの回数の上限。 */
  const enforceAiKeyCheckQuota = (c: Context<SessionEnv>) =>
    enforceStaffQuota(
      c,
      container,
      container.rateLimits.aiKeyCheckStaff,
      'APIキーの確認・保存の回数が上限に達しました。しばらく待ってから再度お試しください。',
    );

  /** 現在の管理者設定を返す(APIキー・Webhook URLは伏せ字と設定済みフラグだけ)。 */
  app.get('/admin', requireAdmin(container, 'settings.admin.view'), async (c) => {
    return jsonOk(c, adminSettingsResponseSchema, {
      settings: await getAdminSettings(container, actorOf(c)),
    });
  });

  /**
   * 新しいキーは保存の前に Gemini で確かめる。確かめられなかったときは何も保存せず、usecase が投げる DomainError を
   * onApiError が返す(キーを断られた・モデルが無い → 400 validation_failed + fields.apiKey、つながらない等 → 502)。
   */
  app.post('/admin/gemini-key', requireAdmin(container, 'settings.gemini_api_key.save'), async (c) => {
    const body = await parseJsonBody(c, saveGeminiApiKeyRequestSchema);
    if (!body.ok) return body.response;
    const limited = await enforceAiKeyCheckQuota(c);
    if (limited) return limited;
    return respondSave(c, await saveGeminiApiKey(container, actorOf(c), body.data.apiKey));
  });

  /**
   * 使うAIと OpenAI の設定を保存する。キーかモデルが変わるときは保存の前に OpenAI で確かめる。断るときは usecase が
   * 投げる DomainError を onApiError が返す(入力の誤り・キーを断られた → 400 validation_failed + fields、
   * つながらない等 → 502)。
   */
  app.post('/admin/ai', requireAdmin(container, 'settings.ai.save'), async (c) => {
    const body = await parseJsonBody(c, saveAiSettingsRequestSchema);
    if (!body.ok) return body.response;
    const limited = await enforceAiKeyCheckQuota(c);
    if (limited) return limited;
    return respondSave(c, await saveAiSettings(container, actorOf(c), body.data));
  });

  /** 入力中(省略・伏せ字なら保存済み)の OpenAI のキーで使えるモデルの一覧(キーを本文で送るので POST)。 */
  app.post('/admin/openai-models', requireAdmin(container, 'settings.openai_models.list'), async (c) => {
    const body = await parseJsonBody(c, listOpenAiModelsRequestSchema);
    if (!body.ok) return body.response;
    const limited = await enforceAiKeyCheckQuota(c);
    if (limited) return limited;
    return jsonOk(
      c,
      openAiModelListResponseSchema,
      await listOpenAiModelsForAdmin(container, actorOf(c), body.data.apiKey),
    );
  });

  app.post('/admin/gchat-webhooks', requireAdmin(container, 'settings.gchat_webhooks.save'), async (c) => {
    const body = await parseJsonBody(c, saveGchatWebhooksRequestSchema);
    if (!body.ok) return body.response;
    return respondSave(
      c,
      await saveGoogleChatWebhookSettings(
        container,
        actorOf(c),
        body.data.reportWebhookUrl,
        body.data.receiptWebhookUrl,
      ),
    );
  });

  /** 編集可能なAIプロンプト・入力欄プレースホルダーの一覧(GAS版「ＡＩプロンプト」シート)。 */
  app.get('/admin/prompts', requireAdmin(container, 'settings.ai_prompts.view'), async (c) => {
    return jsonOk(c, aiPromptListResponseSchema, {
      prompts: await listAiPromptsForAdmin(container, c.get('session').tenantId),
    });
  });

  app.put('/admin/prompts', requireAdmin(container, 'settings.ai_prompts.save'), async (c) => {
    const body = await parseJsonBody(c, updateAiPromptsRequestSchema);
    if (!body.ok) return body.response;
    const { tenantId, staffId, meta } = actorOf(c);
    const result = await updateAiPrompts(container, {
      tenantId,
      staffId,
      prompts: body.data.prompts,
      ...(meta ? { meta } : {}),
    });
    if (!result.ok) {
      return apiError(c, 400, 'validation_failed', `不明なプロンプトです: ${result.keys.join(', ')}`);
    }
    return jsonOk(c, aiPromptListResponseSchema, { prompts: result.prompts });
  });

  return app;
}
