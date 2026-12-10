import type { AiProvider, OpenAiModelListResponse } from '@katahimo/shared';
import { useState } from 'react';
import { ApiRequestError, userMessageOf } from '../../../api/client';
import { settingsApi } from '../../../api/settings';
import { CARD_CLASS, INPUT_CLASS, SECONDARY_BUTTON } from '../components/FormField';
import { useReportUnsavedChanges } from '../unsavedChanges';
import { loadingPlaceholder, SecretInput } from './SecretInput';
import { SettingsSaveBar } from './SettingsSaveBar';
import { type AdminSettingsForm, useAdminSettingsForm } from './useAdminSettingsForm';
import { useSaveSettings } from './useSaveSettings';

const PROVIDER_LABELS: Record<AiProvider, string> = { gemini: 'Gemini', openai: 'OpenAI' };

/**
 * 管理タブ「AI → APIキー・モデル」(GAS版は設定ダイアログの「詳細設定」)。使うAI(Gemini / OpenAI)と、それぞれの
 * APIキー。Gemini のモデルは自動で選ぶ(日報・事故報告は Flash 系 → Flash-Lite 系、領収書の読み取りは Flash-Lite 系。
 * doc/05 6章)。OpenAI は管理者が日報・事故報告用と領収書用のモデルを選び、そのモデルだけを使う(「一覧を読む」で
 * 入力中のキーで使えるモデルを読む。領収書用には画像を読めないモデルを出さない)。新しいキー・モデルはサーバーが
 * 保存の前に確かめ、使えない・確かめられないときは保存せず、文言を入力欄の下に出して入力を残す(保存中のボタンは
 * 「確認中...」)。
 */
export function AiConnectionPanel() {
  const form = useAdminSettingsForm();
  const { saving, save } = useSaveSettings(form, 'AIの設定を保存しました');
  const { status, values, fieldErrors, setValue } = form;
  const keyError = fieldErrors.geminiApiKey;
  useReportUnsavedChanges(form.dirty);

  return (
    <section aria-labelledby="aiConnectionHeading" className={`${CARD_CLASS} space-y-3 lg:max-w-3xl`}>
      <h3 id="aiConnectionHeading" className="text-sm font-bold text-gray-800">
        使うAIと APIキー
      </h3>
      <fieldset>
        <legend className="block text-xs font-bold text-gray-700 mb-1">
          日報・事故報告・領収書の読み取りに使うAI
        </legend>
        <div className="flex gap-4">
          {(Object.keys(PROVIDER_LABELS) as AiProvider[]).map((provider) => (
            <label key={provider} className="inline-flex items-center gap-1 text-sm">
              <input
                type="radio"
                name="settingAiProvider"
                value={provider}
                checked={status === 'loaded' && values.aiProvider === provider}
                disabled={status !== 'loaded'}
                onChange={() => setValue('aiProvider', provider)}
              />
              {PROVIDER_LABELS[provider]}
            </label>
          ))}
        </div>
      </fieldset>

      {values.aiProvider === 'gemini' || status !== 'loaded' ? (
        <div>
          <label htmlFor="settingGeminiApiKey" className="block text-xs font-bold text-gray-700 mb-1">
            Gemini APIキー
          </label>
          <SecretInput
            id="settingGeminiApiKey"
            value={values.geminiApiKey}
            onChange={(v) => setValue('geminiApiKey', v)}
            status={status}
            {...(keyError ? { errorId: 'settingGeminiApiKeyError' } : {})}
          />
          {keyError ? (
            <p id="settingGeminiApiKeyError" role="alert" className="text-xs font-bold text-red-700 mt-1">
              {keyError}
            </p>
          ) : null}
          <p className="text-xs text-gray-600 mt-1">
            空にはできません。新しいキーは保存の前に Gemini で使えるか確かめ、使えないキーは保存しません。
          </p>
          <p className="text-xs text-gray-600 mt-1">
            モデルは自動で選びます(日報・事故報告は Gemini Flash → Flash-Lite、領収書OCRは Flash-Lite
            の新しいものから。使えないときは次のモデルに切り替えます)。
          </p>
        </div>
      ) : (
        <OpenAiSettings form={form} />
      )}
      <SettingsSaveBar form={form} saving={saving} savingLabel="確認中..." onSave={() => void save()} />
    </section>
  );
}

