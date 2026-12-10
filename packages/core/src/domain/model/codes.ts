/**
 * システムが決める状態・種別のコード(DB は text + CHECK、値は英語)。DB の CHECK 制約
 * (packages/db/src/schema)と TypeScript の型はここの一覧から作る。テナントが増減させる分類
 * (サービス種別・属性・担当エリア等)はコードではなく参照テーブルにする。
 */

export const TENANT_STATUSES = ['provisioning', 'active', 'suspended', 'terminating', 'terminated'] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const BUSINESS_TYPES = ['babysitting', 'home_nursing'] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const TENANT_LIFECYCLE_EVENTS = [
  'provisioned',
  'activated',
  'suspended',
  'resumed',
  'termination_requested',
  'terminated',
  'purged',
] as const;

/** テナントの秘密値(tenant_secrets.name)。 */
export const TENANT_SECRET_NAMES = [
  'gemini_api_key',
  'gchat_report_webhook',
  'gchat_receipt_webhook',
  'openai_api_key',
] as const;
export type TenantSecretName = (typeof TENANT_SECRET_NAMES)[number];

/** 日報・事故報告の生成と領収書の読み取りに使うAI(tenant_settings.ai_provider。値は管理画面の API 契約と共有する)。 */
export { AI_PROVIDERS, type AiProvider } from '@katahimo/shared';

/**
 * 取込の経路(import_runs.source)。external_api は外部システムからの顧客の受け取り(POST /api/integrations/customers)、
 * report_ai_xlsx は管理画面「日報AIの調整」の日報キーワード表現マスター(xlsx)の取込、staff_xlsx は管理画面
 * 「スタッフ」の xlsx の取込、legacy_reports_sheet / legacy_receipts_sheet は GAS版のスプレッドシート(日報・事故報告 / 領収書一覧)からの移行の取込(運用担当者の CLI)。
 */
export const IMPORT_SOURCES = [
  'reserva_csv',
  'staff_master_csv',
  'external_api',
  'report_ai_xlsx',
  'staff_xlsx',
  'legacy_reports_sheet',
  'legacy_receipts_sheet',
] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];
export const IMPORT_RUN_STATUSES = ['running', 'applied', 'review_required', 'failed', 'skipped'] as const;
export type ImportRunStatus = (typeof IMPORT_RUN_STATUSES)[number];

export const CUSTOM_FIELD_ENTITIES = ['staff', 'customer'] as const;
export const CUSTOM_FIELD_VALUE_TYPES = ['text', 'number', 'boolean', 'date', 'select'] as const;

/** スタッフの権限。admin: 全操作 / coordinator: 他スタッフの予定・出勤簿・報告の代行(管理設定は不可) / staff: 本人のみ。 */
/** 性別・移動手段(値は管理画面の API 契約と共有するため @katahimo/shared に置く)。 */
export {
  GENDERS,
  type Gender,
  STAFF_ROLES,
  type StaffRole,
  TRAVEL_MODES,
  type TravelModeCode,
} from '@katahimo/shared';

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contractor'] as const;

export const ARCHIVE_REASONS = ['import_missing', 'manual'] as const;
export type ArchiveReason = (typeof ARCHIVE_REASONS)[number];

/**
 * 顧客の取込元(customer_source_records.source。外部ID はこの取込元の中で一意)。reserva: RESERVA の顧客ID
 * (顧客CSV、RESERVA からの受け取りの API)/ external_api: それ以外の外部システムからの受け取りの API。
 * 予定(カレンダーの予定の RESERVA の顧客ID)と突き合わせるのは reserva だけ。
 */
export const CUSTOMER_SOURCES = ['reserva', 'external_api'] as const;
export type CustomerSource = (typeof CUSTOMER_SOURCES)[number];

export const ADDRESS_KINDS = ['home', 'secondary', 'visit'] as const;
export type AddressKind = (typeof ADDRESS_KINDS)[number];

export const RESERVATION_STATUSES = ['requested', 'tentative', 'confirmed', 'cancelled', 'done'] as const;
export const ASSIGNMENT_STATUSES = ['proposed', 'confirmed', 'declined', 'cancelled'] as const;

export const VISIT_STATUSES = ['scheduled', 'completed', 'cancelled'] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
export const VISIT_SOURCES = ['google_calendar', 'manual', 'reservation'] as const;
export type VisitSource = (typeof VISIT_SOURCES)[number];

export const WORK_SEGMENT_KINDS = ['office', 'training', 'other'] as const;
export const TRAVEL_LEG_KINDS = ['commute', 'between', 'return'] as const;
export type TravelLegKind = (typeof TRAVEL_LEG_KINDS)[number];
/** 移動後の天候。表示名(出勤簿の選択肢)との対応は domain/attendance/sheetLayout.ts。 */
export const WEATHER_CODES = ['sunny', 'cloudy', 'rain', 'snow'] as const;
export type WeatherCode = (typeof WEATHER_CODES)[number];

export const ATTENDANCE_DAY_STATUSES = ['open', 'submitted', 'locked'] as const;
export const ATTENDANCE_PERIOD_STATUSES = ['open', 'locked'] as const;

