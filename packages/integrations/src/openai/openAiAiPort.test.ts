import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAiAiPort, openAiReasoningEffortFor, toOpenAiJsonSchema } from './openAiAiPort';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Responses API の成功応答(output_text に JSON の文字列)。 */
function okResponse(value: unknown, extra: Record<string, unknown> = {}): Response {
  return new Response(
    JSON.stringify({
      status: 'completed',
      output: [
        { type: 'reasoning', summary: [] },
        { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] },
      ],
      usage: {
        input_tokens: 120,
        output_tokens: 80,
        total_tokens: 200,
        output_tokens_details: { reasoning_tokens: 30 },
      },
      ...extra,
    }),
    { status: 200 },
  );
}

function stubFetch(response: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => response());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentBody(fetchMock: ReturnType<typeof stubFetch>): Record<string, unknown> {
  return JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
}

const port = (
  overrides: Partial<{ apiKey: string; reportModel: string | null; ocrModel: string | null }> = {},
) => new OpenAiAiPort({ apiKey: 'sk-test', reportModel: 'gpt-5.4-mini', ocrModel: 'gpt-5.4', ...overrides });

describe('OpenAiAiPort(日報)', () => {
  it('選んだモデルで Responses API を呼び、strict の JSON Schema・store: false・推論の深さ low を送る', async () => {
    const fetchMock = stubFetch(() =>
      okResponse({ warnings: [], internal: '社内\\n向け', customer: 'ご家族向け' }),
    );
    const draft = await port().generateDailyReport({ prompt: 'メモ' });

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/responses');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
    const body = sentBody(fetchMock);
    expect(body).toMatchObject({
      model: 'gpt-5.4-mini',
      store: false,
      reasoning: { effort: 'low' },
      input: [{ role: 'user', content: [{ type: 'input_text', text: 'メモ' }] }],
    });
    const format = (body.text as { format: Record<string, unknown> }).format;
    expect(format).toMatchObject({ type: 'json_schema', strict: true });
    const schema = format.schema as { required: string[]; additionalProperties: boolean };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required).toEqual(expect.arrayContaining(['warnings', 'internal', 'customer']));

    expect(draft).toMatchObject({ warnings: [], internal: '社内\n向け', customer: 'ご家族向け' });
    expect(draft.diagnostics?.usage).toEqual({
      promptTokens: 120,
      candidatesTokens: 80,
      thoughtsTokens: 30,
      totalTokens: 200,
    });
  });

  it('推論の深さを指定できないモデル(gpt-4.1)には reasoning を送らない', async () => {
    const fetchMock = stubFetch(() => okResponse({ warnings: [], internal: 'a', customer: 'b' }));
    await port({ reportModel: 'gpt-4.1' }).generateDailyReport({ prompt: 'p' });
    expect(sentBody(fetchMock)).not.toHaveProperty('reasoning');
  });

  it('利用枠が無い 429 は Billing を案内し、モデルを替えても同じなので試し直さない失敗にする', async () => {
    stubFetch(() => new Response('{"error":{"code":"insufficient_quota"}}', { status: 429 }));
    const draft = await port().generateDailyReport({ prompt: 'p' });
    expect(draft).toMatchObject({
      warnings: ['API Error'],
      retryable: false,
      failure: { reason: 'http_error', httpStatus: 429 },
    });
    expect(draft.internal).toContain('Billing');
  });

  it('途中で終わった応答・断られた応答は失敗にする', async () => {
    stubFetch(() =>
      okResponse(
        {},
        { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] },
      ),
    );
    const incomplete = await port().generateDailyReport({ prompt: 'p' });
    expect(incomplete.internal).toContain('max_output_tokens');
    expect(incomplete.failure).toEqual({ reason: 'empty_response' });

    stubFetch(() =>
      okResponse(
        {},
        { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'できません' }] }] },
      ),
    );
    const refused = await port().generateDailyReport({ prompt: 'p' });
    expect(refused.internal).toContain('断りました');
    expect(refused.failure).toEqual({ reason: 'empty_response' });
  });

  it('時間切れは打ち切りの失敗にする', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('timed out', 'TimeoutError');
      }),
    );
    const draft = await port().generateDailyReport({ prompt: 'p' });
    expect(draft).toMatchObject({ retryable: false, failure: { reason: 'timeout' } });
  });

  it('キーかモデルが無ければ呼ばずに失敗を返す', async () => {
    const fetchMock = stubFetch(() => okResponse({}));
    expect(port({ apiKey: '' }).hasApiKey).toBe(false);
    expect(await port({ apiKey: '' }).generateDailyReport({ prompt: 'p' })).toMatchObject({
      warnings: ['API Key Missing'],
      failure: { reason: 'api_key_missing' },
    });
    expect(await port({ reportModel: null }).generateDailyReport({ prompt: 'p' })).toMatchObject({
      retryable: false,
      failure: { reason: 'model_missing' },
    });
    expect(
      await port({ ocrModel: null }).extractReceiptAmount({ base64Image: 'data:image/png;base64,AA' }),
    ).toMatchObject({ failure: { reason: 'model_missing' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('OpenAiAiPort(事故報告・領収書)', () => {
  it('事故報告は報告用のモデルで strict の JSON Schema を送る', async () => {
    const report = {
      occurrenceTime: '10:00',
      location: '公園',
      accidentContent: '転倒',
      situation: 's',
      immediateResponse: 'i',
      parentCorrespondence: 'p',
      diagnosisTreatment: 'd',
      prevention: 'v',
    };
    const fetchMock = stubFetch(() => okResponse(report));
    expect(await port().generateAccidentReport({ prompt: 'p' })).toEqual(report);
    const body = sentBody(fetchMock);
    expect(body.model).toBe('gpt-5.4-mini');
    expect((body.text as { format: { type: string } }).format.type).toBe('json_schema');
  });

  it('領収書は読み取り用のモデルで画像の data URL をそのまま送り、JSON モードで受ける', async () => {
    const fetchMock = stubFetch(() =>
      okResponse({ amount: 1200, storeName: '店', receiptDate: '2026/12/10' }),
    );
    const result = await port().extractReceiptAmount({ base64Image: 'data:image/jpeg;base64,AAAA' });
    expect(result).toEqual({ amount: 1200, storeName: '店', receiptDate: '2026/12/10' });
    const body = sentBody(fetchMock);
    expect(body.model).toBe('gpt-5.4');
    expect((body.text as { format: unknown }).format).toEqual({ type: 'json_object' });
    const content = (body.input as { content: { type: string; image_url?: string }[] }[])[0]?.content;
    expect(content?.[1]).toEqual({ type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA' });
  });
});

describe('toOpenAiJsonSchema / openAiReasoningEffortFor', () => {
  it('入れ子のオブジェクトにも required と additionalProperties: false を付ける', () => {
    expect(
      toOpenAiJsonSchema({
        type: 'OBJECT',
        properties: {
          a: { type: 'STRING' },
          b: { type: 'ARRAY', items: { type: 'OBJECT', properties: { c: { type: 'NUMBER' } } } },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        a: { type: 'string' },
        b: {
          type: 'array',
          items: {
            type: 'object',
            properties: { c: { type: 'number' } },
            required: ['c'],
            additionalProperties: false,
          },
        },
      },
      required: ['a', 'b'],
      additionalProperties: false,
    });
  });

  it.each([
    ['gpt-5.4-mini', 'low'],
    ['gpt-5', 'low'],
    ['o3', 'low'],
    ['ft:gpt-5.4-mini:org::abc', 'low'],
    ['gpt-5-chat-latest', null],
    ['gpt-4.1', null],
    ['gpt-4o-mini', null],
  ])('%s → %s', (model, effort) => {
    expect(openAiReasoningEffortFor(model)).toBe(effort);
  });
});
