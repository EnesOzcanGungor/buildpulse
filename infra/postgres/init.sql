-- BuildPulse İlişkisel Veritabanı Şeması (PostgreSQL 18.7)
-- SRS Referansları: SI-3.2.3, FR-4.1..4.6, NFR-5.2.1..5.2.2, OR-6.1.1..6.1.2

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS developer_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL, -- bcrypt (cost >= 12)
  kvkk_consent_at TIMESTAMPTZ NOT NULL,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  failed_window_start TIMESTAMPTZ NULL,
  locked_until TIMESTAMPTZ NULL,
  deletion_requested_at TIMESTAMPTZ NULL, -- BR-5.4.2 (30 gün içinde imha)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS game_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES developer_users(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL CHECK (char_length(name) BETWEEN 3 AND 100),
  engine_version VARCHAR(80) NOT NULL DEFAULT 'Unity 6 LTS (6000.0)',
  target_platform VARCHAR(80) NOT NULL DEFAULT 'Windows/Linux PC',
  ingestion_key_hash CHAR(64) NOT NULL UNIQUE, -- SHA-256 (açık metin asla tutulmaz)
  ingestion_key_prefix VARCHAR(20) NOT NULL,
  ingestion_key_rotated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_owner_project_name UNIQUE (owner_user_id, name)
);

CREATE TABLE IF NOT EXISTS hardware_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
  tier_code VARCHAR(16) NOT NULL CHECK (tier_code IN ('HP-LOW', 'HP-MID', 'HP-HIGH')),
  display_name VARCHAR(80) NOT NULL,
  min_ram_mb INTEGER NOT NULL CHECK (min_ram_mb >= 0),
  max_ram_mb INTEGER NOT NULL CHECK (max_ram_mb >= min_ram_mb),
  min_vram_mb INTEGER NOT NULL CHECK (min_vram_mb >= 0),
  max_vram_mb INTEGER NOT NULL CHECK (max_vram_mb >= min_vram_mb),
  min_cpu_cores INTEGER NOT NULL CHECK (min_cpu_cores >= 1),
  target_frame_time_ms DOUBLE PRECISION NOT NULL CHECK (target_frame_time_ms > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_tier UNIQUE (project_id, tier_code)
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
  rule_name VARCHAR(120) NOT NULL,
  scene_filter VARCHAR(120) NOT NULL DEFAULT '*',
  profile_tier VARCHAR(16) NOT NULL DEFAULT 'ALL' CHECK (profile_tier IN ('ALL', 'HP-LOW', 'HP-MID', 'HP-HIGH')),
  metric_type VARCHAR(40) NOT NULL CHECK (metric_type IN ('P95_FRAME_TIME_MS', 'MEM_SLOPE_10M_PCT', 'AVG_DRAW_CALLS', 'HITCH_RATE_PCT')),
  threshold_value DOUBLE PRECISION NOT NULL CHECK (threshold_value > 0),
  cooldown_minutes INTEGER NOT NULL DEFAULT 15 CHECK (cooldown_minutes >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS alert_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id UUID NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
  scene_name VARCHAR(120) NOT NULL,
  profile_tier VARCHAR(16) NOT NULL,
  metric_type VARCHAR(40) NOT NULL,
  measured_value DOUBLE PRECISION NOT NULL,
  threshold_value DOUBLE PRECISION NOT NULL,
  channel VARCHAR(32) NOT NULL,
  delivery_status VARCHAR(32) NOT NULL,
  http_status_code INTEGER NULL,
  message_preview TEXT NOT NULL,
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alert_logs_cooldown
  ON alert_logs (rule_id, scene_name, profile_tier, triggered_at DESC);

CREATE TABLE IF NOT EXISTS external_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES game_projects(id) ON DELETE CASCADE,
  discord_webhook_enc TEXT NULL, -- AES-256-GCM şifreli
  discord_last_status INTEGER NULL,
  discord_last_checked_at TIMESTAMPTZ NULL,
  smtp_recipient_enc TEXT NULL, -- AES-256-GCM şifreli
  smtp_last_status INTEGER NULL,
  smtp_last_checked_at TIMESTAMPTZ NULL,
  sentry_org_slug VARCHAR(120) NULL,
  sentry_project_slug VARCHAR(120) NULL,
  sentry_webhook_secret_enc TEXT NULL, -- AES-256-GCM şifreli HMAC sırrı
  sentry_last_event_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
