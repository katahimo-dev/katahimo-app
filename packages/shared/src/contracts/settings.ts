import { z } from 'zod';
import { freeText } from './common';

/** 秘密値を伏せ字にするときの文字。保存APIはこの文字を含む値を「変更なし」として扱う。 */
export const SECRET_MASK_CHAR = '•';

/** 日報・事故報告の生成と領収書の読み取りに使うAI(テナントごと。既定は gemini)。 */
export const AI_PROVIDERS = ['gemini', 'openai'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** OpenAI のモデル名の入力の上限(名前の形はサーバーが確かめる)。 */
const openAiModelNameSchema = z.string().trim().max(100);

/**
 * GET /api/settings/admin (管理者のみ)
 *
 * APIキー・Webhook URLは平文では返さず、伏せ字にした値(SECRET_MASK_CHAR を含む。未設定なら空文字)と
 * 設定済みかどうかだけを返す。APIキーは末尾4文字、Webhook URLはスペースのパスまで(key/token の
 * クエリは伏せる)を残す。保存API(gemini-key / ai / gchat-webhooks)に伏せ字の
 * ままの値を送ると、保存済みの値をそのまま使う(変更なし)。
 * aiProvider は使うAI。OpenAI のモデルは管理者が選んだ名前(未選択は null)。
 */
export const adminSettingsViewSchema = z.object({
  geminiApiKey: z.string(),
  geminiApiKeySet: z.boolean(),
  aiProvider: z.enum(AI_PROVIDERS),
  openAiApiKey: z.string(),
  openAiApiKeySet: z.boolean(),
  openAiReportModel: z.string().nullable(),
  openAiOcrModel: z.string().nullable(),
  gchatReportWebhookUrl: z.string(),
  gchatReportWebhookUrlSet: z.boolean(),
  gchatReceiptWebhookUrl: z.string(),
  gchatReceiptWebhookUrlSet: z.boolean(),
});
export type AdminSettingsView = z.infer<typeof adminSettingsViewSchema>;
export const adminSettingsResponseSchema = z.object({ settings: adminSettingsViewSchema });

/** 設定保存系の共通レスポンス(変更が無い場合もok=trueで「変更ありません」を返す)。 */
export const saveSettingsResponseSchema = z.object({
  ok: z.literal(true),
  changed: z.boolean(),
  message: z.string(),
});
export type SaveSettingsResponse = z.infer<typeof saveSettingsResponseSchema>;

/** POST /api/settings/admin/gemini-key(伏せ字のままの値は「変更なし」) */
export const saveGeminiApiKeyRequestSchema = z.object({ apiKey: z.string().max(500) });

/**
 * POST /api/settings/admin/ai
 * 使うAIと OpenAI の設定。openAiApiKey は省略・伏せ字のままなら保存済みのキーを使う(保存済みのキーを空にはできない)。
 * モデルは省略で保存済みのまま、null か空文字で未選択にする。openai を選ぶときはキーと2つのモデルが要る。
 * 領収書用(openAiOcrModel)に画像を読めないモデルは選べない。キーかモデルが変わるとき、サーバーは保存の前に
 * OpenAI のモデルの一覧を読み、キーが使えることと選んだモデルが一覧にあることを確かめる。
 */
export const saveAiSettingsRequestSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  openAiApiKey: z.string().max(500).optional(),
  openAiReportModel: openAiModelNameSchema.nullable().optional(),
  openAiOcrModel: openAiModelNameSchema.nullable().optional(),
});
export type SaveAiSettingsRequest = z.infer<typeof saveAiSettingsRequestSchema>;

/**
 * POST /api/settings/admin/openai-models
 * 入力中の OpenAI のキー(省略・伏せ字のままなら保存済みのキー)で使えるモデルの一覧。POST なのはキーを本文で送るため。
 */
export const listOpenAiModelsRequestSchema = z.object({ apiKey: z.string().max(500).optional() });
/** models は日報・事故報告用(新しい順)、ocrModels はそのうち画像を読めるもの(領収書の読み取り用)。 */
export const openAiModelListResponseSchema = z.object({
  models: z.array(z.string()),
  ocrModels: z.array(z.string()),
});
export type OpenAiModelListResponse = z.infer<typeof openAiModelListResponseSchema>;
/**
 * POST /api/settings/admin/gchat-webhooks
 * 省略した項目・伏せ字のままの項目は保存済みの値を使う。新しい値は Google Chat の Incoming Webhook
 * (`https://chat.googleapis.com/v1/spaces/...`)だけを受け付ける(それ以外のURLへの送信を防ぐため)。
 */
export const saveGchatWebhooksRequestSchema = z.object({
  reportWebhookUrl: z.string().max(2000).optional(),
  receiptWebhookUrl: z.string().max(2000).optional(),
});

/** 編集可能なAIプロンプト/プレースホルダー1件(GET /api/settings/admin/prompts)。 */
export const aiPromptViewSchema = z.object({
  key: z.string(),
  kind: z.enum(['prompt', 'placeholder']),
  label: z.string(),
  /** 現在有効な本文(テナントの上書きが無ければ既定値)。 */
  body: z.string(),
  defaultBody: z.string(),
  /** テナントが既定値を上書きしているか。 */
  customized: z.boolean(),
  updatedAt: z.string().nullable(),
  /** 最新の版(保存したことが無ければ 0)。PUT で渡すと、他の管理者の保存との競合を 409 にする。 */
  revision: z.number().int().nonnegative(),
});
export type AiPromptView = z.infer<typeof aiPromptViewSchema>;
export const aiPromptListResponseSchema = z.object({ prompts: z.array(aiPromptViewSchema) });

/**
 * PUT /api/settings/admin/prompts
 * bodyにnull(または空文字)を渡すとテナントの上書きを削除し既定値に戻す。ただし空の本文を保存できる key
 * (定義の allowEmpty。daily_report.customer_footer)は空文字を「使わない」として保存し、null か既定値と同じ本文で
 * 既定値に戻す。revision(GET で読んだ版)を渡すと、
 * その後に他の管理者が保存していれば何も変えずに 409 conflict にする。
 */
export const updateAiPromptsRequestSchema = z.object({
  prompts: z
    .array(
      z.object({
        key: z.string(),
        body: freeText(z.string().max(20000, 'プロンプトが長すぎます').nullable()),
        revision: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1, '更新するプロンプトがありません'),
});
export type UpdateAiPromptsRequest = z.infer<typeof updateAiPromptsRequestSchema>;
