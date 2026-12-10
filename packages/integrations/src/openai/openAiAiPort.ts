import type {
  AccidentReportDraft,
  AccidentReportDraftError,
  AiFailure,
  AiFailureReason,
  DailyReportDraft,
  ExtractReceiptAmountInput,
  GenerateAccidentReportInput,
  GenerateDailyReportInput,
  ReceiptOcrResult,
  ReportAiPort,
  ReportAiTokenUsage,
} from '@katahimo/core/ports';
import {
  ACCIDENT_REPORT_RESPONSE_SCHEMA,
  DAILY_REPORT_RESPONSE_SCHEMA,
  dailyReportShapeIssues,
  RECEIPT_OCR_PROMPT,
  toDailyDraft,
  unescapeNewlines,
} from '../gemini/geminiAiPort';

/**
 * OpenAI の Responses API(POST /v1/responses)で日報・事故報告の生成と領収書の読み取りを行う ReportAiPort
 * (GAS版 OpenAi.js の callOpenAi_ に対応)。管理者が選んだモデルだけを使い、自動の切り替えはしない
 * (fixedModels。失敗は retryable: false)。入力は OpenAI 側に保存させない(store: false)。
 */

export const OPENAI_API_BASE = 'https://api.openai.com/v1';

/** 1回の生成の上限(画面が1つのモデルを見切る 90秒より前に切る。Gemini と同じ)。 */
const GENERATE_TIMEOUT_MS = 80_000;
/** 領収書の読み取り1回の上限。 */
const OCR_TIMEOUT_MS = 30_000;

/** Gemini の responseSchema の形(type が大文字)。 */
interface GeminiSchema {
  type: string;
  properties?: Record<string, GeminiSchema>;
  items?: GeminiSchema;
}

/**
 * Gemini の responseSchema を OpenAI の Structured Outputs(strict)用の JSON Schema にする。strict では全項目が
 * required で additionalProperties: false が要るため、オブジェクトにはそれを付ける(Gemini では任意の項目も、OpenAI
 * では毎回返させる。GAS版 toOpenAiJsonSchema_ と同じ)。
 */
export function toOpenAiJsonSchema(schema: GeminiSchema): Record<string, unknown> {
  const type = schema.type.toLowerCase();
  if (type === 'object') {
    const properties = Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([key, value]) => [key, toOpenAiJsonSchema(value)]),
    );
    return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
  }
  if (type === 'array')
    return { type: 'array', items: toOpenAiJsonSchema(schema.items ?? { type: 'STRING' }) };
  return { type };
}

/**
 * 推論の深さを指定できるモデルなら 'low'、指定できないモデルなら null(GAS版 openAiReasoningEffortFor_)。日報の清書は
 * 深い推論が要らないため、待ち時間と費用を抑える。gpt-5 以降・o 系は指定でき、gpt-4o / gpt-4.1 や -chat の付くモデルは
 * 指定すると 400 になる。
 */
export function openAiReasoningEffortFor(model: string): 'low' | null {
  const name = model.replace(/^ft:/, '');
  if (/-chat/.test(name)) return null;
  if (/^o\d/.test(name)) return 'low';
  const gpt = /^gpt-(\d+)/.exec(name);
  return gpt && Number(gpt[1]) >= 5 ? 'low' : null;
}

/** HTTP の失敗を利用者向けの文にする(GAS版 openAiErrorMessage_)。 */
export function openAiErrorMessage(httpCode: number, responseText: string): string {
  if (httpCode === 401) return 'OpenAIのAPIキーが無効です(設定を確認してください)';
  if (httpCode === 403) {
    return 'このAPIキーではOpenAI APIを使えません(組織・プロジェクトの権限とモデルの利用許可を確認してください)';
  }
  if (httpCode === 404) return '選んだモデルが見つかりません(管理者が設定画面でモデルを選び直してください)';
  if (httpCode === 429 && responseText.includes('insufficient_quota')) {
    return 'OpenAI APIの利用枠(残高)がありません。platform.openai.com の Billing で支払い方法と上限を確認してください。';
  }
  if (httpCode === 429) return 'OpenAI APIのレート制限に達しました。少し待ってから再度お試しください。';
  if (httpCode === 400) return 'リクエストが不正です(モデルの選択を確認してください)';
  if (httpCode >= 500) {
    return `OpenAI API側で一時的なエラー(${httpCode})が発生しました。少し待ってから再度お試しください。`;
  }
  return `API呼び出しエラー(${httpCode})`;
}

