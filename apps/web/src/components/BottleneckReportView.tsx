import { useEffect, useState } from 'react';
import {
  Gauge,
  Download,
  AlertTriangle,
  Bug,
  Layers,
  Clock,
  Users,
  Info,
} from 'lucide-react';
import {
  apiRequest,
  fmtDateTr,
  fmtIntTr,
  fmtTr,
  type BottleneckRow,
  type SceneTimeseriesResponse,
} from '../lib/api';
import { MemorySlopeChart, SegmentComparisonChart } from './BottleneckCharts';

interface Props {
  token: string;
  projectId: string | null;
  buildVersion: string;
  profileTier: string;
  range: string;
  dark: boolean;
  refreshTick: number;
  onProfileTierChange: (tier: string) => void;
}

interface ReportResponse {
  query_time_ms: number;
  analyzed_rows: number;
  total_project_rows: number;
  session_count: number;
  memory_leak_count: number;
  crash_count: number;
  bottlenecks: BottleneckRow[];
}

export function BottleneckReportView({
  token,
  projectId,
  buildVersion,
  profileTier,
  range,
  dark,
  refreshTick,
  onProfileTierChange,
}: Props) {
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [selectedRow, setSelectedRow] = useState<{ scene: string; tier: string } | null>(null);
  const [tsData, setTsData] = useState<SceneTimeseriesResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    setLoading(true);
    const qs = new URLSearchParams({
      build_version: buildVersion,
      profile_tier: profileTier,
      range,
    }).toString();

    void apiRequest<ReportResponse>(`/v1/workspace/projects/${projectId}/bottlenecks?${qs}`, { token })
      .then((res) => {
        setReport(res);
        if (res.bottlenecks.length > 0) {
          const exists =
            selectedRow &&
            res.bottlenecks.some(
              (b) => b.scene_name === selectedRow.scene && b.profile_tier === selectedRow.tier,
            );
          if (!exists) {
            const top = res.bottlenecks[0]!;
            setSelectedRow({ scene: top.scene_name, tier: top.profile_tier });
          }
        } else {
          setSelectedRow(null);
          setTsData(null);
        }
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, buildVersion, profileTier, range, refreshTick, token]);

  useEffect(() => {
    if (!projectId || !selectedRow) return;
    const qs = new URLSearchParams({
      build_version: buildVersion,
      profile_tier: selectedRow.tier,
    }).toString();
    void apiRequest<SceneTimeseriesResponse>(
      `/v1/workspace/projects/${projectId}/scenes/${encodeURIComponent(selectedRow.scene)}/timeseries?${qs}`,
      { token },
    ).then(setTsData);
  }, [projectId, selectedRow, buildVersion, refreshTick, token]);

  async function handleExport(format: 'csv' | 'json') {
    if (!projectId) return;
    const qs = new URLSearchParams({
      format,
      build_version: buildVersion,
      profile_tier: profileTier,
    }).toString();
    const res = await fetch(`/v1/workspace/projects/${projectId}/bottlenecks/export?${qs}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buildpulse_darbogaz.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!projectId) {
    return <div className="text-sm text-slate-500">Lütfen önce bir proje seçin.</div>;
  }

  return (
    <div className="space-y-5">
      {/* Başlık & Hızlı Eylemler */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Optimizasyon Öncelik Listesi ve Darboğaz Raporu</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            UC-04 · Skor Formülü: <span className="font-mono">%40 P95 Kare Süresi + %35 Bellek Eğimi (OLS) + %25 Draw Call & Takılma</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-[11px] font-semibold">
            {['ALL', 'HP-LOW', 'HP-MID', 'HP-HIGH'].map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onProfileTierChange(t)}
                className={`px-2.5 py-1 rounded-md transition ${
                  profileTier === t
                    ? 'bg-slate-900 text-white dark:bg-teal-600'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t === 'ALL' ? 'Tümü' : t}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            CSV İndir
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>
        </div>
      </div>

      {/* Üst KPI Kartları */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Sorgu Hızı (BÖ-01)</span>
            <Clock className="w-3.5 h-3.5 text-teal-600" />
          </div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-teal-700 dark:text-teal-400">
            {report ? `${fmtTr(report.query_time_ms, 1)} ms` : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {report ? `${fmtIntTr(report.analyzed_rows)} satır · Hedef < 1.800 ms` : 'Yükleniyor…'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Testçi Oturumu</span>
            <Users className="w-3.5 h-3.5 text-sky-600" />
          </div>
          <div className="text-2xl font-bold tabular-nums mt-1">
            {report ? fmtIntTr(report.session_count) : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Anonim UUID v4 (IP Logsuz)</div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Bellek Sızıntısı Şüphesi</span>
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
          </div>
          <div className="text-2xl font-bold tabular-nums mt-1 text-rose-600 dark:text-rose-400">
            {report ? fmtIntTr(report.memory_leak_count) : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">10 dk ≥ %15,0 artış (60 sn sonrası)</div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
            <span>Sentry Çökme Korelasyonu</span>
            <Bug className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <div className="text-2xl font-bold tabular-nums mt-1">
            {report ? fmtIntTr(report.crash_count) : '—'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Son 60 sn RAM & FPS izi eşleşti</div>
        </div>
      </div>

      {/* Boş durum (SRS Bölüm 4.4) */}
      {!loading && report && report.bottlenecks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
          <Info className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          <p className="text-sm font-semibold">Seçilen kriterlere uygun telemetri kaydı bulunamadı.</p>
          <p className="text-xs text-slate-500 mt-1">
            Sağ üstteki <strong>“Canlı Unity 6 SDK Simülatörü (WF-04)”</strong> ile anlık örnek gönderebilir veya filtreleri genişletebilirsiniz.
          </p>
        </div>
      ) : (
        <>
          {/* Öncelik Tablosu */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold">
                <Gauge className="w-4 h-4 text-teal-600" />
                <span>Sahne & Donanım Segmenti Öncelik Sıralaması</span>
              </div>
              <span className="text-[11px] text-slate-400">
                Grafikleri güncellemek için bir satıra tıklayın
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 text-left">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Öncelik / Durum</th>
                    <th className="px-4 py-2.5 font-semibold">Sahne</th>
                    <th className="px-4 py-2.5 font-semibold">Segment</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Skor</th>
                    <th className="px-4 py-2.5 font-semibold text-right">P95 Kare (ms)</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Takılma %</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Ort. Draw Call</th>
                    <th className="px-4 py-2.5 font-semibold">Bellek Eğimi (OLS / 10 dk)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report?.bottlenecks.map((row) => {
                    const isSelected =
                      selectedRow?.scene === row.scene_name && selectedRow?.tier === row.profile_tier;
                    const badgeClass =
                      row.severity_badge === 'KRITIK'
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                        : row.severity_badge === 'YUKSEK'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800';

                    return (
                      <tr
                        key={`${row.scene_name}-${row.profile_tier}`}
                        onClick={() => setSelectedRow({ scene: row.scene_name, tier: row.profile_tier })}
                        className={`cursor-pointer transition ${
                          isSelected
                            ? 'bg-teal-50/70 dark:bg-teal-950/30'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-2.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap ${badgeClass}`}>
                            {row.severity_label}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-semibold">
                          {row.scene_name}
                          {row.crash_count > 0 && (
                            <span className="ml-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-900 text-white dark:bg-rose-700 text-[10px] font-bold">
                              <Bug className="w-2.5 h-2.5" />
                              {row.crash_count}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">{row.profile_tier}</td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums text-sm">
                          {row.bottleneck_score}
                        </td>
                        <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${row.p95_frame_time_ms > row.target_frame_time_ms ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                          {fmtTr(row.p95_frame_time_ms, 1)} ms
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">%{fmtTr(row.hitch_rate_pct, 1)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmtIntTr(row.avg_draw_calls)}</td>
                        <td className="px-4 py-2.5">
                          {row.insufficient_duration ? (
                            <span className="text-[11px] text-slate-500 italic">
                              Yetersiz Oturum Süresi (&lt; 2 dk)
                            </span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-bold tabular-nums ${
                                  row.is_memory_leak ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                %{fmtTr(row.mem_growth_10m_pct, 1)}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                ({fmtTr(row.ols_slope_mb_per_min, 1)} MB/dk)
                              </span>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Alt 2 Apache ECharts Canvas Grafiği */}
          {tsData && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
                  <div>
                    <h3 className="text-sm font-bold">
                      Kararlı Durum Bellek Regresyonu — {tsData.scene_name} ({tsData.active_tier})
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Gri bölge: İlk 60 sn sahne yükleme (Warm-Up · hariç). Yakınlaştırmak için fare tekerleğini kullanın.
                    </p>
                  </div>
                  {tsData.ols_summary && (
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold tabular-nums ${
                        tsData.ols_summary.growth_10m_pct >= 15
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                      }`}
                    >
                      10 dk: %{fmtTr(tsData.ols_summary.growth_10m_pct, 1)} · R²={fmtTr(tsData.ols_summary.r_squared, 2)}
                    </span>
                  )}
                </div>
                <MemorySlopeChart data={tsData} dark={dark} />
                {tsData.crashes.length > 0 && (
                  <div className="mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-3 text-xs">
                    <div className="font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                      <Bug className="w-3.5 h-3.5" />
                      Eşleşen Sentry Çökmesi (Son 60 sn İz) — {tsData.crashes[0]!.exception_type}
                    </div>
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-0.5">
                      {tsData.crashes[0]!.exception_message} · Çökme öncesi Ort. FPS:{' '}
                      <strong>{fmtTr(tsData.crashes[0]!.pre_crash_avg_fps, 1)}</strong>, Tepe RAM:{' '}
                      <strong>{fmtTr(tsData.crashes[0]!.pre_crash_peak_ram_mb, 1)} MB</strong>, Tarih:{' '}
                      {fmtDateTr(tsData.crashes[0]!.event_timestamp)}
                    </p>
                  </div>
                )}
              </div>

              <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                <div className="mb-2">
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-indigo-600" />
                    Donanım Segmenti Kıyaslama — {tsData.scene_name}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    LOW / MID / HIGH P95 Kare Süresi ve Ortalama Draw Call değerleri.
                  </p>
                </div>
                <SegmentComparisonChart data={tsData} dark={dark} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
