import { beforeEach, describe, expect, it } from 'vitest';
import { isDomainError } from '../domain/errors/domainError';
import type { TenantSecretName } from '../domain/model';
import type { AiApiKeyVerification, ReportAiPort } from '../ports/ai';
import { notifyWithLog } from './notify';
import type { ReportAiDeps } from './reportAi';
import { extractReceiptAmount, generateDailyReportDraft, listReportModels } from './reportAi';
import type { SettingsActor, SettingsDeps } from './settings';
import {
  GEMINI_KEY_NO_MODEL_MESSAGE,
  GEMINI_KEY_REJECTED_MESSAGE,
  GEMINI_KEY_UNVERIFIED_MESSAGE,
  getAdminSettings,
  listOpenAiModelsForAdmin,
  OPENAI_KEY_EMPTY_MESSAGE,
  OPENAI_MODEL_UNAVAILABLE_MESSAGE,
  OPENAI_OCR_MODEL_TEXT_ONLY_MESSAGE,
  OPENAI_SETTINGS_INCOMPLETE_MESSAGE,
  saveAiSettings,
  saveGeminiApiKey,
  saveGoogleChatWebhookSettings,
} from './settings';
import type { TestContext } from './testContext';
import { createTestContext } from './testContext';
import type { FakeAppLogPort } from './testDoubles';