type OpenAiContentPart = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string };

type OpenAiCallResult =
  | { ok: true; value: unknown; usage?: ReportAiTokenUsage }
  | { ok: false; error: string; reason: AiFailureReason; httpCode?: number; rawError?: string };

/** 応答の usage のトークン数(数で返ってきた項目だけ)。 */
function usageOf(json: Record<string, unknown>): ReportAiTokenUsage | undefined {
  const usage = json.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== 'object') return undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const details = usage.output_tokens_details as Record<string, unknown> | undefined;
  const result: ReportAiTokenUsage = {};
  const promptTokens = num(usage.input_tokens);
  const candidatesTokens = num(usage.output_tokens);
  const thoughtsTokens = num(details?.reasoning_tokens);
  const totalTokens = num(usage.total_tokens);
  if (promptTokens !== undefined) result.promptTokens = promptTokens;
  if (candidatesTokens !== undefined) result.candidatesTokens = candidatesTokens;
  if (thoughtsTokens !== undefined) result.thoughtsTokens = thoughtsTokens;
  if (totalTokens !== undefined) result.totalTokens = totalTokens;
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Responses API を呼ぶ(GAS版 callOpenAi_)。schema があれば Structured Outputs(strict)、無ければ JSON モード。
 * 途中で終わった応答(status: incomplete)・断られた応答(refusal)は失敗にする。
 */
