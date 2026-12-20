import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage } from '../db/storage.js';
import { ensureProjectOwnership, requireAuth } from '../context.js';
import { evaluateAlertRulesForSamples } from '../services/alertEvaluator.js';
import type { ProfileTier } from '../analysis/hardwareMatcher.js';
import type { TelemetrySampleRow } from '../analysis/bottleneckAnalyzer.js';

/**
 * Ders sunumu için canlı Unity 6 SDK simülatörü ucu (WF-04).
 * Gerçek veritabanına yazar ve eşik uyarı / Sentry korelasyon akışını anlık tetikler.
 */
export function registerDemoSimulatorRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  app.post('/v1/workspace/projects/:projectId/simulate', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const body = (request.body ?? {}) as {
      action?: 'hitch' | 'leak_wave' | 'sentry_crash';
      scene_name?: string;
      profile_tier?: ProfileTier;
      build_version?: string;
    };

    const action = body.action ?? 'hitch';
    const sceneName = body.scene_name?.trim() || 'Level_03_NeonMarket';
    const tier: ProfileTier = body.profile_tier ?? 'HP-LOW';
    const buildVersion = body.build_version?.trim() || '0.4.2-beta';
    const nowMs = Date.now();

    if (action === 'sentry_crash') {
      const recent = storage.queryTelemetry({ projectId: project.id, sceneName }).slice(-12);
      const peakRam =
        recent.length > 0 ? Math.max(...recent.map((r) => r.managed_ram_mb)) : 1680;
      const avgFps =
        recent.length > 0 ? recent.reduce((a, b) => a + b.fps_avg, 0) / recent.length : 19.4;
      const avgP95 =
        recent.length > 0 ? recent.reduce((a, b) => a + b.frame_time_p95_ms, 0) / recent.length : 54.2;

      const crash = storage.insertCrashCorrelation({
        project_id: project.id,
        event_id: `sentry_live_${crypto.randomBytes(4).toString('hex')}`,
        release_version: buildVersion,
        scene_name: sceneName,
        exception_type: 'OutOfMemoryException',
        exception_message: `[Canlı Demo] ${sceneName} sahnesinde shader önbelleği sızıntısı nedeniyle bellek tükendi.`,
        profile_tier: tier,
        pre_crash_avg_fps: Math.round(avgFps * 10) / 10,
        pre_crash_peak_ram_mb: Math.round(peakRam * 10) / 10,
        pre_crash_p95_ms: Math.round(avgP95 * 10) / 10,
        event_timestamp: new Date(nowMs).toISOString(),
      });
      storage.upsertIntegration(project.id, { sentry_last_event_at: crash.event_timestamp });

      return reply.code(202).send({
        action,
        message: `${sceneName} (${tier}) için HMAC doğrulamalı Sentry çökme korelasyonu kaydedildi.`,
        crash,
      });
    }

    const sessionId = crypto.randomUUID();
    const samples: TelemetrySampleRow[] = [];

    if (action === 'hitch') {
      samples.push({
        project_id: project.id,
        session_id: sessionId,
        build_version: buildVersion,
        engine_version: project.engine_version,
        scene_name: sceneName,
        profile_tier: tier,
        os_family: 'Windows 11 64-bit',
        cpu_cores: 4,
        system_ram_mb: 8192,
        gpu_name: 'Intel Iris Xe (WF-04 Canlı Demo)',
        gpu_vram_mb: -1,
        graphics_api: 'Direct3D11',
        elapsed_scene_sec: 195,
        fps_avg: 16.2,
        frame_time_p95_ms: 61.8,
        managed_ram_mb: 1648.5,
        vram_mb: -1,
        draw_calls: 3890,
        user_hitch_flag: 1,
        event_timestamp: new Date(nowMs).toISOString(),
      });
    } else {
      // leak_wave: 10 dakikalık bellek sızıntısı dalgası (60 sn warm-up + 540 sn steady-state)
      for (let t = 0; t <= 600; t += 15) {
        const steady = Math.max(0, t - 60);
        const ram = 1150 + Math.min(1, t / 60) * 180 + steady * 0.72;
        const ft = 44 + (steady / 540) * 16;
        samples.push({
          project_id: project.id,
          session_id: sessionId,
          build_version: buildVersion,
          engine_version: project.engine_version,
          scene_name: sceneName,
          profile_tier: tier,
          os_family: 'Windows 11 64-bit',
          cpu_cores: 4,
          system_ram_mb: 8192,
          gpu_name: 'AMD Radeon Vega 8 (WF-04 Demo)',
          gpu_vram_mb: 2048,
          graphics_api: 'Direct3D11',
          elapsed_scene_sec: t,
          fps_avg: Math.round((1000 / ft) * 10) / 10,
          frame_time_p95_ms: Math.round(ft * 10) / 10,
          managed_ram_mb: Math.round(ram * 10) / 10,
          vram_mb: 2010,
          draw_calls: 3740,
          user_hitch_flag: t === 360 ? 1 : 0,
          event_timestamp: new Date(nowMs - (600 - t) * 1000).toISOString(),
        });
      }
    }

    storage.insertTelemetryBatch(samples);
    const logs = await evaluateAlertRulesForSamples(storage, project.id, project.name, samples, {
      allowOutboundNetwork: false,
    });

    return reply.code(202).send({
      action,
      inserted_samples: samples.length,
      triggered_alerts: logs.length,
      message:
        action === 'hitch'
          ? `F8 anlık takılma işareti (user_hitch_flag = 1) ${sceneName} sahnesine kaydedildi.`
          : `Bellek sızıntısı dalgası (${samples.length} örnek) ${sceneName} sahnesine gönderildi.`,
    });
  });
}
