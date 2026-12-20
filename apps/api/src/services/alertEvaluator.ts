import type { BuildPulseStorage, AlertRuleRow, AlertLogRow } from '../db/storage.js';
import {
  analyzeSceneBottlenecks,
  type BottleneckSummaryRow,
  type TelemetrySampleRow,
} from '../analysis/bottleneckAnalyzer.js';
import { decryptSecretAesGcm } from '../security/crypto.js';

export const METRIC_LABELS_TR: Record<AlertRuleRow['metric_type'], string> = {
  P95_FRAME_TIME_MS: 'P95 Kare Süresi (ms)',
  MEM_SLOPE_10M_PCT: '10 dk Bellek Artış Eğimi (%)',
  AVG_DRAW_CALLS: 'Ortalama Draw Call',
  HITCH_RATE_PCT: 'Mikro Takılma Oranı (%)',
};

function formatTr(n: number, decimals = 1): string {
  return n.toLocaleString('tr-TR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function getMetricValue(row: BottleneckSummaryRow, metric: AlertRuleRow['metric_type']): number | null {
  switch (metric) {
    case 'P95_FRAME_TIME_MS':
      return row.p95_frame_time_ms;
    case 'MEM_SLOPE_10M_PCT':
      return row.insufficient_duration ? null : row.mem_growth_10m_pct;
    case 'AVG_DRAW_CALLS':
      return row.avg_draw_calls;
    case 'HITCH_RATE_PCT':
      return row.hitch_rate_pct;
    default:
      return null;
  }
}

export async function dispatchWithRetry(
  url: string,
  payload: unknown,
  maxRetries = 3,
): Promise<{ status: number | null; ok: boolean; error?: string }> {
  const delaysMs = [250, 500, 1000];
  let lastStatus: number | null = null;
  let lastErr = '';

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastStatus = resp.status;
      if (resp.ok || resp.status === 204) {
        return { status: resp.status, ok: true };
      }
      if (resp.status < 500 && resp.status !== 429) {
        return { status: resp.status, ok: false, error: `HTTP ${resp.status}` };
      }
      lastErr = `HTTP ${resp.status}`;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : 'Bağlantı hatası';
    }

    if (attempt < maxRetries - 1) {
      await new Promise((r) => setTimeout(r, delaysMs[attempt] ?? 500));
    }
  }

  return { status: lastStatus, ok: false, error: lastErr || 'Zaman aşımı' };
}

/**
 * FR-4.5.2..4.5.4: Yeni gelen telemetri paketindeki (Sahne, Segment) çiftleri için aktif eşik
 * kurallarını değerlendirir ve cooldown süresi dolmuşsa dış bildirim kaydı/iletisi üretir.
 */
export async function evaluateAlertRulesForSamples(
  storage: BuildPulseStorage,
  projectId: string,
  projectName: string,
  incomingSamples: TelemetrySampleRow[],
  options?: { allowOutboundNetwork?: boolean },
): Promise<AlertLogRow[]> {
  const rules = storage.listAlertRules(projectId).filter((r) => r.is_active === 1);
  if (rules.length === 0 || incomingSamples.length === 0) return [];

  const affectedScenes = new Set(incomingSamples.map((s) => s.scene_name));
  const profiles = storage.listHardwareProfiles(projectId);
  const targetByTier: Record<string, number> = {};
  for (const p of profiles) targetByTier[p.tier_code] = p.target_frame_time_ms;

  const integration = storage.getIntegration(projectId);
  const triggeredLogs: AlertLogRow[] = [];

  for (const sceneName of affectedScenes) {
    const sceneRows = storage.queryTelemetry({ projectId, sceneName });
    const summaries = analyzeSceneBottlenecks(sceneRows, { targetFrameTimeByTier: targetByTier });

    for (const summary of summaries) {
      for (const rule of rules) {
        const sceneMatches = rule.scene_filter === '*' || rule.scene_filter === summary.scene_name;
        const tierMatches = rule.profile_tier === 'ALL' || rule.profile_tier === summary.profile_tier;
        if (!sceneMatches || !tierMatches) continue;

        const measured = getMetricValue(summary, rule.metric_type);
        if (measured === null || measured <= rule.threshold_value) continue;

        // Cooldown (tekrarlama önleme) kontrolü — FR-4.5.4
        const lastTriggeredIso = storage.getLastAlertLogTime(rule.id, summary.scene_name, summary.profile_tier);
        if (lastTriggeredIso) {
          const elapsedMs = Date.now() - Date.parse(lastTriggeredIso);
          if (elapsedMs < rule.cooldown_minutes * 60_000) {
            continue;
          }
        }

        const metricLabel = METRIC_LABELS_TR[rule.metric_type];
        const preview = `[BuildPulse Uyarı] ${projectName} · ${summary.scene_name} (${summary.profile_tier}): ${metricLabel} = ${formatTr(measured)} (Eşik: ${formatTr(rule.threshold_value)})`;

        let channel = 'IN_APP';
        let deliveryStatus = 'DELIVERED_SIMULATED';
        let httpStatus: number | null = 204;

        if (integration?.discord_webhook_enc) {
          channel = 'DISCORD_WEBHOOK';
          if (options?.allowOutboundNetwork) {
            try {
              const url = decryptSecretAesGcm(integration.discord_webhook_enc);
              const discordRes = await dispatchWithRetry(url, {
                embeds: [
                  {
                    title: `⚠️ Performans Eşiği Aşıldı — ${rule.rule_name}`,
                    color: 0xdc2626,
                    description: preview,
                    fields: [
                      { name: 'Proje', value: projectName, inline: true },
                      { name: 'Sahne', value: summary.scene_name, inline: true },
                      { name: 'Segment', value: summary.profile_tier, inline: true },
                      { name: 'Ölçülen', value: formatTr(measured), inline: true },
                      { name: 'Eşik', value: formatTr(rule.threshold_value), inline: true },
                    ],
                    timestamp: new Date().toISOString(),
                  },
                ],
              });
              httpStatus = discordRes.status;
              deliveryStatus = discordRes.ok ? 'DELIVERED' : 'FAILED_RETRY_EXHAUSTED';
            } catch {
              deliveryStatus = 'FAILED_DECRYPT';
              httpStatus = null;
            }
          }
        } else if (integration?.smtp_recipient_enc) {
          channel = 'SMTP_EMAIL';
          deliveryStatus = 'QUEUED_SMTP';
          httpStatus = 250;
        }

        const log = storage.insertAlertLog({
          rule_id: rule.id,
          project_id: projectId,
          scene_name: summary.scene_name,
          profile_tier: summary.profile_tier,
          metric_type: rule.metric_type,
          measured_value: measured,
          threshold_value: rule.threshold_value,
          channel,
          delivery_status: deliveryStatus,
          http_status_code: httpStatus,
          message_preview: preview,
        });
        triggeredLogs.push(log);
      }
    }
  }

  return triggeredLogs;
}
