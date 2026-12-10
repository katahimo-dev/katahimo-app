import type { AiPromptKey, AssessmentDefinitions, EducationLevelDefinition } from '@katahimo/shared';
import {
  AI_PROMPT_DEFINITIONS,
  AI_PROMPT_KEYS,
  ASSESSMENT_DEFINITIONS,
  EDUCATION_LEVEL_DEFINITIONS,
  findAiPromptDefinition,
} from '@katahimo/shared';
import type { AppLogPort } from '../ports/appLog';
import type { AiPromptRecord } from '../ports/settings';
import type { UnitOfWorkPort } from '../ports/unitOfWork';
import type { RequestMeta } from './requestMeta';

export interface AiPromptDeps {
  uow: UnitOfWorkPort;
}

export interface UiConfigView {
  dailyPlaceholder: string;
  accidentPlaceholder: string;
  accidentHint: string;
  hiyariPlaceholder: string;
  assessments: AssessmentDefinitions;
  /** 家庭の教育思考★の段階ごとの説明(★1〜5)。 */
  educationLevels: { title: string; levels: EducationLevelDefinition[] };
  /** 保護者に送る文の最後に付ける定型文(空なら付けない)。 */
  customerReportFooter: string;
}

/**
 * テナントの上書きを反映した本文。空の本文を保存できる key(allowEmpty)は、上書きがあれば空でもそれを使う。
 * それ以外は空の上書きを既定値として扱う。
 */
function effectiveBody(
  definition: (typeof AI_PROMPT_DEFINITIONS)[number],
  row: Pick<AiPromptRecord, 'body'> | undefined,
): string {
  if (definition.allowEmpty) return row ? row.body : definition.defaultBody;
  return row?.body || definition.defaultBody;
}

/**
 * 日報/事故報告画面の文言・評価定義。GAS版Main.js getUiConfigに対応。PSI の定義・判定基準は、テナントが
 * 「日報AIの調整」の PSI(日報キーワード表現マスターのシート04)を入れていればその文言にする(段階ごと)。
 * 教育思考★の説明も同じく「日報AIの調整」の教育思考★(シート03)の呼称・想定顧客像・教育語の使い方にする
 * (段階ごと・項目ごと。空の項目は EDUCATION_LEVEL_DEFINITIONS の文言)。
 */
export async function getUiConfig(deps: AiPromptDeps, tenantId: string): Promise<UiConfigView> {
  const { prompts, psiLevels, educationLevels } = await deps.uow.run(tenantId, async (r) => {
    const masters = await r.reportAi.loadActive();
    return {
      prompts: await r.aiPrompts.listAll(),
      psiLevels: masters.psiLevels,
      educationLevels: masters.educationLevels,
    };
  });
  const overrides = new Map(prompts.map((p) => [p.key, p.body]));
  const rows = new Map(prompts.map((p) => [p.key, p]));
  const risk = {
    ...ASSESSMENT_DEFINITIONS.risk,
    levels: ASSESSMENT_DEFINITIONS.risk.levels.map((level) => {
      const tenantLevel = psiLevels.find((p) => p.level === level.score);
      return tenantLevel
        ? { score: level.score, label: tenantLevel.label, desc: tenantLevel.criteria ?? level.desc }
        : level;
    }),
  };
  const orDefault = (value: string | null | undefined, fallback: string) => value?.trim() || fallback;
  const education = {
    title: EDUCATION_LEVEL_DEFINITIONS.title,
    levels: EDUCATION_LEVEL_DEFINITIONS.levels.map((level) => {
      const tenantLevel = educationLevels.find((e) => e.level === level.score);
      return tenantLevel
        ? {
            score: level.score,
            label: orDefault(tenantLevel.label, level.label),
            customerProfile: orDefault(tenantLevel.customerProfile, level.customerProfile),
            usage: orDefault(tenantLevel.usage, level.usage),
          }
        : level;
    }),
  };
  const body = (key: AiPromptKey) => overrides.get(key) || findAiPromptDefinition(key)?.defaultBody || '';
  const footerDefinition = findAiPromptDefinition(AI_PROMPT_KEYS.DAILY_REPORT_CUSTOMER_FOOTER);
  return {
    dailyPlaceholder: body(AI_PROMPT_KEYS.DAILY_MEMO_PLACEHOLDER),
    accidentPlaceholder: body(AI_PROMPT_KEYS.ACCIDENT_MEMO_PLACEHOLDER),
    accidentHint: body(AI_PROMPT_KEYS.ACCIDENT_WRITING_HINT),
    hiyariPlaceholder: body(AI_PROMPT_KEYS.HIYARI_WRITING_HINT),
    assessments: { risk, es: ASSESSMENT_DEFINITIONS.es },
    educationLevels: education,
    customerReportFooter: footerDefinition
      ? effectiveBody(footerDefinition, rows.get(AI_PROMPT_KEYS.DAILY_REPORT_CUSTOMER_FOOTER))
      : '',
  };
}

