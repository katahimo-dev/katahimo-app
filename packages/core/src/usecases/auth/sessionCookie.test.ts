import { describe, expect, it } from 'vitest';
import { decodeSessionCookie, encodeSessionCookie, issueSessionToken } from './sessionCookie';

describe('decodeSessionCookie', () => {
  const tenantId = '01890a5d-ac96-774b-bcce-b302099a8057';
  const rawToken = issueSessionToken();

  it('発行した値をそのまま読める', () => {
    expect(decodeSessionCookie(encodeSessionCookie(tenantId, rawToken))).toEqual({ tenantId, rawToken });
  });

  it('テナントIDを大文字に書き換えた Cookie は受け付けない(回数制限のキーを別の値にして数え直させない)', () => {
    expect(decodeSessionCookie(encodeSessionCookie(tenantId.toUpperCase(), rawToken))).toBeNull();
  });
});
