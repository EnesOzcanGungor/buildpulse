import { useEffect, useState, type FormEvent } from 'react';
import { BellRing, Trash2, AlertCircle, Plus, Clock } from 'lucide-react';
import {
  apiRequest,
  ApiError,
  fmtDateTr,
  fmtTr,
  type AlertLog,
  type AlertRule,
  type ProfileTier,
} from '../lib/api';

interface Props {
  token: string;
  projectId: string | null;
  refreshTick: number;
}

const METRIC_LABELS: Record<AlertRule['metric_type'], string> = {
  P95_FRAME_TIME_MS: 'P95 Kare Süresi (ms)',
  MEM_SLOPE_10M_PCT: '10 dk Bellek Artış Eğimi (%)',
  AVG_DRAW_CALLS: 'Ortalama Draw Call',
  HITCH_RATE_PCT: 'Mikro Takılma Oranı (%)',
};

export function AlertsView({ token, projectId, refreshTick }: Props) {
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [logs, setLogs] = useState<AlertLog[]>([]);
  const [ruleName, setRuleName] = useState('');
  const [sceneFilter, setSceneFilter] = useState('*');
  const [profileTier, setProfileTier] = useState<'ALL' | ProfileTier>('HP-LOW');
  const [metricType, setMetricType] = useState<AlertRule['metric_type']>('P95_FRAME_TIME_MS');
  const [threshold, setThreshold] = useState('33.3');
  const [cooldown, setCooldown] = useState('15');
  const [error, setError] = useState<string | null>(null);

  async function loadAlerts() {
    if (!projectId) return;
    const res = await apiRequest<{ rules: AlertRule[]; logs: AlertLog[] }>(
      `/v1/workspace/projects/${projectId}/alerts`,
      { token },
    );
    setRules(res.rules);
    setLogs(res.logs);
  }

  useEffect(() => {
    void loadAlerts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, refreshTick, token]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setError(null);
    try {
      await apiRequest(`/v1/workspace/projects/${projectId}/alerts`, {
        method: 'POST',
        token,
        body: {
          rule_name: ruleName,
          scene_filter: sceneFilter,
          profile_tier: profileTier,
          metric_type: metricType,
          threshold_value: Number(threshold.replace(',', '.')),
          cooldown_minutes: Number(cooldown),
        },
      });
      setRuleName('');
      await loadAlerts();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kural kaydedilemedi.');
    }
  }

  async function handleToggle(rule: AlertRule) {
    if (!projectId) return;
    await apiRequest(`/v1/workspace/projects/${projectId}/alerts/${rule.id}`, {
      method: 'PATCH',
      token,
      body: { is_active: !rule.is_active },
    });
    await loadAlerts();
  }

  async function handleDelete(ruleId: string) {
    if (!projectId) return;
    await apiRequest(`/v1/workspace/projects/${projectId}/alerts/${ruleId}`, {
      method: 'DELETE',
      token,
    });
    await loadAlerts();
  }

  if (!projectId) {
    return <div className="text-sm text-slate-500">Lütfen önce bir proje seçin.</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Performans Eşik Değer Uyarıları ve Günlüğü</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          UC-05 · Tekrarlama önleme süresi (<code className="font-mono">cooldown</code>) dolmadan aynı kural/sahne/segment için ikinci dış bildirim gönderilmez (FR-4.5.4).
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Yeni Kural Formu */}
        <div className="xl:col-span-4">
          <form
            onSubmit={handleCreate}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3.5"
          >
            <div className="flex items-center gap-2 font-bold text-sm">
              <Plus className="w-4 h-4 text-teal-600" />
              Yeni Eşik Kuralı Tanımla
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Kural Adı</label>
              <input
                type="text"
                required
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Örn. Level 3 Kritik P95"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold mb-1">Sahne Filtresi</label>
                <input
                  type="text"
                  value={sceneFilter}
                  onChange={(e) => setSceneFilter(e.target.value)}
                  placeholder="* veya Level_03"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Segment</label>
                <select
                  value={profileTier}
                  onChange={(e) => setProfileTier(e.target.value as 'ALL' | ProfileTier)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                >
                  <option value="ALL">Tümü</option>
                  <option value="HP-LOW">HP-LOW</option>
                  <option value="HP-MID">HP-MID</option>
                  <option value="HP-HIGH">HP-HIGH</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">İzlenecek Metrik</label>
              <select
                value={metricType}
                onChange={(e) => setMetricType(e.target.value as AlertRule['metric_type'])}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                {Object.entries(METRIC_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold mb-1">Eşik Sınırı (&gt;)</label>
                <input
                  type="text"
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Cooldown (dk)</label>
                <input
                  type="number"
                  required
                  value={cooldown}
                  onChange={(e) => setCooldown(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
                />
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold"
            >
              Eşik Kuralını Kaydet
            </button>
          </form>
        </div>

        {/* Kurallar & Günlükler */}
        <div className="xl:col-span-8 space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-bold text-sm flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-600" />
              Tanımlı Eşik Kuralları ({rules.length})
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {rules.map((r) => (
                <div key={r.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold flex items-center gap-2">
                      {r.rule_name}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.is_active
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {r.is_active ? 'Aktif' : 'Pasif'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Sahne: <code className="font-mono">{r.scene_filter}</code> · Segment:{' '}
                      <code className="font-mono">{r.profile_tier}</code> · {METRIC_LABELS[r.metric_type]} &gt;{' '}
                      <strong className="tabular-nums">{fmtTr(r.threshold_value, 1)}</strong> · Cooldown:{' '}
                      {r.cooldown_minutes} dk
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggle(r)}
                      className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                    >
                      {r.is_active ? 'Pasife Al' : 'Aktifleştir'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(r.id)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      aria-label="Kuralı sil"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 font-bold text-sm flex items-center gap-2">
              <Clock className="w-4 h-4 text-slate-500" />
              Tetiklenen Uyarı Günlüğü (alert_logs)
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {logs.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">Henüz tetiklenen bir eşik uyarısı yok.</div>
              ) : (
                logs.map((l) => (
                  <div key={l.id} className="px-5 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium">{l.message_preview}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Kanal: <span className="font-mono">{l.channel}</span> · Durum:{' '}
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">{l.delivery_status}</span>
                        {l.http_status_code ? ` (HTTP ${l.http_status_code})` : ''}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums">{fmtDateTr(l.triggered_at)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
