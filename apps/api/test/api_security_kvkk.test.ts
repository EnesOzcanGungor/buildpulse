import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BuildPulseStorage } from '../src/db/storage.js';
import { decryptSecretAesGcm } from '../src/security/crypto.js';

describe('Güvenlik, KVKK, Webhook ve Uyarı Cooldown Testleri', () => {
  let app: FastifyInstance;
  let storage: BuildPulseStorage;
  let tokenA = '';
  let tokenB = '';
  let projectAId = '';
  let ingestionKeyA = '';

  beforeAll(async () => {
    storage = new BuildPulseStorage({ memory: true });
    const built = await buildApp({ storage, logger: false });
    app = built.app;
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    storage.close();
  });

  it('UC-01: KVKK onaysız kayıt reddedilir, geçerli kayıt 201 ve 5 hatalı giriş 429 döndürür', async () => {
    const noConsent = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        full_name: 'Test Geliştirici',
        email: 'dev-a@example.com',
        password: 'Password123',
        kvkk_consent: false,
      },
    });
    expect(noConsent.statusCode).toBe(400);

    const regA = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        full_name: 'Dev Alpha',
        email: 'dev-a@example.com',
        password: 'Password123',
        kvkk_consent: true,
      },
    });
    expect(regA.statusCode).toBe(201);
    tokenA = (regA.json() as { token: string }).token;

    const regB = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        full_name: 'Dev Beta',
        email: 'dev-b@example.com',
        password: 'Password123',
        kvkk_consent: true,
      },
    });
    expect(regB.statusCode).toBe(201);
    tokenB = (regB.json() as { token: string }).token;

    // 5 ardışık hatalı giriş denemesi -> 5. denemede HTTP 429 kilitleme (FR-4.1.4)
    for (let i = 1; i <= 4; i++) {
      const fail = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: 'dev-b@example.com', password: 'WrongPassword1' },
      });
      expect(fail.statusCode).toBe(401);
    }
    const locked = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'dev-b@example.com', password: 'WrongPassword1' },
    });
    expect(locked.statusCode).toBe(429);
  });

  it('UC-02 & NFR-5.2.1: Proje oluşturma, BOLA 403 izolasyonu ve Ingestion Key yenileme', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/v1/workspace/projects',
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: { name: 'StudioA_Game' },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as {
      project: { id: string };
      ingestion_key_once: string;
      hardware_profiles: unknown[];
    };
    projectAId = created.project.id;
    ingestionKeyA = created.ingestion_key_once;
    expect(ingestionKeyA.startsWith('bp_live_')).toBe(true);
    expect(created.hardware_profiles).toHaveLength(3);

    // BOLA/IDOR: Dev Beta, Dev Alpha projesine erişememeli -> HTTP 403
    const bola = await app.inject({
      method: 'GET',
      url: `/v1/workspace/projects/${projectAId}/bottlenecks`,
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(bola.statusCode).toBe(403);

    // Anahtar yenileme: eski anahtar 403 ile reddedilmeli
    const oldKey = ingestionKeyA;
    const rotated = await app.inject({
      method: 'POST',
      url: `/v1/workspace/projects/${projectAId}/rotate-key`,
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(rotated.statusCode).toBe(200);
    ingestionKeyA = (rotated.json() as { ingestion_key_once: string }).ingestion_key_once;

    const samplePayload = {
      session_id: crypto.randomUUID(),
      build_version: '1.0.0',
      device_summary: {
        os_family: 'Windows 11',
        cpu_cores: 4,
        system_ram_mb: 8192,
        gpu_name: 'Iris Xe',
        gpu_vram_mb: -1,
        graphics_api: 'Direct3D11',
      },
      samples: [
        {
          timestamp_ms: Date.now(),
          scene_name: 'Level_03_NeonMarket',
          elapsed_scene_sec: 140,
          fps_avg: 22.0,
          frame_time_p95_ms: 48.0,
          managed_ram_mb: 1450.0,
          vram_mb: -1,
          draw_calls: 3600,
          user_hitch_flag: 1,
        },
      ],
    };

    const rejectedOld = await app.inject({
      method: 'POST',
      url: '/v1/telemetry/batch',
      headers: { 'X-Ingestion-Key': oldKey, 'Content-Type': 'application/json' },
      payload: samplePayload,
    });
    expect(rejectedOld.statusCode).toBe(403);
  });

  it('CI-3.3.2: Gzip telemetri paketi 202 döner, 64 KB üzeri paket 413 ile reddedilir', async () => {
    const payload = JSON.stringify({
      session_id: crypto.randomUUID(),
      build_version: '1.0.0',
      device_summary: {
        os_family: 'Windows 11',
        cpu_cores: 4,
        system_ram_mb: 8192,
        gpu_name: 'Vega 8',
        gpu_vram_mb: 2048,
        graphics_api: 'Direct3D11',
      },
      samples: [
        {
          timestamp_ms: Date.now(),
          scene_name: 'Level_03_NeonMarket',
          elapsed_scene_sec: 150,
          fps_avg: 21.5,
          frame_time_p95_ms: 51.2,
          managed_ram_mb: 1500.4,
          vram_mb: 1900,
          draw_calls: 3750,
          user_hitch_flag: 1,
        },
      ],
    });
    const gz = zlib.gzipSync(Buffer.from(payload, 'utf8'));
    const okRes = await app.inject({
      method: 'POST',
      url: '/v1/telemetry/batch',
      headers: {
        'X-Ingestion-Key': ingestionKeyA,
        'Content-Type': 'application/json',
        'Content-Encoding': 'gzip',
      },
      payload: gz,
    });
    expect(okRes.statusCode).toBe(202);

    const oversized = Buffer.alloc(65 * 1024, 0x61);
    const bigRes = await app.inject({
      method: 'POST',
      url: '/v1/telemetry/batch',
      headers: {
        'X-Ingestion-Key': ingestionKeyA,
        'Content-Type': 'application/json',
      },
      payload: oversized,
    });
    expect(bigRes.statusCode).toBe(413);
  });

  it('FR-4.6.2..4.6.5: SSRF engeli, AES-256-GCM şifreleme, maskeli okuma ve Sentry HMAC doğrulaması', async () => {
    // SSRF: 127.0.0.1 ve http:// engellenmeli
    const ssrf1 = await app.inject({
      method: 'PUT',
      url: `/v1/workspace/projects/${projectAId}/integrations`,
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: { discord_webhook_url: 'https://127.0.0.1/api/webhooks/evil' },
    });
    expect(ssrf1.statusCode).toBe(400);

    const ssrf2 = await app.inject({
      method: 'PUT',
      url: `/v1/workspace/projects/${projectAId}/integrations`,
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: { discord_webhook_url: 'http://discord.com/api/webhooks/123/abc' },
    });
    expect(ssrf2.statusCode).toBe(400);

    const validDiscord = 'https://discord.com/api/webhooks/1234567890/secretTokenABCD';
    const sentrySecret = 'super_sentry_hmac_secret_2026';
    const saved = await app.inject({
      method: 'PUT',
      url: `/v1/workspace/projects/${projectAId}/integrations`,
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: {
        discord_webhook_url: validDiscord,
        sentry_org_slug: 'studio-a',
        sentry_project_slug: 'game-a',
        sentry_webhook_secret: sentrySecret,
      },
    });
    expect(saved.statusCode).toBe(200);

    // DB'de düz metin olmamalı, AES-256-GCM ile şifreli olmalı
    const rawRow = storage.getIntegration(projectAId)!;
    expect(rawRow.discord_webhook_enc).not.toContain('discord.com');
    expect(decryptSecretAesGcm(rawRow.discord_webhook_enc!)).toBe(validDiscord);

    // API yanıtında maskeli dönmeli
    const viewRes = await app.inject({
      method: 'GET',
      url: `/v1/workspace/projects/${projectAId}/integrations`,
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect((viewRes.json() as { discord_webhook_masked: string }).discord_webhook_masked).toBe('••••••••ABCD');

    // Geçersiz Sentry HMAC -> 401
    const bodyStr = JSON.stringify({
      event_id: 'evt_test_1',
      exception_type: 'OutOfMemoryException',
      scene_tag: 'Level_03_NeonMarket',
      release_version: '1.0.0',
    });
    const badSig = await app.inject({
      method: 'POST',
      url: `/v1/webhooks/sentry/${projectAId}`,
      headers: { 'Content-Type': 'application/json', 'Sentry-Hook-Signature': 'deadbeef' },
      payload: bodyStr,
    });
    expect(badSig.statusCode).toBe(401);

    // Geçerli Sentry HMAC -> 202 korelasyon kaydı
    const goodSig = crypto.createHmac('sha256', sentrySecret).update(bodyStr).digest('hex');
    const okHook = await app.inject({
      method: 'POST',
      url: `/v1/webhooks/sentry/${projectAId}`,
      headers: { 'Content-Type': 'application/json', 'Sentry-Hook-Signature': goodSig },
      payload: bodyStr,
    });
    expect(okHook.statusCode).toBe(202);
    expect((okHook.json() as { crash: { pre_crash_peak_ram_mb: number } }).crash.pre_crash_peak_ram_mb).toBeGreaterThan(1000);
  });

  it('UC-05 & BR-5.4.1: Cooldown tekrarlama önleme ve 90 gün KVKK TTL imha testi', async () => {
    const ruleRes = await app.inject({
      method: 'POST',
      url: `/v1/workspace/projects/${projectAId}/alerts`,
      headers: { Authorization: `Bearer ${tokenA}` },
      payload: {
        rule_name: 'NeonMarket P95 Alarmı',
        scene_filter: 'Level_03_NeonMarket',
        profile_tier: 'HP-LOW',
        metric_type: 'P95_FRAME_TIME_MS',
        threshold_value: 33.3,
        cooldown_minutes: 15,
      },
    });
    expect(ruleRes.statusCode).toBe(201);

    // 1. paket -> uyarı üretir
    await app.inject({
      method: 'POST',
      url: '/v1/telemetry/batch',
      headers: { 'X-Ingestion-Key': ingestionKeyA, 'Content-Type': 'application/json' },
      payload: {
        session_id: crypto.randomUUID(),
        build_version: '1.0.0',
        device_summary: { os_family: 'Windows 11', cpu_cores: 4, system_ram_mb: 8192, gpu_name: 'Iris Xe', gpu_vram_mb: -1, graphics_api: 'DX11' },
        samples: [{ timestamp_ms: Date.now(), scene_name: 'Level_03_NeonMarket', elapsed_scene_sec: 160, fps_avg: 19, frame_time_p95_ms: 52, managed_ram_mb: 1600, draw_calls: 3700, user_hitch_flag: 1 }],
      },
    });

    // 2. paket (15 dk cooldown içinde) -> ikinci uyarı üretmemeli!
    await app.inject({
      method: 'POST',
      url: '/v1/telemetry/batch',
      headers: { 'X-Ingestion-Key': ingestionKeyA, 'Content-Type': 'application/json' },
      payload: {
        session_id: crypto.randomUUID(),
        build_version: '1.0.0',
        device_summary: { os_family: 'Windows 11', cpu_cores: 4, system_ram_mb: 8192, gpu_name: 'Iris Xe', gpu_vram_mb: -1, graphics_api: 'DX11' },
        samples: [{ timestamp_ms: Date.now(), scene_name: 'Level_03_NeonMarket', elapsed_scene_sec: 165, fps_avg: 18, frame_time_p95_ms: 55, managed_ram_mb: 1610, draw_calls: 3800, user_hitch_flag: 0 }],
      },
    });

    const logs = storage.listAlertLogs(projectAId);
    expect(logs).toHaveLength(1);

    // BR-5.4.1: 91 günlük kayıt TTL tarafından silinmeli
    storage.insertTelemetryBatch([
      {
        project_id: projectAId,
        session_id: 'old-session',
        build_version: '0.1.0',
        engine_version: 'Unity 6',
        scene_name: 'OldScene',
        profile_tier: 'HP-LOW',
        os_family: 'Windows 11',
        cpu_cores: 4,
        system_ram_mb: 8192,
        gpu_name: 'Iris',
        gpu_vram_mb: -1,
        graphics_api: 'DX11',
        elapsed_scene_sec: 100,
        fps_avg: 30,
        frame_time_p95_ms: 33,
        managed_ram_mb: 800,
        vram_mb: -1,
        draw_calls: 900,
        user_hitch_flag: 0,
        event_timestamp: new Date(Date.now() - 91 * 86_400_000).toISOString(),
      },
    ]);
    const purged = storage.enforceKvkkTtl(90);
    expect(purged).toBe(1);
  });
});
