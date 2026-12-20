import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { attendanceRowDataSchema } from './attendance';
import { freeText, idSchema, recordDateSchema, stripControlChars } from './common';
import { integrationCustomersRequestSchema } from './integrations';
import { receiptTimestampSchema, uploadReceiptsRequestSchema } from './receipts';
import { saveDailyReportRequestSchema } from './reports';

describe('自由記述の制御文字', () => {
  it('タブ・改行・復帰は残し、U+0000 などの C0 制御文字だけを取り除く', () => {
    expect(stripControlChars('a\u0000b\u0001c\u0008\u000b\u000c\u000e\u001fd')).toBe('abcd');
    expect(stripControlChars('1行目\r\n\t2行目')).toBe('1行目\r\n\t2行目');
  });

  it('freeText は null・省略をそのまま通す', () => {
    const schema = freeText(z.string().nullable().optional());
    expect(schema.parse(null)).toBeNull();
    expect(schema.parse(undefined)).toBeUndefined();
    expect(schema.parse('x\u0000y')).toBe('xy');
  });

  it('日報・出勤簿のセルの入力から取り除く', () => {
    const report = saveDailyReportRequestSchema.parse({
      customerId: '01890a5d-ac96-774b-bcce-b302099a8057',
      inputText: 'メモ\u0000です\n改行',
    });
    expect(report.inputText).toBe('メモです\n改行');
    expect(report.internalText).toBe('');
    expect(attendanceRowDataSchema.parse({ C: '09:00\u0000' }).C).toBe('09:00');
  });
});

describe('記録の日付(日報の訪問日・領収書の日時)', () => {
  it('実在する 2000〜2100年の日付だけを書き込める', () => {
    for (const ok of ['2000-01-01', '2100-12-31', '2028-02-29']) {
      expect(recordDateSchema.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['1999-12-31', '2101-01-01', '0001-01-01', '2026-02-30', '2026-13-01', '2026-00-10']) {
      expect(recordDateSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(receiptTimestampSchema.safeParse('2026/09/05 09:05').success).toBe(true);
    expect(receiptTimestampSchema.safeParse('1990/09/05 09:05').success).toBe(false);
    expect(receiptTimestampSchema.safeParse('2026/02/30 09:05').success).toBe(false);
    const upload = (extra: Record<string, unknown>) =>
      uploadReceiptsRequestSchema.safeParse({ images: [{ data: 'data:image/jpeg;base64,AAAA' }], ...extra });
    expect(upload({ reportDate: '2026-09-05' }).success).toBe(true);
    expect(upload({ reportDate: '2201-09-05' }).success).toBe(false);
  });

  it('領収書の金額は1,000万円まで・入力は20文字まで、店名は200文字・事務局へのひとことは2000文字まで', () => {
    const image = (extra: Record<string, unknown>) =>
      uploadReceiptsRequestSchema.safeParse({ images: [{ data: 'data:image/jpeg;base64,AAAA', ...extra }] });
    expect(image({ amount: '10,000,000円' }).success).toBe(true);
    expect(image({ amount: 10_000_001 }).success).toBe(false);
    expect(image({ amount: '99999999999' }).success).toBe(false);
    expect(image({ amount: '1'.repeat(21) }).success).toBe(false);
    // 読めない金額は断らない(金額なしで登録する。GAS版と同じ)
    expect(image({ amount: 'abc' }).success).toBe(true);
    expect(image({ storeName: 'あ'.repeat(200) }).success).toBe(true);
    expect(image({ storeName: 'あ'.repeat(201) }).success).toBe(false);
    const upload = (handoffText: string) =>
      uploadReceiptsRequestSchema.safeParse({
        images: [{ data: 'data:image/jpeg;base64,AAAA' }],
        handoffText,
      });
    expect(upload('あ'.repeat(2000)).success).toBe(true);
    expect(upload('あ'.repeat(2001)).success).toBe(false);
  });
});

describe('ID(UUID)', () => {
  const lower = '01890a5d-ac96-774b-bcce-b302099a8057';

  it('大文字の UUID は小文字にそろえる(同じ ID を別の文字列として扱わない。領収書の重複判定のキー等)', () => {
    expect(idSchema.parse(lower.toUpperCase())).toBe(lower);
    expect(idSchema.parse(lower)).toBe(lower);
    expect(idSchema.safeParse('not-a-uuid').success).toBe(false);
  });

  it('RFC 9562 の版・変種のビットを持たない 16進数の並びは ID として受け付けない(アプリが採番しない値)', () => {
    expect(idSchema.safeParse('6f1c2b3a-1d2e-4f5a-9b8c-7d6e5f4a3b2c').success).toBe(true);
    expect(idSchema.safeParse('01234567-89ab-cdef-0123-456789abcdef').success).toBe(false);
  });

  it('領収書の登録の staffId・customerId も小文字になる', () => {
    const parsed = uploadReceiptsRequestSchema.parse({
      staffId: lower.toUpperCase(),
      customerId: lower.toUpperCase(),
      images: [{ data: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }],
    });
    expect(parsed.staffId).toBe(lower);
    expect(parsed.customerId).toBe(lower);
  });
});

describe('キーを検証する record', () => {
  it('キーの誤りはキーのスキーマのメッセージで返す(zod の英語の既定のメッセージにしない)', () => {
    const parsed = integrationCustomersRequestSchema.safeParse({
      customers: [{ externalId: 'c1', familyName: '山田', attributes: { 'Bad Key': 'x' } }],
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => [issue.path.join('.'), issue.message])).toEqual([
      ['customers.0.attributes.Bad Key', '属性のキーは英小文字・数字・「_」にしてください'],
    ]);
  });
});
