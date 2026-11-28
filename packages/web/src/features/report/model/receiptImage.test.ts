import { describe, expect, it } from 'vitest';
import {
  computeResizedSize,
  correctOcrReceiptDate,
  fromDatetimeLocal,
  manualReceiptDateNotice,
  nowDatetimeLocal,
  toDatetimeLocal,
} from './receiptImage';

describe('computeResizedSize(GAS版 resizeAndAddImage: 長い辺を1200pxまで)', () => {
  it('横長は幅で縮める', () => {
    expect(computeResizedSize(4000, 3000)).toEqual({ width: 1200, height: 900 });
  });
  it('縦長は高さで縮める', () => {
    expect(computeResizedSize(3000, 4000)).toEqual({ width: 900, height: 1200 });
  });
  it('正方形は高さで判定する', () => {
    expect(computeResizedSize(2400, 2400)).toEqual({ width: 1200, height: 1200 });
  });
  it('1200px以下はそのまま', () => {
    expect(computeResizedSize(300, 600)).toEqual({ width: 300, height: 600 });
    expect(computeResizedSize(1200, 800)).toEqual({ width: 1200, height: 800 });
  });
  it('割り切れないときは小数のまま(canvas に入れると切り捨て)', () => {
    const { width, height } = computeResizedSize(1000, 3000);
    expect(height).toBe(1200);
    expect(width).toBeCloseTo(400);
    expect(computeResizedSize(1300, 1000).height).toBeCloseTo(923.0769, 3);
  });
});

describe('datetime-local との変換', () => {
  it('OCRの yyyy/MM/dd HH:mm → yyyy-MM-ddTHH:mm', () => {
    expect(toDatetimeLocal('2026/09/25 11:02')).toBe('2026-09-25T11:02');
    expect(toDatetimeLocal(' 2026/09/25 9:5 ')).toBe('2026-09-25T09:05');
    expect(toDatetimeLocal('2026/09/25')).toBe('2026-09-25T00:00');
  });
  it('月・日が1桁、区切りの - も読む', () => {
    expect(toDatetimeLocal('2026/1/5 9:05')).toBe('2026-01-05T09:05');
    expect(toDatetimeLocal('2026-09-25 11:02')).toBe('2026-09-25T11:02');
  });
  it('読めない値は空文字', () => {
    expect(toDatetimeLocal('2026年9月25日')).toBe('');
    expect(toDatetimeLocal('')).toBe('');
    expect(toDatetimeLocal(null)).toBe('');
  });
  it('yyyy-MM-ddTHH:mm → yyyy/MM/dd HH:mm', () => {
    expect(fromDatetimeLocal('2026-09-25T11:02')).toBe('2026/09/25 11:02');
    expect(fromDatetimeLocal('')).toBe('');
  });
  it('今の日時(分まで)', () => {
    expect(nowDatetimeLocal(Date.parse('2026-09-05T07:03:59+09:00'))).toBe('2026-09-05T07:03');
    // 端末の時刻帯に関係なく日本時間
    expect(nowDatetimeLocal(Date.parse('2026-09-04T22:10:00Z'))).toBe('2026-09-05T07:10');
  });
});

describe('correctOcrReceiptDate(GAS版 Ver. 1.1.52: OCRの日付が未来・1か月より前なら直す)', () => {
  const today = '2026-11-24';
  it('範囲内はそのまま', () => {
    expect(correctOcrReceiptDate('2026-11-20T12:30', today)).toEqual({
      value: '2026-11-20T12:30',
      notice: null,
    });
    expect(correctOcrReceiptDate('2026-10-24T08:00', today).notice).toBeNull();
  });
  it('年の読み違いは年だけを今年に直して知らせる', () => {
    const result = correctOcrReceiptDate('2015-11-20T12:30', today);
    expect(result.value).toBe('2026-11-20T12:30');
    expect(result.notice).toContain('2015/11/20（1か月より前の日付）');
    expect(result.notice).toContain('年を2026年に直しました');
  });
  it('1月に前年12月のレシートを読んだら去年に直す', () => {
    expect(correctOcrReceiptDate('2015-12-28T08:00', '2027-01-10').value).toBe('2026-12-28T08:00');
  });
  it('年を直しても範囲外なら今日の日付(時刻はそのまま)', () => {
    const old = correctOcrReceiptDate('2015-05-10T08:00', today);
    expect(old.value).toBe('2026-11-24T08:00');
    expect(old.notice).toContain('今日の日付にしました');
    const future = correctOcrReceiptDate('2026-12-30T09:15', today);
    expect(future.value).toBe('2026-11-24T09:15');
    expect(future.notice).toContain('未来の日付');
  });
  it('2月29日が無い年には直さない', () => {
    expect(correctOcrReceiptDate('2024-02-29T10:00', '2026-03-05').value).toBe('2026-03-05T10:00');
  });
});

describe('manualReceiptDateNotice(手で直した日付は直さず知らせる)', () => {
  it('範囲外なら知らせ、範囲内なら null', () => {
    expect(manualReceiptDateNotice('2026-12-01T10:00', '2026-11-24')).toContain('未来の日付');
    expect(manualReceiptDateNotice('2026-09-01T10:00', '2026-11-24')).toContain('1か月より前の日付');
    expect(manualReceiptDateNotice('2026-11-01T10:00', '2026-11-24')).toBeNull();
    expect(manualReceiptDateNotice('', '2026-11-24')).toBeNull();
  });
});
