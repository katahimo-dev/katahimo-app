import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, userMessageOf } from '../../../api/client';
import { settingsApi } from '../../../api/settings';
import { showErrorToast, showToast } from '../../../ui/toast';
import { type AdminSettingsValues, planSettingsSave } from './saveSettingsPlan';

export type AdminSettingsLoadStatus = 'loading' | 'loaded' | 'failed';

/** 保存した設定の値(保存しなかった設定は入力のまま)。 */
function pickKeys(
  v: AdminSettingsValues,
  plan: { keyChanged: boolean; aiChanged: boolean; webhooksChanged: boolean },
): Partial<AdminSettingsValues> {
  return {
    ...(plan.keyChanged ? { geminiApiKey: v.geminiApiKey } : {}),
    ...(plan.aiChanged ? aiValuesOf(v) : {}),
    ...(plan.webhooksChanged
      ? { reportWebhookUrl: v.reportWebhookUrl, receiptWebhookUrl: v.receiptWebhookUrl }
      : {}),
  };
}

/** 使うAIと OpenAI の設定の値。 */
function aiValuesOf(v: AdminSettingsValues) {
  return {
    aiProvider: v.aiProvider,
    openAiApiKey: v.openAiApiKey,
    openAiReportModel: v.openAiReportModel,
    openAiOcrModel: v.openAiOcrModel,
  };
}

const EMPTY_VALUES: AdminSettingsValues = {
  geminiApiKey: '',
  aiProvider: 'gemini',
  openAiApiKey: '',
  openAiReportModel: '',
  openAiOcrModel: '',
  reportWebhookUrl: '',
  receiptWebhookUrl: '',
};

/** サーバーが入力欄ごとに返すエラー(fields のキー)と、画面の入力欄の対応。 */
const AI_FIELD_ERRORS: Record<string, keyof AdminSettingsValues> = {
  openAiApiKey: 'openAiApiKey',
  openAiReportModel: 'openAiReportModel',
  openAiOcrModel: 'openAiOcrModel',
};

/**
 * 管理タブの「AI → APIキー・モデル」「通知先」の読み込み・入力・保存(GAS版 loadAdminSettings_ / saveSettings。
 * GAS版は設定ダイアログの「詳細設定」にあった。Gemini のモデルは自動で選ぶので選択は無く、OpenAI は管理者がモデルを
 * 選ぶ)。
 *
 * 画面を開くたびにサーバーから読み直し、読み込みが終わるまでは入力欄を無効にして保存もさせない
 * (現在の値を確認できていない状態で上書きしないため)。GET /api/settings/admin の1回で全部読む。
 * 保存は変わった設定だけを送るため、APIキーの画面と通知先の画面がそれぞれこのフックを使っても、
 * 画面に出していない設定は書き換えない。
 */
