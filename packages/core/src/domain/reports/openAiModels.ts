/**
 * OpenAI のモデルの名前の決まり(GAS版 OpenAi.js の isSelectableOpenAiModel_ / isOpenAiVisionModel_ に対応)。
 * OpenAI では管理者が選んだモデルだけを使い、Gemini のような自動の切り替えはしない(core/domain/reports/modelFallback.ts
 * は Gemini 専用)。
 */

/** モデル名として受け付ける形(英数字で始まり、英数字と `._:-` で 100 文字まで。微調整モデルの `ft:…` も通る)。 */
export const OPENAI_MODEL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;

/** 画像を読めないと分かっているモデル(領収書の読み取りには選べない)。微調整モデル `ft:<元のモデル>…` も含む。 */
const TEXT_ONLY_MODEL = /^(ft:)?(o1-mini|o1-preview|o3-mini)\b/;

/** 名前の形が正しいか。 */
export function isValidOpenAiModelName(name: string): boolean {
  return OPENAI_MODEL_NAME_PATTERN.test(name);
}

/** 画像を読めるモデルか(画像を読めないと分かっているモデル以外)。 */
export function isOpenAiVisionModel(name: string): boolean {
  return !TEXT_ONLY_MODEL.test(name);
}

/**
 * 管理者の一覧に出すモデルか。文章を書くモデル(gpt-<数字>… / o<数字>…)のうち、Structured Outputs を使えないもの
 * (gpt-3.5・gpt-4・gpt-4-turbo)、音声・画像生成・検索・コード向け、医療向けの -healthcare、高価で遅い -pro、
 * 日付つきの版(同じ系統の別名で足りる)を除く。
 */
export function isSelectableOpenAiModel(name: string): boolean {
  if (!/^(gpt-\d|o\d)/.test(name)) return false;
  if (/^gpt-3/.test(name) || /^gpt-4(-|$)/.test(name)) return false;
  if (
    /(audio|realtime|transcribe|tts|image|search|instruct|codex|deep-research|computer-use|healthcare|-chat|-pro\b)/.test(
      name,
    )
  ) {
    return false;
  }
  if (/-\d{4}-\d{2}-\d{2}$/.test(name)) return false;
  return true;
}