export const CARE_RECORD_TYPES = ['daily_report', 'accident', 'near_miss'] as const;
export type CareRecordType = (typeof CARE_RECORD_TYPES)[number];
export const CARE_RECORD_STATUSES = ['draft', 'submitted', 'locked'] as const;
export type CareRecordStatus = (typeof CARE_RECORD_STATUSES)[number];

/**
 * GAS版のスプレッドシートから取り込んだ行の出どころ(legacy_imported_rows.source)。gas_daily_report: 「日報」シート /
 * gas_accident_report: 「事故報告」シート(事故報告・ヒヤリハット)/ gas_receipt: 「領収書一覧」。
 */
export const LEGACY_IMPORT_ROW_SOURCES = ['gas_daily_report', 'gas_accident_report', 'gas_receipt'] as const;
export type LegacyImportRowSource = (typeof LEGACY_IMPORT_ROW_SOURCES)[number];

export const STORED_FILE_PURPOSES = ['receipt_image', 'evidence', 'export'] as const;
export type StoredFilePurpose = (typeof STORED_FILE_PURPOSES)[number];

export const AI_PROMPT_KINDS = ['prompt', 'placeholder'] as const;

/** 日報AIの調整の区分(値は管理画面の API 契約と共有するため @katahimo/shared に置く)。 */
export {
  REPORT_PHRASE_KINDS,
  type ReportPhraseKind,
  TERM_NAME_POLICIES,
  type TermNamePolicy,
} from '@katahimo/shared';

/**
 * AI 生成の失敗の種類(report_ai_generations.error_code)。api_key_missing: Gemini の API キーが無い /
 * api_error: 呼び出しの失敗(HTTP の失敗・応答を読めない)。
 */
export const REPORT_AI_ERROR_CODES = ['api_key_missing', 'api_error'] as const;
export type ReportAiErrorCode = (typeof REPORT_AI_ERROR_CODES)[number];

export const ATTRIBUTE_CATEGORIES = ['skill', 'qualification', 'trait', 'language', 'other'] as const;
export const ATTRIBUTE_VALUE_TYPES = ['boolean', 'level', 'text'] as const;
export const AFFINITY_SOURCES = ['manual', 'feedback'] as const;
export const AVAILABILITY_EXCEPTION_KINDS = ['unavailable', 'extra_available'] as const;
export const CALENDAR_PURPOSES = ['schedule', 'busy'] as const;
export const BUSY_BLOCK_SOURCES = ['google_calendar', 'manual'] as const;
export const MATCHING_RUN_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;

/**
 * outbox のトピック。ミラー・メールのペイロードはIDのみ(個人情報を入れない。ワーカーがDBから読み直す)。
 * Web Push(push.*)のペイロードは送る通知の文面(PushNotice: 表示名と時刻だけ。住所・電話番号は入れない)。
 * push.psi_alert は PSI 2 以下(注意・危険)の日報が保存されたことの管理者への知らせ(管理者の購読ごとに1件)。
 */
export const OUTBOX_TOPICS = [
  'mirror.attendance_day',
  'mirror.attendance_aggregate',
  'mirror.care_record',
  'mirror.receipt',
  'mail.password_reset',
  'push.route_notice',
  'push.test',
  'push.psi_alert',
] as const;
export type OutboxTopic = (typeof OUTBOX_TOPICS)[number];
/** スプレッドシートへのミラー(MIRROR_TO_GOOGLE_SHEETS が有効な時、GAS_BRIDGE_TENANT のテナントだけ積む・送る。domain/outbox/topicPolicy.ts)。 */
export const MIRROR_TOPICS: readonly OutboxTopic[] = [
  'mirror.attendance_day',
  'mirror.attendance_aggregate',
  'mirror.care_record',
  'mirror.receipt',
];
/** Web Push の通知(VAPID が設定されている時だけ積む・送る)。 */
export const PUSH_TOPICS: readonly OutboxTopic[] = ['push.route_notice', 'push.test', 'push.psi_alert'];
export const OUTBOX_STATUSES = ['pending', 'processing', 'done', 'failed', 'dead'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const ENTITY_TYPES = [
  'attendance_day',
  'visit',
  'work_segment',
  'travel_leg',
  'customer',
  'care_recipient',
  'staff',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export const CHANGE_SOURCES = ['user', 'calendar_sync', 'import', 'system'] as const;
export type ChangeSource = (typeof CHANGE_SOURCES)[number];

/** 操作ログのレベル・操作者の種類(値は操作ログの閲覧の API 契約と共有するため @katahimo/shared に置く)。 */
export { ACTOR_TYPES, type ActorType, APP_LOG_LEVELS, type AppLogLevel } from '@katahimo/shared';

export const DATA_EXPORT_SCOPES = ['tenant', 'customer', 'staff'] as const;
export const DATA_EXPORT_STATUSES = ['requested', 'processing', 'ready', 'expired', 'failed'] as const;
export const DATA_SUBJECT_REQUEST_KINDS = ['access', 'rectification', 'erasure', 'restriction'] as const;
export const DATA_SUBJECT_TYPES = ['customer', 'care_recipient', 'staff'] as const;
export const DATA_SUBJECT_REQUEST_STATUSES = ['received', 'in_progress', 'completed', 'rejected'] as const;
export const RETENTION_TARGETS = [
  'care_records',
  'receipts',
  'stored_files',
  'sessions',
  'outbox',
  'matching_run_candidates',
] as const;