export interface AiPromptView {
  key: string;
  kind: 'prompt' | 'placeholder';
  label: string;
  body: string;
  defaultBody: string;
  customized: boolean;
  updatedAt: string | null;
  /** 最新の版(保存したことが無ければ 0)。更新のときに渡すと、他の管理者の保存との競合を検出する。 */
  revision: number;
}

function toView(
  definition: (typeof AI_PROMPT_DEFINITIONS)[number],
  row: AiPromptRecord | undefined,
  revision: number,
): AiPromptView {
  return {
    key: definition.key,
    kind: definition.kind,
    label: definition.label,
    body: effectiveBody(definition, row),
    defaultBody: definition.defaultBody,
    customized: definition.allowEmpty ? row !== undefined : Boolean(row?.body),
    updatedAt: row ? row.updatedAt.toISOString() : null,
    revision,
  };
}

/** 管理画面「AIプロンプト」の一覧(既定値の定義順)。 */
export async function listAiPromptsForAdmin(deps: AiPromptDeps, tenantId: string): Promise<AiPromptView[]> {
  const { rows, revisions } = await deps.uow.run(tenantId, async (r) => ({
    rows: new Map((await r.aiPrompts.listAll()).map((p) => [p.key, p])),
    revisions: await r.aiPrompts.latestRevisions(),
  }));
  return AI_PROMPT_DEFINITIONS.map((d) => toView(d, rows.get(d.key), revisions.get(d.key) ?? 0));
}

export interface UpdateAiPromptsInput {
  tenantId: string;
  staffId: string;
  /**
   * bodyがnull/空文字なら上書きを削除して既定値に戻す。revision(一覧で読んだ版)を渡すと、その後に他の管理者が
   * 保存していれば全体を conflict にする。
   */
  prompts: { key: string; body: string | null; revision?: number | undefined }[];
  meta?: RequestMeta;
}

export type UpdateAiPromptsResult =
  | { ok: true; prompts: AiPromptView[] }
  | { ok: false; reason: 'unknown_key'; keys: string[] };

/** 管理者によるプロンプト/プレースホルダーの更新。未知のkeyが1つでもあれば何も変更しない。 */
export async function updateAiPrompts(
  deps: AiPromptDeps & { appLog: AppLogPort },
  input: UpdateAiPromptsInput,
): Promise<UpdateAiPromptsResult> {
  const unknown = input.prompts.filter((p) => !findAiPromptDefinition(p.key)).map((p) => p.key);
  if (unknown.length > 0) return { ok: false, reason: 'unknown_key', keys: unknown };

  const updated: string[] = [];
  const reset: string[] = [];
  try {
    await deps.uow.run(
      input.tenantId,
      async (r) => {
        const current = new Map((await r.aiPrompts.listAll()).map((p) => [p.key, p.body]));
        for (const p of input.prompts) {
          const definition = findAiPromptDefinition(p.key);
          if (!definition) continue;
          const body = p.body?.trim() ? p.body : '';
          // 空の本文を保存できる key(allowEmpty)は、空文字 = 使わない。null か既定値と同じ本文なら既定値に戻す
          const resetToDefault = definition.allowEmpty
            ? p.body === null || body === definition.defaultBody
            : !body || body === definition.defaultBody;
          if (resetToDefault) {
            if (current.has(p.key)) {
              await r.aiPrompts.reset(p.key, input.staffId, p.revision);
              reset.push(p.key);
            }
          } else if (current.get(p.key) !== body) {
            await r.aiPrompts.save({
              key: p.key,
              kind: definition.kind,
              body,
              updatedBy: input.staffId,
              expectedRevision: p.revision,
            });
            updated.push(p.key);
          }
        }
      },
      { actorId: input.staffId },
    );
  } catch (error) {
    const reason = (error as { reason?: string }).reason;
    if (reason) {
      await deps.appLog.write({
        tenantId: input.tenantId,
        level: 'WARN',
        action: 'settings.ai_prompts.update_rejected',
        actorStaffId: input.staffId,
        details: { reason },
        ...input.meta,
      });
    }
    throw error;
  }
  await deps.appLog.write({
    tenantId: input.tenantId,
    level: 'INFO',
    action: 'settings.ai_prompts.updated',
    actorStaffId: input.staffId,
    details: { updated, reset },
    ...input.meta,
  });
  return { ok: true, prompts: await listAiPromptsForAdmin(deps, input.tenantId) };
}
