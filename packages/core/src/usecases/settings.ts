import { SECRET_MASK_CHAR } from '@katahimo/shared';
import { DomainError, invalid } from '../domain/errors/domainError';
import type { AiProvider, TenantSecretName } from '../domain/model';
import { isGoogleChatWebhookUrl } from '../domain/notifications';
import { reportModelFamilyOf } from '../domain/reports/modelFallback';
import {
  isOpenAiVisionModel,
  isSelectableOpenAiModel,
  isValidOpenAiModelName,
} from '../domain/reports/openAiModels';
import type { AiApiKeyVerification, AiApiKeyVerifierPort } from '../ports/ai';
import type { AppLogPort } from '../ports/appLog';
import type { SecretBoxPort } from '../ports/secretBox';
import type { TenantAiSettings } from '../ports/settings';
import type { UnitOfWorkPort } from '../ports/unitOfWork';
import type { Actor } from './requestMeta';

/** テナントの秘密値(tenant_secrets)を読み書きする usecase の依存。 */
export interface TenantSecretDeps {
  uow: UnitOfWorkPort;
  secretBox: SecretBoxPort;
  /** 開けない秘密値を ERROR で記録する(値は記録しない)。 */
  appLog: AppLogPort;
}

export interface SettingsDeps extends TenantSecretDeps {
  /** 新しい Gemini API キーを保存する前に Gemini に問い合わせて確かめる。 */
  aiKeyVerifier: AiApiKeyVerifierPort;
  /** OpenAI のキー・モデルを保存する前と、管理者がモデルの一覧を読むときに OpenAI に問い合わせる。 */
  openAiKeyVerifier: AiApiKeyVerifierPort;
}

/** 設定を操作した管理者(ログ記録用。権限確認はAPIルート側で済ませてから呼ぶ)。 */
export type SettingsActor = Actor;

/**
 * 保存済みの秘密値。`unreadable` は行はあるが開けないもの(SecretBox の鍵・プロバイダを変えた、暗号文が壊れた等)。
 * 開けない値は使えないため、読む側は未設定と同じく既定の設定に戻し、管理者が保存し直すと上書きされる。
 */
export type StoredSecret = { state: 'unset' } | { state: 'set'; value: string } | { state: 'unreadable' };

/** 使える値(未設定・開けないときは空文字)。 */
export function usableSecretValue(secret: StoredSecret): string {
  return secret.state === 'set' ? secret.value : '';
}

/**
 * テナントの秘密値を読む。暗号文は1トランザクションで読み、開封(本番は Cloud KMS の呼び出し)は
 * トランザクションの外で行う。開けない値は例外にせず `unreadable` として返し、ERROR `settings.secret.unreadable`
 * を記録する(1つが開けなくても、他の秘密値や画面・保存の処理は続ける)。
 */
export async function readTenantSecrets<N extends TenantSecretName>(
  deps: TenantSecretDeps,
  tenantId: string,
  names: readonly N[],
): Promise<Record<N, StoredSecret>> {
  const sealed = await deps.uow.run(tenantId, (r) => Promise.all(names.map((name) => r.secrets.get(name))));
  const values = await Promise.all(
    names.map(async (name, i): Promise<StoredSecret> => {
      const secret = sealed[i];
      if (!secret) return { state: 'unset' };
      try {
        return { state: 'set', value: await deps.secretBox.open(tenantId, name, secret.sealedValue) };
      } catch (e) {
        await deps.appLog.write({
          tenantId,
          level: 'ERROR',
          action: 'settings.secret.unreadable',
          actorStaffId: null,
          details: { name, error: e instanceof Error ? e.name : 'unknown' },
        });
        return { state: 'unreadable' };
      }
    }),
  );
  return Object.fromEntries(names.map((name, i) => [name, values[i]])) as Record<N, StoredSecret>;
}

/** テナントの秘密値の使える値を読む(未設定・開けないときは空文字)。 */
export async function readTenantSecret(
  deps: TenantSecretDeps,
  tenantId: string,
  name: TenantSecretName,
): Promise<string> {
  return usableSecretValue((await readTenantSecrets(deps, tenantId, [name]))[name]);
}

