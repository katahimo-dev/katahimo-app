import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../api/client';
import { settingsApi } from '../../../api/settings';
import { createWrapper, deferred } from '../../../test/providers';
import { showErrorToast, showToast } from '../../../ui/toast';
import { AiConnectionPanel } from './AiConnectionPanel';

vi.mock('../../../api/settings', () => ({
  settingsApi: {
    get: vi.fn(),
    saveGeminiApiKey: vi.fn(),
    saveAiSettings: vi.fn(),
    listOpenAiModels: vi.fn(),
    saveGchatWebhooks: vi.fn(),
  },
}));
vi.mock('../../../ui/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ui/toast')>()),
  showToast: vi.fn(),
  showErrorToast: vi.fn(),
}));

const api = vi.mocked(settingsApi);

const REJECTED =
  'Gemini API キーを確認できませんでした。キーが正しいか確認して、入力し直してください(キーは保存していません)。';
const UNVERIFIED =
  'Gemini に接続できず、API キーを確認できませんでした(キーは保存していません)。しばらくしてから、もう一度保存してください。';

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({
    settings: {
      geminiApiKey: '••••••••abcd',
      geminiApiKeySet: true,
      aiProvider: 'gemini',
      openAiApiKey: '',
      openAiApiKeySet: false,
      openAiReportModel: null,
      openAiOcrModel: null,
      gchatReportWebhookUrl: '',
      gchatReportWebhookUrlSet: false,
      gchatReceiptWebhookUrl: '',
      gchatReceiptWebhookUrlSet: false,
    },
  });
});

async function renderPanel() {
  render(<AiConnectionPanel />, { wrapper: createWrapper() });
  const input = (await screen.findByLabelText('Gemini APIキー')) as HTMLInputElement;
  await waitFor(() => expect(input.disabled).toBe(false));
  return input;
}