describe('管理者設定(app_settings)', () => {
  let deps: SettingsDeps;
  let appLog: FakeAppLogPort;
  let ctx: TestContext;
  let actor: SettingsActor;
  let otherTenantId: string;
  /** Gemini での確認の結果(既定は使えるキー)と、確認したキー。 */
  let verification: AiApiKeyVerification;
  let verifiedKeys: string[];
  /** OpenAI での確認の結果(既定は使えるキー。id は新しい順)と、確認したキー。 */
  let openAiVerification: AiApiKeyVerification;
  let openAiVerifiedKeys: string[];

  beforeEach(() => {
    verification = { ok: true, models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] };
    verifiedKeys = [];
    openAiVerification = {
      ok: true,
      models: [
        'gpt-5.4-mini',
        'gpt-5.4-mini-2026-03-17',
        'gpt-5.4',
        'o3-mini',
        'whisper-1',
        'gpt-6-sol-healthcare',
      ],
    };
    openAiVerifiedKeys = [];
    ctx = createTestContext();
    otherTenantId = ctx.db.addTenant({ slug: 'other' }).id;
    actor = { tenantId: ctx.tenantId, staffId: '00000000-0000-7000-8000-0000000000aa', role: 'admin' };
    appLog = ctx.appLog;
    deps = {
      uow: ctx.uow,
      secretBox: ctx.secretBox,
      appLog,
      aiKeyVerifier: {
        async verifyApiKey(apiKey) {
          verifiedKeys.push(apiKey);
          return verification;
        },
      },
      openAiKeyVerifier: {
        async verifyApiKey(apiKey) {
          openAiVerifiedKeys.push(apiKey);
          return openAiVerification;
        },
      },
    };
  });

  /** 保存済みの値(tenant_secrets の暗号文を開いたもの)。 */
  const stored = async (tenantId = actor.tenantId) => {
    const plain = (name: TenantSecretName) => {
      const secret = ctx.data(tenantId).secrets.find((s) => s.name === name);
      return secret
        ? Buffer.from(secret.sealedValue).toString('utf8').replace(`SEALED|${tenantId}|${name}|`, '')
        : '';
    };
    return {
      geminiApiKey: plain('gemini_api_key'),
      openAiApiKey: plain('openai_api_key'),
      report: plain('gchat_report_webhook'),
      receipt: plain('gchat_receipt_webhook'),
    };
  };
  const REPORT_URL = 'https://chat.googleapis.com/v1/spaces/AAAA/messages?key=k1&token=t1';
  const RECEIPT_URL = 'https://chat.googleapis.com/v1/spaces/BBBB/messages?key=k2&token=t2';

  it('未設定時はGemini APIキー/Webhook URLが空文字(未設定)を返す(モデルは自動で選ぶので設定は無い)', async () => {
    expect(await getAdminSettings(deps, actor)).toEqual({
      geminiApiKey: '',
      geminiApiKeySet: false,
      aiProvider: 'gemini',
      openAiApiKey: '',
      openAiApiKeySet: false,
      openAiReportModel: null,
      openAiOcrModel: null,
      gchatReportWebhookUrl: '',
      gchatReportWebhookUrlSet: false,
      gchatReceiptWebhookUrl: '',
      gchatReceiptWebhookUrlSet: false,
    });
  });

  it('APIキー・Webhook URLは平文では返さず、伏せ字と設定済みフラグだけを返す', async () => {
    await saveGeminiApiKey(deps, actor, 'AIzaSyExampleKey1234');
    await saveGoogleChatWebhookSettings(deps, actor, REPORT_URL, RECEIPT_URL);
    const view = await getAdminSettings(deps, actor);
    expect(view).toMatchObject({
      geminiApiKey: '••••••••1234',
      geminiApiKeySet: true,
      gchatReportWebhookUrl: 'https://chat.googleapis.com/v1/spaces/AAAA/messages?••••••••',
      gchatReportWebhookUrlSet: true,
      gchatReceiptWebhookUrlSet: true,
    });
    expect(JSON.stringify(view)).not.toMatch(/AIzaSyExample|k1|t1|k2|t2/);
  });

  it('Gemini APIキーを保存すると暗号化して保存され、変更はSECURITYログに残る', async () => {
    expect(await saveGeminiApiKey(deps, actor, 'sk-test-key')).toMatchObject({ ok: true, changed: true });
    expect((await stored()).geminiApiKey).toBe('sk-test-key');
    expect(appLog.actions()).toContain('settings.gemini_api_key.changed');
  });

  describe('新しいAPIキーは保存の前に Gemini で確かめる', () => {
    /** 投げられた DomainError(投げなければ失敗)。 */
    const rejection = async (apiKey: string) => {
      const error = await saveGeminiApiKey(deps, actor, apiKey).then(
        () => null,
        (e: unknown) => e,
      );
      if (!isDomainError(error)) throw new Error('DomainError が投げられていない');
      return error;
    };

    it('使えるキーなら(前後の空白を除いた値で)確かめてから保存する', async () => {
      expect(await saveGeminiApiKey(deps, actor, ' AIza-valid-key ')).toMatchObject({
        ok: true,
        changed: true,
      });
      expect(verifiedKeys).toEqual(['AIza-valid-key']);
      expect((await stored()).geminiApiKey).toBe('AIza-valid-key');
      expect(appLog.actions()).not.toContain('settings.gemini_key.verify_failed');
    });

    it('キーを断られたら 400(入力欄のエラー)で、何も保存せず理由コードだけを WARN に残す', async () => {
      await saveGeminiApiKey(deps, actor, 'AIza-old-key');
      verification = { ok: false, reason: 'key_rejected', httpStatus: 400 };
      const error = await rejection('AIza-wrong-key');
      expect(error).toMatchObject({
        code: 'validation_failed',
        message: GEMINI_KEY_REJECTED_MESSAGE,
        fields: { apiKey: GEMINI_KEY_REJECTED_MESSAGE },
      });
      expect((await stored()).geminiApiKey).toBe('AIza-old-key');
      const log = appLog.entries.at(-1);
      expect(log).toMatchObject({
        level: 'WARN',
        action: 'settings.gemini_key.verify_failed',
        details: { reason: 'key_rejected', httpStatus: 400 },
      });
      expect(JSON.stringify(appLog.entries)).not.toContain('AIza-wrong-key');
      expect(appLog.actions().filter((a) => a === 'settings.gemini_api_key.changed')).toHaveLength(1);
    });

    it('一覧に日報に使うモデル(Flash / Flash-Lite)が無ければ、モデルの文言で 400 にして保存しない', async () => {
      verification = { ok: true, models: ['gemini-embedding-001', 'gemini-2.5-pro'] };
      expect(await rejection('AIza-no-flash')).toMatchObject({
        code: 'validation_failed',
        message: GEMINI_KEY_NO_MODEL_MESSAGE,
        fields: { apiKey: GEMINI_KEY_NO_MODEL_MESSAGE },
      });
      expect((await stored()).geminiApiKey).toBe('');
      expect(appLog.entries.at(-1)).toMatchObject({ details: { reason: 'no_report_model' } });
    });

    it.each([
      { reason: 'unreachable', httpStatus: 503 },
      { reason: 'timeout' },
      { reason: 'rate_limited', httpStatus: 429 },
    ] as const)('Gemini で確かめられない($reason)ときは 502 にして保存しない', async (failure) => {
      verification = { ok: false, ...failure };
      const error = await rejection('AIza-maybe-valid');
      expect(error).toMatchObject({ code: 'upstream_unavailable', message: GEMINI_KEY_UNVERIFIED_MESSAGE });
      expect(error.fields).toBeUndefined();
      expect((await stored()).geminiApiKey).toBe('');
      expect(appLog.entries.at(-1)).toMatchObject({
        level: 'WARN',
        action: 'settings.gemini_key.verify_failed',
        details: { reason: failure.reason },
      });
    });

    it('確認が例外を投げても、確かめられなかったとして保存しない', async () => {
      deps.aiKeyVerifier = {
        verifyApiKey: async () => {
          throw new Error('boom');
        },
      };
      expect((await rejection('AIza-throw')).code).toBe('upstream_unavailable');
      expect((await stored()).geminiApiKey).toBe('');
    });

    it('変更の無い値・伏せ字のまま・空・伏せ字の一部の書き換えは確かめない', async () => {
      await saveGeminiApiKey(deps, actor, 'AIza-current-1234');
      verifiedKeys = [];
      const masked = (await getAdminSettings(deps, actor)).geminiApiKey;
      await saveGeminiApiKey(deps, actor, masked);
      await saveGeminiApiKey(deps, actor, 'AIza-current-1234');
      await saveGeminiApiKey(deps, actor, '  ');
      await saveGeminiApiKey(deps, actor, `x${masked}`);
      expect(verifiedKeys).toEqual([]);
    });
  });

  it('伏せ字のままのAPIキーを保存しても変更しない(画面の初期値をそのまま保存した場合)', async () => {
    await saveGeminiApiKey(deps, actor, 'sk-test-key-0001');
    const masked = (await getAdminSettings(deps, actor)).geminiApiKey;
    expect(await saveGeminiApiKey(deps, actor, masked)).toMatchObject({ ok: true, changed: false });
    expect((await stored()).geminiApiKey).toBe('sk-test-key-0001');
  });

  it('同じAPIキーを保存し直しても「変更ありません」となりログも増えない', async () => {
    await saveGeminiApiKey(deps, actor, 'sk-test-key');
    const before = appLog.entries.length;
    expect(await saveGeminiApiKey(deps, actor, ' sk-test-key ')).toEqual({
      ok: true,
      changed: false,
      message: 'Gemini APIキーは変更ありません。',
    });
    expect(appLog.entries.length).toBe(before);
  });

  it('空文字でのGemini APIキー保存は拒否され(WARNログ)、既存の値が保持される', async () => {
    await saveGeminiApiKey(deps, actor, 'sk-existing');
    expect((await saveGeminiApiKey(deps, actor, '   ')).ok).toBe(false);
    expect(appLog.entries.at(-1)).toMatchObject({
      level: 'WARN',
      action: 'settings.gemini_api_key.save_rejected',
    });
    expect((await stored()).geminiApiKey).toBe('sk-existing');
  });

  it('Webhook URLを保存できる。どちらか一方でも空なら拒否される', async () => {
    const result = await saveGoogleChatWebhookSettings(deps, actor, REPORT_URL, RECEIPT_URL);
    expect(result).toMatchObject({ ok: true, changed: true });
    expect((await saveGoogleChatWebhookSettings(deps, actor, '', RECEIPT_URL)).ok).toBe(false);
    expect(await stored()).toMatchObject({ report: REPORT_URL, receipt: RECEIPT_URL });
    expect(appLog.actions()).toContain('settings.gchat_webhooks.changed');
  });

  it('Webhook URLは省略・伏せ字のままの項目を保存済みの値のまま残し、変更した項目だけ更新する', async () => {
    await saveGoogleChatWebhookSettings(deps, actor, REPORT_URL, RECEIPT_URL);
    const view = await getAdminSettings(deps, actor);
    const newReceipt = 'https://chat.googleapis.com/v1/spaces/CCCC/messages?key=k3&token=t3';
    expect(
      await saveGoogleChatWebhookSettings(deps, actor, view.gchatReportWebhookUrl, newReceipt),
    ).toMatchObject({ ok: true, changed: true });
    expect(await stored()).toMatchObject({ report: REPORT_URL, receipt: newReceipt });
    expect(await saveGoogleChatWebhookSettings(deps, actor, undefined, undefined)).toMatchObject({
      ok: true,
      changed: false,
    });
  });

  it('伏せ字の一部だけを書き換えた値は保存せずに拒否する(意図した値にならないため)', async () => {
    await saveGeminiApiKey(deps, actor, 'sk-test-key-0001');
    const masked = (await getAdminSettings(deps, actor)).geminiApiKey;
    expect(await saveGeminiApiKey(deps, actor, `${masked}9`)).toMatchObject({
      ok: false,
      reason: 'partially_masked',
    });
    expect((await stored()).geminiApiKey).toBe('sk-test-key-0001');
  });

  it('Google Chat 以外のURLは保存しない(SSRF対策、WARNログ)', async () => {
    const result = await saveGoogleChatWebhookSettings(
      deps,
      actor,
      'http://169.254.169.254/computeMetadata/v1/',
      RECEIPT_URL,
    );
    expect(result).toMatchObject({ ok: false, reason: 'invalid_url' });
    expect(appLog.entries.at(-1)).toMatchObject({
      level: 'WARN',
      action: 'settings.gchat_webhooks.save_rejected',
      details: { reason: 'invalid_url', channels: ['report'] },
    });
    expect((await stored()).report).toBe('');
  });

  it('別テナントの設定は互いに影響しない', async () => {
    await saveGeminiApiKey(deps, actor, 'key-1');
    await saveGeminiApiKey(deps, { ...actor, tenantId: otherTenantId }, 'key-2');
    expect((await stored()).geminiApiKey).toBe('key-1');
  });

  describe('保存済みの秘密値が開けないとき(SecretBox の鍵・プロバイダを変えた等)', () => {
    beforeEach(async () => {
      await saveGeminiApiKey(deps, actor, 'AIzaSyExampleKey1234');
      await saveGoogleChatWebhookSettings(deps, actor, REPORT_URL, RECEIPT_URL);
      ctx.secretBox.failOpen = true;
    });
    const unreadableLogs = () => appLog.entries.filter((e) => e.action === 'settings.secret.unreadable');

    it('設定画面は開け、設定済み・伏せ字は空で返し、ERRORログに名前だけを残す(値は残さない)', async () => {
      expect(await getAdminSettings(deps, actor)).toMatchObject({
        geminiApiKey: '',
        geminiApiKeySet: true,
        gchatReportWebhookUrl: '',
        gchatReportWebhookUrlSet: true,
        gchatReceiptWebhookUrl: '',
        gchatReceiptWebhookUrlSet: true,
      });
      expect(unreadableLogs().map((e) => [e.level, e.details?.name])).toEqual([
        ['ERROR', 'gemini_api_key'],
        ['ERROR', 'gchat_report_webhook'],
        ['ERROR', 'gchat_receipt_webhook'],
      ]);
      expect(JSON.stringify(appLog.entries)).not.toContain('AIzaSyExampleKey1234');
    });

    it('APIキーは入力し直した値で上書きできる(同じ値でも比べずに保存する)', async () => {
      expect(await saveGeminiApiKey(deps, actor, 'AIzaSyExampleKey1234')).toMatchObject({
        ok: true,
        changed: true,
      });
      ctx.secretBox.failOpen = false;
      expect((await stored()).geminiApiKey).toBe('AIzaSyExampleKey1234');
    });

    it('APIキーの伏せ字を送っても開けない値は残せない(一部伏せ字として拒否)', async () => {
      expect(await saveGeminiApiKey(deps, actor, '••••••••1234')).toMatchObject({
        ok: false,
        reason: 'partially_masked',
      });
    });

    it('Webhook URLは入力し直した方だけ上書きし、入力し直さなければ空として拒否する', async () => {
      const NEW_REPORT = 'https://chat.googleapis.com/v1/spaces/CCCC/messages?key=k3&token=t3';
      expect(await saveGoogleChatWebhookSettings(deps, actor, NEW_REPORT, undefined)).toMatchObject({
        ok: false,
        reason: 'empty',
      });
      expect(await saveGoogleChatWebhookSettings(deps, actor, NEW_REPORT, RECEIPT_URL)).toMatchObject({
        ok: true,
        changed: true,
      });
      ctx.secretBox.failOpen = false;
      expect(await stored()).toMatchObject({ report: NEW_REPORT, receipt: RECEIPT_URL });
    });

    it('AIの下書きは .env の設定(deps.reportAi)に戻す', async () => {
      const used: string[] = [];
      const portOf = (label: string): ReportAiPort => ({
        hasApiKey: true,
        async generateDailyReport() {
          used.push(label);
          return { warnings: [], internal: '', customer: '' };
        },
        async generateAccidentReport() {
          return { error: 'unused' };
        },
        async extractReceiptAmount() {
          return { amount: '', storeName: '', receiptDate: '' };
        },
      });
      const aiDeps: ReportAiDeps = {
        uow: ctx.uow,
        secretBox: ctx.secretBox,
        appLog,
        reportAi: portOf('env'),
        reportAiFactory: { create: () => portOf('tenant') },
      };
      const customerId = await ctx.addCustomer('田中 花子');
      await generateDailyReportDraft(aiDeps, actor, { text: 'メモ', customerId });
      ctx.secretBox.failOpen = false;
      await generateDailyReportDraft(aiDeps, actor, { text: 'メモ', customerId });
      expect(used).toEqual(['env', 'tenant']);
    });

    it('通知の送信先を解決できなくても日報の保存は失敗させない(通知の失敗をログに残す)', async () => {
      ctx.deps.notifier.notify = async () => {
        throw new Error('resolve failed');
      };
      await expect(
        notifyWithLog(ctx.deps, actor.tenantId, 'report', '本文', actor.staffId),
      ).resolves.toBeUndefined();
      expect(appLog.entries.at(-1)).toMatchObject({
        level: 'ERROR',
        action: 'notification.gchat.failed',
        details: { channel: 'report', error: 'notifier_error' },
      });
    });
  });

  describe('使うAI(OpenAI)の設定', () => {
    const OPENAI_KEY = 'sk-proj-ExampleOpenAiKey9876';
    const openAiSettings = {
      provider: 'openai',
      openAiApiKey: OPENAI_KEY,
      openAiReportModel: 'gpt-5.4-mini',
      openAiOcrModel: 'gpt-5.4',
    } as const;
    /** 投げられた DomainError(投げなければ失敗)。 */
    const rejected = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => null,
        (e: unknown) => e,
      );
      if (!isDomainError(error)) throw new Error('DomainError が投げられていない');
      return error;
    };

    it('一覧は入力中のキーで読み、文章向けのモデルに絞り、領収書用は画像を読めるものだけにする', async () => {
      expect(await listOpenAiModelsForAdmin(deps, actor, OPENAI_KEY)).toEqual({
        models: ['gpt-5.4-mini', 'gpt-5.4', 'o3-mini'],
        ocrModels: ['gpt-5.4-mini', 'gpt-5.4'],
      });
      expect(openAiVerifiedKeys).toEqual([OPENAI_KEY]);
    });

    it('一覧はキーを省略・伏せ字のままなら保存済みのキーで読み、キーが無ければ 400', async () => {
      const missing = await rejected(listOpenAiModelsForAdmin(deps, actor, undefined));
      expect([missing.code, missing.fields]).toEqual(['validation_failed', { apiKey: expect.any(String) }]);
      await saveAiSettings(deps, actor, openAiSettings);
      openAiVerifiedKeys = [];
      await listOpenAiModelsForAdmin(deps, actor, '••••••••9876');
      await listOpenAiModelsForAdmin(deps, actor, '');
      expect(openAiVerifiedKeys).toEqual([OPENAI_KEY, OPENAI_KEY]);
    });

    it('一覧はキーを断られたら 400(fields.apiKey)、つながらなければ 502 で、どちらも WARN を残す', async () => {
      openAiVerification = { ok: false, reason: 'key_rejected', httpStatus: 401 };
      const keyError = await rejected(listOpenAiModelsForAdmin(deps, actor, OPENAI_KEY));
      expect([keyError.code, Object.keys(keyError.fields ?? {})]).toEqual(['validation_failed', ['apiKey']]);
      openAiVerification = { ok: false, reason: 'timeout' };
      expect((await rejected(listOpenAiModelsForAdmin(deps, actor, OPENAI_KEY))).code).toBe(
        'upstream_unavailable',
      );
      expect(
        appLog.entries.filter((e) => e.action === 'settings.openai_models.list_failed').map((e) => e.details),
      ).toEqual([{ reason: 'key_rejected', httpStatus: 401 }, { reason: 'timeout' }]);
    });

    it('OpenAI を選んで保存すると、キーは暗号化して保存し、AI とモデルを変え、SECURITY と INFO を残す', async () => {
      expect(await saveAiSettings(deps, actor, openAiSettings)).toMatchObject({ ok: true, changed: true });
      expect((await stored()).openAiApiKey).toBe(OPENAI_KEY);
      expect(openAiVerifiedKeys).toEqual([OPENAI_KEY]);
      const view = await getAdminSettings(deps, actor);
      expect(view).toMatchObject({
        aiProvider: 'openai',
        openAiApiKey: '••••••••9876',
        openAiApiKeySet: true,
        openAiReportModel: 'gpt-5.4-mini',
        openAiOcrModel: 'gpt-5.4',
      });
      expect(JSON.stringify(view)).not.toContain(OPENAI_KEY);
      expect(
        appLog.entries.filter((e) => e.action.startsWith('settings.')).map((e) => [e.level, e.action]),
      ).toEqual([
        ['SECURITY', 'settings.openai_api_key.changed'],
        ['INFO', 'settings.ai.changed'],
      ]);
      expect(JSON.stringify(appLog.entries)).not.toContain(OPENAI_KEY);
    });

    it('同じ内容(伏せ字のままのキー)なら「変更ありません」で、確かめの問い合わせもしない', async () => {
      await saveAiSettings(deps, actor, openAiSettings);
      openAiVerifiedKeys = [];
      expect(
        await saveAiSettings(deps, actor, { ...openAiSettings, openAiApiKey: '••••••••9876' }),
      ).toMatchObject({ ok: true, changed: false });
      expect(await saveAiSettings(deps, actor, { provider: 'openai' })).toMatchObject({ changed: false });
      expect(openAiVerifiedKeys).toEqual([]);
    });

    it('Gemini に戻すときは問い合わせず、OpenAI のキーとモデルは残す', async () => {
      await saveAiSettings(deps, actor, openAiSettings);
      openAiVerifiedKeys = [];
      expect(await saveAiSettings(deps, actor, { provider: 'gemini' })).toMatchObject({ changed: true });
      expect(openAiVerifiedKeys).toEqual([]);
      expect(await getAdminSettings(deps, actor)).toMatchObject({
        aiProvider: 'gemini',
        openAiApiKeySet: true,
        openAiReportModel: 'gpt-5.4-mini',
      });
    });

    it('OpenAI を選ぶのにキーかモデルが無い・領収書用に画像を読めないモデル・空のキーは 400 で何も保存しない', async () => {
      const incomplete = await rejected(
        saveAiSettings(deps, actor, {
          provider: 'openai',
          openAiApiKey: OPENAI_KEY,
          openAiReportModel: 'gpt-5.4-mini',
        }),
      );
      expect([incomplete.message, incomplete.fields]).toEqual([
        OPENAI_SETTINGS_INCOMPLETE_MESSAGE,
        { openAiOcrModel: OPENAI_SETTINGS_INCOMPLETE_MESSAGE },
      ]);
      const textOnly = await rejected(
        saveAiSettings(deps, actor, { ...openAiSettings, openAiOcrModel: 'o3-mini' }),
      );
      expect(textOnly.fields).toEqual({ openAiOcrModel: OPENAI_OCR_MODEL_TEXT_ONLY_MESSAGE });
      const badName = await rejected(
        saveAiSettings(deps, actor, { ...openAiSettings, openAiReportModel: 'gpt 5' }),
      );
      expect(Object.keys(badName.fields ?? {})).toEqual(['openAiReportModel']);
      expect((await stored()).openAiApiKey).toBe('');
      expect((await getAdminSettings(deps, actor)).aiProvider).toBe('gemini');

      await saveAiSettings(deps, actor, openAiSettings);
      const emptied = await rejected(saveAiSettings(deps, actor, { ...openAiSettings, openAiApiKey: '  ' }));
      expect(emptied.fields).toEqual({ openAiApiKey: OPENAI_KEY_EMPTY_MESSAGE });
      expect((await stored()).openAiApiKey).toBe(OPENAI_KEY);
      expect(
        appLog.entries.filter((e) => e.action === 'settings.ai.save_rejected').map((e) => e.details?.reason),
      ).toEqual(['incomplete', 'ocr_model_text_only', 'invalid_model_name', 'empty']);
    });

    it('選んだモデルがそのキーの一覧に無い・キーを断られた・つながらないときは保存しない', async () => {
      const unavailable = await rejected(
        saveAiSettings(deps, actor, { ...openAiSettings, openAiReportModel: 'gpt-9-unknown' }),
      );
      expect(unavailable.fields).toEqual({ openAiReportModel: OPENAI_MODEL_UNAVAILABLE_MESSAGE });
      // 一覧にあっても、画面の一覧に出さないモデル(音声向け等)は API を直接呼んでも保存しない
      const notSelectable = await rejected(
        saveAiSettings(deps, actor, { ...openAiSettings, openAiReportModel: 'whisper-1' }),
      );
      expect(notSelectable.fields).toEqual({ openAiReportModel: OPENAI_MODEL_UNAVAILABLE_MESSAGE });
      openAiVerification = { ok: false, reason: 'key_rejected', httpStatus: 401 };
      const keyError = await rejected(saveAiSettings(deps, actor, openAiSettings));
      expect([keyError.code, Object.keys(keyError.fields ?? {})]).toEqual([
        'validation_failed',
        ['openAiApiKey'],
      ]);
      openAiVerification = { ok: false, reason: 'unreachable', httpStatus: 503 };
      expect((await rejected(saveAiSettings(deps, actor, openAiSettings))).code).toBe('upstream_unavailable');
      expect((await stored()).openAiApiKey).toBe('');
      expect((await getAdminSettings(deps, actor)).aiProvider).toBe('gemini');
      expect(
        appLog.entries.filter((e) => e.action === 'settings.openai_key.verify_failed').map((e) => e.details),
      ).toEqual([
        { reason: 'key_rejected', httpStatus: 401 },
        { reason: 'unreachable', httpStatus: 503 },
      ]);
    });

    describe('OpenAI を選んだテナントの日報AI・領収書の読み取り', () => {
      const created: unknown[] = [];
      const calls: { kind: string; model: string | undefined }[] = [];
      const openAiPort = (options: {
        reportModel: string | null;
        ocrModel: string | null;
      }): ReportAiPort => ({
        hasApiKey: true,
        fixedModels: { report: options.reportModel, ocr: options.ocrModel },
        async generateDailyReport(input) {
          calls.push({ kind: 'daily', model: input.model });
          return { warnings: ['API Error'], internal: '失敗', customer: '', retryable: false };
        },
        async generateAccidentReport() {
          return { error: 'unused' };
        },
        async extractReceiptAmount(input) {
          calls.push({ kind: 'ocr', model: input.model });
          return { amount: '', storeName: '', receiptDate: '', error: '失敗', retryable: true };
        },
      });
      const aiDepsOf = (): ReportAiDeps => ({
        uow: ctx.uow,
        secretBox: ctx.secretBox,
        appLog,
        reportAi: (({ fixedModels: _fixed, ...port }) => port)(
          openAiPort({ reportModel: null, ocrModel: null }),
        ),
        reportAiFactory: {
          create: (options) => {
            created.push(options);
            if (options.provider !== 'openai') throw new Error('gemini を組み立てた');
            return openAiPort(options);
          },
        },
      });
      beforeEach(async () => {
        created.length = 0;
        calls.length = 0;
        await saveAiSettings(deps, actor, openAiSettings);
      });

      it('保存したキーとモデルで組み立て、選んだモデル1つだけを試す(画面が別のモデルを指定したら 400)', async () => {
        const aiDeps = aiDepsOf();
        expect(await listReportModels(aiDeps, actor)).toEqual(['gpt-5.4-mini']);
        expect(created[0]).toEqual({
          provider: 'openai',
          apiKey: OPENAI_KEY,
          reportModel: 'gpt-5.4-mini',
          ocrModel: 'gpt-5.4',
        });
        const customerId = await ctx.addCustomer('田中 花子');
        const result = await generateDailyReportDraft(aiDeps, actor, { text: 'メモ', customerId });
        expect([result.ai.model, result.ai.retryable]).toEqual(['gpt-5.4-mini', false]);
        const error = await rejected(
          generateDailyReportDraft(aiDeps, actor, { text: 'メモ', customerId, model: 'gemini-2.5-flash' }),
        );
        expect(error.reason).toBe('model_not_allowed');
        expect(calls).toEqual([{ kind: 'daily', model: 'gpt-5.4-mini' }]);
      });

      it('領収書は領収書用のモデルを1回だけ使う(試し直せる失敗でも次のモデルは無い)', async () => {
        await extractReceiptAmount(aiDepsOf(), actor, 'data:image/jpeg;base64,AAAA');
        expect(calls).toEqual([{ kind: 'ocr', model: 'gpt-5.4' }]);
      });
    });
  });
});
