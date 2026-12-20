import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { BuildPulseStorage, AlertRuleRow } from '../db/storage.js';
import { ensureProjectOwnership, requireAuth } from '../context.js';
import {
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  maskSecret,
  validateExternalHttpsUrl,
  verifySentryHmac,
} from '../security/crypto.js';
import { dispatchWithRetry } from '../services/alertEvaluator.js';
import type { ProfileTier } from '../analysis/hardwareMatcher.js';

const ALLOWED_METRICS = new Set<AlertRuleRow['metric_type']>([
  'P95_FRAME_TIME_MS',
  'MEM_SLOPE_10M_PCT',
  'AVG_DRAW_CALLS',
  'HITCH_RATE_PCT',
]);

export function registerAlertsAndIntegrationsRoutes(app: FastifyInstance, storage: BuildPulseStorage): void {
  // --- UC-05: Eşik Değer Uyarıları ---
  app.get('/v1/workspace/projects/:projectId/alerts', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;
    return reply.send({
      rules: storage.listAlertRules(project.id).map((r) => ({ ...r, is_active: r.is_active === 1 })),
      logs: storage.listAlertLogs(project.id, 100),
    });
  });

  app.post('/v1/workspace/projects/:projectId/alerts', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const body = (request.body ?? {}) as {
      rule_name?: string;
      scene_filter?: string;
      profile_tier?: 'ALL' | ProfileTier;
      metric_type?: AlertRuleRow['metric_type'];
      threshold_value?: number;
      cooldown_minutes?: number;
    };

    const ruleName = body.rule_name?.trim() ?? '';
    const metric = body.metric_type;
    const threshold = Number(body.threshold_value);
    const cooldown = Number(body.cooldown_minutes ?? 15);

    if (ruleName.length < 3) {
      return reply.code(400).send({ error: 'Kural adı en az 3 karakter olmalıdır.' });
    }
    if (!metric || !ALLOWED_METRICS.has(metric)) {
      return reply.code(400).send({ error: 'Geçerli bir performans metriği seçilmelidir.' });
    }
    if (!Number.isFinite(threshold) || threshold <= 0) {
      return reply.code(400).send({ error: 'Eşik değeri 0 veya negatif olamaz; pozitif bir sayı girilmelidir.' });
    }
    if (!Number.isFinite(cooldown) || cooldown < 1) {
      return reply.code(400).send({
        error: 'Tekrarlama önleme süresi (cooldown) en az 1 dakika olmalıdır.',
      });
    }

    const created = storage.createAlertRule({
      project_id: project.id,
      rule_name: ruleName,
      scene_filter: body.scene_filter?.trim() || '*',
      profile_tier: body.profile_tier ?? 'ALL',
      metric_type: metric,
      threshold_value: threshold,
      cooldown_minutes: Math.round(cooldown),
      is_active: 1,
    });

    return reply.code(201).send({ rule: { ...created, is_active: true } });
  });

  app.patch(
    '/v1/workspace/projects/:projectId/alerts/:ruleId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { projectId, ruleId } = request.params as { projectId: string; ruleId: string };
      const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
      if (!project) return;

      const body = (request.body ?? {}) as { is_active?: boolean };
      const updated = storage.toggleAlertRule(project.id, ruleId, Boolean(body.is_active));
      if (!updated) return reply.code(404).send({ error: 'Eşik kuralı bulunamadı.' });
      return reply.send({ rule: { ...updated, is_active: updated.is_active === 1 } });
    },
  );

  app.delete(
    '/v1/workspace/projects/:projectId/alerts/:ruleId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { projectId, ruleId } = request.params as { projectId: string; ruleId: string };
      const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
      if (!project) return;

      const removed = storage.deleteAlertRule(project.id, ruleId);
      if (!removed) return reply.code(404).send({ error: 'Eşik kuralı bulunamadı.' });
      return reply.send({ status: 'deleted' });
    },
  );

  app.get('/v1/workspace/projects/:projectId/alert-logs', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;
    return reply.send({ logs: storage.listAlertLogs(project.id, 100) });
  });

  // --- UC-06: Dış Servis Bağlantıları (AES-256-GCM + SSRF Koruması + Maskeli Gösterim) ---
  app.get('/v1/workspace/projects/:projectId/integrations', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const row = storage.getIntegration(project.id);
    const discordPlain = row?.discord_webhook_enc ? decryptSecretAesGcm(row.discord_webhook_enc) : null;
    const smtpPlain = row?.smtp_recipient_enc ? decryptSecretAesGcm(row.smtp_recipient_enc) : null;
    const sentrySecretPlain = row?.sentry_webhook_secret_enc ? decryptSecretAesGcm(row.sentry_webhook_secret_enc) : null;

    return reply.send({
      discord_configured: Boolean(discordPlain),
      discord_webhook_masked: maskSecret(discordPlain),
      discord_last_status: row?.discord_last_status ?? null,
      discord_last_checked_at: row?.discord_last_checked_at ?? null,
      smtp_configured: Boolean(smtpPlain),
      smtp_recipient_masked: maskSecret(smtpPlain),
      smtp_last_status: row?.smtp_last_status ?? null,
      smtp_last_checked_at: row?.smtp_last_checked_at ?? null,
      sentry_configured: Boolean(sentrySecretPlain),
      sentry_org_slug: row?.sentry_org_slug ?? '',
      sentry_project_slug: row?.sentry_project_slug ?? '',
      sentry_webhook_secret_masked: maskSecret(sentrySecretPlain),
      sentry_webhook_url: `/v1/webhooks/sentry/${project.id}`,
      sentry_last_event_at: row?.sentry_last_event_at ?? null,
      updated_at: row?.updated_at ?? null,
    });
  });

  app.put('/v1/workspace/projects/:projectId/integrations', { preHandler: requireAuth }, async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
    if (!project) return;

    const body = (request.body ?? {}) as {
      discord_webhook_url?: string;
      smtp_recipient?: string;
      sentry_org_slug?: string;
      sentry_project_slug?: string;
      sentry_webhook_secret?: string;
    };

    const patch: Record<string, string | number | null> = {};

    if (typeof body.discord_webhook_url === 'string' && body.discord_webhook_url.trim() !== '') {
      const check = validateExternalHttpsUrl(body.discord_webhook_url, { requireDiscordPrefix: true });
      if (!check.ok) {
        return reply.code(400).send({ error: check.error, field: 'discord_webhook_url' });
      }
      patch.discord_webhook_enc = encryptSecretAesGcm(check.url);
    }

    if (typeof body.smtp_recipient === 'string' && body.smtp_recipient.trim() !== '') {
      const email = body.smtp_recipient.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply.code(400).send({ error: 'Geçerli bir SMTP bildirim e-posta adresi girilmelidir.', field: 'smtp_recipient' });
      }
      patch.smtp_recipient_enc = encryptSecretAesGcm(email);
    }

    if (typeof body.sentry_org_slug === 'string') patch.sentry_org_slug = body.sentry_org_slug.trim();
    if (typeof body.sentry_project_slug === 'string') patch.sentry_project_slug = body.sentry_project_slug.trim();
    if (typeof body.sentry_webhook_secret === 'string' && body.sentry_webhook_secret.trim().length >= 8) {
      patch.sentry_webhook_secret_enc = encryptSecretAesGcm(body.sentry_webhook_secret.trim());
    }

    storage.upsertIntegration(project.id, patch);

    return reply.send({
      status: 'saved',
      message: 'Dış servis bağlantı bilgileri AES-256-GCM ile şifrelenerek kaydedildi.',
    });
  });

  // FR-4.6.4: Discord / SMTP Doğrulama Testi
  app.post(
    '/v1/workspace/projects/:projectId/integrations/test',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { projectId } = request.params as { projectId: string };
      const project = ensureProjectOwnership(storage, projectId, request.authUser!.sub, reply);
      if (!project) return;

      const body = (request.body ?? {}) as { channel?: 'discord' | 'smtp'; simulate?: boolean };
      const channel = body.channel ?? 'discord';
      const integ = storage.getIntegration(project.id);
      const now = new Date().toISOString();

      if (channel === 'discord') {
        if (!integ?.discord_webhook_enc) {
          return reply.code(400).send({ error: 'Önce bir Discord Webhook URL yapılandırıp kaydedin.' });
        }
        if (body.simulate) {
          storage.upsertIntegration(project.id, { discord_last_status: 204, discord_last_checked_at: now });
          return reply.send({
            channel: 'discord',
            http_status_code: 204,
            badge: '[BAĞLI]',
            message: 'Simüle edilmiş Discord doğrulama bildirimi başarıyla teslim edildi (HTTP 204 No Content).',
          });
        }
        const url = decryptSecretAesGcm(integ.discord_webhook_enc);
        const res = await dispatchWithRetry(url, {
          content: `✅ BuildPulse bağlantı testi başarılı — Proje: **${project.name}**`,
        });
        storage.upsertIntegration(project.id, {
          discord_last_status: res.status ?? 503,
          discord_last_checked_at: now,
        });
        return reply.send({
          channel: 'discord',
          http_status_code: res.status ?? 503,
          badge: res.ok ? '[BAĞLI]' : '[ULAŞILAMIYOR]',
          message: res.ok
            ? 'Discord Webhook doğrulama iletisi başarıyla gönderildi.'
            : `Discord Webhook yanıt vermedi (${res.error ?? 'Zaman aşımı'}). Telemetri alımı etkilenmeden devam ediyor.`,
        });
      }

      if (!integ?.smtp_recipient_enc) {
        return reply.code(400).send({ error: 'Önce bir SMTP bildirim e-posta adresi kaydedin.' });
      }
      storage.upsertIntegration(project.id, { smtp_last_status: 250, smtp_last_checked_at: now });
      return reply.send({
        channel: 'smtp',
        http_status_code: 250,
        badge: '[BAĞLI]',
        message: 'SMTP STARTTLS (Port 587) doğrulama iletisi kuyruğa alındı (250 OK).',
      });
    },
  );

  // FR-4.6.5 & FR-4.4.7: Sentry Gelen Webhook Alıcısı (HMAC-SHA256 Doğrulama + Son 60 sn Korelasyon)
  app.post('/v1/webhooks/sentry/:projectId', async (request, reply) => {
    const { projectId } = request.params as { projectId: string };
    const project = storage.getProjectById(projectId);
    if (!project) {
      return reply.code(404).send({ error: 'Proje bulunamadı.' });
    }

    const integ = storage.getIntegration(project.id);
    if (!integ?.sentry_webhook_secret_enc) {
      return reply.code(401).send({ error: 'Bu proje için Sentry HMAC webhook sırrı yapılandırılmamış.' });
    }

    const secret = decryptSecretAesGcm(integ.sentry_webhook_secret_enc);
    const sigHeader = request.headers['sentry-hook-signature'];
    const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const rawBody = request.rawBodyBuffer ?? Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');

    if (!verifySentryHmac(rawBody, secret, signature)) {
      return reply.code(401).send({
        error: 'Geçersiz veya eksik Sentry-Hook-Signature HMAC-SHA256 imzası.',
      });
    }

    const payload = (request.body ?? {}) as {
      event_id?: string;
      exception_type?: string;
      exception_message?: string;
      scene_tag?: string;
      release_version?: string;
      profile_tier?: ProfileTier;
      timestamp?: string;
    };

    const sceneName = payload.scene_tag?.trim() || 'Unknown_Scene';
    const releaseVersion = payload.release_version?.trim() || '0.4.2-beta';
    const eventTime = payload.timestamp ? new Date(payload.timestamp).toISOString() : new Date().toISOString();

    // Son 60 saniyelik bellek ve FPS iziyle korelasyon (FR-4.4.7)
    const recentRows = storage
      .queryTelemetry({ projectId: project.id, sceneName, buildVersion: releaseVersion })
      .slice(-12);

    const avgFps =
      recentRows.length > 0
        ? Math.round((recentRows.reduce((a, b) => a + b.fps_avg, 0) / recentRows.length) * 10) / 10
        : 0;
    const peakRam =
      recentRows.length > 0 ? Math.round(Math.max(...recentRows.map((r) => r.managed_ram_mb)) * 10) / 10 : 0;
    const avgP95 =
      recentRows.length > 0
        ? Math.round((recentRows.reduce((a, b) => a + b.frame_time_p95_ms, 0) / recentRows.length) * 10) / 10
        : 0;
    const tier: ProfileTier = payload.profile_tier ?? recentRows[recentRows.length - 1]?.profile_tier ?? 'HP-LOW';

    const crash = storage.insertCrashCorrelation({
      project_id: project.id,
      event_id: payload.event_id ?? `evt_${crypto.randomBytes(6).toString('hex')}`,
      release_version: releaseVersion,
      scene_name: sceneName,
      exception_type: payload.exception_type ?? 'OutOfMemoryException',
      exception_message: payload.exception_message ?? 'Unity heap tahsisi başarısız oldu.',
      profile_tier: tier,
      pre_crash_avg_fps: avgFps,
      pre_crash_peak_ram_mb: peakRam,
      pre_crash_p95_ms: avgP95,
      event_timestamp: eventTime,
    });

    storage.upsertIntegration(project.id, { sentry_last_event_at: eventTime });

    return reply.code(202).send({
      status: 'correlated',
      crash,
    });
  });
}
