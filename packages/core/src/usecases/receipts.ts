import { createHash } from 'node:crypto';
import {
  classifyReceiptBusinessDate,
  formatZonedDateTime,
  parseReceiptAmountYen,
  RECEIPT_IMAGE_MAX_BYTES,
  RECEIPT_MAX_IMAGES,
} from '@katahimo/shared';
import {
  buildReceiptDedupeKey,
  buildReceiptNotificationText,
  canCheckReceiptDuplicate,
  DomainError,
  decodeReceiptImage,
  errorLogDetails,
  invalid,
  isAdminRole,
  newId,
  normalizeAmount,
  normalizeText,
  notFound,
  outboxDedupeKey,
  parseJstTimestamp,
  receiptDedupeHash,
  resolveTargetStaffId,
  yearMonthOf,
  zonedBusinessDate,
} from '../domain';
import type { AppLogEntry, AppLogPort } from '../ports/appLog';
import type { NotifierPort } from '../ports/notifier';
import type { StoragePort } from '../ports/storage';
import type { TenantRepositories, UnitOfWorkPort } from '../ports/unitOfWork';
import { notifyWithLog } from './notify';
import type { Actor, Clock } from './requestMeta';
import { currentTime } from './requestMeta';

export interface ReceiptDeps extends Clock {
  uow: UnitOfWorkPort;
  storage: StoragePort;
  notifier: NotifierPort;
  appLog: AppLogPort;
}

export interface ReceiptImageInput {
  /** data URL('data:image/jpeg;base64,...')。 */
  data: string;
  amount?: string | number | null | undefined;
  storeName?: string | null | undefined;
  /** OCRで取得した領収書日時('yyyy/MM/dd HH:mm'等)。無ければ fallbackTimestamp を使う。 */
  receiptDate?: string | null | undefined;
  /**
   * 会社負担(お客様に請求しない。省略は false)。重複の判定のキーには入れない(同じ領収書を区分違いで二重に
   * 登録させない)。
   */
  companyPaid?: boolean | undefined;
}

export interface UploadReceiptsInput {
  /** 他のスタッフの名義で登録する場合(管理者・コーディネーターのみ有効)。 */
  requestedStaffId?: string | undefined;
  /** null は「お客様の指定なし」の領収書(GAS版 openStandaloneReceiptModal)。 */
  customerId: string | null;
  /** 顧客マスタに無いお客様の氏名。customerId がある場合は無視する。 */
  customerNameText?: string | undefined;
  images: ReceiptImageInput[];
  /** 'yyyy/MM/dd HH:mm:ss'。画像に receiptDate が無い場合の日時。 */
  fallbackTimestamp: string;
  /** 申し送り。1回のアップロードに1つだけ(receipt_uploads に置く)。 */
  handoffText: string;
}

export interface ReceiptDuplicateInfo {
  index: number;
  timestamp: string;
  amount: string;
  storeName: string;
}

export interface UploadReceiptsSummary {
  message: string;
  uploadedCount: number;
  duplicateCount: number;
  duplicates: ReceiptDuplicateInfo[];
  /** 今回の登録の束のID。1件も登録しなかった場合は null。 */
  uploadBatchId: string | null;
}

const INVALID_IMAGE_MESSAGE = '領収書画像の形式が正しくないか、大きすぎます(JPEG・PNG・WebP、1枚1.5MBまで)。';

function imageLogIds(image: { index: number; receiptId: string; fileId: string }) {
  return { imageIndex: image.index, receiptId: image.receiptId, fileId: image.fileId };
}

/**
 * 締め済みの月の日付の領収書を登録しようとしたときの案内(yearMonth は 'YYYY-MM')。締めの解除は運用担当者が
 * 行う(platform.unlock_attendance_period)ため、続けて何をするかは登録した人の役割で変える。
 */
function periodLockedMessage(yearMonth: string, role: Actor['role']): string {
  const [year, month] = yearMonth.split('-');
  const head = `${year}年${Number(month)}月の出勤簿は締め済みのため、この月の日付の領収書は登録できません。`;
  if (isAdminRole(role)) {
    return `${head}領収書の日付を確かめてください。この月に登録する必要があるときは、運用担当者に締めの解除を依頼してください。`;
  }
  if (role === 'coordinator') {
    return `${head}領収書の日付を確かめてください。この月に登録する必要があるときは、管理者から運用担当者に締めの解除を依頼してください。`;
  }
  return `${head}領収書の日付を確かめるか、管理者に連絡してください。`;
}

