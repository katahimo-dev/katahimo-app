/**
 * レシートの日付として受け付ける範囲の判定(画面とサーバーで共用)。
 *
 * OCR が年などを読み違えて(2015年など)過去・未来の日付で領収書が登録されるのを防ぐため、範囲は
 * 「1か月前の同じ日 〜 今日」(業務日付 'YYYY-MM-DD'。領収書日時は JST の壁時計時刻)とする。範囲外でも登録は
 * 断らない(遅れて出す古い領収書もあるため)。画面は OCR の結果を直して知らせ、送る前に確かめる。サーバーは
 * Google Chat の通知で印を付ける。GAS版 Ver. 1.1.52 の classifyReceiptDate_ と同じ決め方。
 */

export type ReceiptDateIssue = 'future' | 'too_old';

export const RECEIPT_DATE_ISSUE_LABELS: Record<ReceiptDateIssue, string> = {
  future: '未来の日付',
  too_old: '1か月より前の日付',
};

const BUSINESS_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 'YYYY-MM-DD' の1か月前の同じ日。前の月にその日が無ければ月末にする(3/31 → 2/28、うるう年は 2/29)。
 * 読めない値は空文字。
 */
export function oneMonthBeforeBusinessDate(businessDate: string): string {
  const m = BUSINESS_DATE_PATTERN.exec(businessDate);
  if (!m) return '';
  let year = Number(m[1]);
  let month = Number(m[2]) - 1;
  if (month === 0) {
    month = 12;
    year -= 1;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad2(month)}-${pad2(Math.min(Number(m[3]), lastDay))}`;
}

/**
 * レシートの業務日付が範囲外なら理由を返す。範囲内・読めない値は null。
 * @param receiptDate レシートの業務日付 'YYYY-MM-DD'
 * @param today 今日の業務日付 'YYYY-MM-DD'
 */
export function classifyReceiptBusinessDate(receiptDate: string, today: string): ReceiptDateIssue | null {
  if (!BUSINESS_DATE_PATTERN.test(receiptDate) || !BUSINESS_DATE_PATTERN.test(today)) return null;
  if (receiptDate > today) return 'future';
  if (receiptDate < oneMonthBeforeBusinessDate(today)) return 'too_old';
  return null;
}
