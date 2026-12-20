import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage } from '../db/storage.js';
import { ensureProjectOwnership, requireAuth } from '../context.js';
import {
  analyzeSceneBottlenecks,
  computeOlsRegression,
  WARMUP_SECONDS,
  MIN_ANALYSIS_DURATION_SEC,
} from '../analysis/bottleneckAnalyzer.js';
import type { ProfileTier } from '../analysis/hardwareMatcher.js';

function getSinceIso(range: string | undefined): string | undefined {
  const now = Date.now();
  switch (range) {
    case '24h':
      return new Date(now - 24 * 3_600_000).toISOString();
    case '7d':
      return new Date(now - 7 * 86_400_000).toISOString();
    case '30d':
      return new Date(now - 30 * 86_400_000).toISOString();
    case '90d':
      return new Date(now - 90 * 86_400_000).toISOString();
    default:
      return undefined;
  }
}

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
  return s;
}

export function registerReportRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  // Optimizasyon Öncelik Listesi (UC-04, BÖ-01 ölçümü dahil)
  app.get('/v1/workspace/projects/:projectId/bottlenecks', { preHandler: requireAuth }, async (request, reply) => {
    const started = performance.now();
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const query = request.query as {
      build_version?: string;
      profile_tier?: string;
      range?: string;
    };

    const samples = storage.queryTelemetry({
      projectId: project.id,
      buildVersion: query.build_version,
      profileTier: query.profile_tier,
      sinceIso: getSinceIso(query.range),
    });

    const crashes = storage.listCrashCorrelations(project.id);
    const profiles = storage.listHardwareProfiles(project.id);
    const targetByTier: Partial<Record<ProfileTier, number>> = {};
    for (const p of profiles) targetByTier[p.tier_code] = p.target_frame_time_ms;

    const bottlenecks = analyzeSceneBottlenecks(samples, {
      targetFrameTimeByTier: targetByTier,
      crashes,
    });

    const stats = storage.getProjectTelemetryStats(project.id);
    const elapsedMs = Math.round((performance.now() - started) * 10) / 10;

    return reply.send({
      project: {
        id: project.id,
        name: project.name,
        engine_version: project.engine_version,
      },
      query_time_ms: elapsedMs,
      analyzed_rows: samples.length,
      total_project_rows: stats.total_rows,
      session_count: new Set(samples.map((s) => s.session_id)).size,
      memory_leak_count: bottlenecks.filter((b) => b.is_memory_leak).length,
      crash_count: crashes.length,
      build_versions: storage.getProjectBuildVersions(project.id),
      bottlenecks,
    });
  });

  // Sahne Zaman Serisi + OLS Regresyon Doğrusu + Sentry 60 sn Çökme İzi + Segment Kıyaslama (ECharts)
  app.get(
    '/v1/workspace/projects/:projectId/scenes/:sceneName/timeseries',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { projectId, sceneName } = request.params as { projectId: string; sceneName: string };
      const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
      if (!project) return;

      const query = request.query as { build_version?: string; profile_tier?: string };
      const allSceneRows = storage.queryTelemetry({
        projectId: project.id,
        buildVersion: query.build_version,
        sceneName: decodeURIComponent(sceneName),
      });

      const profiles = storage.listHardwareProfiles(project.id);
      const targetByTier: Partial<Record<ProfileTier, number>> = {};
      for (const p of profiles) targetByTier[p.tier_code] = p.target_frame_time_ms;

      const segmentComparison = analyzeSceneBottlenecks(allSceneRows, {
        targetFrameTimeByTier: targetByTier,
        crashes: storage.listCrashCorrelations(project.id, decodeURIComponent(sceneName)),
      });

      const activeTier = query.profile_tier && query.profile_tier !== 'ALL' ? query.profile_tier : 'HP-LOW';
      const filteredRows =
        allSceneRows.filter((r) => r.profile_tier === activeTier).length > 0
          ? allSceneRows.filter((r) => r.profile_tier === activeTier)
          : allSceneRows;

      // Grafik için en uzun temsilci oturumu seç
      const bySession = new Map<string, typeof filteredRows>();
      for (const r of filteredRows) {
        let arr = bySession.get(r.session_id);
        if (!arr) {
          arr = [];
          bySession.set(r.session_id, arr);
        }
        arr.push(r);
      }

      let repRows = filteredRows;
      let repSessionId = '';
      for (const [sid, arr] of bySession.entries()) {
        if (repSessionId === '' || arr.length > repRows.length) {
          repRows = arr;
          repSessionId = sid;
        }
      }

      const sortedRep = [...repRows].sort((a, b) => a.elapsed_scene_sec - b.elapsed_scene_sec);
      // En fazla 360 noktaya indirge (akıcı 60 FPS çizim + F8 takılmalarını koru)
      const stride = Math.max(1, Math.floor(sortedRep.length / 260));
      const chartPoints = sortedRep.filter((_, idx) => idx % stride === 0 || sortedRep[idx]!.user_hitch_flag === 1);

      const steadyPoints = sortedRep
        .filter((r) => r.elapsed_scene_sec > WARMUP_SECONDS)
        .map((r) => ({ x: r.elapsed_scene_sec, y: r.managed_ram_mb }));
      const maxSec = sortedRep.length > 0 ? sortedRep[sortedRep.length - 1]!.elapsed_scene_sec : 0;
      const ols = maxSec >= MIN_ANALYSIS_DURATION_SEC ? computeOlsRegression(steadyPoints) : null;

      const crashes = storage.listCrashCorrelations(project.id, decodeURIComponent(sceneName));

      return reply.send({
        scene_name: decodeURIComponent(sceneName),
        active_tier: activeTier,
        representative_session_id: repSessionId,
        warmup_seconds: WARMUP_SECONDS,
        min_analysis_duration_sec: MIN_ANALYSIS_DURATION_SEC,
        insufficient_duration: maxSec < MIN_ANALYSIS_DURATION_SEC,
        points: chartPoints.map((p) => ({
          elapsed_scene_sec: p.elapsed_scene_sec,
          managed_ram_mb: Math.round(p.managed_ram_mb * 10) / 10,
          vram_mb: Math.round(p.vram_mb * 10) / 10,
          frame_time_p95_ms: Math.round(p.frame_time_p95_ms * 10) / 10,
          fps_avg: Math.round(p.fps_avg * 10) / 10,
          draw_calls: p.draw_calls,
          user_hitch_flag: p.user_hitch_flag,
          event_timestamp: p.event_timestamp,
        })),
        ols_line: ols
          ? [
              { elapsed_scene_sec: WARMUP_SECONDS, predicted_ram_mb: Math.round((ols.intercept + ols.slopePerSec * WARMUP_SECONDS) * 10) / 10 },
              { elapsed_scene_sec: maxSec, predicted_ram_mb: Math.round((ols.intercept + ols.slopePerSec * maxSec) * 10) / 10 },
            ]
          : [],
        ols_summary: ols
          ? {
              slope_mb_per_min: Math.round(ols.slopeMbPerMin * 100) / 100,
              growth_10m_pct: Math.round(ols.growth10mPct * 100) / 100,
              r_squared: Math.round(ols.rSquared * 1000) / 1000,
            }
          : null,
        crashes,
        segment_comparison: segmentComparison,
      });
    },
  );

  // FR-4.4.8: UTF-8 CSV / JSON Dışa Aktarma
  app.get('/v1/workspace/projects/:projectId/bottlenecks/export', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const query = request.query as {
      format?: 'csv' | 'json';
      build_version?: string;
      profile_tier?: string;
    };

    const samples = storage.queryTelemetry({
      projectId: project.id,
      buildVersion: query.build_version,
      profileTier: query.profile_tier,
    });
    const crashes = storage.listCrashCorrelations(project.id);
    const profiles = storage.listHardwareProfiles(project.id);
    const targetByTier: Partial<Record<ProfileTier, number>> = {};
    for (const p of profiles) targetByTier[p.tier_code] = p.target_frame_time_ms;

    const rows = analyzeSceneBottlenecks(samples, { targetFrameTimeByTier: targetByTier, crashes });

    if (query.format === 'json') {
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="buildpulse_${project.name}_darbogaz.json"`);
      return reply.send({ exported_at: new Date().toISOString(), project: project.name, rows });
    }

    const headers = [
      'Sıra',
      'Sahne',
      'Donanım Segmenti',
      'Darboğaz Skoru',
      'Durum',
      'P95 Frame Time (ms)',
      'Hitch Oranı (%)',
      'Ortalama FPS',
      'Ortalama Draw Call',
      'OLS Eğimi (MB/dk)',
      '10 dk Bellek Artışı (%)',
      'Bellek Sızıntısı Etiketi',
      'Sentry Çökme Sayısı',
    ];
    const lines = [headers.join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.priority_rank,
          r.scene_name,
          r.profile_tier,
          r.bottleneck_score,
          r.severity_label,
          r.p95_frame_time_ms,
          r.hitch_rate_pct,
          r.avg_fps,
          r.avg_draw_calls,
          r.ols_slope_mb_per_min ?? '',
          r.mem_growth_10m_pct ?? '',
          r.leak_label,
          r.crash_count,
        ]
          .map(csvEscape)
          .join(','),
      );
    }

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="buildpulse_${project.name}_darbogaz.csv"`);
    return reply.send('\uFEFF' + lines.join('\r\n'));
  });
}
