import crypto from 'node:crypto';
import type { BuildPulseStorage } from '../db/storage.js';
import { encryptSecretAesGcm, generateIngestionKey, hashPassword } from '../security/crypto.js';
import { DEFAULT_HARDWARE_PROFILES, type ProfileTier } from '../analysis/hardwareMatcher.js';
import type { TelemetrySampleRow } from '../analysis/bottleneckAnalyzer.js';

export const DEMO_USER_EMAIL = 'demo@buildpulse.dev';
export const DEMO_USER_PASSWORD = 'BuildPulse2026!';
export const DEMO_SENTRY_SECRET = 'bp_sentry_demo_hmac_secret_2026';

// Deterministik sahte rastgele sayı üreteci (her makinede tutarlı demo verisi)
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface DeviceTemplate {
  tier: ProfileTier;
  os_family: string;
  cpu_cores: number;
  system_ram_mb: number;
  gpu_name: string;
  gpu_vram_mb: number;
  graphics_api: string;
}

const DEVICES: DeviceTemplate[] = [
  { tier: 'HP-LOW', os_family: 'Windows 10 64-bit', cpu_cores: 4, system_ram_mb: 8192, gpu_name: 'Intel Iris Xe Graphics', gpu_vram_mb: -1, graphics_api: 'Direct3D11' },
  { tier: 'HP-LOW', os_family: 'Windows 11 64-bit', cpu_cores: 4, system_ram_mb: 8192, gpu_name: 'AMD Radeon Vega 8', gpu_vram_mb: 2048, graphics_api: 'Direct3D11' },
  { tier: 'HP-MID', os_family: 'Windows 11 64-bit', cpu_cores: 6, system_ram_mb: 16384, gpu_name: 'NVIDIA GeForce RTX 3050', gpu_vram_mb: 6144, graphics_api: 'Direct3D12' },
  { tier: 'HP-MID', os_family: 'Ubuntu 22.04 64-bit', cpu_cores: 8, system_ram_mb: 16384, gpu_name: 'NVIDIA GeForce GTX 1660 Ti', gpu_vram_mb: 6144, graphics_api: 'Vulkan' },
  { tier: 'HP-HIGH', os_family: 'Windows 11 64-bit', cpu_cores: 12, system_ram_mb: 32768, gpu_name: 'NVIDIA GeForce RTX 4070', gpu_vram_mb: 12288, graphics_api: 'Direct3D12' },
  { tier: 'HP-HIGH', os_family: 'SteamOS 64-bit', cpu_cores: 16, system_ram_mb: 32768, gpu_name: 'AMD Radeon RX 7800 XT', gpu_vram_mb: 16384, graphics_api: 'Vulkan' },
];

interface SceneProfile {
  name: string;
  durationSec: number;
  baseRamMb: number;
  warmupSpikeMb: number;
  leakRateMbPerSec: number; // 0 = temiz sahne
  baseDrawCalls: Record<ProfileTier, number>;
  baseFrameTimeMs: Record<ProfileTier, number>;
  hitchProbability: Record<ProfileTier, number>;
  gcSawtoothAmpMb: number;
}

