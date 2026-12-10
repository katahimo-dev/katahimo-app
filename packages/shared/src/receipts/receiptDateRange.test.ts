import { describe, expect, it } from 'vitest';
import { classifyReceiptBusinessDate, oneMonthBeforeBusinessDate } from './receiptDateRange';

describe('oneMonthBeforeBusinessDate', () => {
  it('前の月の同じ日', () => {
    expect(oneMonthBeforeBusinessDate('2026-11-24')).toBe('2026-10-24');
  });
  it('1月なら前の年の12月', () => {
    expect(oneMonthBeforeBusinessDate('2026-01-15')).toBe('2025-12-15');
  });
  it('前の月にその日が無ければ月末', () => {
    expect(oneMonthBeforeBusinessDate('2026-03-31')).toBe('2026-02-28');
    expect(oneMonthBeforeBusinessDate('2028-03-31')).toBe('2028-02-29');
    expect(oneMonthBeforeBusinessDate('2026-05-31')).toBe('2026-04-30');
  });
  it('読めない値は空文字', () => {
    expect(oneMonthBeforeBusinessDate('2026/11/24')).toBe('');
  });
});

describe('classifyReceiptBusinessDate', () => {
  const today = '2026-11-24';
  it('1か月前の同じ日〜今日は範囲内', () => {
    expect(classifyReceiptBusinessDate('2026-10-24', today)).toBeNull();
    expect(classifyReceiptBusinessDate('2026-11-24', today)).toBeNull();
  });
  it('明日以降は未来', () => {
    expect(classifyReceiptBusinessDate('2026-11-25', today)).toBe('future');
  });
  it('1か月前の同じ日より前は古すぎる(年の読み違いを含む)', () => {
    expect(classifyReceiptBusinessDate('2026-10-23', today)).toBe('too_old');
    expect(classifyReceiptBusinessDate('2015-11-20', today)).toBe('too_old');
  });
  it('読めない値は判定しない', () => {
    expect(classifyReceiptBusinessDate('', today)).toBeNull();
    expect(classifyReceiptBusinessDate('2026/11/20', today)).toBeNull();
  });
});