/** 登録のトランザクションの中で締め済みの月を見つけた(ロールバックの後に WARN を残して 400 locked にする)。 */
class LockedPeriodFound extends Error {
  constructor(readonly yearMonth: string) {
    super(`attendance period ${yearMonth} is locked`);
  }
}

/**
 * 領収書日時(テナントのタイムゾーンの暦日)の月のうち、担当スタッフの出勤簿が締め済みの最初の月(無ければ null)。
 * UoW の中で呼ぶ。attendance.isPeriodLocked が締めと同じアドバイザリロックを共有で取るため、同じトランザクションで
 * 書く領収書と締めの処理の順序が付く(締めている途中なら待ち、読んだ後の締めはこのトランザクションの終わりを待つ)。
 */
async function firstLockedMonth(
  r: TenantRepositories,
  staffId: string,
  receiptedAts: readonly Date[],
): Promise<string | null> {
  const timeZone = (await r.tenant()).timezone;
  const months = [...new Set(receiptedAts.map((at) => yearMonthOf(zonedBusinessDate(at, timeZone))))];
  // 月の順に読む(複数の月の共有ロックを取る順を揃える)
  for (const yearMonth of months.sort()) {
    if (await r.attendance.isPeriodLocked(staffId, yearMonth)) return yearMonth;
  }
  return null;
}

/**
 * 金額の入力を円の整数にする(「1,200」「1200円」等。読めない・上限(1,000万円)を超える値は null。
 * 登録の契約は上限を超える金額を先に 400 で断る。GAS版からの移行の取込は amount_invalid の注意にする)。
 */
export function parseAmountYen(value: string | number | null | undefined): number | null {
  return parseReceiptAmountYen(value);
}

/**
 * 領収書画像を登録する(GAS版 Main.js uploadReceiptsOnly / processReceiptImages)。
 *
 * - 担当スタッフは、他人を扱えないロールでは本人に固定する(CLAUDE.md の admin-vs-self)。
 * - 画像は先にファイル置き場へ保存し、1トランザクションで stored_files・receipt_uploads・receipts・outbox を書く。
 *   トランザクションが失敗したら保存した画像を消す。
 * - 「スタッフ・顧客・日時・金額・店名」が既存の登録と一致する画像は重複として登録しない。判定は dedupe_hash の
 *   部分UNIQUE と INSERT … ON CONFLICT DO NOTHING で行い、同時の登録でも1件だけが残る。金額か店名が未入力の画像は
 *   判定しない。同じ操作の中の同じ内容(往復の運賃等)は全て登録する(どれも同じ dedupe_hash を持ち、判定の代表
 *   (dedupe_primary)は束の最初の1枚。代表を取消したら残りの1枚が代表を引き継ぐ。usecases/receiptCancel.ts)。
 *   最初の1枚が既存と重複したら、同じ内容の残りの画像も全て重複にする(GAS版と同じく、同じ束を送り直しても
 *   1枚も増えない)。取消済みの領収書とは重複にしない(取消して登録し直せるように)。会社負担かどうかは判定に
 *   入れない。
 * - 領収書日時(テナントのタイムゾーンの暦日)の月の、担当スタッフの出勤簿が締め済み(attendance_periods)なら
 *   1枚も登録せず 400 locked(reason `period_locked`)+ WARN `receipt.upload_refused`(`yearMonth` 付き)。
 *   月の集計・出勤簿の Excel は領収書日時で月を分けるため、締めた月に後から領収書を足させない(取消の判定と同じ
 *   締めの読み方)。画像を保存する前に読むだけの UoW で確かめ(断る登録で画像を書いて消さないように)、登録の
 *   トランザクションの中でもう一度確かめる(共有のアドバイザリロックで、確かめてから登録するまでの間に締められない)。
 * - 1件以上登録できたら Google Chat へ通知する(GAS版 sendReceiptNotification)。
 */