describe('APIキー: 保存の前の Gemini での確認', () => {
  it('確かめている間は「確認中...」、断られたら入力を残して入力欄の下に文言を出し、入力し直すと消す', async () => {
    const pending = deferred<never>();
    api.saveGeminiApiKey.mockReturnValue(pending.promise);
    const input = await renderPanel();
    fireEvent.change(input, { target: { value: 'AIza-wrong' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    const busy = await screen.findByRole('button', { name: '確認中...' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);

    pending.reject(
      new ApiRequestError(400, {
        code: 'validation_failed',
        message: REJECTED,
        fields: { apiKey: REJECTED },
      }),
    );
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', REJECTED);
    expect(input.value).toBe('AIza-wrong');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('保存していない変更があります')).toBeTruthy();
    expect(showErrorToast).toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalledWith('AIの設定を保存しました');
    expect(screen.getByRole('button', { name: '保存する' })).toBeTruthy();

    fireEvent.change(input, { target: { value: 'AIza-right' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('Gemini につながらない(502)ときも、保存していないことと、あとで試す文言を入力欄の下に出す', async () => {
    api.saveGeminiApiKey.mockRejectedValue(
      new ApiRequestError(502, { code: 'upstream_unavailable', message: UNVERIFIED }),
    );
    const input = await renderPanel();
    fireEvent.change(input, { target: { value: 'AIza-maybe' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', UNVERIFIED);
    expect(input.value).toBe('AIza-maybe');
  });

  it('使えるキーなら保存してお知らせを出す(エラーの文言は出さない)', async () => {
    api.saveGeminiApiKey.mockResolvedValue({ ok: true, changed: true, message: '' });
    const input = await renderPanel();
    fireEvent.change(input, { target: { value: 'AIza-good' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('AIの設定を保存しました'));
    expect(api.saveGeminiApiKey).toHaveBeenCalledWith('AIza-good');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('使うAI: OpenAI', () => {
  async function chooseOpenAi() {
    await renderPanel();
    fireEvent.click(screen.getByRole('radio', { name: 'OpenAI' }));
    return (await screen.findByLabelText('OpenAI APIキー')) as HTMLInputElement;
  }

  it('OpenAI を選ぶと Gemini のキーの欄が OpenAI のキーと2つのモデルの欄に替わる', async () => {
    await chooseOpenAi();
    expect(screen.queryByLabelText('Gemini APIキー')).toBeNull();
    expect(screen.getByLabelText('日報・事故報告に使うモデル')).toBeTruthy();
    expect(screen.getByLabelText(/領収書の読み取りに使うモデル/)).toBeTruthy();
    expect(screen.getByText('保存していない変更があります')).toBeTruthy();
  });

  it('「一覧を読む」で入力中のキーのモデルを読み、領収書用には画像を読めるモデルだけを出す', async () => {
    api.listOpenAiModels.mockResolvedValue({
      models: ['gpt-5.4-mini', 'o3-mini'],
      ocrModels: ['gpt-5.4-mini'],
    });
    const key = await chooseOpenAi();
    fireEvent.change(key, { target: { value: ' sk-typed ' } });
    fireEvent.click(screen.getByRole('button', { name: '一覧を読む' }));
    expect(await screen.findByText('このキーで使えるモデル 2件')).toBeTruthy();
    expect(api.listOpenAiModels).toHaveBeenCalledWith('sk-typed');
    const optionsOf = (label: string | RegExp) =>
      [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.value);
    expect(optionsOf('日報・事故報告に使うモデル')).toEqual(['', 'gpt-5.4-mini', 'o3-mini']);
    expect(optionsOf(/領収書の読み取りに使うモデル/)).toEqual(['', 'gpt-5.4-mini']);
  });

  it('一覧を読めなかったら、キーの欄の下に理由を出す', async () => {
    const message = 'OpenAI の API キーを確認できませんでした。';
    api.listOpenAiModels.mockRejectedValue(
      new ApiRequestError(400, { code: 'validation_failed', message, fields: { apiKey: message } }),
    );
    await chooseOpenAi();
    fireEvent.click(screen.getByRole('button', { name: '一覧を読む' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
  });

  it('キーかモデルが足りなければ保存せず、そろえば AI の設定として保存する', async () => {
    api.listOpenAiModels.mockResolvedValue({ models: ['gpt-5.4-mini'], ocrModels: ['gpt-5.4-mini'] });
    api.saveAiSettings.mockResolvedValue({ ok: true, changed: true, message: '' });
    const key = await chooseOpenAi();
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith(
        'OpenAIを使うには、APIキーを入れて、日報・事故報告用と領収書用のモデルを選んでください',
        true,
      ),
    );
    expect(api.saveAiSettings).not.toHaveBeenCalled();

    fireEvent.change(key, { target: { value: 'sk-new' } });
    fireEvent.click(screen.getByRole('button', { name: '一覧を読む' }));
    await screen.findByText('このキーで使えるモデル 1件');
    fireEvent.change(screen.getByLabelText('日報・事故報告に使うモデル'), {
      target: { value: 'gpt-5.4-mini' },
    });
    fireEvent.change(screen.getByLabelText(/領収書の読み取りに使うモデル/), {
      target: { value: 'gpt-5.4-mini' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('AIの設定を保存しました'));
    expect(api.saveAiSettings).toHaveBeenCalledWith({
      provider: 'openai',
      openAiApiKey: 'sk-new',
      openAiReportModel: 'gpt-5.4-mini',
      openAiOcrModel: 'gpt-5.4-mini',
    });
    expect(api.saveGeminiApiKey).not.toHaveBeenCalled();
  });

  it('サーバーがモデルを断ったら、そのモデルの欄の下に文言を出す', async () => {
    const message = 'この API キーでは使えないモデルです。';
    api.get.mockResolvedValue({
      settings: {
        geminiApiKey: '',
        geminiApiKeySet: false,
        aiProvider: 'openai',
        openAiApiKey: '••••••••wxyz',
        openAiApiKeySet: true,
        openAiReportModel: 'gpt-5.4-mini',
        openAiOcrModel: 'gpt-5.4-mini',
        gchatReportWebhookUrl: '',
        gchatReportWebhookUrlSet: false,
        gchatReceiptWebhookUrl: '',
        gchatReceiptWebhookUrlSet: false,
      },
    });
    api.listOpenAiModels.mockResolvedValue({ models: ['gpt-5.4', 'gpt-5.4-mini'], ocrModels: ['gpt-5.4'] });
    api.saveAiSettings.mockRejectedValue(
      new ApiRequestError(400, {
        code: 'validation_failed',
        message,
        fields: { openAiReportModel: message },
      }),
    );
    render(<AiConnectionPanel />, { wrapper: createWrapper() });
    const report = (await screen.findByLabelText('日報・事故報告に使うモデル')) as HTMLSelectElement;
    await waitFor(() => expect(report.disabled).toBe(false));
    expect(report.value).toBe('gpt-5.4-mini');
    fireEvent.click(screen.getByRole('button', { name: '一覧を読む' }));
    await screen.findByText('このキーで使えるモデル 2件');
    fireEvent.change(report, { target: { value: 'gpt-5.4' } });
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
    expect(report.getAttribute('aria-invalid')).toBe('true');
  });
});
