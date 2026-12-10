import { afterEach, describe, expect, it, vi } from 'vitest';
import { listOpenAiModels, verifyOpenAiApiKey } from './listModels';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('listOpenAiModels', () => {
  it('GET /v1/models をキー付きで呼び、新しい順(created の大きい順)の id を返す', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            data: [
              { id: 'gpt-4.1', created: 100 },
              { id: 'gpt-5.4-mini', created: 300 },
              { id: 'gpt-5.4', created: 200 },
              { created: 400 },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await listOpenAiModels('sk-test')).toEqual(['gpt-5.4-mini', 'gpt-5.4', 'gpt-4.1']);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/models');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: 'Bearer sk-test' });
  });
});

describe('verifyOpenAiApiKey', () => {
  it.each([
    [401, 'key_rejected'],
    [403, 'key_rejected'],
    [400, 'key_rejected'],
    [429, 'rate_limited'],
    [500, 'unreachable'],
  ])('HTTP %i → %s', async (status, reason) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":{}}', { status })),
    );
    expect(await verifyOpenAiApiKey('sk-test')).toEqual({ ok: false, reason, httpStatus: status });
  });

  it('時間切れは timeout、通信の失敗は unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('timed out', 'TimeoutError');
      }),
    );
    expect(await verifyOpenAiApiKey('sk-test')).toEqual({ ok: false, reason: 'timeout' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    expect(await verifyOpenAiApiKey('sk-test')).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('成功ならモデルの一覧を返す', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: [{ id: 'gpt-5.4-mini', created: 1 }] }), { status: 200 }),
      ),
    );
    expect(await verifyOpenAiApiKey('sk-test')).toEqual({ ok: true, models: ['gpt-5.4-mini'] });
  });
});
