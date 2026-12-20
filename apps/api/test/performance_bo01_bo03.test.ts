import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { BuildPulseStorage } from '../src/db/storage.js';
import { seedDemoDatabase } from '../src/seed/demoSeed.js';
import { generateIngestionKey } from '../src/security/crypto.js';
import { percentile } from '../src/analysis/bottleneckAnalyzer.js';

describe('BÖ-01 & BÖ-03: Performans ve Yük Kapasitesi Testleri', () => {
  let app: FastifyInstance;
  let storage: BuildPulseStorage;
  let demoToken = '';
  let demoProjectId = '';
  let loadKey = '';

  beforeAll(async () => {
    storage = new BuildPulseStorage({ memory: true });
    const built = await buildApp({ storage, logger: false });
    app = built.app;
    await app.ready();

    const seed = await seedDemoDatabase(storage);
    demoProjectId = seed.projectId!;

    const login = await app.inject({ method: 'POST', url: '/v1/auth/demo-login' });
    demoToken = (login.json() as { token: string }).token;

    // BÖ-03 için bilinen alım anahtarı
    const kp = generateIngestionKey();
    storage.rotateProjectKey(demoProjectId, kp.keyHash, kp.keyPrefix);
    loadKey = kp.plainKey;
  }, 60_000);

  afterAll(async () => {
    await app.close();
    storage.close();
  });

  it('BÖ-01: 50.000+ satır telemetri üzerinde darboğaz raporu < 1.800 ms içinde döner', async () => {
    const t0 = performance.now();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/workspace/projects/${demoProjectId}/bottlenecks`,
      headers: { Authorization: `Bearer ${demoToken}` },
    });
    const elapsed = performance.now() - t0;

    expect(res.statusCode).toBe(200);
    const body = res.json() as { analyzed_rows: number; query_time_ms: number; bottlenecks: Array<{ scene_name: string }> };
    expect(body.analyzed_rows).toBeGreaterThanOrEqual(50_000);
    expect(elapsed).toBeLessThan(1800);
    expect(body.bottlenecks[0]!.scene_name).toBe('Level_03_NeonMarket');
  });

  it('BÖ-03: 150 Gzip toplu paketi >= %99,5 kayıpsız ve P95 < 250 ms ile işler', async () => {
    const latencies: number[] = [];
    let accepted = 0;

    const tasks = Array.from({ length: 150 }, async (_, idx) => {
      const payload = JSON.stringify({
        session_id: crypto.randomUUID(),
        build_version: 'load-test',
        device_summary: {
          os_family: 'Windows 11',
          cpu_cores: 6,
          system_ram_mb: 16384,
          gpu_name: 'RTX 3050',
          gpu_vram_mb: 6144,
          graphics_api: 'Direct3D12',
        },
        samples: [
          {
            timestamp_ms: Date.now() + idx,
            scene_name: 'LoadTestScene',
            elapsed_scene_sec: 120 + idx,
            fps_avg: 58,
            frame_time_p95_ms: 17.5,
            managed_ram_mb: 920,
            vram_mb: 2400,
            draw_calls: 1500,
            user_hitch_flag: 0,
          },
        ],
      });
      const gz = zlib.gzipSync(Buffer.from(payload, 'utf8'));
      const s = performance.now();
      const res = await app.inject({
        method: 'POST',
        url: '/v1/telemetry/batch',
        headers: {
          'X-Ingestion-Key': loadKey,
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'X-BuildPulse-Bench': '1',
        },
        payload: gz,
      });
      latencies.push(performance.now() - s);
      if (res.statusCode === 202) accepted++;
    });

    await Promise.all(tasks);
    const lossFreePct = (accepted / 150) * 100;
    const p95Ms = percentile(latencies, 0.95);

    expect(lossFreePct).toBeGreaterThanOrEqual(99.5);
    expect(p95Ms).toBeLessThan(250);
  });
});
