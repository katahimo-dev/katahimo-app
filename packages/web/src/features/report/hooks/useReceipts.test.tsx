import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys } from '../../../api/queryKeys';
import { receiptsApi } from '../../../api/receipts';
import { createTestQueryClient, createWrapper, deferred, TEST_USER } from '../../../test/providers';
import { toastStore } from '../../../ui/toast/toastStore';
import { resizeImageFile } from '../model/receiptImage';
import {
  IMAGE_LOAD_FAILED_MESSAGE,
  type ReceiptSendContext,
  receiptDateConfirmMessage,
  useReceipts,
} from './useReceipts';

vi.mock('../../../api/receipts', () => ({ receiptsApi: { ocr: vi.fn(), upload: vi.fn() } }));
vi.mock('../model/receiptImage', async (importOriginal) => {
  const original = await importOriginal<typeof import('../model/receiptImage')>();
  return { ...original, resizeImageFile: vi.fn() };
});

const resize = vi.mocked(resizeImageFile);
const ocr = vi.mocked(receiptsApi.ocr);
const upload = vi.mocked(receiptsApi.upload);
const SCOPE = { tenantId: TEST_USER.tenantId, staffId: TEST_USER.staffId };
const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const ctx: ReceiptSendContext = {
  staffName: TEST_USER.name,
  customerId: 'c1',
  customerName: '田中 さくら',
  fallbackTimestamp: '2026/09/25 09:00:00',
};

