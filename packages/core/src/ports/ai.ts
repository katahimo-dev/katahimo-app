/**
 * 日報/事故報告のAI生成・領収書OCRのポート。
 * GAS版 GeminiReport.js の callGemini/generateReportWithWarnings/generateAccidentReport/
 * extractAmountFromImage に対応する。実装は @katahimo/integrations の gemini アダプタ
 * (Gemini API を実際に呼ぶ)と、APIキー未設定時に使うno-op実装の2種類を想定する。
 *
 * 戻り値の形はGAS版に意図的に合わせている(統一エラー型でラップしていない):
 * - generateDailyReport: 失敗時もエラーにはせず、warnings/internalにエラー内容を詰めた
 *   同じ形のオブジェクトを返す(GAS版generateReportWithWarningsと同じ。呼び出し元UIが
 *   常に同じ形として扱えるようにするための設計)。
 * - generateAccidentReport: 失敗時は{error}を返す(GAS版generateAccidentReportと同じ)。
 * - extractReceiptAmount: 失敗時も空値のフォールバックを返す(領収書登録そのものは
 *   手入力でも成立するため。GAS版extractAmountFromImageと同じ)。ただしGAS版と異なり
 *   `error`にエラー内容を詰める(手入力へのフォールバックは維持しつつ、失敗した事実は
 *   画面に表示するため)。
 */

export interface GenerateDailyReportInput {
  /**
   * モデルに送るプロンプトの全文。テナントの文面(無ければ @katahimo/shared の既定値)に入力メモ・時間情報・
   * 日報AIの3軸の差し込みを入れたもの(usecases/reportAi.ts が core/domain/reports/promptAssembly.ts で組み立てる)。
   */
  prompt: string;
  /**
   * 使うモデル(usecase が core/domain/reports/modelFallback.ts の順で決めて必ず渡す。省略は実装の既定の
   * モデル)。API エラーのとき、画面が次のモデルを指定して呼び直す。
   */
  model?: string;
  /**
   * Gemini の思考の量(generationConfig.thinkingConfig.thinkingBudget)。指定したときだけ送る(アプリの生成は
   * 指定しない。運用のモデル比較 `pnpm ai:compare --thinking-budget` だけが使う)。
   */
  thinkingBudget?: number;
}

/** 1回の呼び出しのトークン数(Gemini の usageMetadata。返ってきた値だけ)。 */
export interface ReportAiTokenUsage {
  promptTokens?: number;
  candidatesTokens?: number;
  thoughtsTokens?: number;
  totalTokens?: number;
}

/**
 * 応答の検証用の付帯情報(運用のモデル比較が読む)。usecase は画面にも生成の記録にも載せない。
 */
export interface DailyReportDiagnostics {
  usage?: ReportAiTokenUsage;
  /**
   * 応答の JSON が日報のスキーマ(DAILY_REPORT_RESPONSE_SCHEMA)と違った点(必須の項目が無い・型が違う)。
   * 空なら形どおり。下書きは形の違う値を落として作る。
   */
  shapeIssues: string[];
}

/**
 * AI の呼び出しの失敗の理由コード(操作ログに残す。失敗の文・外部サービスの応答の本文は操作ログに残さない)。
 * api_key_missing: キーが無い / timeout: 時間切れ / network_error: つながらない / empty_response: 応答に文が無い /
 * invalid_response: 応答を読めない / http_error: HTTP のエラー(httpStatus に状態) /
 * model_missing: 管理者が選ぶモデル(OpenAI)が未選択。
 */
export type AiFailureReason =
  | 'api_key_missing'
  | 'model_missing'
  | 'timeout'
  | 'network_error'
  | 'empty_response'
  | 'invalid_response'
  | 'http_error';

export interface AiFailure {
  reason: AiFailureReason;
  httpStatus?: number;
}

export interface DailyReportDraft {
  warnings: string[];
  internal: string;
  customer: string;
  /** AI が使ったと答えた教育キーワード(「K11 粗大運動」など。答えが無ければ undefined)。 */
  usedKeywords?: string[];
  /** AI が判定・確認した PSI・教育思考★(検証用。答えが無ければ undefined)。 */
  psi?: number;
  eduLevel?: number;
  /**
   * API エラー('API Error')のとき、別のモデルで試し直す意味があるか(API キーの誤り・権限は false。
   * 混雑・上限・モデルが無い等は true)。成功時は undefined。
   */
  retryable?: boolean;
  /** 失敗の理由コード(実装が分かるときだけ。usecase が操作ログに残し、画面には返さない)。 */
  failure?: AiFailure;
  /** 応答のトークン数・形の検証(実装が分かるときだけ。DailyReportDiagnostics)。 */
  diagnostics?: DailyReportDiagnostics;
}

export interface GenerateAccidentReportInput {
  /** GenerateDailyReportInput.prompt と同じ(入力メモ・時間情報を差し込んだ全文)。 */
  prompt: string;
  /** GenerateDailyReportInput.model と同じ。 */
  model?: string;
}

