-- BuildPulse Zaman Serisi Veritabanı Şeması (ClickHouse 26.8 LTS)
-- SRS Referansları: SI-3.2.2, BR-5.4.1 (90 Gün KVKK TTL), OR-6.1.1

CREATE DATABASE IF NOT EXISTS buildpulse;

CREATE TABLE IF NOT EXISTS buildpulse.telemetry_events (
  project_id UUID,
  session_id UUID,
  build_version LowCardinality(String),
  engine_version LowCardinality(String),
  scene_name LowCardinality(String),
  profile_tier LowCardinality(String), -- HP-LOW | HP-MID | HP-HIGH
  os_family LowCardinality(String),
  cpu_cores UInt16,
  system_ram_mb UInt32,
  gpu_name LowCardinality(String),
  gpu_vram_mb Int32, -- -1 = Graceful fallback (sürücü desteklemiyor)
  graphics_api LowCardinality(String),
  elapsed_scene_sec UInt32,
  fps_avg Float32,
  frame_time_p95_ms Float32,
  managed_ram_mb Float32,
  vram_mb Float32,
  draw_calls UInt32,
  user_hitch_flag UInt8,
  event_timestamp DateTime64(3, 'UTC')
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_timestamp)
ORDER BY (project_id, scene_name, profile_tier, event_timestamp)
TTL toDateTime(event_timestamp) + INTERVAL 90 DAY DELETE;

CREATE TABLE IF NOT EXISTS buildpulse.crash_correlations (
  id UUID,
  project_id UUID,
  event_id String,
  release_version LowCardinality(String),
  scene_name LowCardinality(String),
  exception_type LowCardinality(String),
  exception_message String,
  profile_tier LowCardinality(String),
  pre_crash_avg_fps Float32,
  pre_crash_peak_ram_mb Float32,
  pre_crash_p95_ms Float32,
  event_timestamp DateTime64(3, 'UTC')
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_timestamp)
ORDER BY (project_id, scene_name, event_timestamp)
TTL toDateTime(event_timestamp) + INTERVAL 90 DAY DELETE;