/** 秘密値を封をして保存する(封はトランザクションの外、書き込みは1トランザクション)。 */
async function writeTenantSecrets(
  deps: TenantSecretDeps,
  actor: SettingsActor,
  values: Partial<Record<TenantSecretName, string>>,
): Promise<void> {
  const entries = Object.entries(values) as [TenantSecretName, string][];
  const sealed = await Promise.all(
    entries.map(
      async ([name, value]) => [name, await deps.secretBox.seal(actor.tenantId, name, value)] as const,
    ),
  );
  await deps.uow.run(actor.tenantId, async (r) => {
    for (const [name, value] of sealed) await r.secrets.put(name, value, actor.staffId);
  });
}

export interface AdminSettingsView {
  /** 伏せ字にした値(未設定なら空文字)。 */
  geminiApiKey: string;
  geminiApiKeySet: boolean;
  aiProvider: AiProvider;
  /** 伏せ字にした値(未設定なら空文字)。 */
  openAiApiKey: string;
  openAiApiKeySet: boolean;
  openAiReportModel: string | null;
  openAiOcrModel: string | null;
  gchatReportWebhookUrl: string;
  gchatReportWebhookUrlSet: boolean;
  gchatReceiptWebhookUrl: string;
  gchatReceiptWebhookUrlSet: boolean;
}

export type SaveSettingsResult =
  | { ok: true; changed: boolean; message: string }
  | { ok: false; reason: 'empty' | 'invalid_url' | 'partially_masked'; message: string };

function writeLog(
  deps: SettingsDeps,
  actor: SettingsActor,
  level: 'INFO' | 'WARN' | 'ERROR' | 'SECURITY',
  action: string,
  details?: Record<string, unknown>,
) {
  return deps.appLog.write({
    tenantId: actor.tenantId,
    level,
    action,
    actorStaffId: actor.staffId,
    details,
    ...actor.meta,
  });
}

const MASK = SECRET_MASK_CHAR.repeat(8);

/** APIキーを伏せ字にする(末尾4文字だけ残す。短いキーは全部伏せる)。 */
export function maskApiKey(value: string): string {
  if (!value) return '';
  return value.length > 8 ? `${MASK}${value.slice(-4)}` : MASK;
}

