import type { ProfileTier } from './hardwareMatcher.js';

export interface TelemetrySampleRow {
  project_id: string;
  session_id: string;
  build_version: string;
  engine_version: string;
  scene_name: string;
  profile_tier: ProfileTier;
  os_family: string;
  cpu_cores: number;
  system_ram_mb: number;
  gpu_name: string;
  gpu_vram_mb: number;
  graphics_api: string;
  elapsed_scene_sec: number;
  fps_avg: number;
  frame_time_p95_ms: number;
  managed_ram_mb: number;
  vram_mb: number;
  draw_calls: number;
  user_hitch_flag: number;
  event_timestamp: string;
}

export interface CrashCorrelationRow {
  id: string;
  project_id: string;
  event_id: string;
  release_version: string;
  scene_name: string;
  exception_type: string;
  exception_message: string;
  profile_tier: ProfileTier;
  pre_crash_avg_fps: number;
  pre_crash_peak_ram_mb: number;
  pre_crash_p95_ms: number;
  event_timestamp: string;
}

export interface BottleneckSummaryRow {
  scene_name: string;
  profile_tier: ProfileTier;
  sample_count: number;
  session_count: number;
  max_session_duration_sec: number;
  avg_fps: number;
  p95_frame_time_ms: number;
  p99_frame_time_ms: number;
  target_frame_time_ms: number;
  hitch_rate_pct: number;
  user_hitch_count: number;
  avg_draw_calls: number;
  ols_slope_mb_per_min: number | null;
  theil_sen_slope_mb_per_min: number | null;
  mem_growth_10m_pct: number | null;
  insufficient_duration: boolean;
  is_memory_leak: boolean;
  leak_label: string;
  bottleneck_score: number;
  priority_rank: number;
  severity_badge: 'KRITIK' | 'YUKSEK' | 'NORMAL';
  severity_label: string;
  crash_count: number;
  primary_cause: string;
}

export interface RegressionResult {
  slopePerSec: number;
  intercept: number;
  baselineRamMb: number;
  slopeMbPerMin: number;
  growth10mPct: number;
  rSquared: number;
}

export const WARMUP_SECONDS = 60; // FR-4.4.3 / BR-5.4.4
export const MIN_ANALYSIS_DURATION_SEC = 120; // BR-5.4.4 (< 2 dk ise sızıntı hesaplanmaz)
export const MEMORY_LEAK_10M_THRESHOLD_PCT = 15.0; // FR-4.4.4

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function percentile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const low = sorted[base] ?? sorted[sorted.length - 1] ?? 0;
  const high = sorted[base + 1] ?? low;
  return low + rest * (high - low);
}

/**
 * En Küçük Kareler (OLS) doğrusal regresyonu — kararlı durum bellek artış eğimi.
 */
export function computeOlsRegression(points: Array<{ x: number; y: number }>): RegressionResult | null {
  if (points.length < 3) return null;
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  if (varX <= 0) return null;
  const slopePerSec = cov / varX;
  const intercept = meanY - slopePerSec * meanX;
  const firstX = Math.min(...points.map((p) => p.x));
  const baselineRamMb = Math.max(1, intercept + slopePerSec * firstX);
  const growth10mPct = ((slopePerSec * 600) / baselineRamMb) * 100;
  const rSquared = varY > 0 ? clamp((cov * cov) / (varX * varY), 0, 1) : 0;

  return {
    slopePerSec,
    intercept,
    baselineRamMb,
    slopeMbPerMin: slopePerSec * 60,
    growth10mPct,
    rSquared,
  };
}

/**
 * Boehm GC testere dişi sıçramalarına dayanıklı Theil-Sen medyan eğim tahmincisi
 * (TEYDEB 1501 Özgün Ar-Ge katkısı — alt zarf örneklemesi ile).
 */
export function computeTheilSenSlope(points: Array<{ x: number; y: number }>): number | null {
  if (points.length < 4) return null;
  // Büyük veri kümelerinde performansı korumak için en fazla 30 pencereye alt zarf örneklemesi
  const sorted = [...points].sort((a, b) => a.x - b.x);
  const bucketCount = Math.min(24, sorted.length);
  const bucketSize = sorted.length / bucketCount;
  const envelope: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < bucketCount; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(sorted.length, Math.floor((i + 1) * bucketSize));
    const slice = sorted.slice(start, end);
    if (slice.length === 0) continue;
    // Alt çeyrek (post-GC dip zarfı)
    const minPt = slice.reduce((acc, cur) => (cur.y < acc.y ? cur : acc), slice[0]!);
    envelope.push(minPt);
  }

  const slopes: number[] = [];
  for (let i = 0; i < envelope.length; i++) {
    for (let j = i + 1; j < envelope.length; j++) {
      const p1 = envelope[i]!;
      const p2 = envelope[j]!;
      const dx = p2.x - p1.x;
      if (dx > 0) {
        slopes.push((p2.y - p1.y) / dx);
      }
    }
  }
  if (slopes.length === 0) return null;
  return percentile(slopes, 0.5) * 60; // MB / dakika
}

