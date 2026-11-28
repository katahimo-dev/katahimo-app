import {
  classifyReceiptBusinessDate,
  RECEIPT_DATE_ISSUE_LABELS,
  type ReceiptDateIssue,
} from '@katahimo/shared';
import { jstDateString, jstHHmm } from '../../../lib/date';

/**
 * 領収書の写真まわりの小さな計算(GAS版 resizeAndAddImage / toDatetimeLocalFormat /
 * fromDatetimeLocalFormat / getNowDatetimeLocal)。
 */

export const MAX_RECEIPT_IMAGES = 6;
export const RECEIPT_IMAGE_MAX_SIZE = 1200;
export const RECEIPT_IMAGE_JPEG_QUALITY = 0.7;

/**
 * 長い辺が 1200px を越えるときだけ、縦横比を保って縮める(GAS版と同じく、横長なら幅、縦長・正方形なら高さで判定)。
 * 小数のまま返す(canvas の幅・高さに入れると整数に切り捨てられる。GAS版と同じ)。
 */
export function computeResizedSize(
  width: number,
  height: number,
  max = RECEIPT_IMAGE_MAX_SIZE,
): { width: number; height: number } {
  let w = width;
  let h = height;
  if (w > h) {
    if (w > max) {
      h *= max / w;
      w = max;
    }
  } else if (h > max) {
    w *= max / h;
    h = max;
  }
  return { width: w, height: h };
}

/**
 * OCRの 'yyyy/MM/dd HH:mm'(時刻なしも可)→ datetime-local の 'yyyy-MM-ddTHH:mm'。月・日・時・分が1桁
 * ('2026/1/5 9:05')や区切りの '-' も読む。読めなければ空文字。
 */
export function toDatetimeLocal(value: string | null | undefined): string {
  if (!value) return '';
  const m = value.trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{1,2}))?$/);
  if (!m) return '';
  const pad = (v: string | undefined) => (v || '0').padStart(2, '0');
  return `${m[1]}-${pad(m[2])}-${pad(m[3])}T${pad(m[4])}:${pad(m[5])}`;
}

/** datetime-local の値の日付部分 'yyyy-MM-dd'(読めなければ空文字) */
function businessDateOf(localValue: string): string {
  return /^(\d{4}-\d{2}-\d{2})T/.exec(localValue)?.[1] ?? '';
}

/** レシートの日付(datetime-local の値)が受け付ける範囲(1か月前の同じ日〜今日)の外なら理由 */
export function receiptDateIssueOf(localValue: string, today: string): ReceiptDateIssue | null {
  return classifyReceiptBusinessDate(businessDateOf(localValue), today);
}

/** 手で直した日付が範囲外のときの知らせ(手で入れた日付は直さない) */
export function manualReceiptDateNotice(localValue: string, today: string): string | null {
  const issue = receiptDateIssueOf(localValue, today);
  return issue ? `⚠ ${RECEIPT_DATE_ISSUE_LABELS[issue]}です。レシートと合っているか確かめてください` : null;
}

/**
 * OCR が読んだ日付(datetime-local の値)を確かめる(GAS版 Ver. 1.1.52 correctOcrReceiptDate_)。範囲外なら、年だけを
 * 今年(1月に前年12月のレシートを読む場合に備え、範囲に入らなければ去年)に直して範囲に入るならそれを、入らなければ
 * 今日の日付(時刻はそのまま)を使う。notice は直したときの知らせ(直していなければ null)。
 * @param today 今日の業務日付 'yyyy-MM-dd'(日本時間)
 */
export function correctOcrReceiptDate(
  localValue: string,
  today: string,
): { value: string; notice: string | null } {
  const issue = receiptDateIssueOf(localValue, today);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(localValue);
  if (!issue || !m) return { value: localValue, notice: null };
  const [, year, month, day, hour, minute] = m;
  const original = `${year}/${month}/${day}`;
  const label = RECEIPT_DATE_ISSUE_LABELS[issue];
  const thisYear = Number(today.slice(0, 4));
  for (const y of [thisYear, thisYear - 1]) {
    if (String(y) === year) continue;
    // 2月29日が無い年には直さない
    const check = new Date(Date.UTC(y, Number(month) - 1, Number(day)));
    if (check.getUTCMonth() !== Number(month) - 1) continue;
    const candidate = `${y}-${month}-${day}T${hour}:${minute}`;
    if (!receiptDateIssueOf(candidate, today)) {
      return {
        value: candidate,
        notice: `⚠ レシートの日付が ${original}（${label}）と読み取られたため、年を${y}年に直しました。レシートと合っているか確かめてください`,
      };
    }
  }
  return {
    value: `${today}T${hour}:${minute}`,
    notice: `⚠ レシートの日付が ${original}（${label}）と読み取られたため、今日の日付にしました。レシートと違っていたら直してください`,
  };
}

/** datetime-local の 'yyyy-MM-ddTHH:mm' → サーバーに送る 'yyyy/MM/dd HH:mm' */
export function fromDatetimeLocal(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/-/g, '/').replace('T', ' ');
}

/** 今の日時(分まで。日本時間)の datetime-local 値 */
export function nowDatetimeLocal(now: Date | number = Date.now()): string {
  return `${jstDateString(now)}T${jstHHmm(now)}`;
}

/**
 * ブラウザで写真を読み込み、縮めて JPEG(品質0.7)の data URL にする(GAS版 resizeAndAddImage)。
 * 元の写真は data URL にしない(数MBの写真を base64 の文字列にすると、その分メモリを使うため)。
 * createImageBitmap / OffscreenCanvas が使えるブラウザではそれを使い、使えなければ <img> と <canvas> で行う。
 */
export async function resizeImageFile(file: Blob): Promise<string> {
  const jpeg =
    typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function'
      ? await resizeWithBitmap(file)
      : await resizeWithImageElement(file);
  return blobToDataUrl(jpeg);
}

async function resizeWithBitmap(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = computeResizedSize(bitmap.width, bitmap.height);
    // canvas の幅・高さは整数に切り捨てられる(GAS版と同じ)。描くときは小数のまま
    const canvas = new OffscreenCanvas(Math.trunc(width), Math.trunc(height));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, width, height);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: RECEIPT_IMAGE_JPEG_QUALITY });
  } finally {
    bitmap.close();
  }
}

async function resizeWithImageElement(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const { width, height } = computeResizedSize(img.width, img.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('写真を縮められませんでした'))),
        'image/jpeg',
        RECEIPT_IMAGE_JPEG_QUALITY,
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像を読み込めませんでした'));
    img.src = src;
  });
}
