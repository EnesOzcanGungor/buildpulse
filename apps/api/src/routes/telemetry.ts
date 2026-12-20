import zlib from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage } from '../db/storage.js';
import { hashIngestionKey } from '../security/crypto.js';
import { matchHardwareProfile, type DeviceSummary } from '../analysis/hardwareMatcher.js';
import type { TelemetrySampleRow } from '../analysis/bottleneckAnalyzer.js';
import { evaluateAlertRulesForSamples } from '../services/alertEvaluator.js';

const MAX_COMPRESSED_BYTES = 64 * 1024; // CI-3.3.2: 64 KB üst sınırı

const telemetryBatchSchema = {
  body: {
    type: 'object',
    required: ['session_id', 'build_version', 'device_summary', 'samples'],
    additionalProperties: false,
    properties: {
      session_id: { type: 'string', minLength: 8, maxLength: 64 },
      build_version: { type: 'string', minLength: 1, maxLength: 64 },
      engine_version: { type: 'string', maxLength: 64 },
      device_summary: {
        type: 'object',
        required: ['os_family', 'cpu_cores', 'system_ram_mb', 'gpu_name', 'gpu_vram_mb', 'graphics_api'],
        properties: {
          os_family: { type: 'string', minLength: 1, maxLength: 80 },
          cpu_cores: { type: 'integer', minimum: 1, maximum: 256 },
          system_ram_mb: { type: 'integer', minimum: 512, maximum: 2097152 },
          gpu_name: { type: 'string', minLength: 1, maxLength: 120 },
          gpu_vram_mb: { type: 'integer', minimum: -1, maximum: 524288 },
          graphics_api: { type: 'string', minLength: 1, maxLength: 40 },
        },
      },
      samples: {
        type: 'array',
        minItems: 1,
        maxItems: 500,
        items: {
          type: 'object',
          required: ['timestamp_ms', 'scene_name', 'elapsed_scene_sec', 'fps_avg', 'frame_time_p95_ms', 'managed_ram_mb', 'draw_calls'],
          properties: {
            timestamp_ms: { type: 'number', minimum: 0 },
            scene_name: { type: 'string', minLength: 1, maxLength: 120 },
            elapsed_scene_sec: { type: 'integer', minimum: 0, maximum: 604800 },
            fps_avg: { type: 'number', minimum: 0, maximum: 2000 },
            frame_time_p95_ms: { type: 'number', minimum: 0, maximum: 60000 },
            managed_ram_mb: { type: 'number', minimum: 0, maximum: 1048576 },
            vram_mb: { type: 'number', minimum: -1, maximum: 1048576 },
            draw_calls: { type: 'integer', minimum: 0, maximum: 1000000 },
            user_hitch_flag: { type: 'integer', minimum: 0, maximum: 1 },
          },
        },
      },
    },
  },
};

export interface TelemetryBatchBody {
  session_id: string;
  build_version: string;
  engine_version?: string;
  device_summary: DeviceSummary;
  samples: Array<{
    timestamp_ms: number;
    scene_name: string;
    elapsed_scene_sec: number;
    fps_avg: number;
    frame_time_p95_ms: number;
    managed_ram_mb: number;
    vram_mb?: number;
    draw_calls: number;
    user_hitch_flag?: number;
  }>;
}

export function registerTelemetryRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  // Proje anahtarı başına 200 paket/sn hız sınırı — CI-3.3.3
  app.post('/v1/telemetry/batch', {
    config: {
      rateLimit: {
        max: 200,
        timeWindow: '1 second',
        keyGenerator: (req) => String(req.headers['x-ingestion-key'] ?? req.ip),
      },
    },
    preParsing: async (request, reply, payload) => {
      const contentEncoding = String(request.headers['content-encoding'] ?? '').toLowerCase();
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      for await (const chunk of payload) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MAX_COMPRESSED_BYTES) {
          reply.code(413).send({
            error: 'Telemetri paketi 64 KB üst sınırını aştı (CI-3.3.2). Lütfen örnek sayısını azaltıp Gzip sıkıştırmasını etkinleştirin.',
          });
          throw new Error('PAYLOAD_TOO_LARGE');
        }
        chunks.push(buf);
      }

      const raw = Buffer.concat(chunks);
      let decoded = raw;
      if (contentEncoding === 'gzip') {
        try {
          decoded = zlib.gunzipSync(raw, { maxOutputLength: 512 * 1024 });
        } catch {
          reply.code(400).send({ error: 'Gzip sıkıştırmalı telemetri paketi çözümlenemedi.' });
          throw new Error('INVALID_GZIP');
        }
        request.headers['content-encoding'] = 'identity';
      }

      request.headers['content-length'] = String(decoded.length);
      const { PassThrough } = await import('node:stream');
      const pt = new PassThrough();
      pt.end(decoded);
      (pt as unknown as { receivedEncodedLength: number }).receivedEncodedLength = decoded.length;
      return pt;
    },
    schema: telemetryBatchSchema,
    handler: async (request, reply) => {
      const ingestionKey = String(request.headers['x-ingestion-key'] ?? '').trim();
      if (!ingestionKey || !ingestionKey.startsWith('bp_live_')) {
        return reply.code(403).send({
          error: 'Geçersiz veya eksik X-Ingestion-Key başlığı. Paket reddedildi.',
        });
      }

      const project = storage.getProjectByIngestionKeyHash(hashIngestionKey(ingestionKey));
      if (!project) {
        return reply.code(403).send({
          error: 'Alım anahtarı geçersiz veya iptal edilmiş. Lütfen yeni Ingestion Key kullanın.',
        });
      }

      const body = request.body as TelemetryBatchBody;
      const profiles = storage.listHardwareProfiles(project.id);
      const match = matchHardwareProfile(body.device_summary, profiles);

      const rows: TelemetrySampleRow[] = body.samples.map((s) => ({
        project_id: project.id,
        session_id: body.session_id,
        build_version: body.build_version,
        engine_version: body.engine_version ?? project.engine_version,
        scene_name: s.scene_name,
        profile_tier: match.tier,
        os_family: body.device_summary.os_family,
        cpu_cores: body.device_summary.cpu_cores,
        system_ram_mb: body.device_summary.system_ram_mb,
        gpu_name: body.device_summary.gpu_name,
        gpu_vram_mb: body.device_summary.gpu_vram_mb,
        graphics_api: body.device_summary.graphics_api,
        elapsed_scene_sec: s.elapsed_scene_sec,
        fps_avg: s.fps_avg,
        frame_time_p95_ms: s.frame_time_p95_ms,
        managed_ram_mb: s.managed_ram_mb,
        vram_mb: s.vram_mb ?? -1,
        draw_calls: s.draw_calls,
        user_hitch_flag: s.user_hitch_flag ?? 0,
        event_timestamp: new Date(s.timestamp_ms || Date.now()).toISOString(),
      }));

      storage.insertTelemetryBatch(rows);

      // Eşik kurallarını arka planda/hızlıca değerlendir (telemetri yanıtını bloklamadan)
      const skipAlerts = request.headers['x-buildpulse-bench'] === '1';
      let triggeredCount = 0;
      if (!skipAlerts) {
        const logs = await evaluateAlertRulesForSamples(storage, project.id, project.name, rows, {
          allowOutboundNetwork: false,
        });
        triggeredCount = logs.length;
      }

      return reply.code(202).send({
        status: 'accepted',
        project_id: project.id,
        assigned_profile_tier: match.tier,
        fallback_used: match.fallbackUsed,
        accepted_samples: rows.length,
        triggered_alerts: triggeredCount,
      });
    },
  });
}
