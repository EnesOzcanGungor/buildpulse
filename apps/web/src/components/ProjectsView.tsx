import { useState, type FormEvent } from 'react';
import { FolderPlus, KeyRound, Copy, Check, RefreshCw, AlertCircle, Code2 } from 'lucide-react';
import { apiRequest, ApiError, fmtDateTr, fmtIntTr, type ProjectSummary } from '../lib/api';

interface Props {
  token: string;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  onSelectProject: (id: string) => void;
  onRefreshProjects: (selectId?: string) => Promise<void>;
}

export function ProjectsView({
  token,
  projects,
  activeProjectId,
  onSelectProject,
  onRefreshProjects,
}: Props) {
  const [name, setName] = useState('');
  const [engineVersion, setEngineVersion] = useState('Unity 6 LTS (6000.0)');
  const [platform, setPlatform] = useState('Windows/Linux PC');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [revealedKey, setRevealedKey] = useState<{ projectName: string; key: string; snippet: string } | null>(null);
  const [copied, setCopied] = useState<'key' | 'snippet' | null>(null);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{
        project: { id: string; name: string };
        ingestion_key_once: string;
        unity_snippet: string;
      }>('/v1/workspace/projects', {
        method: 'POST',
        token,
        body: { name, engine_version: engineVersion, target_platform: platform },
      });
      setRevealedKey({
        projectName: res.project.name,
        key: res.ingestion_key_once,
        snippet: res.unity_snippet,
      });
      setName('');
      await onRefreshProjects(res.project.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Proje oluşturulamadı.');
    } finally {
      setCreating(false);
    }
  }

  async function handleRotateKey(project: ProjectSummary) {
    if (!window.confirm(`${project.name} projesinin mevcut Ingestion Key anahtarı derhal iptal edilip yenilensin mi?`)) {
      return;
    }
    try {
      const res = await apiRequest<{
        ingestion_key_once: string;
        unity_snippet: string;
      }>(`/v1/workspace/projects/${project.id}/rotate-key`, { method: 'POST', token });
      setRevealedKey({
        projectName: project.name,
        key: res.ingestion_key_once,
        snippet: res.unity_snippet,
      });
      await onRefreshProjects(project.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Anahtar yenilenemedi.');
    }
  }

  function copyText(text: string, type: 'key' | 'snippet') {
    void navigator.clipboard.writeText(text);
    setCopied(type);
    setTimeout(() => setCopied(null), 1800);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Projeler ve Telemetri Alım Anahtarları</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            UC-02 · Her proje için 256-bit entropili <code className="font-mono">bp_live_</code> anahtarı üretilir ve veritabanında yalnızca SHA-256 özeti saklanır.
          </p>
        </div>
      </div>

      {/* Tek seferlik açık anahtar kutusu (FR-4.2.2) */}
      {revealedKey && (
        <div className="rounded-2xl border-2 border-teal-500/70 bg-teal-50/70 dark:bg-teal-950/30 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-300">
                Tek Seferlik Ingestion Key — {revealedKey.projectName}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Güvenlik nedeniyle bu anahtar bir daha açık metin olarak gösterilmeyecektir. Lütfen şimdi kopyalayın.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRevealedKey(null)}
              className="text-xs font-semibold text-slate-600 dark:text-slate-300 underline"
            >
              Gizle
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 px-3 py-2.5 rounded-lg bg-slate-900 text-teal-300 font-mono text-xs overflow-x-auto">
              {revealedKey.key}
            </code>
            <button
              type="button"
              onClick={() => copyText(revealedKey.key, 'key')}
              className="px-3.5 py-2.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              {copied === 'key' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied === 'key' ? 'Kopyalandı' : 'Anahtarı Kopyala'}
            </button>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                <Code2 className="w-3.5 h-3.5" />
                Unity 6 LTS C# Başlatma Kodu (FR-4.2.5)
              </span>
              <button
                type="button"
                onClick={() => copyText(revealedKey.snippet, 'snippet')}
                className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline inline-flex items-center gap-1"
              >
                {copied === 'snippet' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied === 'snippet' ? 'Kopyalandı' : 'Kodu Kopyala'}
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto leading-relaxed">
              {revealedKey.snippet}
            </pre>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Proje Listesi */}
        <div className="xl:col-span-8 space-y-3">
          {projects.map((p) => {
            const selected = p.id === activeProjectId;
            return (
              <div
                key={p.id}
                onClick={() => onSelectProject(p.id)}
                className={`cursor-pointer rounded-2xl border p-5 transition ${
                  selected
                    ? 'border-teal-500 bg-white dark:bg-slate-900 shadow-sm ring-1 ring-teal-500/30'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold">{p.name}</h3>
                      {selected && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300">
                          Aktif Proje
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {p.engine_version} · {p.target_platform}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRotateKey(p);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Anahtarı Yenile
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <div className="text-slate-500 text-[11px]">Telemetri Satırı</div>
                    <div className="font-bold text-sm tabular-nums mt-0.5">{fmtIntTr(p.stats.total_rows)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <div className="text-slate-500 text-[11px]">Anonim Oturum</div>
                    <div className="font-bold text-sm tabular-nums mt-0.5">{fmtIntTr(p.stats.session_count)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <div className="text-slate-500 text-[11px]">İzlenen Sahne</div>
                    <div className="font-bold text-sm tabular-nums mt-0.5">{fmtIntTr(p.stats.scene_count)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <div className="text-slate-500 text-[11px]">Sentry Çökmesi</div>
                    <div className="font-bold text-sm tabular-nums mt-0.5 text-rose-600 dark:text-rose-400">
                      {fmtIntTr(p.stats.crash_count)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <KeyRound className="w-3.5 h-3.5 text-teal-600" />
                    {p.ingestion_key_prefix}
                  </span>
                  <span>Oluşturulma: {fmtDateTr(p.created_at)}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Yeni Proje Formu */}
        <div className="xl:col-span-4">
          <form
            onSubmit={handleCreate}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 sticky top-20"
          >
            <div className="flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-teal-600" />
              <h3 className="text-sm font-bold">Yeni Oyun Projesi Oluştur</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Proje oluşturulduğunda varsayılan 3 donanım segmenti (<code className="font-mono">HP-LOW/MID/HIGH</code>) otomatik tanımlanır.
            </p>

            <div>
              <label className="block text-xs font-semibold mb-1">Proje Adı</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn. Göktürk_RPG_Beta"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Oyun Motoru Sürümü</label>
              <input
                type="text"
                value={engineVersion}
                onChange={(e) => setEngineVersion(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Hedef Platform</label>
              <select
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm"
              >
                <option>Windows/Linux PC</option>
                <option>Windows 64-bit</option>
                <option>Linux / SteamOS</option>
              </select>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={creating}
              className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-semibold transition disabled:opacity-60"
            >
              + Proje Oluştur ve Anahtar Üret
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