/** Webhook URLを伏せ字にする(スペースのパスまで残し、key/token のクエリは伏せる)。 */
export function maskWebhookUrl(value: string): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}?${MASK}`;
  } catch {
    return MASK;
  }
}

type SecretInput = { kind: 'unchanged' } | { kind: 'new'; value: string } | { kind: 'partially_masked' };

/**
 * 秘密値の入力欄から送られた値を解釈する。省略・今の伏せ字そのままなら変更なし。伏せ字の一部だけを
 * 書き換えた値(伏せ字の文字を含むが今の伏せ字と違う)は、意図した値にならないため拒否する。
 * 今の値が開けないときは伏せ字が空文字なので、伏せ字を含まない値だけが新しい値になる。
 */
function resolveSecretInput(
  input: string | undefined,
  current: StoredSecret,
  mask: (value: string) => string,
): SecretInput {
  if (input === undefined) return { kind: 'unchanged' };
  const trimmed = input.trim();
  const currentMasked = mask(usableSecretValue(current));
  if (trimmed === currentMasked && currentMasked !== '') return { kind: 'unchanged' };
  if (trimmed.includes(SECRET_MASK_CHAR)) return { kind: 'partially_masked' };
  return { kind: 'new', value: trimmed };
}

const PARTIALLY_MASKED_MESSAGE =
  '伏せ字の一部だけを書き換えることはできません。値全体を入力し直してください。';

/**
 * 管理者設定画面用の現在値を返す。GAS版の getAdminSettingsForAdmin(Gemini のキー・使うAIと OpenAI の設定・
 * Google Chat の Webhook URL)にあたる(Gemini のモデルは自動で選ぶので、その設定は無い)。GAS版と違い、APIキー・
 * Webhook URLは平文では返さず伏せ字にする(画面から漏れても使えないようにするため。「表示」を押しても伏せ字が見えるだけ)。
 * 開けない秘密値は設定済み・伏せ字は空文字で返す(管理者が値を入力し直して保存すると上書きされる)。
 */
export async function getAdminSettings(deps: SettingsDeps, actor: SettingsActor): Promise<AdminSettingsView> {
  const { ai } = await deps.uow.run(actor.tenantId, (r) => r.settings.get());
  const secrets = await readTenantSecrets(deps, actor.tenantId, [
    'gemini_api_key',
    'openai_api_key',
    'gchat_report_webhook',
    'gchat_receipt_webhook',
  ]);
  return {
    geminiApiKey: maskApiKey(usableSecretValue(secrets.gemini_api_key)),
    geminiApiKeySet: secrets.gemini_api_key.state !== 'unset',
    aiProvider: ai.provider,
    openAiApiKey: maskApiKey(usableSecretValue(secrets.openai_api_key)),
    openAiApiKeySet: secrets.openai_api_key.state !== 'unset',
    openAiReportModel: ai.openAiReportModel,
    openAiOcrModel: ai.openAiOcrModel,
    gchatReportWebhookUrl: maskWebhookUrl(usableSecretValue(secrets.gchat_report_webhook)),
    gchatReportWebhookUrlSet: secrets.gchat_report_webhook.state !== 'unset',
    gchatReceiptWebhookUrl: maskWebhookUrl(usableSecretValue(secrets.gchat_receipt_webhook)),
    gchatReceiptWebhookUrlSet: secrets.gchat_receipt_webhook.state !== 'unset',
  };
}

/** キーを断られた・日報に使うモデルが無いときの入力欄(リクエストの項目名)。 */
const GEMINI_API_KEY_FIELD = 'apiKey';

export const GEMINI_KEY_REJECTED_MESSAGE =
  'Gemini API キーを確認できませんでした。キーが正しいか確認して、入力し直してください(キーは保存していません)。';
export const GEMINI_KEY_NO_MODEL_MESSAGE =
  'この Gemini API キーでは、日報・事故報告に使うモデル(Gemini Flash / Flash-Lite)が使えません。キーを発行したプロジェクトで Gemini API が使えるか確認して、別のキーを入力してください(キーは保存していません)。';
export const GEMINI_KEY_UNVERIFIED_MESSAGE =
  'Gemini に接続できず、API キーを確認できませんでした(キーは保存していません)。しばらくしてから、もう一度保存してください。';

/**
 * 確認の結果を、保存を止める DomainError にする(問題が無ければ null)。
 * キーを断られた・日報に使うモデル(Flash / Flash-Lite 系)が一覧に1つも無い → 400(入力欄のエラー)。
 * つながらない・時間切れ・回数の上限 → 502(確かめられなかったので保存しない)。
 */
function verificationError(result: AiApiKeyVerification): { error: DomainError; reason: string } | null {
  if (result.ok) {
    if (result.models.some((name) => reportModelFamilyOf(name) !== null)) return null;
    return {
      reason: 'no_report_model',
      error: invalid(GEMINI_KEY_NO_MODEL_MESSAGE, { [GEMINI_API_KEY_FIELD]: GEMINI_KEY_NO_MODEL_MESSAGE }),
    };
  }
  if (result.reason === 'key_rejected') {
    return {
      reason: result.reason,
      error: invalid(GEMINI_KEY_REJECTED_MESSAGE, { [GEMINI_API_KEY_FIELD]: GEMINI_KEY_REJECTED_MESSAGE }),
    };
  }
  return {
    reason: result.reason,
    error: new DomainError('upstream_unavailable', GEMINI_KEY_UNVERIFIED_MESSAGE, undefined, result.reason),
  };
}

/**
 * Gemini APIキーを保存する。GAS版saveGeminiApiKeyForAdminと同じく、空文字での保存は既存キーの
 * 意図しない消失を防ぐため拒否し、同じ値・伏せ字のままの値なら何もしない。今の値が開けないときは入力された値で上書きする。
 *
 * GAS版と違い、新しいキーは保存の前に Gemini に問い合わせて確かめる(ListModels。誤ったキーに気づくのが日報の生成の
 * ときにならないように)。確かめられなかったときは何も保存せず、WARN `settings.gemini_key.verify_failed`(理由コード
 * だけ。キーは残さない)を残して DomainError を投げる(キーを断られた・モデルが無い → 400 validation_failed、
 * つながらない等 → 502 upstream_unavailable)。問い合わせはトランザクションの外で行う。
 */
export async function saveGeminiApiKey(
  deps: SettingsDeps,
  actor: SettingsActor,
  apiKey: string,
): Promise<SaveSettingsResult> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    await writeLog(deps, actor, 'WARN', 'settings.gemini_api_key.save_rejected', { reason: 'empty' });
    return {
      ok: false,
      reason: 'empty',
      message: 'APIキーが空です。空のまま保存すると既存のキーが失われるため、保存を中止しました。',
    };
  }
  const stored = (await readTenantSecrets(deps, actor.tenantId, ['gemini_api_key'])).gemini_api_key;
  const input = resolveSecretInput(trimmed, stored, maskApiKey);
  if (input.kind === 'partially_masked') {
    await writeLog(deps, actor, 'WARN', 'settings.gemini_api_key.save_rejected', {
      reason: 'partially_masked',
    });
    return { ok: false, reason: 'partially_masked', message: PARTIALLY_MASKED_MESSAGE };
  }
  // 今の値が開けないときは比べられないため、入力された値で上書きする
  if (input.kind === 'unchanged' || (stored.state === 'set' && input.value === stored.value)) {
    return { ok: true, changed: false, message: 'Gemini APIキーは変更ありません。' };
  }
  // 実装は例外を投げない約束だが、投げたときも「確かめられなかった」として保存しない
  const verification: AiApiKeyVerification = await deps.aiKeyVerifier
    .verifyApiKey(input.value)
    .catch(() => ({ ok: false, reason: 'unreachable' }) as const);
  const failure = verificationError(verification);
  if (failure) {
    await writeLog(deps, actor, 'WARN', 'settings.gemini_key.verify_failed', {
      reason: failure.reason,
      ...(!verification.ok && verification.httpStatus !== undefined
        ? { httpStatus: verification.httpStatus }
        : {}),
    });
    throw failure.error;
  }
  await writeTenantSecrets(deps, actor, { gemini_api_key: trimmed });
  await writeLog(deps, actor, 'SECURITY', 'settings.gemini_api_key.changed');
  return { ok: true, changed: true, message: 'Gemini APIキーを保存しました。' };
}

export const OPENAI_KEY_REJECTED_MESSAGE =
  'OpenAI の API キーを確認できませんでした。キーが正しいか、API の利用枠(残高)があるか確認して、入力し直してください。';
export const OPENAI_KEY_UNVERIFIED_MESSAGE =
  'OpenAI に接続できず、API キーを確認できませんでした。しばらくしてから、もう一度お試しください。';
export const OPENAI_KEY_REQUIRED_MESSAGE = 'OpenAI の API キーを入れてください。';
export const OPENAI_SETTINGS_INCOMPLETE_MESSAGE =
  'OpenAI を使うには、APIキーを入れて、日報・事故報告用と領収書用のモデルを選んでください。';
export const OPENAI_KEY_EMPTY_MESSAGE =
  'OpenAI の APIキーを空にすることはできません(空のまま保存すると、保存済みのキーが失われるため)。';
export const OPENAI_MODEL_NAME_MESSAGE = 'モデルの名前が正しくありません。一覧から選んでください。';
export const OPENAI_OCR_MODEL_TEXT_ONLY_MESSAGE =
  'このモデルは画像を読めないため、領収書の読み取りには使えません。別のモデルを選んでください。';
export const OPENAI_MODEL_UNAVAILABLE_MESSAGE =
  'この API キーでは使えないモデルです。「一覧を読む」で読み直して、一覧から選んでください。';

/** OpenAI のモデルの一覧(管理者設定画面の「一覧を読む」)。 */
export interface OpenAiModelList {
  /** 日報・事故報告用に選べるモデル(新しい順)。 */
  models: string[];
  /** そのうち画像を読めるもの(領収書の読み取り用)。 */
  ocrModels: string[];
}

/**
 * OpenAI の確かめの失敗を DomainError にする。キーを断られた → 400(field の入力欄のエラー)、つながらない・時間切れ・
 * 回数の上限 → 502。
 */
function openAiVerificationError(
  result: Extract<AiApiKeyVerification, { ok: false }>,
  field: string,
): DomainError {
  if (result.reason === 'key_rejected') {
    return invalid(OPENAI_KEY_REJECTED_MESSAGE, { [field]: OPENAI_KEY_REJECTED_MESSAGE }, result.reason);
  }
  return new DomainError('upstream_unavailable', OPENAI_KEY_UNVERIFIED_MESSAGE, undefined, result.reason);
}

/** OpenAI のキーを問い合わせて確かめる(実装は例外を投げない約束だが、投げたときも「つながらない」とする)。 */
function verifyOpenAiKey(deps: SettingsDeps, apiKey: string): Promise<AiApiKeyVerification> {
  return deps.openAiKeyVerifier
    .verifyApiKey(apiKey)
    .catch(() => ({ ok: false, reason: 'unreachable' }) as const);
}

/**
 * 入力中(省略・空文字・伏せ字のままなら保存済み)の OpenAI のキーで使えるモデルの一覧を返す(GAS版
 * listOpenAiModelsForAdmin)。文章を書くモデルだけに絞り(isSelectableOpenAiModel)、領収書用はさらに画像を読める
 * ものだけにする。キーが無い・伏せ字の一部だけを書き換えた・キーを断られた → 400(fields.apiKey)、つながらない等 → 502
 * (WARN `settings.openai_models.list_failed`。理由コードだけ)。読めたときは記録しない(課金の無い読み取りのため)。
 */
export async function listOpenAiModelsForAdmin(
  deps: SettingsDeps,
  actor: SettingsActor,
  apiKeyInput: string | undefined,
): Promise<OpenAiModelList> {
  const stored = (await readTenantSecrets(deps, actor.tenantId, ['openai_api_key'])).openai_api_key;
  const input = resolveSecretInput(apiKeyInput?.trim() ? apiKeyInput : undefined, stored, maskApiKey);
  if (input.kind === 'partially_masked') {
    throw invalid(PARTIALLY_MASKED_MESSAGE, { apiKey: PARTIALLY_MASKED_MESSAGE }, 'partially_masked');
  }
  const apiKey = input.kind === 'new' ? input.value : usableSecretValue(stored);
  if (!apiKey)
    throw invalid(OPENAI_KEY_REQUIRED_MESSAGE, { apiKey: OPENAI_KEY_REQUIRED_MESSAGE }, 'key_missing');
  const verification = await verifyOpenAiKey(deps, apiKey);
  if (!verification.ok) {
    await writeLog(deps, actor, 'WARN', 'settings.openai_models.list_failed', {
      reason: verification.reason,
      ...(verification.httpStatus !== undefined ? { httpStatus: verification.httpStatus } : {}),
    });
    throw openAiVerificationError(verification, 'apiKey');
  }
  const models = verification.models.filter(isSelectableOpenAiModel);
  return { models, ocrModels: models.filter(isOpenAiVisionModel) };
}

export interface SaveAiSettingsInput {
  provider: AiProvider;
  /** 省略・伏せ字のままなら保存済みのキー。 */
  openAiApiKey?: string | undefined;
  /** 省略で保存済みのまま、null・空文字で未選択。 */
  openAiReportModel?: string | null | undefined;
  openAiOcrModel?: string | null | undefined;
}

/** モデルの入力(省略は今の値、空は未選択)。 */
function nextModel(input: string | null | undefined, current: string | null): string | null {
  if (input === undefined) return current;
  return input?.trim() || null;
}

/**
 * 使うAIと OpenAI の設定を保存する(GAS版 saveAiSettingsForAdmin)。
 * - 保存済みの OpenAI のキーを空にはできない(GAS版と同じ)。伏せ字の一部だけを書き換えた値は拒否する
 * - モデルの名前の形、領収書用は画像を読めるモデルか(isOpenAiVisionModel)を確かめる
 * - openai を選ぶときはキーと2つのモデルが要る
 * - キーかモデルが変わるとき・openai に切り替えるとき(キーがあれば)は、保存の前に OpenAI のモデルの一覧を読み、キーが
 *   使えることと、選んだモデルが一覧にあることを確かめる(GAS版には無い確かめ。Gemini のキーの保存と同じ考え方で、
 *   誤りに気づくのが日報の生成のときにならないように)。問い合わせはトランザクションの外
 * 断るときは DomainError を投げる(入力の誤り → 400 + fields、つながらない等 → 502)。WARN `settings.ai.save_rejected`
 * (理由コード)/ `settings.openai_key.verify_failed` を残す。保存したら、キーの変更は SECURITY
 * `settings.openai_api_key.changed`、AI・モデルの変更は INFO `settings.ai.changed`(AI とモデルの名前)。
 */
export async function saveAiSettings(
  deps: SettingsDeps,
  actor: SettingsActor,
  input: SaveAiSettingsInput,
): Promise<SaveSettingsResult> {
  const { ai: current } = await deps.uow.run(actor.tenantId, (r) => r.settings.get());
  const stored = (await readTenantSecrets(deps, actor.tenantId, ['openai_api_key'])).openai_api_key;
  const reject = async (reason: string, message: string, field: string): Promise<never> => {
    await writeLog(deps, actor, 'WARN', 'settings.ai.save_rejected', { reason });
    throw invalid(message, { [field]: message }, reason);
  };

  const keyInput = resolveSecretInput(input.openAiApiKey, stored, maskApiKey);
  if (keyInput.kind === 'partially_masked') {
    return reject('partially_masked', PARTIALLY_MASKED_MESSAGE, 'openAiApiKey');
  }
  const storedKey = usableSecretValue(stored);
  let nextKey = storedKey;
  let keyChanged = false;
  if (keyInput.kind === 'new') {
    if (!keyInput.value) {
      if (stored.state !== 'unset') return reject('empty', OPENAI_KEY_EMPTY_MESSAGE, 'openAiApiKey');
    } else if (keyInput.value !== storedKey || stored.state !== 'set') {
      nextKey = keyInput.value;
      keyChanged = true;
    }
  }

  const next: TenantAiSettings = {
    provider: input.provider,
    openAiReportModel: nextModel(input.openAiReportModel, current.openAiReportModel),
    openAiOcrModel: nextModel(input.openAiOcrModel, current.openAiOcrModel),
  };
  for (const [field, model] of [
    ['openAiReportModel', next.openAiReportModel],
    ['openAiOcrModel', next.openAiOcrModel],
  ] as const) {
    if (model !== null && !isValidOpenAiModelName(model)) {
      return reject('invalid_model_name', OPENAI_MODEL_NAME_MESSAGE, field);
    }
  }
  if (next.openAiOcrModel !== null && !isOpenAiVisionModel(next.openAiOcrModel)) {
    return reject('ocr_model_text_only', OPENAI_OCR_MODEL_TEXT_ONLY_MESSAGE, 'openAiOcrModel');
  }
  if (next.provider === 'openai' && (!nextKey || !next.openAiReportModel || !next.openAiOcrModel)) {
    const field = !nextKey
      ? 'openAiApiKey'
      : !next.openAiReportModel
        ? 'openAiReportModel'
        : 'openAiOcrModel';
    return reject('incomplete', OPENAI_SETTINGS_INCOMPLETE_MESSAGE, field);
  }

  const modelsChanged =
    next.openAiReportModel !== current.openAiReportModel || next.openAiOcrModel !== current.openAiOcrModel;
  const providerChanged = next.provider !== current.provider;
  if (!keyChanged && !modelsChanged && !providerChanged) {
    return { ok: true, changed: false, message: 'AIの設定は変更ありません。' };
  }

  const switchingToOpenAi = providerChanged && next.provider === 'openai';
  if (nextKey && (keyChanged || modelsChanged || switchingToOpenAi)) {
    const verification = await verifyOpenAiKey(deps, nextKey);
    if (!verification.ok) {
      await writeLog(deps, actor, 'WARN', 'settings.openai_key.verify_failed', {
        reason: verification.reason,
        ...(verification.httpStatus !== undefined ? { httpStatus: verification.httpStatus } : {}),
      });
      throw openAiVerificationError(verification, 'openAiApiKey');
    }
    for (const [field, model] of [
      ['openAiReportModel', next.openAiReportModel],
      ['openAiOcrModel', next.openAiOcrModel],
    ] as const) {
      if (model !== null && !(verification.models.includes(model) && isSelectableOpenAiModel(model))) {
        return reject('model_unavailable', OPENAI_MODEL_UNAVAILABLE_MESSAGE, field);
      }
    }
  }

  const sealed = keyChanged ? await deps.secretBox.seal(actor.tenantId, 'openai_api_key', nextKey) : null;
  await deps.uow.run(actor.tenantId, async (r) => {
    if (sealed) await r.secrets.put('openai_api_key', sealed, actor.staffId);
    if (modelsChanged || providerChanged) await r.settings.updateAi(next);
  });
  if (keyChanged) await writeLog(deps, actor, 'SECURITY', 'settings.openai_api_key.changed');
  if (modelsChanged || providerChanged) {
    await writeLog(deps, actor, 'INFO', 'settings.ai.changed', {
      provider: next.provider,
      previousProvider: current.provider,
      openAiReportModel: next.openAiReportModel,
      openAiOcrModel: next.openAiOcrModel,
    });
  }
  return { ok: true, changed: true, message: 'AIの設定を保存しました。' };
}

/**
 * GAS版saveGoogleChatWebhookSettingsForAdminと同じガード(どちらか一方でも空なら拒否、同じ値なら何もしない)。
 * 省略・伏せ字のままの項目は保存済みの値を使う。新しい値は Google Chat の Incoming Webhook URL だけを
 * 受け付ける(GAS版には無い検証。サーバーが任意のURLへ送信しないようにするため)。開けない保存済みの値は
 * 空として扱い、入力し直した値で上書きする。
 */
export async function saveGoogleChatWebhookSettings(
  deps: SettingsDeps,
  actor: SettingsActor,
  reportWebhookUrl: string | undefined,
  receiptWebhookUrl: string | undefined,
): Promise<SaveSettingsResult> {
  let invalidChannels: string[] = [];
  const current = await readTenantSecrets(deps, actor.tenantId, [
    'gchat_report_webhook',
    'gchat_receipt_webhook',
  ]);
  const result = ((): SaveSettingsResult | Partial<Record<TenantSecretName, string>> => {
    // 開けない値は空文字として扱う(入力し直さない限り「空」で拒否し、入力し直せば必ず上書きする)
    const currentReport = usableSecretValue(current.gchat_report_webhook);
    const currentReceipt = usableSecretValue(current.gchat_receipt_webhook);
    const reportInput = resolveSecretInput(reportWebhookUrl, current.gchat_report_webhook, maskWebhookUrl);
    const receiptInput = resolveSecretInput(receiptWebhookUrl, current.gchat_receipt_webhook, maskWebhookUrl);
    if (reportInput.kind === 'partially_masked' || receiptInput.kind === 'partially_masked') {
      return { ok: false, reason: 'partially_masked', message: PARTIALLY_MASKED_MESSAGE };
    }
    const nextReport = reportInput.kind === 'new' ? reportInput.value : currentReport;
    const nextReceipt = receiptInput.kind === 'new' ? receiptInput.value : currentReceipt;
    if (!nextReport || !nextReceipt) {
      return {
        ok: false,
        reason: 'empty',
        message: 'Webhook URLが空です。空のまま保存すると既存の設定が失われるため、保存を中止しました。',
      };
    }
    if (currentReport === nextReport && currentReceipt === nextReceipt) {
      return { ok: true, changed: false, message: 'Webhook URLは変更ありません。' };
    }
    const invalid = [
      nextReport !== currentReport && !isGoogleChatWebhookUrl(nextReport) ? 'report' : null,
      nextReceipt !== currentReceipt && !isGoogleChatWebhookUrl(nextReceipt) ? 'receipt' : null,
    ].filter((v) => v !== null);
    if (invalid.length > 0) {
      invalidChannels = invalid;
      return {
        ok: false,
        reason: 'invalid_url',
        message:
          'Webhook URLが正しくありません。Google Chat の Webhook URL(https://chat.googleapis.com/v1/spaces/...)を入力してください。',
      };
    }
    return {
      ...(nextReport !== currentReport ? { gchat_report_webhook: nextReport } : {}),
      ...(nextReceipt !== currentReceipt ? { gchat_receipt_webhook: nextReceipt } : {}),
    };
  })();
  if ('ok' in result) {
    if (!result.ok) {
      await writeLog(deps, actor, 'WARN', 'settings.gchat_webhooks.save_rejected', {
        reason: result.reason,
        ...(invalidChannels.length > 0 ? { channels: invalidChannels } : {}),
      });
    }
    return result;
  }
  await writeTenantSecrets(deps, actor, result);
  await writeLog(deps, actor, 'SECURITY', 'settings.gchat_webhooks.changed');
  return { ok: true, changed: true, message: 'Webhook URLを保存しました。' };
}
