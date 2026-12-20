import { useEffect, useState } from 'react';
import { Cpu, Save, CheckCircle2, AlertCircle, Sparkles } from 'lucide-react';
import { apiRequest, ApiError, fmtIntTr, fmtTr, type HardwareProfile } from '../lib/api';

interface Props {
  token: string;
  projectId: string | null;
}

export function HardwareProfilesView({ token, projectId }: Props) {
  const [profiles, setProfiles] = useState<HardwareProfile[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Canlı eşleştirme testi
  const [testRam, setTestRam] = useState(12288);
  const [testVram, setTestVram] = useState(-1);
  const [testCpu, setTestCpu] = useState(6);
  const [matchResult, setMatchResult] = useState<{
    tier: string;
    fallbackUsed: boolean;
    weightedScore: number;
    reason: string;
  } | null>(null);

  useEffect(() => {
    if (!projectId) return;
    void apiRequest<{ profiles: HardwareProfile[]; tier_session_counts: Record<string, number> }>(
      `/v1/workspace/projects/${projectId}/profiles`,
      { token },
    ).then((res) => {
      setProfiles(res.profiles);
      setCounts(res.tier_session_counts);
    });
  }, [projectId, token]);

  function updateField(idx: number, key: keyof HardwareProfile, value: string | number) {
    setProfiles((prev) => prev.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));
  }

  async function handleSave() {
    if (!projectId) return;
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ message: string; profiles: HardwareProfile[] }>(
        `/v1/workspace/projects/${projectId}/profiles`,
        { method: 'PUT', token, body: { profiles } },
      );
      setProfiles(res.profiles);
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  }

  async function handleMatchTest() {
    if (!projectId) return;
    const res = await apiRequest<{
      tier: string;
      fallbackUsed: boolean;
      weightedScore: number;
      reason: string;
    }>(`/v1/workspace/projects/${projectId}/profiles/match-test`, {
      method: 'POST',
      token,
      body: { system_ram_mb: testRam, gpu_vram_mb: testVram, cpu_cores: testCpu },
    });
    setMatchResult(res);
  }

  if (!projectId) {
    return <div className="text-sm text-slate-500">Lütfen önce bir proje seçin.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Donanım Profili Matrisi ve Eşleştirme</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            UC-03 · Ara donanımlar ve sürücüsü VRAM döndürmeyen (-1) cihazlar <strong className="text-slate-700 dark:text-slate-200">%60 VRAM + %40 RAM</strong> ağırlıklı puanıyla zarif geri dönüşe (graceful fallback) tabi tutulur.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Save className="w-3.5 h-3.5" />
          Matrisi Kaydet
        </button>
      </div>

      {/* Segment Oturum Dağılım Kartları */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {profiles.map((p) => (
          <div
            key={p.tier_code}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between"
          >
            <div>
              <div className="text-xs font-bold text-teal-700 dark:text-teal-400">{p.tier_code}</div>
              <div className="text-xs text-slate-500 mt-0.5">{p.display_name}</div>
              <div className="text-[11px] text-slate-400 mt-1">
                Hedef: <strong className="tabular-nums">{fmtTr(p.target_frame_time_ms, 1)} ms</strong>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums">{fmtIntTr(counts[p.tier_code] ?? 0)}</div>
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">Oturum</div>
            </div>
          </div>
        ))}
      </div>

      {message && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4" />
          <span>{error}</span>
        </div>
      )}

      {/* Düzenlenebilir Matris Tablosu */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 text-left">
              <tr>
                <th className="px-4 py-3 font-semibold">Segment</th>
                <th className="px-4 py-3 font-semibold">Min–Max RAM (MB)</th>
                <th className="px-4 py-3 font-semibold">Min–Max VRAM (MB)</th>
                <th className="px-4 py-3 font-semibold">Min CPU Çekirdek</th>
                <th className="px-4 py-3 font-semibold">Hedef Frame Time (ms)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {profiles.map((p, idx) => (
                <tr key={p.tier_code}>
                  <td className="px-4 py-3">
                    <div className="font-bold font-mono">{p.tier_code}</div>
                    <input
                      type="text"
                      value={p.display_name}
                      onChange={(e) => updateField(idx, 'display_name', e.target.value)}
                      className="mt-1 w-56 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px]"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={p.min_ram_mb}
                        onChange={(e) => updateField(idx, 'min_ram_mb', Number(e.target.value))}
                        className="w-24 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                      />
                      <span>–</span>
                      <input
                        type="number"
                        value={p.max_ram_mb}
                        onChange={(e) => updateField(idx, 'max_ram_mb', Number(e.target.value))}
                        className="w-24 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        value={p.min_vram_mb}
                        onChange={(e) => updateField(idx, 'min_vram_mb', Number(e.target.value))}
                        className="w-24 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                      />
                      <span>–</span>
                      <input
                        type="number"
                        value={p.max_vram_mb}
                        onChange={(e) => updateField(idx, 'max_vram_mb', Number(e.target.value))}
                        className="w-24 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      min={1}
                      value={p.min_cpu_cores}
                      onChange={(e) => updateField(idx, 'min_cpu_cores', Number(e.target.value))}
                      className="w-20 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <input
                      type="number"
                      step="0.1"
                      value={p.target_frame_time_ms}
                      onChange={(e) => updateField(idx, 'target_frame_time_ms', Number(e.target.value))}
                      className="w-24 px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Canlı Eşleştirme Testi (Ara Donanım & VRAM=-1 Graceful Fallback) */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center gap-2 mb-3">
          <Cpu className="w-4 h-4 text-indigo-600" />
          <h3 className="text-sm font-bold">Cihaz Eşleştirme Test Aracı (Ara Donanım / VRAM=-1)</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-semibold mb-1">Sistem RAM (MB)</label>
            <input
              type="number"
              value={testRam}
              onChange={(e) => setTestRam(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">GPU VRAM (MB, -1 = Bilinmiyor)</label>
            <input
              type="number"
              value={testVram}
              onChange={(e) => setTestVram(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold mb-1">CPU Çekirdek</label>
            <input
              type="number"
              value={testCpu}
              onChange={(e) => setTestCpu(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs tabular-nums"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleMatchTest()}
            className="py-2 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Segmenti Hesapla
          </button>
        </div>

        {matchResult && (
          <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="font-bold text-indigo-700 dark:text-indigo-300 mr-2">
                Atanan Segment: {matchResult.tier}
              </span>
              {matchResult.fallbackUsed && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-bold">
                  Graceful Fallback Kullanıldı
                </span>
              )}
              <p className="text-slate-600 dark:text-slate-300 mt-1">{matchResult.reason}</p>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-400">Ağırlıklı Puan</div>
              <div className="font-bold font-mono text-sm">{fmtIntTr(matchResult.weightedScore)}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