export function computeGroupBottleneckScore(params: {
  p95FrameTimeMs: number;
  targetFrameTimeMs: number;
  memGrowth10mPct: number | null;
  avgDrawCalls: number;
  hitchRatePct: number;
  insufficientDuration: boolean;
}): {
  score: number;
  severityBadge: 'KRITIK' | 'YUKSEK' | 'NORMAL';
  severityLabel: string;
  primaryCause: string;
} {
  // 1) Normalize P95 Frame Time Aşımı (0..100) — ağırlık: 0,40
  // 33,3 ms (30 FPS) üzeri %66 aşım (~55 ms / 18 FPS) tam şiddet (100)
  const overflowRatio = Math.max(0, (params.p95FrameTimeMs - params.targetFrameTimeMs) / params.targetFrameTimeMs);
  const normP95 = clamp(overflowRatio * 150, 0, 100);

  // 2) Normalize Bellek Artış Eğimi (0..100) — ağırlık: 0,35
  // %15/10dk -> 60 puan, %25/10dk -> 100 puan
  const positiveMemGrowth = !params.insufficientDuration && params.memGrowth10mPct !== null
    ? Math.max(0, params.memGrowth10mPct)
    : 0;
  const normMem = clamp((positiveMemGrowth / 25) * 100, 0, 100);

  // 3) Normalize Draw Call & Hitch Oranı (0..100) — ağırlık: 0,25
  // Draw call > 1200 artışa başlar, 3500+ (SRS varsayılan eşik) -> 100
  const normDraw = clamp(((params.avgDrawCalls - 1200) / 2300) * 100, 0, 100);
  const normHitch = clamp(params.hitchRatePct * 2.5, 0, 100);
  const normDrawAndHitch = clamp(0.55 * normDraw + 0.45 * normHitch, 0, 100);

  const score = Math.round(clamp(0.4 * normP95 + 0.35 * normMem + 0.25 * normDrawAndHitch, 0, 100));

  let primaryCause = 'Dengeli Performans';
  const contributions = [
    { key: 'Bellek Sızıntısı', val: 0.35 * normMem },
    { key: 'Kare Süresi Aşımı (P95)', val: 0.4 * normP95 },
    { key: 'Draw Call & Takılma', val: 0.25 * normDrawAndHitch },
  ].sort((a, b) => b.val - a.val);

  if (score >= 25 && contributions[0] && contributions[0].val > 5) {
    primaryCause = contributions[0].key;
  }

  let severityBadge: 'KRITIK' | 'YUKSEK' | 'NORMAL' = 'NORMAL';
  let severityLabel = 'Normal';
  if (score >= 70 || (!params.insufficientDuration && (params.memGrowth10mPct ?? 0) >= MEMORY_LEAK_10M_THRESHOLD_PCT && score >= 50)) {
    severityBadge = 'KRITIK';
    severityLabel = `Kritik - ${primaryCause}`;
  } else if (score >= 40) {
    severityBadge = 'YUKSEK';
    severityLabel = `Yüksek - ${primaryCause}`;
  } else {
    severityBadge = 'NORMAL';
    severityLabel = 'Normal';
  }

  return { score, severityBadge, severityLabel, primaryCause };
}

/**
 * SRS Bölüm 4.4 SceneBottleneckAnalyzer — (Sahne, Donanım Profili) çiftlerini
 * analiz edip 0–100 Darboğaz Öncelik Listesi üretir.
 */
