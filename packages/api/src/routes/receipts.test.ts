import { createTestContext } from '@katahimo/core/test-utils';
import { login } from '@katahimo/core/usecases';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '../container';
import { DenialLogThrottle } from '../http/denialLogThrottle';
import { onApiError, requestLogger } from '../http/requestLog';
import { createReceiptRoutes } from './receipts';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const REQUEST_ID = '1234567890abcdef1234567890abcdef';

async function setup() {
  const ctx = createTestContext();
  await ctx.addStaff('テスト担当', 'staff@example.com');
  const session = await login(ctx.deps, {
    tenantSlug: ctx.tenant.slug,
    email: 'staff@example.com',
    password: 'correct-horse',
  });
  if (!session.ok) throw new Error('テストのログインに失敗');
  const container = {
    ...ctx.deps,
    config: { isProduction: false },
    denialLogThrottle: new DenialLogThrottle(),
  } as unknown as Container;
  const app = new Hono();
  app.use('*', requestLogger());
  app.route('/api/receipts', createReceiptRoutes(container));
  app.onError(onApiError);
  return {
    ctx,
    post: (body: object) =>
      app.request('/api/receipts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `katahimo_session=${session.sessionCookieValue}`,
          'X-Cloud-Trace-Context': `${REQUEST_ID}/1;o=1`,
        },
        body: JSON.stringify(body),
      }),
  };
}

describe('領収書登録の診断ログ(DB・外部サービスはインメモリ)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('要求の検証で断った場合も要求IDと失敗段階を残し、本文や画像はログに残さない', async () => {
    const { ctx, post } = await setup();
    const response = await post({
      customerNameText: '未登録のお客様',
      images: [{ data: JPEG, amount: '10000001', storeName: '秘密の店舗' }],
      handoffText: '申し送りの本文',
    });
    expect(response.status).toBe(400);
    expect(response.headers.get('x-request-id')).toBe(REQUEST_ID);
    expect(ctx.appLog.byAction('receipt.upload_received')).toHaveLength(0);
    expect(ctx.appLog.byAction('receipt.upload_failed')).toMatchObject([
      {
        tenantId: ctx.tenantId,
        level: 'WARN',
        requestId: REQUEST_ID,
        details: {
          stage: 'request_validation',
          reason: 'invalid_body',
          uploadedCount: 0,
          storedImageCount: 0,
          databaseStatus: 'not_started',
        },
      },
    ]);
    const logged = JSON.stringify(ctx.appLog.byAction('receipt.upload_failed'));
    for (const text of ['未登録のお客様', JPEG, '10000001', '秘密の店舗', '申し送りの本文']) {
      expect(logged).not.toContain(text);
    }
    expect(ctx.storage.files.size).toBe(0);
    expect(ctx.data().receipts).toHaveLength(0);
  });

  it('保存失敗の元例外は既存のプロセスログへ渡し、操作ログと応答は同じ要求IDで追える', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ctx, post } = await setup();
    ctx.storage.put = async () => {
      throw Object.assign(new Error('保存先から返った内部文'), { code: 'ECONNRESET' });
    };
    const response = await post({ images: [{ data: JPEG }] });
    expect(response.status).toBe(500);
    expect(response.headers.get('x-request-id')).toBe(REQUEST_ID);
    expect(await response.text()).not.toContain('保存先から返った内部文');
    const received = ctx.appLog.byAction('receipt.upload_received')[0];
    expect(ctx.appLog.byAction('receipt.upload_failed')).toMatchObject([
      {
        requestId: REQUEST_ID,
        details: {
          uploadBatchId: received?.details?.uploadBatchId,
          stage: 'store_images',
          imageIndex: 0,
          errorCode: 'ECONNRESET',
        },
      },
    ]);
    expect(JSON.stringify(ctx.appLog.byAction('receipt.upload_failed'))).not.toContain(
      '保存先から返った内部文',
    );
    const processLogs = errorLog.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(processLogs).toContainEqual(
      expect.objectContaining({
        requestId: REQUEST_ID,
        error: expect.objectContaining({ message: '保存先から返った内部文' }),
      }),
    );
  });
});