const CYBER_SCENES: SceneProfile[] = [
  {
    name: 'Level_03_NeonMarket',
    durationSec: 600,
    baseRamMb: 1120,
    warmupSpikeMb: 280,
    leakRateMbPerSec: 0.56, // ~%24 artış / 10 dk -> Bellek Sızıntısı Şüphesi + Yüksek P95
    baseDrawCalls: { 'HP-LOW': 3450, 'HP-MID': 3180, 'HP-HIGH': 2950 },
    baseFrameTimeMs: { 'HP-LOW': 47.5, 'HP-MID': 25.8, 'HP-HIGH': 12.1 },
    hitchProbability: { 'HP-LOW': 0.28, 'HP-MID': 0.08, 'HP-HIGH': 0.02 },
    gcSawtoothAmpMb: 38,
  },
  {
    name: 'Level_05_CitadelSiege',
    durationSec: 540,
    baseRamMb: 1240,
    warmupSpikeMb: 220,
    leakRateMbPerSec: 0.02, // Sızıntı yok ama aşırı Draw Call & CPU darboğazı
    baseDrawCalls: { 'HP-LOW': 4620, 'HP-MID': 4210, 'HP-HIGH': 3890 },
    baseFrameTimeMs: { 'HP-LOW': 43.2, 'HP-MID': 24.5, 'HP-HIGH': 11.4 },
    hitchProbability: { 'HP-LOW': 0.24, 'HP-MID': 0.11, 'HP-HIGH': 0.03 },
    gcSawtoothAmpMb: 25,
  },
  {
    name: 'Level_04_SubwayChase',
    durationSec: 480,
    baseRamMb: 980,
    warmupSpikeMb: 180,
    leakRateMbPerSec: 0.24, // ~%14,7 - sınırda izlenmeli
    baseDrawCalls: { 'HP-LOW': 2250, 'HP-MID': 2100, 'HP-HIGH': 1950 },
    baseFrameTimeMs: { 'HP-LOW': 31.8, 'HP-MID': 16.9, 'HP-HIGH': 8.2 },
    hitchProbability: { 'HP-LOW': 0.09, 'HP-MID': 0.03, 'HP-HIGH': 0.01 },
    gcSawtoothAmpMb: 22,
  },
  {
    name: 'Level_01_TrainingHub',
    durationSec: 480,
    baseRamMb: 860,
    warmupSpikeMb: 190, // İlk 60 sn ağır yükleme ama 60 sn sonrası sabit -> yanlış pozitif olmamalı!
    leakRateMbPerSec: 0,
    baseDrawCalls: { 'HP-LOW': 1180, 'HP-MID': 1120, 'HP-HIGH': 1080 },
    baseFrameTimeMs: { 'HP-LOW': 22.1, 'HP-MID': 12.6, 'HP-HIGH': 6.4 },
    hitchProbability: { 'HP-LOW': 0.02, 'HP-MID': 0.01, 'HP-HIGH': 0.0 },
    gcSawtoothAmpMb: 18,
  },
  {
    name: 'Level_02_ShortCutscene',
    durationSec: 95, // BR-5.4.4: < 120 sn -> "Yetersiz Oturum Süresi (< 2 dk)"
    baseRamMb: 900,
    warmupSpikeMb: 250,
    leakRateMbPerSec: 0.9,
    baseDrawCalls: { 'HP-LOW': 1420, 'HP-MID': 1350, 'HP-HIGH': 1290 },
    baseFrameTimeMs: { 'HP-LOW': 24.4, 'HP-MID': 13.8, 'HP-HIGH': 7.1 },
    hitchProbability: { 'HP-LOW': 0.03, 'HP-MID': 0.01, 'HP-HIGH': 0.0 },
    gcSawtoothAmpMb: 12,
  },
];

