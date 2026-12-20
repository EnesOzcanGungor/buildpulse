import { describe, expect, it } from 'vitest';
import {
  analyzeSceneBottlenecks,
  type TelemetrySampleRow,
} from '../src/analysis/bottleneckAnalyzer.js';
import { DEFAULT_HARDWARE_PROFILES, matchHardwareProfile } from '../src/analysis/hardwareMatcher.js';

function makeScenario(opts: {
  scene: string;
  durationSec: number;
  baseRam: number;
  warmupSpike: number;
  leakPerSec: number;
  sawtoothAmp: number;
  frameTimeMs: number;
  drawCalls: number;
  hitchEvery?: number;
}): TelemetrySampleRow[] {
  const rows: TelemetrySampleRow[] = [];
  for (let t = 0; t <= opts.durationSec; t += 5) {
    const warmup = Math.min(1, t / 60) * opts.warmupSpike;
    const steady = Math.max(0, t - 60);
    const sawtooth = ((steady % 45) / 45) * opts.sawtoothAmp;
    const hitch = opts.hitchEvery && t > 0 && t % opts.hitchEvery === 0 ? 1 : 0;
    rows.push({
      project_id: 'proj-bo05',
      session_id: `sess-${opts.scene}`,
      build_version: '0.4.2-beta',
      engine_version: 'Unity 6000.0',
      scene_name: opts.scene,
      profile_tier: 'HP-LOW',
      os_family: 'Windows 11',
      cpu_cores: 4,
      system_ram_mb: 8192,
      gpu_name: 'Intel Iris Xe',
      gpu_vram_mb: -1,
      graphics_api: 'Direct3D11',
      elapsed_scene_sec: t,
      fps_avg: Math.round((1000 / opts.frameTimeMs) * 10) / 10,
      frame_time_p95_ms: opts.frameTimeMs + (hitch ? 18 : 0),
      managed_ram_mb: Math.round((opts.baseRam + warmup + steady * opts.leakPerSec + sawtooth) * 10) / 10,
      vram_mb: -1,
      draw_calls: opts.drawCalls,
      user_hitch_flag: hitch,
      event_timestamp: new Date(Date.now() - (opts.durationSec - t) * 1000).toISOString(),
    });
  }
  return rows;
}

