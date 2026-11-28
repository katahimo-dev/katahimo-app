import { AI_PROMPT_KEYS, type AiPromptView, REPORT_PROMPT_PLACEHOLDERS } from '@katahimo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { aiPromptsApi } from '../../../api/admin';
import { ApiRequestError, userMessageOf } from '../../../api/client';
import { queryKeys } from '../../../api/queryKeys';
import { useConfirmModal } from '../../../ui/confirm';
import { ErrorState, Loading } from '../../../ui/StatusViews';
import { showErrorToast, showToast } from '../../../ui/toast';
import { adminQueryKeys } from '../adminQueryKeys';
import { CARD_CLASS, INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON } from '../components/FormField';
import { useReportUnsavedChanges } from '../unsavedChanges';

const KIND_LABELS: Record<AiPromptView['kind'], string> = {
  prompt: 'AIへの指示',
  placeholder: '入力欄の例・ヒント',
};

function PromptEditor({
  prompt,
  value,
  onChange,
}: {
  prompt: AiPromptView;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = `aiPrompt-${prompt.key}`;
  const edited = value !== prompt.body;
  const isDefault = value === prompt.defaultBody;
  return (
    <li className={`${CARD_CLASS} space-y-2`}>
      <div className="flex items-center gap-2 flex-wrap">
        <label htmlFor={id} className="font-bold text-gray-800 text-sm">
          {prompt.label}
        </label>
        <span className="text-xs text-gray-600">
          {prompt.key === AI_PROMPT_KEYS.DAILY_REPORT_CUSTOMER_FOOTER
            ? '保護者に送る文に付ける文'
            : KIND_LABELS[prompt.kind]}
        </span>
        {edited ? (
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900">
            未保存
          </span>
        ) : prompt.customized ? (
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-blue-100 text-blue-800">
            変更済み
          </span>
        ) : null}
      </div>
      {prompt.key === AI_PROMPT_KEYS.DAILY_REPORT_GENERATE ? (
        <p className="text-xs text-gray-600">
          この型の差し込み({'{keywordTable}'}・{'{warmPhrases}'} など)に「②
          日報の言葉の表」から選んだ言葉が入ります。
        </p>
      ) : null}
      {prompt.key === AI_PROMPT_KEYS.DAILY_REPORT_CUSTOMER_FOOTER ? (
        <p className="text-xs text-gray-600">
          AIが書いた「保護者に送る文」の最後(スタッフの苗字のあと)に自動で付けます。AIには渡しません。空にして保存すると何も付けません。
        </p>
      ) : null}
      <textarea
        id={id}
        rows={8}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT_CLASS} font-mono text-xs leading-relaxed`}
      />
      <div className="flex justify-between items-center gap-2">
        <span className="text-xs text-gray-600">{`${value.length}文字`}</span>
        <button
          type="button"
          onClick={() => onChange(prompt.defaultBody)}
          disabled={isDefault}
          className={SECONDARY_BUTTON}
        >
          既定に戻す
        </button>
      </div>
    </li>
  );
}

/**
 * 管理画面「AIプロンプト」(GAS版「ＡＩプロンプト」シートの編集)。変えたものだけを、読んだときの版と一緒に送る
 * (その間に他の管理者が保存していればサーバーが 409 で断り、入力は残したまま知らせる)。
 */
export function PromptsPanel() {
  const queryClient = useQueryClient();
  const confirm = useConfirmModal();
  const query = useQuery({
    queryKey: adminQueryKeys.prompts,
    queryFn: ({ signal }) => aiPromptsApi.list(signal),
  });
  /** 書きかけの本文(キー → 本文)。保存・読み込み直しで捨てる。 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const prompts = query.data?.prompts;
  const changed = useMemo(
    () => (prompts ?? []).filter((p) => drafts[p.key] !== undefined && drafts[p.key] !== p.body),
    [prompts, drafts],
  );
  const dirty = changed.length > 0;
  useReportUnsavedChanges(dirty);

  const save = useMutation({
    mutationFn: () =>
      aiPromptsApi.save({
        prompts: changed.map((p) => ({ key: p.key, body: drafts[p.key] ?? p.body, revision: p.revision })),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(adminQueryKeys.prompts, result);
      setDrafts({});
      showToast('AIプロンプトを保存しました');
      // 日報・事故報告の入力欄の例・ヒントも読み直す
      void queryClient.invalidateQueries({ queryKey: queryKeys.uiConfig });
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.auditLogsAll });
    },
    // 他の管理者と重なった(409)ときは下に理由を出すので、お知らせは出さない
    onError: (error) => {
      if (!(error instanceof ApiRequestError && error.code === 'conflict')) showErrorToast(error);
    },
  });

  const reload = async () => {
    if (dirty) {
      const ok = await confirm({
        title: '保存していない変更を捨てて、最新の内容を読み込みますか？',
        confirmLabel: '捨てて読み込む',
      });
      if (!ok) return;
    }
    setDrafts({});
    save.reset();
    await queryClient.invalidateQueries({ queryKey: adminQueryKeys.prompts });
  };

  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorState message={userMessageOf(query.error)} />;

  const conflicted = save.error instanceof ApiRequestError && save.error.code === 'conflict';
  return (
    <section aria-labelledby="adminPromptsHeading" className="space-y-3">
      <h2 id="adminPromptsHeading" className="sr-only">
        AIプロンプト
      </h2>
      <p className="text-xs text-gray-600">
        日報・事故報告のAI生成への指示と、入力欄に出す例・ヒントです。{'{anonymizedText}'}(入力メモ)・
        {'{timeInfo}'}(時間)は消さないでください。
      </p>
      <details className="text-xs text-gray-600 bg-gray-50 rounded-lg p-2">
        <summary className="font-bold cursor-pointer">使える差し込み</summary>
        <ul className="mt-2 space-y-1">
          {REPORT_PROMPT_PLACEHOLDERS.map((p) => (
            <li key={p.name}>
              <code>{`{${p.name}}`}</code>
              {`: ${p.label}${p.accident ? '' : '(保育日報だけ)'}`}
            </li>
          ))}
        </ul>
        <p className="mt-2">
          {'{#keywords} 〜 {/keywords}'}
          の行は、日報AIの調整にキーワードがあるときだけ使われます。差し込みだけの行は、値が無ければ行ごと消えます。
          {'{{eduLevel}}'} のように二重に囲むと、差し込まずに {'{eduLevel}'} と書かれます。
        </p>
      </details>
      <ul className="space-y-3">
        {query.data.prompts.map((prompt) => (
          <PromptEditor
            key={prompt.key}
            prompt={prompt}
            value={drafts[prompt.key] ?? prompt.body}
            onChange={(value) => setDrafts((d) => ({ ...d, [prompt.key]: value }))}
          />
        ))}
      </ul>
      {conflicted ? (
        <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg p-2">
          {userMessageOf(save.error)}
        </p>
      ) : null}
      <div className="sticky bottom-20 flex justify-end gap-2 bg-white/95 py-2 border-t border-gray-100">
        <button type="button" onClick={() => void reload()} className={SECONDARY_BUTTON}>
          🔄 読み込み直す
        </button>
        <button
          type="button"
          onClick={() => save.mutate()}
          disabled={!dirty || save.isPending}
          className={PRIMARY_BUTTON}
        >
          {save.isPending ? '保存中...' : dirty ? `保存する（${changed.length}件）` : '保存する'}
        </button>
      </div>
    </section>
  );
}
