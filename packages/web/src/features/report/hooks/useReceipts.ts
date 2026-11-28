import { RECEIPT_DATE_ISSUE_LABELS, RECEIPT_STORE_NAME_MAX_LENGTH } from '@katahimo/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, isUnauthenticated, userMessageOf } from '../../../api/client';
import { queryKeys } from '../../../api/queryKeys';
import { receiptsApi } from '../../../api/receipts';
import { jstDateString } from '../../../lib/date';
import { pushRecentCustomer } from '../../../lib/recentCustomers';
import type { UserStorageScope } from '../../../lib/storage';
import { confirmNative } from '../../../ui/confirm';
import { showErrorToast, showToast } from '../../../ui/toast';
import {
  findLocalReceiptDuplicates,
  formatReceiptDuplicateWarning,
  loadReceiptKeyMap,
  recordSentReceipts,
  saveReceiptKeyMap,
} from '../model/receiptDedup';
import {
  correctOcrReceiptDate,
  fromDatetimeLocal,
  MAX_RECEIPT_IMAGES,
  manualReceiptDateNotice,
  nowDatetimeLocal,
  receiptDateIssueOf,
  resizeImageFile,
  toDatetimeLocal,
} from '../model/receiptImage';

/**
 * 「レシート・領収書（6枚まで）」の写真・入力・送信(GAS版 currentImages / handleFileSelect /
 * resizeAndAddImage / runOcr / uploadReceiptsOnly)。
 */
export interface ReceiptImage {
  id: number;
  /** 縮めた JPEG の data URL */
  data: string;
  /** 金額(入力欄の値。OCRの結果は数値のこともある) */
  amount: string;
  storeName: string;
  /** datetime-local の値 'yyyy-MM-ddTHH:mm' */
  receiptDate: string;
  /**
   * レシートの日付の知らせ(OCR の日付が未来・1か月より前だったので直した、または手で直した日付が範囲外)。
   * 無ければ null。日付欄の下に出す
   */
  dateNotice: string | null;
  /** 会社負担(研修等の同行・会社の都合。お客様に請求しない)。既定は false */
  companyPaid: boolean;
  /** 金額を読み取っているあいだ true */
  loading: boolean;
}

export type ReceiptEditableField = 'amount' | 'storeName' | 'receiptDate';

export interface ReceiptSendContext {
  staffName: string;
  /** お客様の指定なし(新しいお客様)なら null */
  customerId: string | null;
  /** 重複の文・通知に使うお客様の名前(指定なしなら入力された名前) */
  customerName: string;
  /** 画像ごとの日時が無いときの日時(日報の日付 + 始めた時間) */
  fallbackTimestamp: string;
}

/** 送る写真1枚(POST /api/receipts の images の1件。日時は 'yyyy/MM/dd HH:mm') */
type ReceiptPayloadImage = {
  data: string;
  amount: string;
  storeName: string;
  receiptDate: string;
  companyPaid: boolean;
};

/** 送る前の確かめが済んだ領収書(useReceipts の prepare の結果。submit か release に渡す) */
export interface PreparedReceiptSend {
  ctx: ReceiptSendContext;
  /** prepare したときのダイアログ(開き直したら変わる) */
  generation: number;
  /** 送る写真のID(応答の重複は送った順の番号で返るため、IDに置きかえて扱う) */
  sentIds: number[];
  payloadImages: ReceiptPayloadImage[];
  handoffText: string;
}

/** 写真を読み込めなかったとき(GAS版は何も出さずに足さなかった) */
export const IMAGE_LOAD_FAILED_MESSAGE = '写真を読み込めませんでした。別の写真を選んでください';

let nextImageId = 1;

