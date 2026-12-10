import { describe, expect, it } from 'vitest';
import { type AdminSettingsValues, OPENAI_INCOMPLETE_MESSAGE, planSettingsSave } from './saveSettingsPlan';

const loaded: AdminSettingsValues = {
  geminiApiKey: 'key-1',
  aiProvider: 'gemini',
  openAiApiKey: '',
  openAiReportModel: '',
  openAiOcrModel: '',
  reportWebhookUrl: 'https://chat.example/report',
  receiptWebhookUrl: 'https://chat.example/receipt',
};

describe('planSettingsSave(GAS版 saveSettings の判定)', () => {
  it('読み込みが終わっていなければ保存しない', () => {
    expect(planSettingsSave(null, loaded)).toEqual({
      kind: 'error',
      message: 'Gemini APIキーの読み込みが完了してから保存してください',
    });
  });

  it('変更が無ければ何も保存しない(前後の空白だけの違いは変更とみなさない)', () => {
    expect(planSettingsSave(loaded, { ...loaded, geminiApiKey: ' key-1 ' })).toEqual({ kind: 'nothing' });
  });

  it('APIキーを空にはできない', () => {
    expect(planSettingsSave(loaded, { ...loaded, geminiApiKey: '  ' })).toEqual({
      kind: 'error',
      message: 'Gemini APIキーを空にすることはできません',
    });
  });

  it('Webhook URLの空は保存しない', () => {
    expect(planSettingsSave(loaded, { ...loaded, receiptWebhookUrl: ' ' })).toEqual({
      kind: 'error',
      message: 'Webhook URLが空です',
    });
  });

  it('APIキーの検査がWebhookより先(GAS版と同じ順)', () => {
    expect(planSettingsSave(loaded, { ...loaded, geminiApiKey: '', reportWebhookUrl: '' })).toEqual({
      kind: 'error',
      message: 'Gemini APIキーを空にすることはできません',
    });
  });

  it('変わった設定だけを、空白を除いた値で保存する', () => {
    expect(planSettingsSave(loaded, { ...loaded, reportWebhookUrl: ' https://chat.example/new ' })).toEqual({
      kind: 'save',
      keyChanged: false,
      aiChanged: false,
      webhooksChanged: true,
      values: { ...loaded, reportWebhookUrl: 'https://chat.example/new' },
    });
  });

  it('OpenAI を選ぶにはキーと2つのモデルが要る', () => {
    const openai = {
      ...loaded,
      aiProvider: 'openai' as const,
      openAiApiKey: 'sk-1',
      openAiReportModel: 'gpt-5.4-mini',
    };
    expect(planSettingsSave(loaded, openai)).toEqual({ kind: 'error', message: OPENAI_INCOMPLETE_MESSAGE });
    expect(planSettingsSave(loaded, { ...openai, openAiOcrModel: 'gpt-5.4-mini' })).toMatchObject({
      kind: 'save',
      keyChanged: false,
      aiChanged: true,
      webhooksChanged: false,
    });
  });

  it('保存済みの OpenAI のキーは空にできない(Gemini のままでも)', () => {
    const saved = { ...loaded, openAiApiKey: '••••1234' };
    expect(planSettingsSave(saved, { ...saved, openAiApiKey: ' ' })).toEqual({
      kind: 'error',
      message: 'OpenAI APIキーを空にすることはできません',
    });
  });
});