export function analyzeSceneBottlenecks(
  samples: TelemetrySampleRow[],
  options?: {
    targetFrameTimeByTier?: Partial<Record<ProfileTier, number>>;
    crashes?: CrashCorrelationRow[];
  },
): BottleneckSummaryRow[] {
  const groups = new Map<string, TelemetrySampleRow[]>();
  for (const s of samples) {
    const key = `${s.scene_name}|||${s.profile_tier}`;
    let arr = groups.get(key);
    if (!arr) {
      arr = [];
      groups.set(key, arr);
    }
    arr.push(s);
  }

  const crashCounts = new Map<string, number>();
  for (const c of options?.crashes ?? []) {
    const key = `${c.scene_name}|||${c.profile_tier}`;
    crashCounts.set(key, (crashCounts.get(key) ?? 0) + 1);
  }

  const results: BottleneckSummaryRow[] = [];

  for (const [key, rows] of groups.entries()) {
    const [sceneName = 'Unknown', tierRaw = 'HP-LOW'] = key.split('|||');
    const profileTier = tierRaw as ProfileTier;
    const targetMs = options?.targetFrameTimeByTier?.[profileTier] ?? 33.3;

    const frameTimes: number[] = [];
    let sumFps = 0;
    let sumDrawCalls = 0;
    let hitchCount = 0;
    let userHitchCount = 0;
    const sessionMaxDur = new Map<string, number>();
    const sessionSteadyPoints = new Map<string, Array<{ x: number; y: number }>>();

    for (const r of rows) {
      frameTimes.push(r.frame_time_p95_ms);
      sumFps += r.fps_avg;
      sumDrawCalls += r.draw_calls;
      if (r.frame_time_p95_ms > targetMs || r.user_hitch_flag === 1) hitchCount++;
      if (r.user_hitch_flag === 1) userHitchCount++;

      const prevMax = sessionMaxDur.get(r.session_id) ?? 0;
      if (r.elapsed_scene_sec > prevMax) sessionMaxDur.set(r.session_id, r.elapsed_scene_sec);

      if (r.elapsed_scene_sec > WARMUP_SECONDS) {
        let pts = sessionSteadyPoints.get(r.session_id);
        if (!pts) {
          pts = [];
          sessionSteadyPoints.set(r.session_id, pts);
        }
        pts.push({ x: r.elapsed_scene_sec, y: r.managed_ram_mb });
      }
    }

    const maxDurationSec = Math.max(...sessionMaxDur.values(), 0);
    const p95 = percentile(frameTimes, 0.95);
    const p99 = percentile(frameTimes, 0.99);
    const avgFps = sumFps / rows.length;
    const avgDrawCalls = sumDrawCalls / rows.length;
    const hitchRatePct = (hitchCount / rows.length) * 100;

    // Kararlı durum (steady-state) OLS ve Theil-Sen bellek eğimi
    // BR-5.4.4: Yalnızca >= 120 sn süren oturumlar analize dahil edilir.
    const olsResults: RegressionResult[] = [];
    const theilSlopes: number[] = [];
    for (const [sid, dur] of sessionMaxDur.entries()) {
      if (dur < MIN_ANALYSIS_DURATION_SEC) continue;
      const pts = sessionSteadyPoints.get(sid);
      if (!pts || pts.length < 3) continue;
      const reg = computeOlsRegression(pts);
      if (reg) olsResults.push(reg);
      const ts = computeTheilSenSlope(pts);
      if (ts !== null) theilSlopes.push(ts);
    }

    const insufficientDuration = maxDurationSec < MIN_ANALYSIS_DURATION_SEC || olsResults.length === 0;
    let olsSlopeMbPerMin: number | null = null;
    let theilSenSlopeMbPerMin: number | null = null;
    let memGrowth10mPct: number | null = null;
    let isMemoryLeak = false;
    let leakLabel = 'Yetersiz Oturum Süresi (< 2 dk)';

    if (!insufficientDuration) {
      olsSlopeMbPerMin = round(
        olsResults.reduce((a, b) => a + b.slopeMbPerMin, 0) / olsResults.length,
        2,
      );
      memGrowth10mPct = round(
        olsResults.reduce((a, b) => a + b.growth10mPct, 0) / olsResults.length,
        2,
      );
      if (theilSlopes.length > 0) {
        theilSenSlopeMbPerMin = round(
          theilSlopes.reduce((a, b) => a + b, 0) / theilSlopes.length,
          2,
        );
      }

      if (memGrowth10mPct >= MEMORY_LEAK_10M_THRESHOLD_PCT) {
        isMemoryLeak = true;
        leakLabel = 'Bellek Sızıntısı Şüphesi (Memory Leak)';
      } else if (memGrowth10mPct >= 7.0) {
        leakLabel = 'İzlenmeli (Hafif Artış)';
      } else {
        leakLabel = 'Kararlı';
      }
    }

    const scoring = computeGroupBottleneckScore({
      p95FrameTimeMs: p95,
      targetFrameTimeMs: targetMs,
      memGrowth10mPct,
      avgDrawCalls,
      hitchRatePct,
      insufficientDuration,
    });

    results.push({
      scene_name: sceneName,
      profile_tier: profileTier,
      sample_count: rows.length,
      session_count: sessionMaxDur.size,
      max_session_duration_sec: maxDurationSec,
      avg_fps: round(avgFps, 1),
      p95_frame_time_ms: round(p95, 2),
      p99_frame_time_ms: round(p99, 2),
      target_frame_time_ms: targetMs,
      hitch_rate_pct: round(hitchRatePct, 1),
      user_hitch_count: userHitchCount,
      avg_draw_calls: Math.round(avgDrawCalls),
      ols_slope_mb_per_min: olsSlopeMbPerMin,
      theil_sen_slope_mb_per_min: theilSenSlopeMbPerMin,
      mem_growth_10m_pct: memGrowth10mPct,
      insufficient_duration: insufficientDuration,
      is_memory_leak: isMemoryLeak,
      leak_label: leakLabel,
      bottleneck_score: scoring.score,
      priority_rank: 0,
      severity_badge: scoring.severityBadge,
      severity_label: scoring.severityLabel,
      crash_count: crashCounts.get(key) ?? 0,
      primary_cause: scoring.primaryCause,
    });
  }

  results.sort((a, b) => b.bottleneck_score - a.bottleneck_score || b.p95_frame_time_ms - a.p95_frame_time_ms);
  return results.map((row, idx) => ({
    ...row,
    priority_rank: idx + 1,
    severity_label: `#${idx + 1} ${row.severity_label}`,
  }));
}
