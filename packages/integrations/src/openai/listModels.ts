import type { AiApiKeyVerification, AiApiKeyVerifierPort } from '@katahimo/core/ports';
import { OPENAI_API_BASE } from './openAiAiPort';

/** GET /v1/models が 200 以外を返した(応答の本文はアプリのログに残るため持たない)。 */
export class OpenAiListModelsError extends Error {
  constructor(readonly status: number) {
    super(`OpenAI のモデル一覧の取得に失敗しました(HTTP ${status})`);
    this.name = 'OpenAiListModelsError';
  }
}

/** API キーの確認・モデルの一覧の上限(管理者が「保存する」「一覧を読む」を押してから待つ時間)。 */
export const OPENAI_LIST_MODELS_TIMEOUT_MS = 10_000;

/**
 * このキーで使えるモデルの id を新しい順(created の大きい順)に返す(GET /v1/models。全件が1回で返る)。
 * 文章向けかどうかの絞り込みは呼び出し側(core/domain/reports/openAiModels.ts)で行う。
 */
export async function listOpenAiModels(
  apiKey: string,
  options: { timeoutMs?: number } = {},
): Promise<string[]> {
  const response = await fetch(`${OPENAI_API_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(options.timeoutMs ?? OPENAI_LIST_MODELS_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new OpenAiListModelsError(response.status);
  }
  const json = (await response.json()) as { data?: { id?: unknown; created?: unknown }[] };
  return (json.data ?? [])
    .filter((m): m is { id: string; created?: unknown } => typeof m?.id === 'string')
    .sort(
      (a, b) =>
        (typeof b.created === 'number' ? b.created : 0) - (typeof a.created === 'number' ? a.created : 0),
    )
    .map((m) => m.id);
}

/**
 * OpenAI のキーを確かめる(GET /v1/models を1回。生成はしないので課金されない)。例外は投げず、結果の形で返す:
 * 400・401・403 → key_rejected、429 → rate_limited、それ以外の HTTP エラー・通信の失敗・応答の形の違い → unreachable、
 * 時間切れ → timeout。成功ならモデルの id(新しい順)。
 */
export async function verifyOpenAiApiKey(
  apiKey: string,
  options: { timeoutMs?: number } = {},
): Promise<AiApiKeyVerification> {
  try {
    return { ok: true, models: await listOpenAiModels(apiKey, options) };
  } catch (e) {
    if (e instanceof OpenAiListModelsError) {
      if (e.status === 400 || e.status === 401 || e.status === 403) {
        return { ok: false, reason: 'key_rejected', httpStatus: e.status };
      }
      if (e.status === 429) return { ok: false, reason: 'rate_limited', httpStatus: e.status };
      return { ok: false, reason: 'unreachable', httpStatus: e.status };
    }
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
      return { ok: false, reason: 'timeout' };
    }
    return { ok: false, reason: 'unreachable' };
  }
}

/** 本番の OpenAI のキーの確認(GET /v1/models に問い合わせる)。 */
export class OpenAiApiKeyVerifier implements AiApiKeyVerifierPort {
  verifyApiKey(apiKey: string): Promise<AiApiKeyVerification> {
    return verifyOpenAiApiKey(apiKey);
  }
}

/**
 * 問い合わせずに成功を返す確認(テスト・オフラインの開発用。結合テストが実際の OpenAI につながないように使う)。
 * 返すモデルは日報用・領収書用に選べる名前と、画像を読めない名前。
 */
export class NoopOpenAiApiKeyVerifier implements AiApiKeyVerifierPort {
  async verifyApiKey(): Promise<AiApiKeyVerification> {
    return { ok: true, models: ['gpt-5.4-mini', 'gpt-5.4', 'o3-mini', 'whisper-1'] };
  }
}