export async function uploadReceipts(
  deps: ReceiptDeps,
  actor: Actor,
  input: UploadReceiptsInput,
): Promise<UploadReceiptsSummary> {
  const tenantId = actor.tenantId;
  const staffId = resolveTargetStaffId(actor, input.requestedStaffId);
  const uploadId = newId();
  const log = (level: AppLogEntry['level'], action: string, details: Record<string, unknown>) =>
    deps.appLog.write({
      tenantId,
      level,
      action,
      actorStaffId: actor.staffId,
      targetStaffId: staffId === actor.staffId ? null : staffId,
      details: {
        uploadBatchId: uploadId,
        customerId: input.customerId,
        imageCount: input.images.length,
        ...details,
      },
      ...actor.meta,
    });
  const logFailure = (error: unknown, stage: string, details: Record<string, unknown>) =>
    log(error instanceof DomainError ? 'WARN' : 'ERROR', 'receipt.upload_failed', {
      stage,
      uploadedCount: 0,
      duplicateCount: 0,
      ...errorLogDetails(error),
      ...details,
    });
  await log('INFO', 'receipt.upload_received', { standalone: !input.customerId });

  let decoded: Array<Extract<ReturnType<typeof decodeReceiptImage>, { ok: true }>>;
  let validatingIndex: number | null = null;
  try {
    if (input.images.length === 0) throw invalid('領収書画像がありません。');
    if (input.images.length > RECEIPT_MAX_IMAGES)
      throw invalid(`領収書画像は${RECEIPT_MAX_IMAGES}枚までです。`);
    decoded = input.images.map((img, index) => {
      validatingIndex = index;
      const result = decodeReceiptImage(img.data, RECEIPT_IMAGE_MAX_BYTES);
      if (!result.ok) {
        throw invalid(
          INVALID_IMAGE_MESSAGE,
          { [`images.${index}.data`]: INVALID_IMAGE_MESSAGE },
          result.reason,
        );
      }
      return result;
    });
  } catch (error) {
    await logFailure(error, 'validate_images', {
      imageIndex: validatingIndex,
      storedImageCount: 0,
      databaseStatus: 'not_started',
    });
    throw error;
  }

  const seenKeys = new Set<string>();
  const withKeys = input.images.map((img, index) => {
    const timestamp = normalizeText(img.receiptDate) || input.fallbackTimestamp;
    const key = canCheckReceiptDuplicate({ amount: img.amount, storeName: img.storeName })
      ? buildReceiptDedupeKey({
          timestamp,
          staffId,
          customerId: input.customerId ?? '',
          amount: img.amount,
          storeName: img.storeName,
        })
      : null;
    // 同じ操作の中の2枚目以降の同じ内容は判定しない(全て登録する)
    const first = key !== null && !seenKeys.has(key);
    if (key) seenKeys.add(key);
    return {
      index,
      img,
      timestamp,
      // 読めない領収書日時は GAS版と同じくフォールバックの日時(報告の日付+開始時刻等)、それも読めなければ登録時刻
      receiptedAt:
        parseJstTimestamp(timestamp) ?? parseJstTimestamp(input.fallbackTimestamp) ?? currentTime(deps),
      key,
      fileId: newId(),
      receiptId: newId(),
      dedupeHash: key ? receiptDedupeHash(key) : null,
      dedupePrimary: first,
    };
  });

  // 締めた月に登録する誤りは、画像を保存する前に断る(登録のトランザクションの中でも確かめ直す)
  const refuseLockedPeriod = async (yearMonth: string, details: Record<string, unknown>): Promise<never> => {
    await log('WARN', 'receipt.upload_refused', {
      yearMonth,
      reason: 'period_locked',
      uploadedCount: 0,
      duplicateCount: 0,
      ...details,
    });
    throw new DomainError('locked', periodLockedMessage(yearMonth, actor.role), undefined, 'period_locked');
  };
  const receiptedAts = withKeys.map((c) => c.receiptedAt);
  let lockedBeforeStoring: string | null;
  try {
    lockedBeforeStoring = await deps.uow.run(tenantId, (r) => firstLockedMonth(r, staffId, receiptedAts));
  } catch (error) {
    await logFailure(error, 'check_period', { storedImageCount: 0, databaseStatus: 'not_started' });
    throw error;
  }
  if (lockedBeforeStoring)
    await refuseLockedPeriod(lockedBeforeStoring, {
      stage: 'check_period',
      storedImageCount: 0,
      databaseStatus: 'not_started',
    });

  const stored = withKeys.map((c) => {
    const image = decoded[c.index] as (typeof decoded)[number];
    const storageKey = `${tenantId}/receipts/${c.fileId}.${image.extension}`;
    return { ...c, image, storageKey };
  });
  const deleteImages = async (
    images: typeof stored,
    reason: 'storage_failed' | 'transaction_failed' | 'duplicate',
  ) => {
    const results = await Promise.all(
      images.map(async (c) => {
        try {
          await deps.storage.delete(c.storageKey);
          return null;
        } catch (error) {
          return { ...imageLogIds(c), ...errorLogDetails(error) };
        }
      }),
    );
    const failedImages = results.filter((result) => result !== null);
    const cleanup = {
      attemptedCount: images.length,
      deletedCount: images.length - failedImages.length,
      failedImages,
    };
    if (failedImages.length > 0) {
      await log('ERROR', 'receipt.upload_cleanup_failed', {
        stage: 'delete_images',
        reason,
        databaseStatus:
          reason === 'duplicate' ? 'committed' : reason === 'storage_failed' ? 'not_started' : 'rolled_back',
        cleanup,
      });
    }
    return cleanup;
  };
  // 全保存の完了を待ってから補償する。失敗応答でも画像が置かれた可能性があるため、試みたキーを全て消す。
  const storageResults = await Promise.allSettled(
    stored.map(async (c) => {
      await deps.storage.put(c.storageKey, c.image.contentType, c.image.bytes);
    }),
  );
  const failedStorageIndex = storageResults.findIndex((result) => result.status === 'rejected');
  if (failedStorageIndex >= 0) {
    const cleanup = await deleteImages(stored, 'storage_failed');
    const error: unknown = (storageResults[failedStorageIndex] as PromiseRejectedResult).reason;
    await logFailure(error, 'store_images', {
      imageIndex: failedStorageIndex,
      storedImageCount: storageResults.filter((result) => result.status === 'fulfilled').length,
      failedImages: storageResults.flatMap((result, index) =>
        result.status === 'rejected'
          ? [{ ...imageLogIds(stored[index] as (typeof stored)[number]), ...errorLogDetails(result.reason) }]
          : [],
      ),
      databaseStatus: 'not_started',
      cleanup,
    });
    throw error;
  }
  const handoffText = input.handoffText.trim();

  let stage = 'lookup_records';
  let registeringImage: (typeof stored)[number] | null = null;
  const pendingReceiptIds: string[] = [];
  const duplicateImageIndexes: number[] = [];
  let outcome: {
    staffName: string;
    customerName: string | null;
    registered: typeof stored;
    duplicates: typeof stored;
    timeZone: string;
  };
  try {
    outcome = await deps.uow.run(
      tenantId,
      async (r) => {
        const [staff, customer, tenant] = await Promise.all([
          r.staff.findById(staffId),
          input.customerId ? r.customers.findById(input.customerId) : Promise.resolve(null),
          r.tenant(),
        ]);
        if (!staff) throw notFound('スタッフが見つかりません');
        if (input.customerId && !customer) throw notFound('顧客が見つかりません');
        // 確かめてから画像を保存する間に締められていれば登録しない(throw でロールバックし、保存した画像は下の
        // catch で消す)。ここで取る共有ロックはコミットまで持つため、この後に締める処理はこの登録の終わりを待つ
        stage = 'check_period';
        const lockedMonth = await firstLockedMonth(r, staffId, receiptedAts);
        if (lockedMonth) throw new LockedPeriodFound(lockedMonth);
        const customerNameText = customer ? null : normalizeText(input.customerNameText) || null;
        stage = 'create_upload';
        await r.receipts.createUpload({
          id: uploadId,
          staffId,
          customerId: customer?.id ?? null,
          customerNameText,
          handoffText: handoffText || null,
          createdBy: actor.staffId,
        });
        const registered: typeof stored = [];
        const duplicates: typeof stored = [];
        // 既存と重複した内容(束の最初の1枚が弾かれたキー)。同じ内容の残りの画像も登録しない
        const duplicateKeys = new Set<string>();
        for (const c of stored) {
          registeringImage = c;
          if (c.key !== null && duplicateKeys.has(c.key)) {
            duplicates.push(c);
            duplicateImageIndexes.push(c.index);
            continue;
          }
          stage = 'write_file_record';
          await r.storedFiles.insert({
            id: c.fileId,
            storageKey: c.storageKey,
            contentType: c.image.contentType,
            byteSize: c.image.bytes.length,
            sha256: createHash('sha256').update(c.image.bytes).digest(),
            purpose: 'receipt_image',
            createdBy: actor.staffId,
          });
          stage = 'write_receipt';
          const inserted = await r.receipts.insertIfNew({
            id: c.receiptId,
            uploadId,
            fileId: c.fileId,
            staffId,
            customerId: customer?.id ?? null,
            customerNameText,
            receiptedAt: c.receiptedAt,
            amountYen: parseAmountYen(c.img.amount),
            storeName: normalizeText(c.img.storeName) || null,
            companyPaid: c.img.companyPaid === true,
            dedupeHash: c.dedupeHash,
            dedupePrimary: c.dedupePrimary,
          });
          if (!inserted) {
            stage = 'remove_duplicate_file_record';
            await r.storedFiles.delete(c.fileId);
            if (c.key !== null) duplicateKeys.add(c.key);
            duplicates.push(c);
            duplicateImageIndexes.push(c.index);
            continue;
          }
          pendingReceiptIds.push(c.receiptId);
          stage = 'enqueue_mirror';
          await r.outbox.enqueue({
            topic: 'mirror.receipt',
            aggregateType: 'receipt',
            aggregateId: c.receiptId,
            dedupeKey: outboxDedupeKey('mirror.receipt', c.receiptId, 0),
          });
          registered.push(c);
        }
        registeringImage = null;
        stage = 'commit';
        return {
          staffName: staff.displayName,
          customerName: customer?.displayName ?? customerNameText,
          registered,
          duplicates,
          timeZone: tenant.timezone,
        };
      },
      { actorId: actor.staffId },
    );
  } catch (error) {
    const cleanup = await deleteImages(stored, 'transaction_failed');
    const details = {
      stage,
      ...(registeringImage ? imageLogIds(registeringImage) : { imageIndex: null }),
      storedImageCount: stored.length,
      databaseStatus: 'rolled_back',
      rolledBackReceiptIds: pendingReceiptIds,
      rolledBackCount: pendingReceiptIds.length,
      duplicateCount: duplicateImageIndexes.length,
      duplicateImageIndexes,
      cleanup,
    };
    if (error instanceof LockedPeriodFound) await refuseLockedPeriod(error.yearMonth, details);
    await logFailure(error, stage, details);
    throw error;
  }
  const cleanup = await deleteImages(outcome.duplicates, 'duplicate');

  // 通知の日付は登録した領収書日時(テナントのタイムゾーン)。今日から見て未来・1か月より前なら印を付ける
  const now = currentTime(deps);
  const today = zonedBusinessDate(now, outcome.timeZone);
  const zonedMinutes = (at: Date) =>
    formatZonedDateTime(at, outcome.timeZone).slice(0, 16).replaceAll('-', '/');
  const registeredImages = outcome.registered.map((c) => ({
    amount: normalizeText(c.img.amount == null ? '' : String(c.img.amount)),
    storeName: normalizeText(c.img.storeName),
    companyPaid: c.img.companyPaid === true,
    receiptTimestamp: zonedMinutes(c.receiptedAt),
    dateIssue: classifyReceiptBusinessDate(zonedBusinessDate(c.receiptedAt, outcome.timeZone), today),
  }));
  const outOfRangeDateCount = registeredImages.filter((img) => img.dateIssue !== null).length;
  let message = `領収書を${registeredImages.length}件アップロードしました`;
  if (outcome.duplicates.length > 0) message += `（重複${outcome.duplicates.length}件は登録しませんでした）`;
  if (registeredImages.length > 0) {
    await notifyWithLog(
      deps,
      tenantId,
      'receipt',
      buildReceiptNotificationText({
        staffName: outcome.staffName,
        customerName: outcome.customerName,
        sentAt: zonedMinutes(now),
        registeredImages,
        handoffText,
      }),
      actor.staffId,
      {
        ...actor.meta,
        targetStaffId: staffId === actor.staffId ? null : staffId,
        details: { uploadBatchId: uploadId },
      },
    );
  }
  if (outOfRangeDateCount > 0) {
    await deps.appLog.write({
      tenantId,
      level: 'WARN',
      action: 'receipt.upload_date_out_of_range',
      actorStaffId: actor.staffId,
      targetStaffId: staffId === actor.staffId ? null : staffId,
      details: {
        uploadBatchId: uploadId,
        futureCount: registeredImages.filter((img) => img.dateIssue === 'future').length,
        tooOldCount: registeredImages.filter((img) => img.dateIssue === 'too_old').length,
      },
      ...actor.meta,
    });
  }
  await log('INFO', 'receipt.uploaded', {
    standalone: !input.customerId,
    uploadedCount: registeredImages.length,
    companyPaidCount: registeredImages.filter((img) => img.companyPaid).length,
    duplicateCount: outcome.duplicates.length,
    storedImageCount: stored.length,
    databaseStatus: 'committed',
    registeredImages: outcome.registered.map(imageLogIds),
    duplicateImageIndexes: outcome.duplicates.map((c) => c.index),
    cleanup,
  });
  return {
    message,
    uploadedCount: registeredImages.length,
    duplicateCount: outcome.duplicates.length,
    duplicates: outcome.duplicates.map((c) => ({
      index: c.index,
      timestamp: c.timestamp,
      amount: normalizeAmount(c.img.amount),
      storeName: normalizeText(c.img.storeName),
    })),
    uploadBatchId: registeredImages.length > 0 ? uploadId : null,
  };
}
