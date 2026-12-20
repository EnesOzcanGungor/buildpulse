import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { ProfileTier, HardwareProfile } from '../analysis/hardwareMatcher.js';
import type { CrashCorrelationRow, TelemetrySampleRow } from '../analysis/bottleneckAnalyzer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDataDir = path.resolve(__dirname, '../../../../data');

export interface DeveloperUserRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  kvkk_consent_at: string;
  failed_login_attempts: number;
  failed_window_start: string | null;
  locked_until: string | null;
  deletion_requested_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GameProjectRow {
  id: string;
  owner_user_id: string;
  name: string;
  engine_version: string;
  target_platform: string;
  ingestion_key_hash: string;
  ingestion_key_prefix: string;
  ingestion_key_rotated_at: string | null;
  created_at: string;
}

export interface AlertRuleRow {
  id: string;
  project_id: string;
  rule_name: string;
  scene_filter: string;
  profile_tier: 'ALL' | ProfileTier;
  metric_type: 'P95_FRAME_TIME_MS' | 'MEM_SLOPE_10M_PCT' | 'AVG_DRAW_CALLS' | 'HITCH_RATE_PCT';
  threshold_value: number;
  cooldown_minutes: number;
  is_active: number;
  created_at: string;
}

export interface AlertLogRow {
  id: string;
  rule_id: string;
  project_id: string;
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

export interface ExternalIntegrationRow {
  id: string;
  project_id: string;
  discord_webhook_enc: string | null;
  discord_last_status: number | null;
  discord_last_checked_at: string | null;
  smtp_recipient_enc: string | null;
  smtp_last_status: number | null;
  smtp_last_checked_at: string | null;
  sentry_org_slug: string | null;
  sentry_project_slug: string | null;
  sentry_webhook_secret_enc: string | null;
  sentry_last_event_at: string | null;
  updated_at: string;
}

function norm<T>(row: unknown): T | null {
  if (!row || typeof row !== 'object') return null;
  return { ...(row as Record<string, unknown>) } as T;
}

function normAll<T>(rows: unknown[]): T[] {
  return rows.map((r) => ({ ...(r as Record<string, unknown>) }) as T);
}

/**
 * BuildPulse Çift Veritabanı Katmanı (OR-6.1.1):
 * - pg: İlişkisel ACID yapılandırma veritabanı (PostgreSQL 18.7 eşleniği)
 * - ch: Zaman serisi analitik veritabanı (ClickHouse 26.8 LTS MergeTree eşleniği + 90 gün KVKK TTL)
 */
export class BuildPulseStorage {
  readonly pg: DatabaseSync;
  readonly ch: DatabaseSync;
  readonly dataDir: string;
  readonly mode: 'dual-sqlite' | 'memory';

  constructor(options?: { dataDir?: string; memory?: boolean }) {
    if (options?.memory) {
      this.mode = 'memory';
      this.dataDir = ':memory:';
      this.pg = new DatabaseSync(':memory:');
      this.ch = new DatabaseSync(':memory:');
    } else {
      this.mode = 'dual-sqlite';
      this.dataDir = options?.dataDir ?? process.env.BUILDPULSE_DATA_DIR ?? defaultDataDir;
      fs.mkdirSync(this.dataDir, { recursive: true });
      this.pg = new DatabaseSync(path.join(this.dataDir, 'relational_pg.sqlite'));
      this.ch = new DatabaseSync(path.join(this.dataDir, 'timeseries_ch.sqlite'));
    }

    this.initSchemas();
    this.enforceKvkkTtl(90);
  }