export async function seedDemoDatabase(
  storage: BuildPulseStorage,
  options?: { targetRows?: number; force?: boolean },
): Promise<{ seeded: boolean; rowsInserted: number; projectId: string | null }> {
  const existingUser = storage.getUserByEmail(DEMO_USER_EMAIL);
  if (existingUser && !options?.force) {
    if (existingUser.full_name !== 'Demo Stüdyo') {
      storage.pg.prepare("UPDATE developer_users SET full_name = 'Demo Stüdyo' WHERE id = ?").run(existingUser.id);
    }
    storage.ch
      .prepare(
        "UPDATE crash_correlations SET exception_message = REPLACE(exception_message, '[Canlı Demo] ', '') WHERE exception_message LIKE '[Canlı Demo]%'",
      )
      .run();
    storage.ch
      .prepare("UPDATE telemetry_events SET gpu_name = 'Intel Iris Xe Graphics' WHERE gpu_name LIKE '%WF-04%'")
      .run();
    const projects = storage.listProjectsByOwner(existingUser.id);
    if (projects.length > 0) {
      const stats = storage.getProjectTelemetryStats(projects[0]!.id);
      return { seeded: false, rowsInserted: stats.total_rows, projectId: projects[0]!.id };
    }
  }

  const rng = createRng(20261220);
  const passwordHash = await hashPassword(DEMO_USER_PASSWORD);
  const user =
    existingUser ??
    storage.createUser({
      id: '11111111-1111-4111-8111-111111111111',
      full_name: 'Demo Stüdyo',
      email: DEMO_USER_EMAIL,
      password_hash: passwordHash,
    });

  // 1. Pilot Proje: CyberRunner_Alpha (50.000+ satır -> BÖ-01 performans testi hazır)
  const k1 = generateIngestionKey();
  const p1 = storage.createProject({
    id: '22222222-2222-4222-8222-222222222222',
    owner_user_id: user.id,
    name: 'CyberRunner_Alpha',
    engine_version: 'Unity 6 LTS (6000.0.34f1)',
    target_platform: 'Windows/Linux PC',
    ingestion_key_hash: k1.keyHash,
    ingestion_key_prefix: k1.keyPrefix,
  });
  for (const dp of DEFAULT_HARDWARE_PROFILES) storage.upsertHardwareProfile(p1.id, dp);

  // 2. Pilot Proje: Anatolia_Odyssey
  const k2 = generateIngestionKey();
  const p2 = storage.createProject({
    id: '33333333-3333-4333-8333-333333333333',
    owner_user_id: user.id,
    name: 'Anatolia_Odyssey',
    engine_version: 'Unity 6 LTS (6000.2.6f2)',
    target_platform: 'Windows/Linux PC',
    ingestion_key_hash: k2.keyHash,
    ingestion_key_prefix: k2.keyPrefix,
  });
  for (const dp of DEFAULT_HARDWARE_PROFILES) storage.upsertHardwareProfile(p2.id, dp);

  // Dış servis entegrasyonları (şifreli AES-256-GCM)
  storage.upsertIntegration(p1.id, {
    discord_webhook_enc: encryptSecretAesGcm('https://discord.com/api/webhooks/123456789012345678/demo-buildpulse-webhook-9x2k'),
    discord_last_status: 204,
    discord_last_checked_at: new Date().toISOString(),
    smtp_recipient_enc: encryptSecretAesGcm('ekip@cyberrunner.studio'),
    smtp_last_status: 250,
    smtp_last_checked_at: new Date().toISOString(),
    sentry_org_slug: 'buildpulse-demo',
    sentry_project_slug: 'cyberrunner-alpha',
    sentry_webhook_secret_enc: encryptSecretAesGcm(DEMO_SENTRY_SECRET),
    sentry_last_event_at: new Date(Date.now() - 35 * 60_000).toISOString(),
  });

  // Eşik kuralları (UC-05)
  const r1 = storage.createAlertRule({
    project_id: p1.id,
    rule_name: 'Düşük Segment Kritik Kare Süresi',
    scene_filter: 'Level_03_NeonMarket',
    profile_tier: 'HP-LOW',
    metric_type: 'P95_FRAME_TIME_MS',
    threshold_value: 33.3,
    cooldown_minutes: 15,
    is_active: 1,
  });
  const r2 = storage.createAlertRule({
    project_id: p1.id,
    rule_name: 'Kararlı Durum Bellek Sızıntısı (> %15)',
    scene_filter: '*',
    profile_tier: 'ALL',
    metric_type: 'MEM_SLOPE_10M_PCT',
    threshold_value: 15.0,
    cooldown_minutes: 30,
    is_active: 1,
  });
  storage.createAlertRule({
    project_id: p1.id,
    rule_name: 'Yüksek Draw Call Limiti',
    scene_filter: '*',
    profile_tier: 'HP-LOW',
    metric_type: 'AVG_DRAW_CALLS',
    threshold_value: 3500,
    cooldown_minutes: 15,
    is_active: 1,
  });

  storage.insertAlertLog({
    rule_id: r1.id,
    project_id: p1.id,
    scene_name: 'Level_03_NeonMarket',
    profile_tier: 'HP-LOW',
    metric_type: 'P95_FRAME_TIME_MS',
    measured_value: 49.4,
    threshold_value: 33.3,
    channel: 'DISCORD_WEBHOOK',
    delivery_status: 'DELIVERED',
    http_status_code: 204,
    message_preview: '[BuildPulse Uyarı] CyberRunner_Alpha · Level_03_NeonMarket (HP-LOW): P95 Kare Süresi (ms) = 49,4 (Eşik: 33,3)',
    triggered_at: new Date(Date.now() - 40 * 60_000).toISOString(),
  });
  storage.insertAlertLog({
    rule_id: r2.id,
    project_id: p1.id,
    scene_name: 'Level_03_NeonMarket',
    profile_tier: 'HP-LOW',
    metric_type: 'MEM_SLOPE_10M_PCT',
    measured_value: 23.8,
    threshold_value: 15.0,
    channel: 'DISCORD_WEBHOOK',
    delivery_status: 'DELIVERED',
    http_status_code: 204,
    message_preview: '[BuildPulse Uyarı] CyberRunner_Alpha · Level_03_NeonMarket (HP-LOW): 10 dk Bellek Artış Eğimi (%) = 23,8 (Eşik: 15,0)',
    triggered_at: new Date(Date.now() - 28 * 60_000).toISOString(),
  });

  // 24 testçi oturumu x 5 sahne -> ~52.800 satır (CyberRunner_Alpha) + ~1.800 satır (Anatolia_Odyssey)
  const sessionsCount = options?.targetRows && options.targetRows < 10000 ? 6 : 24;
  const stepSec = options?.targetRows && options.targetRows < 10000 ? 5 : 1;
  const nowMs = Date.now();
  const batch: TelemetrySampleRow[] = [];

  for (let sIdx = 0; sIdx < sessionsCount; sIdx++) {
    const dev = DEVICES[sIdx % DEVICES.length]!;
    const buildVersion = sIdx < sessionsCount - 4 ? '0.4.2-beta' : '0.4.1-alpha';
    const sessionStartMs = nowMs - (sessionsCount - sIdx) * 3_600_000;

    for (const scene of CYBER_SCENES) {
      const sessionId = crypto.randomUUID();
      let sceneOffsetMs = sessionStartMs;
      for (let t = 0; t <= scene.durationSec; t += stepSec) {
        const warmupRatio = Math.min(1, t / 60);
        const steadySec = Math.max(0, t - 60);
        const sawtooth = ((steadySec % 45) / 45) * scene.gcSawtoothAmpMb;
        const ramMb =
          scene.baseRamMb +
          warmupRatio * scene.warmupSpikeMb +
          steadySec * scene.leakRateMbPerSec +
          sawtooth +
          (rng() - 0.5) * 14;

        const isHitch = rng() < scene.hitchProbability[dev.tier];
        const ftBase = scene.baseFrameTimeMs[dev.tier];
        const frameTime = Math.max(4, ftBase + (rng() - 0.45) * 5.2 + (isHitch ? 18 + rng() * 14 : 0));
        const fps = Math.max(8, Math.min(240, 1000 / frameTime));
        const drawCalls = Math.max(
          200,
          Math.round(scene.baseDrawCalls[dev.tier] + (rng() - 0.5) * 280),
        );
        const userHitchFlag = isHitch && rng() < 0.08 ? 1 : 0;

        batch.push({
          project_id: p1.id,
          session_id: sessionId,
          build_version: buildVersion,
          engine_version: p1.engine_version,
          scene_name: scene.name,
          profile_tier: dev.tier,
          os_family: dev.os_family,
          cpu_cores: dev.cpu_cores,
          system_ram_mb: dev.system_ram_mb,
          gpu_name: dev.gpu_name,
          gpu_vram_mb: dev.gpu_vram_mb,
          graphics_api: dev.graphics_api,
          elapsed_scene_sec: t,
          fps_avg: Math.round(fps * 10) / 10,
          frame_time_p95_ms: Math.round(frameTime * 100) / 100,
          managed_ram_mb: Math.round(ramMb * 10) / 10,
          vram_mb: dev.gpu_vram_mb > 0 ? Math.round((dev.gpu_vram_mb * 0.45 + (ramMb - 800) * 1.1) * 10) / 10 : -1,
          draw_calls: drawCalls,
          user_hitch_flag: userHitchFlag,
          event_timestamp: new Date(sceneOffsetMs + t * 1000).toISOString(),
        });

        if (batch.length >= 2500) {
          storage.insertTelemetryBatch(batch);
          batch.length = 0;
        }
      }
      sceneOffsetMs += scene.durationSec * 1000;
    }
  }

  // İkinci pilot proje: Anatolia_Odyssey
  for (let i = 0; i < 3; i++) {
    const dev = DEVICES[i * 2]!;
    const sid = crypto.randomUUID();
    for (const sc of [
      { name: 'Cappadocia_Balloons', baseRam: 1050, leak: 0.35, ft: 39.2, dc: 3120 },
      { name: 'Ephesus_Library', baseRam: 920, leak: 0.01, ft: 22.4, dc: 1450 },
    ]) {
      for (let t = 0; t <= 420; t += 5) {
        const ft = sc.ft + (rng() - 0.5) * 4;
        batch.push({
          project_id: p2.id,
          session_id: sid,
          build_version: '0.2.0-alpha',
          engine_version: p2.engine_version,
          scene_name: sc.name,
          profile_tier: dev.tier,
          os_family: dev.os_family,
          cpu_cores: dev.cpu_cores,
          system_ram_mb: dev.system_ram_mb,
          gpu_name: dev.gpu_name,
          gpu_vram_mb: dev.gpu_vram_mb,
          graphics_api: dev.graphics_api,
          elapsed_scene_sec: t,
          fps_avg: Math.round((1000 / Math.max(5, ft)) * 10) / 10,
          frame_time_p95_ms: Math.round(ft * 10) / 10,
          managed_ram_mb: Math.round((sc.baseRam + Math.min(1, t / 60) * 120 + Math.max(0, t - 60) * sc.leak) * 10) / 10,
          vram_mb: dev.gpu_vram_mb > 0 ? 2800 : -1,
          draw_calls: Math.round(sc.dc + (rng() - 0.5) * 180),
          user_hitch_flag: 0,
          event_timestamp: new Date(nowMs - 7200_000 + t * 1000).toISOString(),
        });
      }
    }
  }

  if (batch.length > 0) {
    storage.insertTelemetryBatch(batch);
  }

  // Sentry çökme korelasyonu örneği (Level_03_NeonMarket — 60 sn çökme öncesi izi)
  storage.insertCrashCorrelation({
    project_id: p1.id,
    event_id: 'sentry_evt_98f4a2b1',
    release_version: '0.4.2-beta',
    scene_name: 'Level_03_NeonMarket',
    exception_type: 'OutOfMemoryException',
    exception_message: 'Could not allocate dynamic mesh buffer (148 MB) during NeonMarket particle spawn.',
    profile_tier: 'HP-LOW',
    pre_crash_avg_fps: 20.8,
    pre_crash_peak_ram_mb: 1742.5,
    pre_crash_p95_ms: 52.4,
    event_timestamp: new Date(nowMs - 35 * 60_000).toISOString(),
  });

  const stats = storage.getProjectTelemetryStats(p1.id);
  return { seeded: true, rowsInserted: stats.total_rows, projectId: p1.id };
}
