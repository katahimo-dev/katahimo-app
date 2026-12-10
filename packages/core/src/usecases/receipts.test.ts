import { beforeEach, describe, expect, it } from 'vitest';
import type { UploadReceiptsInput } from './receipts';
import { parseAmountYen, uploadReceipts } from './receipts';
import type { Actor } from './requestMeta';
import type { TestContext } from './testContext';
import { createTestContext } from './testContext';

/** JPEGの先頭バイト(FF D8 FF E0 …)だけの最小のデータ。 */
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
/** 宣言は JPEG だが中身は PNG(拡張子と種類は中身から決める)。 */
const PNG_AS_JPEG = `data:image/jpeg;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString('base64')}`;

describe('uploadReceipts', () => {
  let ctx: TestContext;
  let staff: Actor;
  let other: Actor;
  let customerId: string;

  const input = (overrides: Partial<UploadReceiptsInput> = {}): UploadReceiptsInput => ({
    customerId,
    images: [
      { data: JPEG, amount: '1,200', storeName: 'コンビニ' },
      { data: JPEG, amount: '300', storeName: '駐車場' },
    ],
    fallbackTimestamp: '2026/09/25 10:00:00',
    handoffText: '申し送り',
    ...overrides,
  });

  beforeEach(async () => {
    ctx = createTestContext();
    staff = {
      ...(await ctx.addStaff('山田 太郎', 'taro@example.com')).actor,
      meta: { requestId: 'receipt-request' },
    };
    other = (await ctx.addStaff('鈴木 次郎', 'jiro@example.com')).actor;
    customerId = await ctx.addCustomer('佐藤 花子');
  });

  it('画像を保存し、1トランザクションで記録とミラーを積み、通知する', async () => {
    const result = await uploadReceipts(ctx.deps, staff, input());
    expect(result).toMatchObject({ uploadedCount: 2, duplicateCount: 0 });
    expect(ctx.data().receipts.map((r) => r.amountYen)).toEqual([1200, 300]);
    expect(ctx.data().files).toHaveLength(2);
    expect(ctx.storage.files.size).toBe(2);
    expect(ctx.data().outbox.map((m) => m.topic)).toEqual(['mirror.receipt', 'mirror.receipt']);
    expect(ctx.notifier.notifications).toHaveLength(1);
    expect(ctx.appLog.byAction('receipt.upload_received')).toMatchObject([
      {
        requestId: 'receipt-request',
        actorStaffId: staff.staffId,
        targetStaffId: null,
        details: { uploadBatchId: result.uploadBatchId, imageCount: 2, customerId },
      },
    ]);
    expect(ctx.appLog.byAction('receipt.uploaded')).toMatchObject([
      {
        requestId: 'receipt-request',
        details: {
          uploadBatchId: result.uploadBatchId,
          imageCount: 2,
          storedImageCount: 2,
          uploadedCount: 2,
          duplicateCount: 0,
          databaseStatus: 'committed',
          registeredImages: ctx.data().receipts.map((r, imageIndex) => ({
            imageIndex,
            receiptId: r.id,
            fileId: r.fileId,
          })),
          duplicateImageIndexes: [],
          cleanup: { attemptedCount: 0, deletedCount: 0, failedImages: [] },
        },
      },
    ]);
    const details = JSON.stringify(ctx.appLog.entries.map((entry) => entry.details));
    for (const privateText of [JPEG, 'コンビニ', '駐車場', '申し送り', '佐藤 花子']) {
      expect(details).not.toContain(privateText);
    }
  });

  it('同じ内容の再登録は重複として登録せず、保存した画像も消す', async () => {
    await uploadReceipts(ctx.deps, staff, input());
    const again = await uploadReceipts(ctx.deps, staff, input());
    expect(again).toMatchObject({ uploadedCount: 0, duplicateCount: 2, uploadBatchId: null });
    expect(ctx.data().receipts).toHaveLength(2);
    expect(ctx.data().files).toHaveLength(2);
    expect(ctx.storage.files.size).toBe(2);
    expect(ctx.notifier.notifications).toHaveLength(1);
    expect(ctx.appLog.byAction('receipt.uploaded').at(-1)?.details).toMatchObject({
      imageCount: 2,
      uploadedCount: 0,
      duplicateCount: 2,
      registeredImages: [],
      duplicateImageIndexes: [0, 1],
      cleanup: { attemptedCount: 2, deletedCount: 2, failedImages: [] },
    });
  });

  it('重複画像の削除に失敗しても、確定済みの領収書は成功とし、残った画像IDだけを記録する', async () => {
    await uploadReceipts(ctx.deps, staff, input());
    ctx.storage.delete = async () => {
      throw Object.assign(new Error('保存先の内部情報'), { code: 'EACCES' });
    };
    const result = await uploadReceipts(
      ctx.deps,
      staff,
      input({
        images: [
          { data: JPEG, amount: '1,200', storeName: 'コンビニ' },
          { data: JPEG, amount: '500', storeName: '別のお店' },
        ],
      }),
    );
    expect(result).toMatchObject({ uploadedCount: 1, duplicateCount: 1 });
    expect(ctx.data().receipts).toHaveLength(3);
    expect(ctx.data().files).toHaveLength(3);
    expect(ctx.storage.files.size).toBe(4);
    expect(ctx.appLog.byAction('receipt.upload_failed')).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_cleanup_failed')).toMatchObject([
      {
        level: 'ERROR',
        requestId: 'receipt-request',
        details: {
          uploadBatchId: result.uploadBatchId,
          reason: 'duplicate',
          databaseStatus: 'committed',
          cleanup: {
            attemptedCount: 1,
            deletedCount: 0,
            failedImages: [{ imageIndex: 0, fileId: expect.any(String), errorCode: 'EACCES' }],
          },
        },
      },
    ]);
    expect(ctx.appLog.byAction('receipt.uploaded').at(-1)?.details).toMatchObject({
      uploadedCount: 1,
      duplicateCount: 1,
      registeredImages: [{ imageIndex: 1, receiptId: ctx.data().receipts.at(-1)?.id }],
    });
    expect(JSON.stringify(ctx.appLog.byAction('receipt.upload_cleanup_failed'))).not.toContain(
      '保存先の内部情報',
    );
  });

  it('通知の失敗は同じ要求IDと束IDで記録し、領収書の登録を失敗扱いにしない', async () => {
    ctx.notifier.notify = async () => {
      throw new Error('通知先の内部情報');
    };
    const result = await uploadReceipts(ctx.deps, staff, input());
    expect(result.uploadedCount).toBe(2);
    expect(ctx.appLog.byAction('notification.gchat.failed')).toMatchObject([
      {
        requestId: 'receipt-request',
        details: { channel: 'receipt', uploadBatchId: result.uploadBatchId, error: 'notifier_error' },
      },
    ]);
    expect(ctx.appLog.byAction('receipt.upload_failed')).toHaveLength(0);
    expect(ctx.data().receipts).toHaveLength(2);
  });

  it('同じ操作の中の同じ内容(往復の運賃等)は全て登録する', async () => {
    const same = { data: JPEG, amount: '500', storeName: '電車' };
    expect((await uploadReceipts(ctx.deps, staff, input({ images: [same, same] }))).uploadedCount).toBe(2);
  });

  it('同じ内容2枚の束を送り直しても増えない(束の全ての画像を重複にする。3回送っても2件のまま)', async () => {
    const same = { data: JPEG, amount: '500', storeName: '往復バス' };
    const batch = input({ images: [same, same] });
    expect(await uploadReceipts(ctx.deps, staff, batch)).toMatchObject({
      uploadedCount: 2,
      duplicateCount: 0,
    });
    expect(await uploadReceipts(ctx.deps, staff, batch)).toMatchObject({
      uploadedCount: 0,
      duplicateCount: 2,
    });
    expect(await uploadReceipts(ctx.deps, staff, batch)).toMatchObject({
      uploadedCount: 0,
      duplicateCount: 2,
    });
    expect(ctx.data().receipts).toHaveLength(2);
    expect(ctx.data().files).toHaveLength(2);
    expect(ctx.storage.files.size).toBe(2);
  });

  it('領収書日時は1桁の月日・日付だけも読み、読めなければフォールバックの日時で記録する(登録時刻ではない)', async () => {
    await uploadReceipts(
      ctx.deps,
      staff,
      input({
        images: [
          { data: JPEG, amount: '100', storeName: 'a', receiptDate: '2026/9/5 9:05' },
          { data: JPEG, amount: '200', storeName: 'b', receiptDate: '2026/09/06' },
          { data: JPEG, amount: '300', storeName: 'c', receiptDate: '不明' },
        ],
        fallbackTimestamp: '2026/09/20 13:00:00',
      }),
    );
    expect(ctx.data().receipts.map((r) => r.receiptedAt.toISOString())).toEqual([
      '2026-09-05T00:05:00.000Z',
      '2026-09-05T15:00:00.000Z',
      '2026-09-20T04:00:00.000Z',
    ]);
  });

  it('通知の日付は領収書ごとの日時。未来・1か月より前の日付には印を付け、WARN を残す(登録は断らない)', async () => {
    // 今日は 2026-09-25(JST)。1か月前の同じ日は 2026-08-25
    const result = await uploadReceipts(
      ctx.deps,
      staff,
      input({
        images: [
          { data: JPEG, amount: '100', storeName: '年違い', receiptDate: '2015/09/20 12:30' },
          { data: JPEG, amount: '200', storeName: '範囲内', receiptDate: '2026/08/25 08:00' },
          { data: JPEG, amount: '300', storeName: '未来', receiptDate: '2026/09/26 09:00' },
        ],
      }),
    );
    expect(result.uploadedCount).toBe(3);
    const text = ctx.notifier.notifications[0]?.text ?? '';
    expect(text).toContain('送信日時: 2026/09/25 12:00');
    expect(text).toContain('⚠ 1か月より前か未来の日付の領収書が2件あります');
    expect(text).toContain('日付: 2015/09/20 12:30 ⚠1か月より前の日付 / 名称: 年違い / 金額: 100円');
    expect(text).toContain('日付: 2026/08/25 08:00 / 名称: 範囲内 / 金額: 200円');
    expect(text).toContain('日付: 2026/09/26 09:00 ⚠未来の日付 / 名称: 未来 / 金額: 300円');
    expect(ctx.appLog.byAction('receipt.upload_date_out_of_range')).toMatchObject([
      { level: 'WARN', details: { futureCount: 1, tooOldCount: 1 } },
    ]);
  });

  it('日付がどれも範囲内なら注意書きも WARN も出さない', async () => {
    await uploadReceipts(ctx.deps, staff, input());
    expect(ctx.notifier.notifications[0]?.text).not.toContain('⚠');
    expect(ctx.appLog.byAction('receipt.upload_date_out_of_range')).toHaveLength(0);
  });

  it('一般スタッフが他人の名義を指定しても本人の名義になる', async () => {
    await uploadReceipts(ctx.deps, staff, input({ requestedStaffId: other.staffId }));
    expect(ctx.data().receipts.every((r) => r.staffId === staff.staffId)).toBe(true);
  });

  it('拡張子・種類は宣言ではなく中身から決める', async () => {
    await uploadReceipts(
      ctx.deps,
      staff,
      input({ images: [{ data: PNG_AS_JPEG, amount: '1', storeName: 'a' }] }),
    );
    const [key] = [...ctx.storage.files.keys()];
    expect(key).toMatch(/\.png$/);
    expect(ctx.data().files[0]?.contentType).toBe('image/png');
  });

  it('トランザクションが失敗したら保存した画像を消す(孤立したファイルを残さない)', async () => {
    await expect(
      uploadReceipts(ctx.deps, staff, input({ customerId: '00000000-0000-7000-8000-00000000ffff' })),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.data().uploads).toHaveLength(0);
  });

  it('登録途中の失敗は全件ロールバックし、失敗した画像番号と巻き戻した件数・削除結果を記録する', async () => {
    const run = ctx.uow.run.bind(ctx.uow);
    const failure = Object.assign(new Error('DB の内部情報'), { code: '08006' });
    ctx.uow.run = (tenantId, work) =>
      run(tenantId, async (r) => {
        const enqueue = r.outbox.enqueue.bind(r.outbox);
        let count = 0;
        r.outbox.enqueue = async (message) => {
          if (++count === 2) throw failure;
          return enqueue(message);
        };
        return work(r);
      });
    await expect(uploadReceipts(ctx.deps, staff, input())).rejects.toBe(failure);
    expect(ctx.data().receipts).toHaveLength(0);
    expect(ctx.data().uploads).toHaveLength(0);
    expect(ctx.data().files).toHaveLength(0);
    expect(ctx.data().outbox).toHaveLength(0);
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.appLog.byAction('receipt.uploaded')).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_failed')).toMatchObject([
      {
        level: 'ERROR',
        requestId: 'receipt-request',
        details: {
          stage: 'enqueue_mirror',
          imageIndex: 1,
          fileId: expect.any(String),
          receiptId: expect.any(String),
          imageCount: 2,
          uploadedCount: 0,
          storedImageCount: 2,
          databaseStatus: 'rolled_back',
          rolledBackCount: 2,
          rolledBackReceiptIds: [expect.any(String), expect.any(String)],
          duplicateCount: 0,
          duplicateImageIndexes: [],
          cleanup: { attemptedCount: 2, deletedCount: 2, failedImages: [] },
          errorClass: 'Error',
          errorCode: '08006',
        },
      },
    ]);
    expect(JSON.stringify(ctx.appLog.byAction('receipt.upload_failed'))).not.toContain('DB の内部情報');
  });

  it('画像保存の一部が失敗しても、遅れて完了した保存と失敗応答前に保存された画像を全て消す', async () => {
    const put = ctx.storage.put.bind(ctx.storage);
    const failure = Object.assign(new Error('保存先の内部情報(ログの本文には入れない)'), {
      code: 'ECONNRESET',
    });
    let attempts = 0;
    ctx.storage.put = async (key, contentType, body) => {
      const index = attempts++;
      if (index === 0) {
        await put(key, contentType, body);
        throw failure;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return put(key, contentType, body);
    };
    await expect(uploadReceipts(ctx.deps, staff, input())).rejects.toBe(failure);
    expect(attempts).toBe(2);
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.data().receipts).toHaveLength(0);
    expect(ctx.data().uploads).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.uploaded')).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_failed')).toMatchObject([
      {
        requestId: 'receipt-request',
        details: {
          stage: 'store_images',
          imageIndex: 0,
          uploadedCount: 0,
          storedImageCount: 1,
          databaseStatus: 'not_started',
          failedImages: [{ imageIndex: 0, fileId: expect.any(String), errorCode: 'ECONNRESET' }],
          cleanup: { attemptedCount: 2, deletedCount: 2, failedImages: [] },
          errorClass: 'Error',
          errorCode: 'ECONNRESET',
        },
      },
    ]);
    expect(JSON.stringify(ctx.appLog.byAction('receipt.upload_failed'))).not.toContain(failure.message);
  });

  it('領収書日時の月の出勤簿が締め済みなら1枚も登録せず 400 locked + WARN(画像を保存する前に断る)', async () => {
    ctx.data().lockedPeriods.push({ staffId: staff.staffId, yearMonth: '2026-09' });
    // 画像の保存まで進めば失敗する: 断る登録では画像を書かない
    ctx.storage.failPut = true;
    // 1枚だけ締めた月(フォールバックの 9/25)、もう1枚は締めていない 10月の日付: 束ごと断る
    const images = [
      { data: JPEG, amount: '1,200', storeName: 'コンビニ' },
      { data: JPEG, amount: '300', storeName: '駐車場', receiptDate: '2026/10/01 09:00' },
    ];
    await expect(uploadReceipts(ctx.deps, staff, input({ images }))).rejects.toMatchObject({
      code: 'locked',
      reason: 'period_locked',
      message:
        '2026年9月の出勤簿は締め済みのため、この月の日付の領収書は登録できません。領収書の日付を確かめるか、管理者に連絡してください。',
    });
    ctx.storage.failPut = false;
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.data().uploads).toHaveLength(0);
    expect(ctx.data().receipts).toHaveLength(0);
    expect(ctx.data().files).toHaveLength(0);
    expect(ctx.data().outbox).toHaveLength(0);
    expect(ctx.notifier.notifications).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.uploaded')).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_refused')).toMatchObject([
      {
        level: 'WARN',
        actorStaffId: staff.staffId,
        targetStaffId: null,
        details: { customerId, imageCount: 2, yearMonth: '2026-09', reason: 'period_locked' },
      },
    ]);
    // 締めていない月の日付だけなら登録できる。別のスタッフの締めは関係ない
    const october = [{ data: JPEG, amount: '300', storeName: '駐車場', receiptDate: '2026/10/01 09:00' }];
    expect((await uploadReceipts(ctx.deps, staff, input({ images: october }))).uploadedCount).toBe(1);
    expect((await uploadReceipts(ctx.deps, other, input())).uploadedCount).toBe(2);
  });

  it('管理者が他のスタッフの名義で締めた月に登録しようとしても断る(締めは担当スタッフの月で見る)', async () => {
    const admin = (await ctx.addStaff('管理 花子', 'hanako@example.com', 'admin')).actor;
    ctx.data().lockedPeriods.push({ staffId: staff.staffId, yearMonth: '2026-09' });
    // 管理者には「管理者に連絡」ではなく、日付の確認と運用担当者への締めの解除の依頼を案内する
    await expect(
      uploadReceipts(ctx.deps, admin, input({ requestedStaffId: staff.staffId })),
    ).rejects.toMatchObject({
      code: 'locked',
      reason: 'period_locked',
      message: expect.stringMatching(
        /^2026年9月の出勤簿は締め済み.*運用担当者に締めの解除を依頼してください。$/,
      ),
    });
    expect(ctx.appLog.byAction('receipt.upload_refused')).toMatchObject([
      { actorStaffId: admin.staffId, targetStaffId: staff.staffId },
    ]);
    // 管理者本人の名義(締めていない)なら登録できる
    expect((await uploadReceipts(ctx.deps, admin, input())).uploadedCount).toBe(2);
    // コーディネーターにも「管理者に連絡してください」とは出さない
    const coordinator = (await ctx.addStaff('調整 一郎', 'ichiro@example.com', 'coordinator')).actor;
    const refused = uploadReceipts(ctx.deps, coordinator, input({ requestedStaffId: staff.staffId }));
    await expect(refused).rejects.toMatchObject({ code: 'locked', reason: 'period_locked' });
    await expect(refused).rejects.not.toMatchObject({ message: expect.stringContaining('管理者に連絡') });
  });

  it('画像を保存している間に締められたら、登録のトランザクションの中で断り、保存した画像を消す', async () => {
    const put = ctx.storage.put.bind(ctx.storage);
    ctx.storage.put = async (key, contentType, body) => {
      // 先の確かめ(画像の保存の前)の後に締められた
      if (!ctx.data().lockedPeriods.length) {
        ctx.data().lockedPeriods.push({ staffId: staff.staffId, yearMonth: '2026-09' });
      }
      return put(key, contentType, body);
    };
    await expect(uploadReceipts(ctx.deps, staff, input())).rejects.toMatchObject({
      code: 'locked',
      reason: 'period_locked',
      message: expect.stringContaining('2026年9月の出勤簿は締め済み'),
    });
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.data().uploads).toHaveLength(0);
    expect(ctx.data().receipts).toHaveLength(0);
    expect(ctx.data().files).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_refused')).toMatchObject([
      { level: 'WARN', details: { imageCount: 2, yearMonth: '2026-09', reason: 'period_locked' } },
    ]);
  });

  it('画像の形式が正しくなければ validation_failed', async () => {
    await expect(
      uploadReceipts(ctx.deps, staff, input({ images: [{ data: 'data:image/gif;base64,R0lGOD' }] })),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    expect(ctx.appLog.byAction('receipt.upload_failed')).toMatchObject([
      {
        level: 'WARN',
        requestId: 'receipt-request',
        details: {
          stage: 'validate_images',
          imageIndex: 0,
          storedImageCount: 0,
          databaseStatus: 'not_started',
          errorCode: 'validation_failed',
        },
      },
    ]);
    expect(ctx.storage.files.size).toBe(0);
  });
});

describe('parseAmountYen', () => {
  it('区切り・円記号を除いて整数にする', () => {
    expect(parseAmountYen('1,200円')).toBe(1200);
    expect(parseAmountYen('¥300')).toBe(300);
    expect(parseAmountYen('abc')).toBeNull();
    expect(parseAmountYen('')).toBeNull();
  });

  it('1,000万円を超える値は null(DB の integer に収め、500 にしない)', () => {
    expect(parseAmountYen('10,000,000')).toBe(10_000_000);
    expect(parseAmountYen('10000001')).toBeNull();
    expect(parseAmountYen(99999999999)).toBeNull();
    expect(parseAmountYen(-1)).toBeNull();
  });
});