  private initSchemas(): void {
    this.pg.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.pg.exec(`
      CREATE TABLE IF NOT EXISTS developer_users (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        kvkk_consent_at TEXT NOT NULL,
        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        failed_window_start TEXT NULL,
        locked_until TEXT NULL,
        deletion_requested_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS game_projects (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES developer_users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        engine_version TEXT NOT NULL,
        target_platform TEXT NOT NULL,
        ingestion_key_hash TEXT NOT NULL UNIQUE,
        ingestion_key_prefix TEXT NOT NULL,
        ingestion_key_rotated_at TEXT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(owner_user_id, name)
      );

      CREATE TABLE IF NOT EXISTS hardware_profiles (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
        tier_code TEXT NOT NULL CHECK (tier_code IN ('HP-LOW', 'HP-MID', 'HP-HIGH')),
        display_name TEXT NOT NULL,
        min_ram_mb INTEGER NOT NULL,
        max_ram_mb INTEGER NOT NULL,
        min_vram_mb INTEGER NOT NULL,
        max_vram_mb INTEGER NOT NULL,
        min_cpu_cores INTEGER NOT NULL,
        target_frame_time_ms REAL NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, tier_code)
      );

      CREATE TABLE IF NOT EXISTS alert_rules (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
        rule_name TEXT NOT NULL,
        scene_filter TEXT NOT NULL DEFAULT '*',
        profile_tier TEXT NOT NULL DEFAULT 'ALL',
        metric_type TEXT NOT NULL,
        threshold_value REAL NOT NULL,
        cooldown_minutes INTEGER NOT NULL DEFAULT 15,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alert_logs (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES game_projects(id) ON DELETE CASCADE,
        scene_name TEXT NOT NULL,
        profile_tier TEXT NOT NULL,
        metric_type TEXT NOT NULL,
        measured_value REAL NOT NULL,
        threshold_value REAL NOT NULL,
        channel TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        http_status_code INTEGER NULL,
        message_preview TEXT NOT NULL,
        triggered_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_alert_logs_cooldown
        ON alert_logs (rule_id, scene_name, profile_tier, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS external_integrations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL UNIQUE REFERENCES game_projects(id) ON DELETE CASCADE,
        discord_webhook_enc TEXT NULL,
        discord_last_status INTEGER NULL,
        discord_last_checked_at TEXT NULL,
        smtp_recipient_enc TEXT NULL,
        smtp_last_status INTEGER NULL,
        smtp_last_checked_at TEXT NULL,
        sentry_org_slug TEXT NULL,
        sentry_project_slug TEXT NULL,
        sentry_webhook_secret_enc TEXT NULL,
        sentry_last_event_at TEXT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.ch.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.ch.exec(`
      CREATE TABLE IF NOT EXISTS telemetry_events (
        project_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        build_version TEXT NOT NULL,
        engine_version TEXT NOT NULL,
        scene_name TEXT NOT NULL,
        profile_tier TEXT NOT NULL,
        os_family TEXT NOT NULL,
        cpu_cores INTEGER NOT NULL,
        system_ram_mb INTEGER NOT NULL,
        gpu_name TEXT NOT NULL,
        gpu_vram_mb INTEGER NOT NULL,
        graphics_api TEXT NOT NULL,
        elapsed_scene_sec INTEGER NOT NULL,
        fps_avg REAL NOT NULL,
        frame_time_p95_ms REAL NOT NULL,
        managed_ram_mb REAL NOT NULL,
        vram_mb REAL NOT NULL,
        draw_calls INTEGER NOT NULL,
        user_hitch_flag INTEGER NOT NULL,
        event_timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_telemetry_sort_key
        ON telemetry_events (project_id, scene_name, profile_tier, event_timestamp);

      CREATE INDEX IF NOT EXISTS idx_telemetry_project_ver
        ON telemetry_events (project_id, build_version, event_timestamp);

      CREATE TABLE IF NOT EXISTS crash_correlations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        release_version TEXT NOT NULL,
        scene_name TEXT NOT NULL,
        exception_type TEXT NOT NULL,
        exception_message TEXT NOT NULL,
        profile_tier TEXT NOT NULL,
        pre_crash_avg_fps REAL NOT NULL,
        pre_crash_peak_ram_mb REAL NOT NULL,
        pre_crash_p95_ms REAL NOT NULL,
        event_timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_crash_project_scene
        ON crash_correlations (project_id, scene_name, event_timestamp DESC);
    `);
  }

  /** BR-5.4.1: 90 günden eski ham telemetri ve çökme korelasyon kayıtlarını kalıcı olarak siler. */
  enforceKvkkTtl(retentionDays = 90): number {
    const cutoffIso = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
    const t = this.ch.prepare('DELETE FROM telemetry_events WHERE event_timestamp < ?').run(cutoffIso);
    const c = this.ch.prepare('DELETE FROM crash_correlations WHERE event_timestamp < ?').run(cutoffIso);
    return Number(t.changes) + Number(c.changes);
  }

  // --- Users ---
  getUserByEmail(email: string): DeveloperUserRow | null {
    const row = this.pg.prepare('SELECT * FROM developer_users WHERE lower(email) = lower(?)').get(email.trim());
    return norm<DeveloperUserRow>(row);
  }

  getUserById(id: string): DeveloperUserRow | null {
    const row = this.pg.prepare('SELECT * FROM developer_users WHERE id = ?').get(id);
    return norm<DeveloperUserRow>(row);
  }

  createUser(params: { id?: string; full_name: string; email: string; password_hash: string }): DeveloperUserRow {
    const id = params.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    this.pg
      .prepare(
        `INSERT INTO developer_users
         (id, full_name, email, password_hash, kvkk_consent_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, params.full_name.trim(), params.email.trim().toLowerCase(), params.password_hash, now, now, now);
    return this.getUserById(id)!;
  }

  recordFailedLogin(userId: string, maxAttempts = 5, windowMinutes = 15): { lockedUntil: string | null; attempts: number } {
    const user = this.getUserById(userId);
    if (!user) return { lockedUntil: null, attempts: 0 };
    const now = Date.now();
    const windowMs = windowMinutes * 60_000;
    const prevStart = user.failed_window_start ? Date.parse(user.failed_window_start) : 0;
    const inWindow = prevStart > 0 && now - prevStart < windowMs;
    const attempts = inWindow ? user.failed_login_attempts + 1 : 1;
    const windowStartIso = inWindow ? user.failed_window_start! : new Date(now).toISOString();
    const lockedUntil = attempts >= maxAttempts ? new Date(now + windowMs).toISOString() : null;

    this.pg
      .prepare(
        `UPDATE developer_users
         SET failed_login_attempts = ?, failed_window_start = ?, locked_until = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(attempts, windowStartIso, lockedUntil, new Date(now).toISOString(), userId);

    return { lockedUntil, attempts };
  }

  resetFailedLogin(userId: string): void {
    this.pg
      .prepare(
        `UPDATE developer_users
         SET failed_login_attempts = 0, failed_window_start = NULL, locked_until = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(new Date().toISOString(), userId);
  }

  deleteUserAccount(userId: string): void {
    const projects = this.listProjectsByOwner(userId);
    for (const p of projects) {
      this.ch.prepare('DELETE FROM telemetry_events WHERE project_id = ?').run(p.id);
      this.ch.prepare('DELETE FROM crash_correlations WHERE project_id = ?').run(p.id);
    }
    this.pg.prepare('DELETE FROM developer_users WHERE id = ?').run(userId);
  }

  // --- Projects ---
  listProjectsByOwner(ownerUserId: string): GameProjectRow[] {
    const rows = this.pg
      .prepare('SELECT * FROM game_projects WHERE owner_user_id = ? ORDER BY created_at DESC')
      .all(ownerUserId);
    return normAll<GameProjectRow>(rows);
  }

  getProjectById(projectId: string): GameProjectRow | null {
    return norm<GameProjectRow>(this.pg.prepare('SELECT * FROM game_projects WHERE id = ?').get(projectId));
  }

  getProjectByIngestionKeyHash(keyHash: string): GameProjectRow | null {
    return norm<GameProjectRow>(
      this.pg.prepare('SELECT * FROM game_projects WHERE ingestion_key_hash = ?').get(keyHash),
    );
  }

  createProject(params: {
    id?: string;
    owner_user_id: string;
    name: string;
    engine_version: string;
    target_platform: string;
    ingestion_key_hash: string;
    ingestion_key_prefix: string;
  }): GameProjectRow {
    const id = params.id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    this.pg
      .prepare(
        `INSERT INTO game_projects
         (id, owner_user_id, name, engine_version, target_platform, ingestion_key_hash, ingestion_key_prefix, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.owner_user_id,
        params.name.trim(),
        params.engine_version.trim(),
        params.target_platform.trim(),
        params.ingestion_key_hash,
        params.ingestion_key_prefix,
        now,
      );
    return this.getProjectById(id)!;
  }

  rotateProjectKey(projectId: string, newHash: string, newPrefix: string): void {
    this.pg
      .prepare(
        `UPDATE game_projects
         SET ingestion_key_hash = ?, ingestion_key_prefix = ?, ingestion_key_rotated_at = ?
         WHERE id = ?`,
      )
      .run(newHash, newPrefix, new Date().toISOString(), projectId);
  }

  // --- Hardware Profiles ---
  listHardwareProfiles(projectId: string): HardwareProfile[] {
    const rows = this.pg
      .prepare(
        `SELECT * FROM hardware_profiles WHERE project_id = ?
         ORDER BY CASE tier_code WHEN 'HP-LOW' THEN 1 WHEN 'HP-MID' THEN 2 ELSE 3 END`,
      )
      .all(projectId);
    return normAll<HardwareProfile>(rows);
  }

  upsertHardwareProfile(
    projectId: string,
    profile: Omit<HardwareProfile, 'id' | 'project_id' | 'updated_at'>,
  ): void {
    const now = new Date().toISOString();
    const existing = norm<HardwareProfile>(
      this.pg
        .prepare('SELECT id FROM hardware_profiles WHERE project_id = ? AND tier_code = ?')
        .get(projectId, profile.tier_code),
    );
    if (existing) {
      this.pg
        .prepare(
          `UPDATE hardware_profiles
           SET display_name = ?, min_ram_mb = ?, max_ram_mb = ?, min_vram_mb = ?, max_vram_mb = ?,
               min_cpu_cores = ?, target_frame_time_ms = ?, updated_at = ?
           WHERE project_id = ? AND tier_code = ?`,
        )
        .run(
          profile.display_name,
          profile.min_ram_mb,
          profile.max_ram_mb,
          profile.min_vram_mb,
          profile.max_vram_mb,
          profile.min_cpu_cores,
          profile.target_frame_time_ms,
          now,
          projectId,
          profile.tier_code,
        );
    } else {
      this.pg
        .prepare(
          `INSERT INTO hardware_profiles
           (id, project_id, tier_code, display_name, min_ram_mb, max_ram_mb, min_vram_mb, max_vram_mb, min_cpu_cores, target_frame_time_ms, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          projectId,
          profile.tier_code,
          profile.display_name,
          profile.min_ram_mb,
          profile.max_ram_mb,
          profile.min_vram_mb,
          profile.max_vram_mb,
          profile.min_cpu_cores,
          profile.target_frame_time_ms,
          now,
        );
    }
  }

  // --- Alert Rules & Logs ---
  listAlertRules(projectId: string): AlertRuleRow[] {
    return normAll<AlertRuleRow>(
      this.pg.prepare('SELECT * FROM alert_rules WHERE project_id = ? ORDER BY created_at DESC').all(projectId),
    );
  }

  createAlertRule(rule: Omit<AlertRuleRow, 'id' | 'created_at'>): AlertRuleRow {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.pg
      .prepare(
        `INSERT INTO alert_rules
         (id, project_id, rule_name, scene_filter, profile_tier, metric_type, threshold_value, cooldown_minutes, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        rule.project_id,
        rule.rule_name,
        rule.scene_filter,
        rule.profile_tier,
        rule.metric_type,
        rule.threshold_value,
        rule.cooldown_minutes,
        rule.is_active ? 1 : 0,
        now,
      );
    return norm<AlertRuleRow>(this.pg.prepare('SELECT * FROM alert_rules WHERE id = ?').get(id))!;
  }

  toggleAlertRule(projectId: string, ruleId: string, isActive: boolean): AlertRuleRow | null {
    this.pg
      .prepare('UPDATE alert_rules SET is_active = ? WHERE id = ? AND project_id = ?')
      .run(isActive ? 1 : 0, ruleId, projectId);
    return norm<AlertRuleRow>(
      this.pg.prepare('SELECT * FROM alert_rules WHERE id = ? AND project_id = ?').get(ruleId, projectId),
    );
  }

  deleteAlertRule(projectId: string, ruleId: string): boolean {
    const res = this.pg.prepare('DELETE FROM alert_rules WHERE id = ? AND project_id = ?').run(ruleId, projectId);
    return Number(res.changes) > 0;
  }

  getLastAlertLogTime(ruleId: string, sceneName: string, profileTier: string): string | null {
    const row = norm<{ triggered_at: string }>(
      this.pg
        .prepare(
          `SELECT triggered_at FROM alert_logs
           WHERE rule_id = ? AND scene_name = ? AND profile_tier = ?
           ORDER BY triggered_at DESC LIMIT 1`,
        )
        .get(ruleId, sceneName, profileTier),
    );
    return row?.triggered_at ?? null;
  }

  insertAlertLog(log: Omit<AlertLogRow, 'id' | 'triggered_at'> & { triggered_at?: string }): AlertLogRow {
    const id = crypto.randomUUID();
    const triggeredAt = log.triggered_at ?? new Date().toISOString();
    this.pg
      .prepare(
        `INSERT INTO alert_logs
         (id, rule_id, project_id, scene_name, profile_tier, metric_type, measured_value, threshold_value, channel, delivery_status, http_status_code, message_preview, triggered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        log.rule_id,
        log.project_id,
        log.scene_name,
        log.profile_tier,
        log.metric_type,
        log.measured_value,
        log.threshold_value,
        log.channel,
        log.delivery_status,
        log.http_status_code,
        log.message_preview,
        triggeredAt,
      );
    return norm<AlertLogRow>(this.pg.prepare('SELECT * FROM alert_logs WHERE id = ?').get(id))!;
  }

  listAlertLogs(projectId: string, limit = 100): AlertLogRow[] {
    return normAll<AlertLogRow>(
      this.pg
        .prepare('SELECT * FROM alert_logs WHERE project_id = ? ORDER BY triggered_at DESC LIMIT ?')
        .all(projectId, limit),
    );
  }

  // --- External Integrations ---
  getIntegration(projectId: string): ExternalIntegrationRow | null {
    return norm<ExternalIntegrationRow>(
      this.pg.prepare('SELECT * FROM external_integrations WHERE project_id = ?').get(projectId),
    );
  }

  upsertIntegration(
    projectId: string,
    patch: Partial<Omit<ExternalIntegrationRow, 'id' | 'project_id' | 'updated_at'>>,
  ): ExternalIntegrationRow {
    const existing = this.getIntegration(projectId);
    const now = new Date().toISOString();
    if (!existing) {
      this.pg
        .prepare(
          `INSERT INTO external_integrations
           (id, project_id, discord_webhook_enc, discord_last_status, discord_last_checked_at,
            smtp_recipient_enc, smtp_last_status, smtp_last_checked_at,
            sentry_org_slug, sentry_project_slug, sentry_webhook_secret_enc, sentry_last_event_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          projectId,
          patch.discord_webhook_enc ?? null,
          patch.discord_last_status ?? null,
          patch.discord_last_checked_at ?? null,
          patch.smtp_recipient_enc ?? null,
          patch.smtp_last_status ?? null,
          patch.smtp_last_checked_at ?? null,
          patch.sentry_org_slug ?? null,
          patch.sentry_project_slug ?? null,
          patch.sentry_webhook_secret_enc ?? null,
          patch.sentry_last_event_at ?? null,
          now,
        );
    } else {
      const merged = { ...existing, ...patch };
      this.pg
        .prepare(
          `UPDATE external_integrations
           SET discord_webhook_enc = ?, discord_last_status = ?, discord_last_checked_at = ?,
               smtp_recipient_enc = ?, smtp_last_status = ?, smtp_last_checked_at = ?,
               sentry_org_slug = ?, sentry_project_slug = ?, sentry_webhook_secret_enc = ?,
               sentry_last_event_at = ?, updated_at = ?
           WHERE project_id = ?`,
        )
        .run(
          merged.discord_webhook_enc,
          merged.discord_last_status,
          merged.discord_last_checked_at,
          merged.smtp_recipient_enc,
          merged.smtp_last_status,
          merged.smtp_last_checked_at,
          merged.sentry_org_slug,
          merged.sentry_project_slug,
          merged.sentry_webhook_secret_enc,
          merged.sentry_last_event_at,
          now,
          projectId,
        );
    }
    return this.getIntegration(projectId)!;
  }

  // --- ClickHouse Equivalent (Time-Series Batch Insert & Queries) ---
  insertTelemetryBatch(rows: TelemetrySampleRow[]): void {
    if (rows.length === 0) return;
    const stmt = this.ch.prepare(`
      INSERT INTO telemetry_events (
        project_id, session_id, build_version, engine_version, scene_name, profile_tier,
        os_family, cpu_cores, system_ram_mb, gpu_name, gpu_vram_mb, graphics_api,
        elapsed_scene_sec, fps_avg, frame_time_p95_ms, managed_ram_mb, vram_mb,
        draw_calls, user_hitch_flag, event_timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.ch.exec('BEGIN TRANSACTION');
    try {
      for (const r of rows) {
        stmt.run(
          r.project_id,
          r.session_id,
          r.build_version,
          r.engine_version,
          r.scene_name,
          r.profile_tier,
          r.os_family,
          r.cpu_cores,
          r.system_ram_mb,
          r.gpu_name,
          r.gpu_vram_mb,
          r.graphics_api,
          r.elapsed_scene_sec,
          r.fps_avg,
          r.frame_time_p95_ms,
          r.managed_ram_mb,
          r.vram_mb,
          r.draw_calls,
          r.user_hitch_flag,
          r.event_timestamp,
        );
      }
      this.ch.exec('COMMIT');
    } catch (err) {
      this.ch.exec('ROLLBACK');
      throw err;
    }
  }

  queryTelemetry(filters: {
    projectId: string;
    buildVersion?: string;
    profileTier?: string;
    sceneName?: string;
    sinceIso?: string;
  }): TelemetrySampleRow[] {
    const clauses = ['project_id = ?'];
    const args: Array<string | number> = [filters.projectId];

    if (filters.buildVersion && filters.buildVersion !== 'ALL') {
      clauses.push('build_version = ?');
      args.push(filters.buildVersion);
    }
    if (filters.profileTier && filters.profileTier !== 'ALL') {
      clauses.push('profile_tier = ?');
      args.push(filters.profileTier);
    }
    if (filters.sceneName) {
      clauses.push('scene_name = ?');
      args.push(filters.sceneName);
    }
    if (filters.sinceIso) {
      clauses.push('event_timestamp >= ?');
      args.push(filters.sinceIso);
    }

    const sql = `SELECT * FROM telemetry_events WHERE ${clauses.join(' AND ')} ORDER BY event_timestamp ASC`;
    return normAll<TelemetrySampleRow>(this.ch.prepare(sql).all(...args));
  }

  getProjectBuildVersions(projectId: string): string[] {
    const rows = normAll<{ build_version: string }>(
      this.ch
        .prepare('SELECT DISTINCT build_version FROM telemetry_events WHERE project_id = ? ORDER BY build_version DESC')
        .all(projectId),
    );
    return rows.map((r) => r.build_version);
  }

  getProjectTelemetryStats(projectId: string): {
    total_rows: number;
    session_count: number;
    scene_count: number;
    tier_counts: Record<string, number>;
  } {
    const total = norm<{ total_rows: number; session_count: number; scene_count: number }>(
      this.ch
        .prepare(
          `SELECT COUNT(*) AS total_rows,
                  COUNT(DISTINCT session_id) AS session_count,
                  COUNT(DISTINCT scene_name) AS scene_count
           FROM telemetry_events WHERE project_id = ?`,
        )
        .get(projectId),
    );
    const tierRows = normAll<{ profile_tier: string; sessions: number }>(
      this.ch
        .prepare(
          `SELECT profile_tier, COUNT(DISTINCT session_id) AS sessions
           FROM telemetry_events WHERE project_id = ? GROUP BY profile_tier`,
        )
        .all(projectId),
    );
    const tier_counts: Record<string, number> = { 'HP-LOW': 0, 'HP-MID': 0, 'HP-HIGH': 0 };
    for (const r of tierRows) tier_counts[r.profile_tier] = Number(r.sessions);

    return {
      total_rows: Number(total?.total_rows ?? 0),
      session_count: Number(total?.session_count ?? 0),
      scene_count: Number(total?.scene_count ?? 0),
      tier_counts,
    };
  }

  insertCrashCorrelation(row: Omit<CrashCorrelationRow, 'id'> & { id?: string }): CrashCorrelationRow {
    const id = row.id ?? crypto.randomUUID();
    this.ch
      .prepare(
        `INSERT INTO crash_correlations
         (id, project_id, event_id, release_version, scene_name, exception_type, exception_message,
          profile_tier, pre_crash_avg_fps, pre_crash_peak_ram_mb, pre_crash_p95_ms, event_timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        row.project_id,
        row.event_id,
        row.release_version,
        row.scene_name,
        row.exception_type,
        row.exception_message,
        row.profile_tier,
        row.pre_crash_avg_fps,
        row.pre_crash_peak_ram_mb,
        row.pre_crash_p95_ms,
        row.event_timestamp,
      );
    return norm<CrashCorrelationRow>(this.ch.prepare('SELECT * FROM crash_correlations WHERE id = ?').get(id))!;
  }

  listCrashCorrelations(projectId: string, sceneName?: string): CrashCorrelationRow[] {
    if (sceneName) {
      return normAll<CrashCorrelationRow>(
        this.ch
          .prepare(
            'SELECT * FROM crash_correlations WHERE project_id = ? AND scene_name = ? ORDER BY event_timestamp DESC',
          )
          .all(projectId, sceneName),
      );
    }
    return normAll<CrashCorrelationRow>(
      this.ch
        .prepare('SELECT * FROM crash_correlations WHERE project_id = ? ORDER BY event_timestamp DESC')
        .all(projectId),
    );
  }

  close(): void {
    this.pg.close();
    this.ch.close();
  }
}
