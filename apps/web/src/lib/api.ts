export interface User {
  id: string;
  full_name: string;
  email: string;
  kvkk_consent_at?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  engine_version: string;
  target_platform: string;
  ingestion_key_prefix: string;
  ingestion_key_rotated_at: string | null;
  created_at: string;
  build_versions: string[];
  stats: {
    total_rows: number;
    session_count: number;
    scene_count: number;
    crash_count: number;
    tier_counts: Record<string, number>;
  };
}

export type ProfileTier = 'HP-LOW' | 'HP-MID' | 'HP-HIGH';

export interface HardwareProfile {
  id: string;
  project_id: string;
  tier_code: ProfileTier;
  display_name: string;
  min_ram_mb: number;
  max_ram_mb: number;
  min_vram_mb: number;
  max_vram_mb: number;
  min_cpu_cores: number;
  target_frame_time_ms: number;
  updated_at: string;
}

export interface BottleneckRow {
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

export interface CrashCorrelation {
  id: string;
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

export interface SceneTimeseriesResponse {
  scene_name: string;
  active_tier: string;
  representative_session_id: string;
  warmup_seconds: number;
  min_analysis_duration_sec: number;
  insufficient_duration: boolean;
  points: Array<{
    elapsed_scene_sec: number;
    managed_ram_mb: number;
    vram_mb: number;
    frame_time_p95_ms: number;
    fps_avg: number;
    draw_calls: number;
    user_hitch_flag: number;
    event_timestamp: string;
  }>;
  ols_line: Array<{ elapsed_scene_sec: number; predicted_ram_mb: number }>;
  ols_summary: { slope_mb_per_min: number; growth_10m_pct: number; r_squared: number } | null;
  crashes: CrashCorrelation[];
  segment_comparison: BottleneckRow[];
}

export interface AlertRule {
  id: string;
  project_id: string;
  rule_name: string;
  scene_filter: string;
  profile_tier: 'ALL' | ProfileTier;
  metric_type: 'P95_FRAME_TIME_MS' | 'MEM_SLOPE_10M_PCT' | 'AVG_DRAW_CALLS' | 'HITCH_RATE_PCT';
  threshold_value: number;
  cooldown_minutes: number;
  is_active: boolean;
  created_at: string;
}

export interface AlertLog {
  id: string;
  rule_id: string;
  scene_name: string;
  profile_tier: string;
  metric_type: string;
  measured_value: number;
  threshold_value: number;
  channel: string;
  delivery_status: string;
  http_status_code: number | null;
  message_preview: string;
  triggered_at: string;
}

export interface IntegrationState {
  discord_configured: boolean;
  discord_webhook_masked: string | null;
  discord_last_status: number | null;
  discord_last_checked_at: string | null;
  smtp_configured: boolean;
  smtp_recipient_masked: string | null;
  smtp_last_status: number | null;
  smtp_last_checked_at: string | null;
  sentry_configured: boolean;
  sentry_org_slug: string;
  sentry_project_slug: string;
  sentry_webhook_secret_masked: string | null;
  sentry_webhook_url: string;
  sentry_last_event_at: string | null;
  updated_at: string | null;
}

// OR-6.1.3: Türkçe ondalık virgül biçimlendirmesi
export function fmtTr(val: number | null | undefined, decimals = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return val.toLocaleString('tr-TR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtIntTr(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '—';
  return Math.round(val).toLocaleString('tr-TR');
}

// OR-6.1.2: UTC ISO damgasını Türkiye yerel saatinde (UTC+03:00, GG.AA.YYYY SS:DD:ss) göster
export function fmtDateTr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export class ApiError extends Error {
  status: number;
  field?: string;
  constructor(message: string, status: number, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function apiRequest<T>(
  path: string,
  options?: { method?: string; token?: string | null; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(path, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const msg =
      typeof json.error === 'string'
        ? json.error
        : 'İşlem sırasında beklenmeyen bir sunucu hatası oluştu. Lütfen tekrar deneyin.';
    throw new ApiError(msg, res.status, typeof json.field === 'string' ? json.field : undefined);
  }
  return json as T;
}