async function callOpenAi(
  apiKey: string,
  content: OpenAiContentPart[],
  schema: GeminiSchema | null,
  model: string,
  timeoutMs: number,
): Promise<OpenAiCallResult> {
  const effort = openAiReasoningEffortFor(model);
  const payload = {
    model,
    input: [{ role: 'user', content }],
    text: {
      format: schema
        ? { type: 'json_schema', name: 'report', schema: toOpenAiJsonSchema(schema), strict: true }
        : { type: 'json_object' },
    },
    store: false,
    ...(effort ? { reasoning: { effort } } : {}),
  };

  let httpCode: number;
  let responseText: string;
  try {
    const response = await fetch(`${OPENAI_API_BASE}/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    httpCode = response.status;
    responseText = await response.text();
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') {
      return {
        ok: false,
        error: 'OpenAI APIの応答に時間がかかりすぎたため、打ち切りました。',
        reason: 'timeout',
      };
    }
    return {
      ok: false,
      error: `System Error: ${e instanceof Error ? e.message : String(e)}`,
      reason: 'network_error',
    };
  }

  if (httpCode !== 200) {
    return {
      ok: false,
      error: openAiErrorMessage(httpCode, responseText),
      reason: 'http_error',
      httpCode,
      rawError: responseText.slice(0, 500),
    };
  }
  try {
    const json = JSON.parse(responseText) as Record<string, unknown>;
    if (json.status === 'incomplete') {
      const details = json.incomplete_details as { reason?: unknown } | null | undefined;
      const reason = typeof details?.reason === 'string' ? details.reason : 'unknown';
      return { ok: false, error: `AIの応答が途中で終わりました(${reason})`, reason: 'empty_response' };
    }
    const parts = (Array.isArray(json.output) ? json.output : [])
      .filter((item): item is { type: string; content?: unknown } => item?.type === 'message')
      .flatMap((item) => (Array.isArray(item.content) ? item.content : [])) as {
      type?: string;
      text?: string;
    }[];
    if (parts.some((p) => p.type === 'refusal')) {
      return {
        ok: false,
        error: 'AIが応答を断りました。メモの内容を見直してください。',
        reason: 'empty_response',
      };
    }
    const textPart = parts.find((p) => p.type === 'output_text' && p.text);
    if (!textPart?.text)
      return { ok: false, error: 'No text part found in response', reason: 'empty_response' };
    const cleanText = textPart.text
      .replace(/```json/g, '')
      .replace(/```/g, '')
      .trim();
    const usage = usageOf(json);
    return { ok: true, value: unescapeNewlines(JSON.parse(cleanText)), ...(usage ? { usage } : {}) };
  } catch {
    return {
      ok: false,
      error: 'レスポンス解析エラー(サーバー側の問題の可能性があります)',
      reason: 'invalid_response',
    };
  }
}

function failureOf(result: Extract<OpenAiCallResult, { ok: false }>): AiFailure {
  return { reason: result.reason, ...(result.httpCode !== undefined ? { httpStatus: result.httpCode } : {}) };
}

const API_KEY_MISSING_FAILURE: AiFailure = { reason: 'api_key_missing' };
const MODEL_MISSING_FAILURE: AiFailure = { reason: 'model_missing' };
/** モデルが選ばれていないとき(保存の確かめで起きないはずだが、設定を直接書き換えたとき等)。 */
const MODEL_MISSING_MESSAGE = 'OpenAIのモデルが選ばれていません(管理者が設定画面で選んでください)';

export interface OpenAiAiPortOptions {
  /** 空文字 = 未設定(hasApiKey が false になり、生成・読み取りは「API Key Missing」を返す)。 */
  apiKey: string;
  reportModel: string | null;
  ocrModel: string | null;
}

export class OpenAiAiPort implements ReportAiPort {
  readonly hasApiKey: boolean;
  readonly fixedModels: { report: string | null; ocr: string | null };

  constructor(private readonly options: OpenAiAiPortOptions) {
    this.hasApiKey = options.apiKey !== '';
    this.fixedModels = { report: options.reportModel, ocr: options.ocrModel };
  }

  async generateDailyReport(input: GenerateDailyReportInput): Promise<DailyReportDraft> {
    if (!this.hasApiKey) {
      return {
        warnings: ['API Key Missing'],
        internal: 'Error: API Key not set',
        customer: '',
        failure: API_KEY_MISSING_FAILURE,
      };
    }
    const model = input.model || this.options.reportModel;
    if (!model) {
      return {
        warnings: ['API Error'],
        internal: MODEL_MISSING_MESSAGE,
        customer: '',
        retryable: false,
        failure: MODEL_MISSING_FAILURE,
      };
    }
    // 思考の量(thinkingBudget)は Gemini の設定なので送らない
    const result = await callOpenAi(
      this.options.apiKey,
      [{ type: 'input_text', text: input.prompt }],
      DAILY_REPORT_RESPONSE_SCHEMA,
      model,
      GENERATE_TIMEOUT_MS,
    );
    if (!result.ok) {
      const detail = result.rawError ? `${result.error}\n\n[詳細] ${result.rawError}` : result.error;
      return {
        warnings: ['API Error'],
        internal: detail,
        customer: '',
        retryable: false,
        failure: failureOf(result),
      };
    }
    const diagnostics = {
      shapeIssues: dailyReportShapeIssues(result.value),
      ...(result.usage ? { usage: result.usage } : {}),
    };
    return { ...toDailyDraft(result.value), diagnostics };
  }

  async generateAccidentReport(
    input: GenerateAccidentReportInput,
  ): Promise<AccidentReportDraft | AccidentReportDraftError> {
    if (!this.hasApiKey) return { error: 'API Key Missing', failure: API_KEY_MISSING_FAILURE };
    const model = input.model || this.options.reportModel;
    if (!model) return { error: MODEL_MISSING_MESSAGE, retryable: false, failure: MODEL_MISSING_FAILURE };
    const result = await callOpenAi(
      this.options.apiKey,
      [{ type: 'input_text', text: input.prompt }],
      ACCIDENT_REPORT_RESPONSE_SCHEMA,
      model,
      GENERATE_TIMEOUT_MS,
    );
    if (!result.ok) return { error: result.error, retryable: false, failure: failureOf(result) };
    return result.value as AccidentReportDraft;
  }

  async extractReceiptAmount(input: ExtractReceiptAmountInput): Promise<ReceiptOcrResult> {
    const empty = { amount: '', storeName: '', receiptDate: '' };
    if (!this.hasApiKey) return { ...empty, error: 'API Key Missing', failure: API_KEY_MISSING_FAILURE };
    const model = input.model || this.options.ocrModel;
    if (!model) {
      return {
        ...empty,
        error: '領収書の読み取りに使うOpenAIのモデルが選ばれていません(管理者が設定画面で選んでください)',
        retryable: false,
        failure: MODEL_MISSING_FAILURE,
      };
    }
    const result = await callOpenAi(
      this.options.apiKey,
      [
        { type: 'input_text', text: RECEIPT_OCR_PROMPT },
        { type: 'input_image', image_url: input.base64Image },
      ],
      null,
      model,
      OCR_TIMEOUT_MS,
    );
    if (!result.ok) return { ...empty, error: result.error, retryable: false, failure: failureOf(result) };
    return result.value as ReceiptOcrResult;
  }
}