describe('useReceipts', () => {
  let queryClient: QueryClient;
  beforeEach(() => {
    vi.clearAllMocks();
    // レシートの日付の範囲(1か月前の同じ日〜今日)を決めるため、今日を 2026-09-25(JST)にする
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T03:00:00Z'));
    queryClient = createTestQueryClient();
    toastStore.hide();
    resize.mockImplementation(async (f) => `data:image/jpeg;base64,${(f as File).name}`);
    ocr.mockResolvedValue({ result: { amount: 0, storeName: '', receiptDate: '2026/09/25 10:00' } } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('OCRの日付が1か月より前なら年だけ今年に直し、日付欄の下と赤いトーストで知らせる', async () => {
    ocr.mockResolvedValueOnce({
      result: { amount: 0, storeName: '', receiptDate: '2015/09/20 12:30' },
    } as never);
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('a')]);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const [a] = result.current.images;
    expect(a?.receiptDate).toBe('2026-09-20T12:30');
    expect(a?.dateNotice).toContain('年を2026年に直しました');
    expect(toastStore.getState()).toMatchObject({ isError: true });
    expect(toastStore.getState().message).toContain('年を2026年に直しました');
  });

  it('手で直した日付は直さず、範囲外なら知らせる。範囲内に戻せば知らせを消す', async () => {
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('a')]);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const id = result.current.images[0]?.id ?? 0;
    act(() => result.current.updateImage(id, 'receiptDate', '2026-10-01T09:00'));
    expect(result.current.images[0]).toMatchObject({ receiptDate: '2026-10-01T09:00' });
    expect(result.current.images[0]?.dateNotice).toContain('未来の日付');
    act(() => result.current.updateImage(id, 'receiptDate', '2026-09-24T09:00'));
    expect(result.current.images[0]?.dateNotice).toBeNull();
  });

  it('範囲外の日付が残っていれば送る前に確かめ、やめたら送らない', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('a')]);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const id = result.current.images[0]?.id ?? 0;
    act(() => result.current.updateImage(id, 'receiptDate', '2026-08-01T09:00'));
    await act(async () => {
      await result.current.send(ctx);
    });
    expect(confirmSpy).toHaveBeenCalledWith(
      [
        'レシートの日付が1か月より前か未来になっています。',
        '1枚目: 2026/08/01 09:00（1か月より前の日付）',
        '',
        'この日付のまま送りますか？',
      ].join('\n'),
    );
    expect(upload).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('receiptDateConfirmMessage: 日付がどれも範囲内なら null', () => {
    expect(
      receiptDateConfirmMessage([{ receiptDate: '2026-09-25T10:00' }, { receiptDate: '' }], '2026-09-25'),
    ).toBeNull();
  });

  it('縮めている途中の写真も6枚までの数に入れる(続けて選んでも越えない)', async () => {
    const pending = deferred<string>();
    resize.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });

    let first: Promise<void> = Promise.resolve();
    act(() => {
      first = result.current.addFiles([file('a'), file('b'), file('c'), file('d')]);
    });
    await act(async () => {
      await result.current.addFiles([file('e'), file('f'), file('g')]);
    });
    expect(toastStore.getState()).toMatchObject({ message: '写真は6枚までです', isError: true });

    await act(async () => {
      pending.resolve('data:image/jpeg;base64,a');
      await first;
    });
    expect(result.current.images).toHaveLength(4);
  });

  it('読み込めない写真があれば知らせ、読めた写真は足す', async () => {
    resize.mockRejectedValueOnce(new Error('decode failed'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('broken'), file('ok')]);
    });
    expect(result.current.images.map((i) => i.data)).toEqual(['data:image/jpeg;base64,ok']);
    expect(toastStore.getState()).toMatchObject({ message: IMAGE_LOAD_FAILED_MESSAGE, isError: true });
    // 失敗した分の枠は空く(あと5枚足せる)
    await act(async () => {
      await result.current.addFiles([1, 2, 3, 4, 5].map((n) => file(`n${n}`)));
    });
    expect(result.current.images).toHaveLength(6);
  });

  it('送っている間は写真を消せない。重複だった写真だけを(IDで)残す', async () => {
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('a'), file('b'), file('c')]);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const [a, b, c] = result.current.images;
    if (!a || !b || !c) throw new Error('unreachable');

    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const pending = deferred<Awaited<ReturnType<typeof receiptsApi.upload>>>();
    upload.mockReturnValueOnce(pending.promise);
    let sending: Promise<void> = Promise.resolve();
    act(() => {
      sending = result.current.send(ctx);
    });
    expect(result.current.sending).toBe(true);

    act(() => result.current.removeImage(a.id));
    expect(result.current.images).toHaveLength(3);

    await act(async () => {
      pending.resolve({
        success: true,
        message: '1件は前に登録してあります',
        uploadedCount: 2,
        duplicateCount: 1,
        duplicates: [{ index: 1, timestamp: '2026/09/25 10:00', amount: '0', storeName: '' }],
        uploadBatchId: null,
      });
      await sending;
    });
    expect(result.current.images.map((i) => i.id)).toEqual([b.id]);
    expect(result.current.duplicateWarning).not.toBeNull();
    expect(result.current.sending).toBe(false);
    // 送れたら領収書の一覧を読み直させる
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.receipts.all });
  });

  it('写真ごとの「会社負担」は既定で外れていて、付けた写真だけ companyPaid: true で送る', async () => {
    const { result } = renderHook(() => useReceipts(SCOPE), { wrapper: createWrapper({ queryClient }) });
    await act(async () => {
      await result.current.addFiles([file('a'), file('b')]);
    });
    await act(async () => {
      await Promise.resolve();
    });
    const [a, b] = result.current.images;
    if (!a || !b) throw new Error('unreachable');
    expect([a.companyPaid, b.companyPaid]).toEqual([false, false]);
    act(() => result.current.setCompanyPaid(b.id, true));
    upload.mockResolvedValueOnce({
      success: true,
      message: '領収書を2件アップロードしました',
      uploadedCount: 2,
      duplicateCount: 0,
      duplicates: [],
      uploadBatchId: null,
    });
    await act(async () => {
      await result.current.send(ctx);
    });
    expect(upload.mock.calls[0]?.[0].images.map((img) => img.companyPaid)).toEqual([false, true]);
  });
});