export function useAdminSettingsForm() {
  const [status, setStatus] = useState<AdminSettingsLoadStatus>('loading');
  const [loaded, setLoaded] = useState<AdminSettingsValues | null>(null);
  const [values, setValues] = useState<AdminSettingsValues>(EMPTY_VALUES);
  /**
   * 入力欄の下に出すエラー(APIキー・OpenAI のモデル。サーバーが保存の前の確認でキー・モデルを断った・確かめられ
   * なかったときの文言)。入力はそのまま残し、入力し直したら消す。
   */
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof AdminSettingsValues, string>>>({});
  // 開き直したあとに古い読み込みの結果が届いても無視するための世代番号
  const loadSeq = useRef(0);

  const [reloadCount, setReloadCount] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloadCount は読み直しの合図
  useEffect(() => {
    const seq = ++loadSeq.current;
    setStatus('loading');
    setLoaded(null);
    setValues(EMPTY_VALUES);
    setFieldErrors({});
    settingsApi
      .get()
      .then(({ settings }) => {
        if (seq !== loadSeq.current) return;
        const next: AdminSettingsValues = {
          geminiApiKey: settings.geminiApiKey,
          aiProvider: settings.aiProvider,
          openAiApiKey: settings.openAiApiKey,
          openAiReportModel: settings.openAiReportModel ?? '',
          openAiOcrModel: settings.openAiOcrModel ?? '',
          reportWebhookUrl: settings.gchatReportWebhookUrl,
          receiptWebhookUrl: settings.gchatReceiptWebhookUrl,
        };
        setLoaded(next);
        setValues(next);
        setStatus('loaded');
      })
      .catch((e: unknown) => {
        if (seq !== loadSeq.current) return;
        setStatus('failed');
        showErrorToast(e);
      });
  }, [reloadCount]);

  /** 入力を捨ててサーバーから読み直す。 */
  const reload = useCallback(() => setReloadCount((n) => n + 1), []);

  const setValue = useCallback(
    <K extends keyof AdminSettingsValues>(key: K, value: AdminSettingsValues[K]) => {
      setValues((v) => ({ ...v, [key]: value }));
      setFieldErrors((errors) => {
        if (!(key in errors)) return errors;
        const { [key]: _cleared, ...rest } = errors;
        return rest;
      });
    },
    [],
  );

  /**
   * 保存する。保存できた(または変更が無かった)ら true。
   * 変更のあった設定だけを、Gemini のAPIキー → 使うAI(OpenAI の設定)→ Webhook の順に保存する(GAS版と同じ順)。
   * 新しい APIキー・OpenAI のモデルはサーバーが保存の前に Gemini / OpenAI で確かめ、確かめられなければ何も保存せず
   * エラーを返す。そのときは後ろの設定も送らず、入力を残して入力欄の下に文言を出す。
   */
  const save = useCallback(async (): Promise<boolean> => {
    const plan = planSettingsSave(status === 'loaded' ? loaded : null, values);
    if (plan.kind === 'error') {
      showToast(plan.message, true);
      return false;
    }
    if (plan.kind === 'nothing') return true;

    const v = plan.values;
    try {
      if (plan.keyChanged) {
        try {
          await settingsApi.saveGeminiApiKey(v.geminiApiKey);
        } catch (e) {
          if (e instanceof ApiRequestError) {
            setFieldErrors((errors) => ({ ...errors, geminiApiKey: e.fields?.apiKey ?? userMessageOf(e) }));
          }
          throw e;
        }
        setLoaded((l) => (l ? { ...l, geminiApiKey: v.geminiApiKey } : l));
      }
      if (plan.aiChanged) {
        try {
          await settingsApi.saveAiSettings({
            provider: v.aiProvider,
            openAiApiKey: v.openAiApiKey,
            openAiReportModel: v.openAiReportModel || null,
            openAiOcrModel: v.openAiOcrModel || null,
          });
        } catch (e) {
          if (e instanceof ApiRequestError) {
            const fields = Object.entries(e.fields ?? {}).flatMap(([key, message]) => {
              const field = AI_FIELD_ERRORS[key];
              return field ? [[field, message] as const] : [];
            });
            setFieldErrors((errors) => ({
              ...errors,
              ...(fields.length > 0 ? Object.fromEntries(fields) : { openAiApiKey: userMessageOf(e) }),
            }));
          }
          throw e;
        }
        setLoaded((l) => (l ? { ...l, ...aiValuesOf(v) } : l));
      }
      if (plan.webhooksChanged) {
        await settingsApi.saveGchatWebhooks(v.reportWebhookUrl, v.receiptWebhookUrl);
        setLoaded((l) =>
          l ? { ...l, reportWebhookUrl: v.reportWebhookUrl, receiptWebhookUrl: v.receiptWebhookUrl } : l,
        );
      }
      // 前後の空白を除いた値を画面にも残す(保存した値と入力がずれて「未保存」に見えないように)
      setValues((cur) => ({ ...cur, ...pickKeys(v, plan) }));
      return true;
    } catch (e) {
      showErrorToast(e, '保存に失敗しました');
      return false;
    }
  }, [status, loaded, values]);

  const dirty =
    status === 'loaded' &&
    loaded !== null &&
    (Object.keys(values) as (keyof AdminSettingsValues)[]).some((k) => values[k].trim() !== loaded[k]);

  return {
    status,
    values,
    fieldErrors,
    dirty,
    reload,
    setValue,
    save,
  };
}

export type AdminSettingsForm = ReturnType<typeof useAdminSettingsForm>;