/** 選択肢(今の値が一覧に無くても、選んだ値として残す)。 */
function modelOptions(models: readonly string[] | null, selected: string): string[] {
  return [...new Set([...(selected ? [selected] : []), ...(models ?? [])])];
}

/** OpenAI の APIキーと、日報・事故報告用・領収書用のモデル。 */
function OpenAiSettings({ form }: { form: AdminSettingsForm }) {
  const { status, values, fieldErrors, setValue } = form;
  const [list, setList] = useState<OpenAiModelListResponse | null>(null);
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const keyError = fieldErrors.openAiApiKey ?? listError;

  const loadModels = async () => {
    setListing(true);
    setListError(null);
    try {
      setList(await settingsApi.listOpenAiModels(values.openAiApiKey.trim()));
    } catch (e) {
      setListError(e instanceof ApiRequestError ? (e.fields?.apiKey ?? userMessageOf(e)) : userMessageOf(e));
    } finally {
      setListing(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="settingOpenAiApiKey" className="block text-xs font-bold text-gray-700 mb-1">
          OpenAI APIキー
        </label>
        <SecretInput
          id="settingOpenAiApiKey"
          value={values.openAiApiKey}
          onChange={(v) => {
            setValue('openAiApiKey', v);
            setListError(null);
          }}
          status={status}
          {...(keyError ? { errorId: 'settingOpenAiApiKeyError' } : {})}
        />
        {keyError ? (
          <p id="settingOpenAiApiKeyError" role="alert" className="text-xs font-bold text-red-700 mt-1">
            {keyError}
          </p>
        ) : null}
        <p className="text-xs text-gray-600 mt-1">
          OpenAI の API の利用料は、ChatGPT の有料プランとは別に platform.openai.com で支払います。
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void loadModels()}
          disabled={listing || status !== 'loaded'}
          className={SECONDARY_BUTTON}
        >
          {listing ? '読み込み中...' : '一覧を読む'}
        </button>
        <span className="text-xs text-gray-600">
          {list
            ? `このキーで使えるモデル ${list.models.length}件`
            : '入力中のキーで使えるモデルを新しい順に読みます'}
        </span>
      </div>
      <ModelSelect
        id="settingOpenAiReportModel"
        label="日報・事故報告に使うモデル"
        value={values.openAiReportModel}
        options={modelOptions(list?.models ?? null, values.openAiReportModel)}
        status={status}
        error={fieldErrors.openAiReportModel}
        onChange={(v) => setValue('openAiReportModel', v)}
      />
      <ModelSelect
        id="settingOpenAiOcrModel"
        label="領収書の読み取りに使うモデル(画像を読めるモデルだけ出します)"
        value={values.openAiOcrModel}
        options={modelOptions(list?.ocrModels ?? null, values.openAiOcrModel)}
        status={status}
        error={fieldErrors.openAiOcrModel}
        onChange={(v) => setValue('openAiOcrModel', v)}
      />
      <p className="text-xs text-gray-600">
        選んだモデルだけを使い、別のモデルへの切り替えはしません。速さと費用の釣り合いがよい mini 系(例:
        gpt-5.4-mini)がおすすめです。新しいキー・モデルは保存の前に OpenAI で使えるか確かめます。
      </p>
    </div>
  );
}

function ModelSelect({
  id,
  label,
  value,
  options,
  status,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: string[];
  status: AdminSettingsForm['status'];
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const errorId = `${id}Error`;
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-gray-700 mb-1">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={status !== 'loaded'}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={`${INPUT_CLASS} ${error ? 'border-red-500' : ''}`}
      >
        <option value="">{status === 'loaded' ? '(選んでください)' : loadingPlaceholder(status)}</option>
        {options.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </select>
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-bold text-red-700 mt-1">
          {error}
        </p>
      ) : null}
    </div>
  );
}
