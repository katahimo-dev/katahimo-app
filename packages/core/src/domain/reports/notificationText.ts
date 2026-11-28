import { RECEIPT_DATE_ISSUE_LABELS, type ReceiptDateIssue } from '@katahimo/shared';
import { escapeChatText as e } from '../notifications/chatText';
import type { AccidentReportContent, DailyReportContent } from './types';

// 通知の本文の利用者の入力・DB の値は escapeChatText(e)を通す(Google Chat のメンション・リンクの書式として読ませない。
// GAS版の文と違うのは値に & < > を含むときだけ)。

/** ★☆表記。GAS版Main.js saveReportのstar()と同一。 */
function star(n: number | null): string {
  const v = Number(n) || 0;
  return '★'.repeat(v) + '☆'.repeat(5 - v);
}

/**
 * 日報保存時のGoogle Chat通知本文。GAS版Main.js saveReportの lwText 組み立てと完全に同一
 * (項目の並び順・見出し・空行も含む)。
 */
export function buildDailyReportNotificationText(params: {
  staffName: string;
  customerName: string;
  content: Pick<DailyReportContent, 'startTime' | 'endTime' | 'internalText'>;
  riskRating: number | null;
  esRating: number | null;
}): string {
  let ratingsInfo = '';
  if (params.riskRating || params.esRating) {
    ratingsInfo = '\n【評価指標】';
    if (params.riskRating) ratingsInfo += `\nPSI: ${star(params.riskRating)} (${params.riskRating})`;
    if (params.esRating) ratingsInfo += `\n満足度: ${star(params.esRating)} (${params.esRating})`;
  }
  const visitTime =
    params.content.startTime && params.content.endTime
      ? `${e(params.content.startTime)}〜${e(params.content.endTime)}`
      : e(params.content.startTime || '');

  return `【日報提出】
担当: ${e(params.staffName)}
顧客名: ${e(params.customerName)}
訪問時間: ${visitTime}${ratingsInfo}

${e(params.content.internalText)}`;
}

/**
 * 事故報告/ヒヤリハット保存時のGoogle Chat通知本文。GAS版Main.js saveAccidentReportの
 * lwText 組み立てと完全に同一。
 */
export function buildAccidentReportNotificationText(params: {
  staffName: string;
  customerName: string;
  reportType: string;
  content: AccidentReportContent;
}): string {
  const typeLabel = e(params.reportType || '事故報告');
  const c = params.content;
  return `【${typeLabel}】
担当: ${e(params.staffName)}
顧客名: ${e(params.customerName)}
対象: ${e(c.targetName)}
生年月日: ${e(c.targetDob)}
発生日時: ${e(c.occurrenceTime)}
発生場所: ${e(c.location)}
事故内容: ${e(c.accidentContent)}
発生状況: ${e(c.situation)}
発生時の対応: ${e(c.immediateResponse)}
保護者への対応: ${e(c.parentCorrespondence)}
診断名および処置状況: ${e(c.diagnosisTreatment)}
今後の対応: ${e(c.prevention)}`;
}

export interface ReceiptNotificationImage {
  /** 重複としてブロックされた画像はここに含めない(GAS版のduplicateIndices除外と同じ)。 */
  amount: string;
  storeName: string;
  /** 会社負担(お客様に請求しない)。経理が請求から外せるよう行の末尾に書く。 */
  companyPaid: boolean;
}

/** 領収書1枚の行(「名称: … / 金額: …円」、会社負担なら末尾に「 / 会社負担」)。 */
function receiptLine(img: ReceiptNotificationImage): string {
  const amountStr = img.amount ? `${e(img.amount)}円` : '未入力';
  const storeStr = img.storeName ? e(img.storeName) : '未入力';
  return `名称: ${storeStr} / 金額: ${amountStr}${img.companyPaid ? ' / 会社負担(お客様に請求しない)' : ''}`;
}

export interface RegisteredReceiptNotificationImage extends ReceiptNotificationImage {
  /** 登録した領収書日時 'yyyy/MM/dd HH:mm'(JST。receipts.receipted_at)。 */
  receiptTimestamp: string;
  /** 領収書日時が受け付ける範囲(1か月前の同じ日〜今日)の外なら理由(@katahimo/shared classifyReceiptBusinessDate)。 */
  dateIssue: ReceiptDateIssue | null;
}