export interface AccidentReportDraft {
  occurrenceTime: string;
  location: string;
  accidentContent: string;
  situation: string;
  immediateResponse: string;
  parentCorrespondence: string;
  diagnosisTreatment: string;
  prevention: string;
}

export interface AccidentReportDraftError {
  error: string;
  /** DailyReportDraft.retryable と同じ(別のモデルで試し直す意味があるか)。 */
  retryable?: boolean;
  /** DailyReportDraft.failure と同じ。 */
  failure?: AiFailure;
}

export interface ExtractReceiptAmountInput {
  /** data URL(`data:image/jpeg;base64,...`)。 */
  base64Image: string;
  /** 使うモデル(usecase が Flash-Lite 系の順で決めて渡す。省略は実装の既定のモデル)。 */
  model?: string;
}

export interface ReceiptOcrResult {
  amount: string | number;
  storeName: string;
  /** 'yyyy/MM/dd HH:mm' 形式。読み取れなければ空文字。 */
  receiptDate: string;
  /**
   * OCR呼び出し自体が失敗した場合のエラーメッセージ(GAS版は空値フォールバックのみで
   * エラーを一切伝えていなかったが、失敗時に無言のままなのは不親切なため追加した)。
   * 成功時・APIキー未設定でもエラー扱いにしない場合はundefined。
   */
  error?: string;
  /** 失敗したとき、別のモデルで試し直す意味があるか(usecase の中だけで使い、画面には返さない)。 */
  retryable?: boolean;
  /** DailyReportDraft.failure と同じ(usecase の中だけで使い、画面には返さない)。 */
  failure?: AiFailure;
}

export interface ReportAiPort {
  /** API キーがあるか(無い実装は false。試すモデルは無く、生成・読み取りは「API Key Missing」を返す)。 */
  readonly hasApiKey: boolean;
  /**
   * この API キーで使えるモデルの名前(ListModels。試すモデルの順番を決める)。読めなければ null。
   * 無い実装は既知の名前(core/domain/reports/modelFallback.ts)で切り替える。fixedModels がある実装では使わない。
   */
  availableModels?(): Promise<string[] | null>;
  /**
   * 管理者が選んだモデルだけを使う実装(OpenAI)の、日報・事故報告用と領収書用のモデル(未選択は null)。
   * あれば usecase は自動の切り替えをせず、このモデルだけを試す(Gemini の実装には無い)。
   */
  readonly fixedModels?: { report: string | null; ocr: string | null };
  generateDailyReport(input: GenerateDailyReportInput): Promise<DailyReportDraft>;
  generateAccidentReport(
    input: GenerateAccidentReportInput,
  ): Promise<AccidentReportDraft | AccidentReportDraftError>;
  extractReceiptAmount(input: ExtractReceiptAmountInput): Promise<ReceiptOcrResult>;
}

/**
 * 組み立てる実装。gemini はテナントの Gemini API キー、openai はテナントの OpenAI のキー(空文字 = 未設定。
 * 実装は hasApiKey = false になり「API Key Missing」を返す)と管理者が選んだモデル。
 */
export type ReportAiPortOptions =
  | { provider: 'gemini'; apiKey: string }
  | { provider: 'openai'; apiKey: string; reportModel: string | null; ocrModel: string | null };

/**
 * テナントの設定(使うAI・APIキー)で都度 ReportAiPort を組み立てるためのファクトリ。usecases/reportAi.ts の
 * resolveReportAiPort が、.env設定のフォールバック(単一インスタンス。Gemini だけ)とこのファクトリを
 * 使い分ける。
 */
export interface ReportAiPortFactory {
  create(options: ReportAiPortOptions): ReportAiPort;
}

/**
 * API キーの確認の結果。成功なら、そのキーで使えるモデルの名前(Gemini は generateContent に使える ListModels の名前、
 * OpenAI は GET /v1/models の id を新しい順)。
 * 失敗の理由:
 * - `key_rejected`: Gemini / OpenAI がキーを断った(HTTP 400・401・403。キーの誤り・無効・API が有効でない等)
 * - `rate_limited`: 回数の上限(HTTP 429)
 * - `unreachable`: つながらない・Gemini 側のエラー(5xx 等)・応答の形が違う
 * - `timeout`: 時間内に応答が無かった
 */
export type AiApiKeyVerification =
  | { ok: true; models: string[] }
  | {
      ok: false;
      reason: 'key_rejected' | 'rate_limited' | 'unreachable' | 'timeout';
      /** Gemini の HTTP ステータス(応答があったときだけ。ログ用) */
      httpStatus?: number;
    };

/**
 * 管理者が保存しようとしている API キーを、保存の前に問い合わせて確かめる(本番は integrations/src/gemini の
 * GeminiApiKeyVerifier: ListModels を1回、integrations/src/openai の OpenAiApiKeyVerifier: GET /v1/models を1回。
 * 生成はしないので課金されない)。開発・テスト用の実装(NoopAiApiKeyVerifier 等)は問い合わせずに成功を返す。
 */
export interface AiApiKeyVerifierPort {
  verifyApiKey(apiKey: string): Promise<AiApiKeyVerification>;
}
