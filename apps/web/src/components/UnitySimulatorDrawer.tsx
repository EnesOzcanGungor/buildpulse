import { useEffect, useState } from 'react';
import { Gamepad2, X, ShieldCheck, Zap, Flame, Bug, Radio } from 'lucide-react';
import { apiRequest, type ProfileTier } from '../lib/api';

interface Props {
  open: boolean;
  onClose: () => void;
  token: string;
  projectId: string | null;
  projectName: string;
  onDataInjected: () => void;
}

export function UnitySimulatorDrawer({
  open,
  onClose,
  token,
  projectId,
  projectName,
  onDataInjected,
}: Props) {
  const [consent, setConsent] = useState<'pending' | 'opt_in' | 'opt_out'>('pending');
  const [sceneName, setSceneName] = useState('Level_03_NeonMarket');
  const [tier, setTier] = useState<ProfileTier>('HP-LOW');
  const [toast, setToast] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([
    '[SDK] BuildPulse Unity 6 LTS (6000.0) simülatörü hazır. Açık rıza (Opt-In) bekleniyor.',
  ]);
  const [busy, setBusy] = useState(false);

  function addLog(msg: string) {
    const time = new Date().toLocaleTimeString('tr-TR', { timeZone: 'Europe/Istanbul' });
    setLogLines((prev) => [`[${time}] ${msg}`, ...prev.slice(0, 14)]);
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2000); // UI-3.1.5: 2 saniye görünür
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F8') {
        e.preventDefault();
        if (consent === 'opt_in') void triggerAction('hitch');
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (consent !== 'pending') {
          const next = consent === 'opt_in' ? 'opt_out' : 'opt_in';
          setConsent(next);
          showToast(next === 'opt_in' ? 'Telemetri yeniden açıldı.' : 'Telemetri kapatıldı (F9 Opt-Out).');
          addLog(next === 'opt_in' ? 'F9: Telemetri yeniden etkinleştirildi.' : 'F9: Opt-Out aktif. Halka tampon temizlendi.');
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!open) return null;

  async function triggerAction(action: 'hitch' | 'leak_wave' | 'sentry_crash') {
    if (!projectId) return;
    if (consent !== 'opt_in' && action !== 'sentry_crash') {
      showToast('KVKK Opt-In olmadan paket gönderilemez.');
      addLog('Engellendi: Testçi açık rıza vermedi (FR-4.3.2).');
      return;
    }

    setBusy(true);
    try {
      const res = await apiRequest<{ message: string; triggered_alerts?: number }>(
        `/v1/workspace/projects/${projectId}/simulate`,
        {
          method: 'POST',
          token,
          body: { action, scene_name: sceneName, profile_tier: tier, build_version: '0.4.2-beta' },
        },
      );
      if (action === 'hitch') showToast('BuildPulse: Takılma işaretlendi (F8)');
      else if (action === 'leak_wave') showToast('Bellek sızıntısı dalgası gönderildi');
      else showToast('Sentry çökme izi eşleştirildi');
      addLog(`${res.message}${res.triggered_alerts ? ` (${res.triggered_alerts} yeni eşik uyarısı)` : ''}`);
      onDataInjected();
    } catch (err) {
      addLog(`Hata: ${err instanceof Error ? err.message : 'Gönderim başarısız'}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex justify-end">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 flex items-center justify-center">
              <Gamepad2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold">Canlı Unity 6 SDK Simülatörü (WF-04)</h2>
              <p className="text-[11px] text-slate-500">{projectName || 'Proje seçilmedi'} · Derste Canlı Demo</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Simülatörü kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Mini Oyun Ekranı + WF-04 Overlay */}
          <div className="relative rounded-xl overflow-hidden border border-slate-700 bg-slate-950 h-56 flex flex-col justify-between p-4">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_20%,rgba(20,184,166,0.22),transparent_50%),radial-gradient(circle_at_20%_80%,rgba(99,102,241,0.25),transparent_50%)] pointer-events-none" />

            {/* Sol üst < %5 yarı saydam F8 bilgi satırı (UI-3.1.5) */}
            <div className="relative z-10 flex items-start justify-between">
              {toast ? (
                <div className="px-2.5 py-1 rounded bg-slate-900/85 border border-amber-400/50 text-amber-200 text-[11px] font-medium shadow">
                  {toast}
                </div>
              ) : (
                <div className="px-2 py-0.5 rounded bg-slate-900/70 text-slate-300 text-[10px] font-mono">
                  {sceneName} · {tier}
                </div>
              )}
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  consent === 'opt_in'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                }`}
              >
                <Radio className="w-2.5 h-2.5" />
                {consent === 'opt_in' ? 'SDK Aktif' : consent === 'opt_out' ? 'Opt-Out (Kapalı)' : 'Rıza Bekleniyor'}
              </span>
            </div>

            {consent === 'pending' ? (
              <div className="relative z-10 rounded-xl bg-slate-900/95 border border-slate-700 p-3.5 text-white shadow-lg">
                <div className="flex items-center gap-1.5 text-xs font-bold text-teal-300 mb-1">
                  <ShieldCheck className="w-4 h-4" />
                  6698 Sayılı KVKK Açık Rıza (WF-04)
                </div>
                <p className="text-[11px] text-slate-300 leading-snug mb-3">
                  Yalnızca anonim FPS, RAM/VRAM, Draw Call ve donanım özeti toplanır. IP/MAC adresi veya dosya yolu
                  kaydedilmez. [F8] takılma işaretler, [F9] telemetriyi kapatır.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConsent('opt_in');
                      addLog('KVKK Opt-In onaylandı. Rastgele UUID v4 session_id üretildi.');
                      showToast('Telemetri etkinleştirildi (Opt-In)');
                    }}
                    className="py-1.5 px-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-[11px] font-bold"
                  >
                    Kabul Et (Opt-In)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConsent('opt_out');
                      addLog('KVKK Opt-Out seçildi. Sıfır ağ paketi gönderiliyor (FR-4.3.2).');
                      showToast('Telemetri Göndermeden Oyna');
                    }}
                    className="py-1.5 px-2.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-100 text-[11px] font-medium"
                  >
                    Göndermeden Oyna
                  </button>
                </div>
              </div>
            ) : (
              <div className="relative z-10 flex items-end justify-between text-slate-300">
                <div className="text-[11px] font-mono">
                  <div>[F8] Takılma İşaretle · [F9] Opt-Out Aç/Kapat</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = consent === 'opt_in' ? 'opt_out' : 'opt_in';
                    setConsent(next);
                    addLog(next === 'opt_in' ? 'Telemetri yeniden açıldı.' : 'F9 Opt-Out: Telemetri durduruldu.');
                  }}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-semibold"
                >
                  {consent === 'opt_in' ? 'F9: Kapat' : 'Telemetriyi Aç'}
                </button>
              </div>
            )}
          </div>

          {/* Hedef Sahne & Segment */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Aktif Sahne
              </label>
              <select
                value={sceneName}
                onChange={(e) => setSceneName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                <option>Level_03_NeonMarket</option>
                <option>Level_05_CitadelSiege</option>
                <option>Level_04_SubwayChase</option>
                <option>Level_01_TrainingHub</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Testçi Donanım Segmenti
              </label>
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value as ProfileTier)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              >
                <option value="HP-LOW">HP-LOW (Düşük)</option>
                <option value="HP-MID">HP-MID (Orta)</option>
                <option value="HP-HIGH">HP-HIGH (Yüksek)</option>
              </select>
            </div>
          </div>

          {/* Canlı Olay Tetikleyicileri */}
          <div className="space-y-2">
            <button
              type="button"
              disabled={busy || !projectId}
              onClick={() => void triggerAction('hitch')}
              className="w-full py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/50 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-center gap-2 transition disabled:opacity-50"
            >
              <Zap className="w-4 h-4 shrink-0" />
              <span>F8: Anlık Takılma İşareti Gönder (user_hitch_flag = 1)</span>
            </button>
            <button
              type="button"
              disabled={busy || !projectId}
              onClick={() => void triggerAction('leak_wave')}
              className="w-full py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/50 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 text-xs font-semibold flex items-center gap-2 transition disabled:opacity-50"
            >
              <Flame className="w-4 h-4 shrink-0" />
              <span>10 dk Bellek Sızıntısı Dalgası Gönder (Eşik & OLS Testi)</span>
            </button>
            <button
              type="button"
              disabled={busy || !projectId}
              onClick={() => void triggerAction('sentry_crash')}
              className="w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-2 transition disabled:opacity-50"
            >
              <Bug className="w-4 h-4 shrink-0" />
              <span>Sentry OOM Çökme Korelasyonu Tetikle (60 sn İz)</span>
            </button>
          </div>

          {/* Canlı Konsol Günlüğü */}
          <div>
            <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">
              SDK Olay Günlüğü
            </div>
            <div className="rounded-xl bg-slate-950 text-slate-200 p-3 font-mono text-[11px] space-y-1 max-h-48 overflow-y-auto">
              {logLines.map((line, i) => (
                <div key={i} className="leading-snug opacity-90">
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