/**
 * 領収書登録時のGoogle Chat通知本文。GAS版Main.js uploadReceiptsOnlyの lwMsg 組み立て(Ver. 1.1.52)と同じ
 * (重複除外後の画像だけを対象にする点も含む)。日付は送った日ではなく領収書ごとの日時を1行ずつ書き、未来・1か月より
 * 前の日付には印と件数の注意書きを付ける(OCR が年を読み違えたときに通知を見て気づけるように)。送った日時は
 * 「送信日時」の行に書く。会社負担の画像は行の末尾にそう書く(GAS版には無い区分)。
 */
export function buildReceiptNotificationText(params: {
  staffName: string;
  customerName: string | null;
  /** 送った日時 'yyyy/MM/dd HH:mm'(JST)。 */
  sentAt: string;
  /** 重複でブロックされたものを除いた、登録成功分の画像だけ。 */
  registeredImages: RegisteredReceiptNotificationImage[];
  handoffText: string;
}): string {
  const customerStr = params.customerName ? `顧客名: ${e(params.customerName)}\n` : '';

  let receiptDetails = '';
  let outOfRangeCount = 0;
  for (const img of params.registeredImages) {
    if (img.dateIssue) outOfRangeCount++;
    const issueStr = img.dateIssue ? ` ⚠${RECEIPT_DATE_ISSUE_LABELS[img.dateIssue]}` : '';
    receiptDetails += `\n日付: ${e(img.receiptTimestamp) || '不明'}${issueStr} / ${receiptLine(img)}`;
  }
  const warningStr =
    outOfRangeCount > 0
      ? `\n⚠ 1か月より前か未来の日付の領収書が${outOfRangeCount}件あります。日付を確認してください`
      : '';

  const trimmedHandoff = params.handoffText.trim();
  const handoffStr = trimmedHandoff ? `\n\n申し送り:\n${e(trimmedHandoff)}` : '';

  return `【領収書登録】\n担当: ${e(params.staffName) || '不明'}\n${customerStr}送信日時: ${e(params.sentAt)}${warningStr}${receiptDetails}${handoffStr}`;
}

/**
 * 領収書の取消の Google Chat 通知本文(領収書の通知先へ。経理が登録の通知と突き合わせられるよう、登録の通知と
 * 同じ「名称: … / 金額: …」の行を書く)。
 */
export function buildReceiptCancelNotificationText(params: {
  staffName: string;
  /** 取消したスタッフ(本人以外が取消したときだけ書く)。 */
  cancelledByName: string | null;
  customerName: string | null;
  /** 領収書日時 'yyyy/MM/dd HH:mm'。 */
  receiptTimestamp: string;
  image: ReceiptNotificationImage;
  reason: string | null;
}): string {
  const lines = ['【領収書取消】', `担当: ${e(params.staffName) || '不明'}`];
  if (params.cancelledByName) lines.push(`取消した人: ${e(params.cancelledByName)}`);
  if (params.customerName) lines.push(`顧客名: ${e(params.customerName)}`);
  lines.push(`日時: ${e(params.receiptTimestamp)}`, receiptLine(params.image));
  if (params.reason) lines.push(`取消の理由: ${e(params.reason)}`);
  return lines.join('\n');
}

/** 「訪問終わりました」の Google Chat 通知本文(GAS版 sendVisitComplete と同じ並び)。 */
export function buildVisitCompleteNotificationText(params: {
  staffName: string;
  customerName: string;
  /** 'YYYY-MM-DD' */
  visitDate: string;
  /** 'HH:mm' か空 */
  startTime: string;
  endTime: string;
}): string {
  const dateStr = params.visitDate.replaceAll('-', '/');
  return `【訪問完了】\n担当: ${e(params.staffName)}\n顧客名: ${e(params.customerName)}\n訪問日時: ${e(dateStr)} ${e(params.startTime)}〜${e(params.endTime)}`;
}