describe('BÖ-05: SceneBottleneckAnalyzer 10 Kontrollü Test Senaryosu (NFR-5.1.4)', () => {
  it('7 sorunlu sahneyi ve 3 temiz kontrol sahnesini >= %80 doğrulukla sınıflandırır', () => {
    const scenarios = [
      // 7 Sorunlu sahne
      { expectedFaulty: true, rows: makeScenario({ scene: 'F1_Leak_Severe', durationSec: 600, baseRam: 1000, warmupSpike: 180, leakPerSec: 0.65, sawtoothAmp: 35, frameTimeMs: 42, drawCalls: 2600 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F2_Leak_WithSawtooth', durationSec: 600, baseRam: 1100, warmupSpike: 200, leakPerSec: 0.55, sawtoothAmp: 60, frameTimeMs: 36, drawCalls: 2100 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F3_HighDrawCall', durationSec: 420, baseRam: 1050, warmupSpike: 150, leakPerSec: 0.01, sawtoothAmp: 20, frameTimeMs: 44, drawCalls: 4800 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F4_MicroHitchStorm', durationSec: 420, baseRam: 950, warmupSpike: 120, leakPerSec: 0, sawtoothAmp: 15, frameTimeMs: 48, drawCalls: 3400, hitchEvery: 15 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F5_Leak_Moderate', durationSec: 600, baseRam: 900, warmupSpike: 120, leakPerSec: 0.36, sawtoothAmp: 18, frameTimeMs: 38, drawCalls: 2800 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F6_DrawCall_And_Leak', durationSec: 600, baseRam: 1020, warmupSpike: 180, leakPerSec: 0.5, sawtoothAmp: 25, frameTimeMs: 46, drawCalls: 4300 }) },
      { expectedFaulty: true, rows: makeScenario({ scene: 'F7_Severe_FrameOverflow', durationSec: 360, baseRam: 1150, warmupSpike: 140, leakPerSec: 0.05, sawtoothAmp: 15, frameTimeMs: 62, drawCalls: 3900 }) },
      // 3 Temiz kontrol sahnesi
      { expectedFaulty: false, rows: makeScenario({ scene: 'C1_Clean_Hub', durationSec: 480, baseRam: 860, warmupSpike: 260, leakPerSec: 0, sawtoothAmp: 22, frameTimeMs: 22, drawCalls: 1100 }) },
      { expectedFaulty: false, rows: makeScenario({ scene: 'C2_HeavyWarmup_ThenStable', durationSec: 480, baseRam: 900, warmupSpike: 500, leakPerSec: 0.01, sawtoothAmp: 20, frameTimeMs: 24, drawCalls: 1300 }) },
      { expectedFaulty: false, rows: makeScenario({ scene: 'C3_ShortSession_Under120s', durationSec: 95, baseRam: 900, warmupSpike: 300, leakPerSec: 1.5, sawtoothAmp: 10, frameTimeMs: 23, drawCalls: 1200 }) },
    ];

    const allSamples = scenarios.flatMap((s) => s.rows);
    const ranked = analyzeSceneBottlenecks(allSamples, {
      targetFrameTimeByTier: { 'HP-LOW': 33.3 },
    });

    let correct = 0;
    for (const sc of scenarios) {
      const name = sc.rows[0]!.scene_name;
      const out = ranked.find((r) => r.scene_name === name)!;
      const detectedFaulty = out.is_memory_leak || out.bottleneck_score >= 40;
      if (detectedFaulty === sc.expectedFaulty) correct++;
    }

    const accuracy = correct / scenarios.length;
    expect(accuracy).toBeGreaterThanOrEqual(0.8);
    expect(correct).toBe(10);

    // İlk 3 sıra sorunlu sahnelerden oluşmalı (NFR-5.1.4)
    expect(ranked[0]!.scene_name.startsWith('F')).toBe(true);
    expect(ranked[1]!.scene_name.startsWith('F')).toBe(true);
    expect(ranked[2]!.scene_name.startsWith('F')).toBe(true);

    // BR-5.4.4: 95 sn süren kısa oturumda bellek sızıntısı yanlış pozitifi üretilmemeli
    const shortScene = ranked.find((r) => r.scene_name === 'C3_ShortSession_Under120s')!;
    expect(shortScene.insufficient_duration).toBe(true);
    expect(shortScene.is_memory_leak).toBe(false);
    expect(shortScene.leak_label).toContain('Yetersiz Oturum Süresi');

    // Warm-up yüksek ama kararlı durum sabit sahne sızıntı sayılmamalı
    const heavyWarmup = ranked.find((r) => r.scene_name === 'C2_HeavyWarmup_ThenStable')!;
    expect(heavyWarmup.is_memory_leak).toBe(false);
  });

  it('ara donanım ve VRAM=-1 (graceful fallback) eşleştirmesini doğru yapar', () => {
    const profiles = DEFAULT_HARDWARE_PROFILES.map((p, i) => ({
      ...p,
      id: `p-${i}`,
      project_id: 'proj-1',
      updated_at: new Date().toISOString(),
    }));

    const missingVram = matchHardwareProfile({ cpu_cores: 4, system_ram_mb: 8192, gpu_vram_mb: -1 }, profiles);
    expect(missingVram.tier).toBe('HP-LOW');
    expect(missingVram.fallbackUsed).toBe(true);

    const highExact = matchHardwareProfile({ cpu_cores: 12, system_ram_mb: 32768, gpu_vram_mb: 12288 }, profiles);
    expect(highExact.tier).toBe('HP-HIGH');
    expect(highExact.fallbackUsed).toBe(false);
  });
});