/** 送る前の確認の文(日付がどれも範囲内なら null)。GAS版 Ver. 1.1.52 uploadReceiptsOnly の確認と同じ文 */
export function receiptDateConfirmMessage(
  images: readonly Pick<ReceiptImage, 'receiptDate'>[],
  today: string,
): string | null {
  const lines = images.flatMap((img, idx) => {
    const issue = receiptDateIssueOf(img.receiptDate, today);
    return issue
      ? [`${idx + 1}枚目: ${fromDatetimeLocal(img.receiptDate)}（${RECEIPT_DATE_ISSUE_LABELS[issue]}）`]
      : [];
  });
  if (lines.length === 0) return null;
  return [
    'レシートの日付が1か月より前か未来になっています。',
    ...lines,
    '',
    'この日付のまま送りますか？',
  ].join('\n');
}

export function useReceipts(storageScope: UserStorageScope) {
  const queryClient = useQueryClient();
  const [images, setImages] = useState<ReceiptImage[]>([]);
  const [handoff, setHandoff] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // 読み取りの結果が返る前にダイアログを開き直したら、その結果は捨てる
  const generationRef = useRef(0);
  const imagesRef = useRef(images);
  useEffect(() => {
    imagesRef.current = images;
  });
  const sendingRef = useRef(false);
  /** 縮めている途中の写真の枚数(6枚までの数に入れる。縮め終わる前に続けて選ばれても越えないように) */
  const reservedRef = useRef(0);

  const reset = useCallback(() => {
    generationRef.current++;
    reservedRef.current = 0;
    sendingRef.current = false;
    imagesRef.current = [];
    setImages([]);
    setHandoff('');
    setDuplicateWarning(null);
    setSending(false);
  }, []);

  const patchImage = useCallback((id: number, patch: (img: ReceiptImage) => Partial<ReceiptImage>) => {
    setImages((prev) => prev.map((img) => (img.id === id ? { ...img, ...patch(img) } : img)));
  }, []);

  const runOcr = useCallback(
    async (id: number, data: string) => {
      const generation = generationRef.current;
      try {
        const { result } = await receiptsApi.ocr(data);
        if (generation !== generationRef.current) return;
        // 読み取れた日時が未来・1か月より前なら、年だけ直すか今日にして知らせる(GAS版 Ver. 1.1.52)
        const ocrDate = toDatetimeLocal(result.receiptDate);
        const corrected = ocrDate ? correctOcrReceiptDate(ocrDate, jstDateString()) : null;
        if (corrected?.notice) showToast(corrected.notice, true);
        patchImage(id, (img) => ({
          loading: false,
          amount: result.amount ? String(result.amount) : img.amount,
          // 読み取った店名が長すぎるときは欄の上限で切る(登録で断られないように)
          storeName: result.storeName
            ? result.storeName.slice(0, RECEIPT_STORE_NAME_MAX_LENGTH)
            : img.storeName,
          // 読み取れた日時(範囲外なら直した日時)、読めなければ今の日時
          receiptDate: corrected?.value || nowDatetimeLocal(),
          dateNotice: corrected?.notice ?? null,
        }));
      } catch (e) {
        console.error('OCR Failed', e);
        if (generation !== generationRef.current) return;
        // 読み取りの失敗はGAS版と同じく知らせない(手で入れればよい)。ただし回数の上限に達したときは、
        // 続けて写真を足しても読み取られないので知らせる
        if (e instanceof ApiRequestError && e.code === 'rate_limited') showErrorToast(e);
        patchImage(id, (img) => ({
          loading: false,
          receiptDate: img.receiptDate || nowDatetimeLocal(),
        }));
      }
    },
    [patchImage],
  );

  /** 写真を足す(6枚を越えるときは足さずに知らせる)。1枚でも読み込めなければ知らせる */
  const addFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      setDuplicateWarning(null);
      if (imagesRef.current.length + reservedRef.current + files.length > MAX_RECEIPT_IMAGES) {
        showToast('写真は6枚までです', true);
        return;
      }
      const generation = generationRef.current;
      reservedRef.current += files.length;
      const results = await Promise.allSettled(
        files.map(async (file) => {
          try {
            const data = await resizeImageFile(file);
            if (generation !== generationRef.current) return;
            const id = nextImageId++;
            const image: ReceiptImage = {
              id,
              data,
              amount: '',
              storeName: '',
              receiptDate: '',
              dateNotice: null,
              companyPaid: false,
              loading: true,
            };
            imagesRef.current = [...imagesRef.current, image];
            setImages((prev) => [...prev, image]);
            void runOcr(id, data);
          } finally {
            if (generation === generationRef.current) reservedRef.current -= 1;
          }
        }),
      );
      if (generation !== generationRef.current) return;
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        console.error('写真を読み込めませんでした', failed);
        showToast(IMAGE_LOAD_FAILED_MESSAGE, true);
      }
    },
    [runOcr],
  );

  const removeImage = useCallback((id: number) => {
    // 送っている間は消せない(送った写真と、重複の知らせの対応がずれないように)
    if (sendingRef.current) return;
    setImages((prev) => prev.filter((img) => img.id !== id));
    if (imagesRef.current.every((img) => img.id === id)) setDuplicateWarning(null);
  }, []);

  const updateImage = useCallback(
    (id: number, field: ReceiptEditableField, value: string) =>
      patchImage(id, () =>
        field === 'receiptDate'
          ? // 手で直した日付は直さず、範囲外なら知らせる
            { receiptDate: value, dateNotice: manualReceiptDateNotice(value, jstDateString()) }
          : { [field]: value },
      ),
    [patchImage],
  );

  /** 「会社負担(お客様に請求しない)」の切り替え */
  const setCompanyPaid = useCallback(
    (id: number, companyPaid: boolean) => patchImage(id, () => ({ companyPaid })),
    [patchImage],
  );

  /**
   * 送る前の確かめ(写真の有無・読み取り中・日付の範囲・この端末で前に送った領収書)。送ってよければ送る内容を返し、
   * だめなら知らせを出して null を返す。「この領収書を送る」と、日報の保存(写真があれば一緒に送る)で使う。
   */
  const prepare = useCallback(
    (ctx: ReceiptSendContext): PreparedReceiptSend | null => {
      if (sendingRef.current) {
        showToast('領収書を送っています。送り終わってからもう一度押してください', true);
        return null;
      }
      const current = imagesRef.current;
      if (current.length === 0) {
        showToast('レシート・領収書の写真を追加してください', true);
        return null;
      }
      if (current.some((img) => img.loading)) {
        showToast('写真から金額を読み取っています。少し待ってからもう一度押してください', true);
        return null;
      }
      // レシートの日付が未来・1か月より前なら、送る前に確かめる(遅れて出す古い領収書もあるので止めはしない)
      const outOfRange = receiptDateConfirmMessage(current, jstDateString());
      if (outOfRange && !confirmNative(outOfRange)) return null;

      const payloadImages = current.map((img) => ({
        data: img.data,
        amount: img.amount,
        storeName: img.storeName,
        receiptDate: fromDatetimeLocal(img.receiptDate),
        companyPaid: img.companyPaid,
      }));

      const localDuplicates = findLocalReceiptDuplicates(payloadImages, {
        customerId: ctx.customerId ?? '',
        customerName: ctx.customerName,
        fallbackTimestamp: ctx.fallbackTimestamp,
        sent: loadReceiptKeyMap(ctx.staffName, Date.now()),
      });
      if (localDuplicates.length > 0) {
        setDuplicateWarning(formatReceiptDuplicateWarning(localDuplicates, ctx.customerName));
        showToast('この領収書は前に送ってあります', true);
        return null;
      }
      setDuplicateWarning(null);
      // ここから送り終わるまで(日報と一緒に送るときは日報の保存の間も)、写真を消したり別に送ったりできないようにする
      sendingRef.current = true;
      setSending(true);
      return {
        ctx,
        generation: generationRef.current,
        sentIds: current.map((img) => img.id),
        payloadImages,
        handoffText: handoff.trim(),
      };
    },
    [handoff],
  );

  /**
   * prepare で確かめた領収書を送る。options.reportMessage があれば日報の保存に続けて送ったものとして、
   * 日報の保存の知らせと1つにまとめて出す。送れたら true。
   */
  const submit = useCallback(
    async (prepared: PreparedReceiptSend, options: { reportMessage?: string } = {}): Promise<boolean> => {
      const { ctx, generation, sentIds, payloadImages } = prepared;
      const customerKey = ctx.customerId ?? '';
      const { reportMessage } = options;
      // 日報の保存を待つ間にダイアログを開き直していたら、送りはする(日報と一緒に送ると決めた写真なので)が、
      // いまのダイアログの写真・ボタンには触らない
      const live = () => generation === generationRef.current;
      try {
        const res = await receiptsApi.upload({
          customerId: ctx.customerId,
          customerNameText: ctx.customerId ? undefined : ctx.customerName || undefined,
          images: payloadImages,
          receiptTimestamp: ctx.fallbackTimestamp,
          handoffText: prepared.handoffText,
        });
        // 領収書の一覧(出勤簿タブの「🧾 領収書」)を読み直させる(ダイアログを開き直していても、送った分はサーバーにある)
        void queryClient.invalidateQueries({ queryKey: queryKeys.receipts.all });
        const receiptMessage = res.message || '領収書を送りました';
        // 送った記録(この端末での重複の確かめ)は、ダイアログを開き直していても残す
        const now = Date.now();
        saveReceiptKeyMap(
          ctx.staffName,
          recordSentReceipts(loadReceiptKeyMap(ctx.staffName, now), payloadImages, {
            customerId: customerKey,
            fallbackTimestamp: ctx.fallbackTimestamp,
            now,
          }),
          now,
        );
        if (!live()) {
          if (reportMessage !== undefined) showToast(`${reportMessage}。${receiptMessage}`);
          return true;
        }
        if (ctx.customerId) pushRecentCustomer(ctx.customerId, storageScope);
        setHandoff('');

        // すでに登録ずみだったものだけを残し、登録できたものは消す(送っている間に足した写真は残す)
        const duplicateIds = new Set(res.duplicates.map((d) => sentIds[d.index]));
        const sent = new Set(sentIds);
        setImages((prev) => prev.filter((img) => duplicateIds.has(img.id) || !sent.has(img.id)));
        // サーバーの応答にはお客様の名前が無いので、登録のあるお客様の名前を添える(GAS版と同じ)
        setDuplicateWarning(
          duplicateIds.size > 0
            ? formatReceiptDuplicateWarning(res.duplicates, ctx.customerId ? ctx.customerName : '')
            : null,
        );
        showToast(reportMessage !== undefined ? `${reportMessage}。${receiptMessage}` : receiptMessage);
        return true;
      } catch (e) {
        if (reportMessage === undefined) {
          showErrorToast(e);
        } else if (!isUnauthenticated(e)) {
          // 日報は保存できている。写真は残るので「この領収書を送る」で送り直せる
          showToast(
            `${reportMessage}。領収書は送れませんでした。「この領収書を送る」で送り直してください（${userMessageOf(e)}）`,
            true,
          );
        }
        return false;
      } finally {
        if (live()) {
          sendingRef.current = false;
          setSending(false);
        }
      }
    },
    [storageScope, queryClient],
  );

  /** prepare したが送らないことになった(日報を保存できなかった)。写真を消したり送ったりできる状態に戻す */
  const release = useCallback((prepared: PreparedReceiptSend) => {
    if (prepared.generation !== generationRef.current) return;
    sendingRef.current = false;
    setSending(false);
  }, []);

  /** 「この領収書を送る」 */
  const send = useCallback(
    async (ctx: ReceiptSendContext) => {
      const prepared = prepare(ctx);
      if (prepared) await submit(prepared);
    },
    [prepare, submit],
  );

  return {
    images,
    handoff,
    setHandoff,
    duplicateWarning,
    sending,
    canAddMore: images.length < MAX_RECEIPT_IMAGES,
    reset,
    addFiles,
    removeImage,
    updateImage,
    setCompanyPaid,
    prepare,
    submit,
    release,
    send,
  };
}

export type ReceiptsController = ReturnType<typeof useReceipts>;
