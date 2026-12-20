import { randomBytes } from 'node:crypto';
import { provisionTenant, registerStaff, saveGoogleChatWebhookSettings } from '@katahimo/core/usecases';
import { closeDatabase, createDatabase } from '@katahimo/db';
import { DrizzleTenantDirectory, DrizzleTenantProvisioning } from '@katahimo/db/repositories';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createContainer } from './container';
import { loadEnv } from './env';

/**
 * Google Chat の通知先はテナントが保存した Webhook だけ(マルチテナントなので、テナントをまたいで共有する
 * 既定の送信先は持たない。環境変数に昔の GCHAT_*_WEBHOOK_URL が残っていても使わない)。
 */
const SHARED_URL = 'https://chat.googleapis.com/v1/spaces/SHARED/messages?key=k&token=t';
const env = loadEnv({
  ...process.env,
  NODE_ENV: 'test',
  SCHEDULE_PROVIDER: 'noop',
  MIRROR_TO_GOOGLE_SHEETS: 'false',
  SESSION_SECRET: process.env.SESSION_SECRET ?? 'integration-test-session-secret',
  SECRET_BOX_LOCAL_KEY: process.env.SECRET_BOX_LOCAL_KEY ?? 'a'.repeat(64),
  GCHAT_REPORT_WEBHOOK_URL: SHARED_URL,
  GCHAT_RECEIPT_WEBHOOK_URL: SHARED_URL,
});
const appDb = createDatabase(env.DATABASE_URL, { max: 2 });
const ownerDb = createDatabase(process.env.MIGRATION_DATABASE_URL ?? '', { max: 1, onnotice: () => {} });
const container = createContainer(env, appDb);

async function createTenant(): Promise<{ tenantId: string; adminId: string }> {
  const slug = `ntf-${randomBytes(4).toString('hex')}`;
  const { tenant } = await provisionTenant(
    { tenants: new DrizzleTenantDirectory(ownerDb), provisioning: new DrizzleTenantProvisioning(ownerDb) },
    { slug, name: '通知 結合テスト' },
  );
  const admin = await registerStaff(container, {
    tenantId: tenant.id,
    name: '管理 太郎',
    email: `admin-${slug}@example.com`,
    password: 'integration-pass-1',
    role: 'admin',
  });
  return { tenantId: tenant.id, adminId: admin.id };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closeDatabase(appDb);
  await closeDatabase(ownerDb);
});

describe('Google Chat の通知先', () => {
  it('Webhook を保存していないテナントには送らない(共有の既定の送信先へは送らない)。保存したテナントは自分の URL へ送る', async () => {
    const sentTo: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        sentTo.push(String(url));
        return new Response(null, { status: 200 });
      }),
    );
    const unsaved = await createTenant();
    const saved = await createTenant();
    const ownUrl = 'https://chat.googleapis.com/v1/spaces/OWN/messages?key=k&token=t';
    expect(
      await saveGoogleChatWebhookSettings(
        container,
        { tenantId: saved.tenantId, staffId: saved.adminId, role: 'admin' },
        ownUrl,
        ownUrl,
      ),
    ).toMatchObject({ ok: true, changed: true });

    expect(await container.notifier.notify(unsaved.tenantId, 'report', '日報の本文')).toEqual({
      status: 'not_configured',
    });
    expect(await container.notifier.notify(unsaved.tenantId, 'receipt', '領収書')).toEqual({
      status: 'not_configured',
    });
    expect(await container.notifier.notify(saved.tenantId, 'report', '日報の本文')).toEqual({
      status: 'sent',
    });
    expect(sentTo).toEqual([ownUrl]);
  });
});
