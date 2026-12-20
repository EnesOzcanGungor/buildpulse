import { useEffect, useState } from 'react';
import {
  Activity,
  FolderKanban,
  Cpu,
  Gauge,
  BellRing,
  Webhook,
  LogOut,
  Moon,
  Sun,
  Gamepad2,
} from 'lucide-react';
import { apiRequest, type ProjectSummary, type User } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { ProjectsView } from './components/ProjectsView';
import { HardwareProfilesView } from './components/HardwareProfilesView';
import { BottleneckReportView } from './components/BottleneckReportView';
import { AlertsView } from './components/AlertsView';
import { IntegrationsView } from './components/IntegrationsView';
import { UnitySimulatorDrawer } from './components/UnitySimulatorDrawer';

type TabKey = 'projects' | 'profiles' | 'report' | 'alerts' | 'integrations';

// UI-3.1.1: Sol sabit 5 ana menü bağlantısı
const NAV_ITEMS: Array<{ key: TabKey; label: string; short: string; icon: typeof Gauge }> = [
  { key: 'projects', label: '1. Projeler & API Key', short: 'UC-02', icon: FolderKanban },
  { key: 'profiles', label: '2. Donanım Profilleri', short: 'UC-03', icon: Cpu },
  { key: 'report', label: '3. Darboğaz Raporu', short: 'UC-04', icon: Gauge },
  { key: 'alerts', label: '4. Eşik & Uyarı Kuralları', short: 'UC-05', icon: BellRing },
  { key: 'integrations', label: '5. Dış Entegrasyonlar', short: 'UC-06', icon: Webhook },
];

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('bp_token'));
  const [user, setUser] = useState<User | null>(null);
  const [dark, setDark] = useState(false);

  const [tab, setTab] = useState<TabKey>('report');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [buildVersion, setBuildVersion] = useState('ALL');
  const [profileTier, setProfileTier] = useState('ALL');
  const [range, setRange] = useState('90d');
  const [simOpen, setSimOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    if (!token) return;
    void apiRequest<User>('/v1/workspace/me', { token })
      .then((u) => {
        setUser(u);
        return refreshProjects();
      })
      .catch(() => {
        localStorage.removeItem('bp_token');
        setToken(null);
        setUser(null);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function refreshProjects(selectId?: string) {
    if (!token) return;
    const res = await apiRequest<{ projects: ProjectSummary[] }>('/v1/workspace/projects', { token });
    setProjects(res.projects);
    if (selectId) {
      setActiveProjectId(selectId);
    } else if (!activeProjectId && res.projects.length > 0) {
      setActiveProjectId(res.projects[0]!.id);
    }
  }

  function handleAuthenticated(nextToken: string, nextUser: User) {
    localStorage.setItem('bp_token', nextToken);
    setToken(nextToken);
    setUser(nextUser);
    setTab('report');
  }

  function handleLogout() {
    localStorage.removeItem('bp_token');
    setToken(null);
    setUser(null);
    setProjects([]);
    setActiveProjectId(null);
  }

  if (!token || !user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Sol sabit 5'li navigasyon */}
      <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hidden md:flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-sm">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="font-bold tracking-tight leading-tight">BuildPulse</div>
            <div className="text-[10px] text-slate-500">BMT-315 · v1.0 Prototip</div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`w-full px-3 py-2.5 rounded-xl text-left text-xs font-semibold flex items-center justify-between transition ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-teal-600 shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                <span className={`text-[9px] font-mono ${active ? 'text-teal-200' : 'text-slate-400'}`}>
                  {item.short}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70">
            <div className="text-xs font-bold truncate">{user.full_name}</div>
            <div className="text-[10px] text-slate-500 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" />
            Oturumu Kapat
          </button>
        </div>
      </aside>

      {/* Sağ Ana İçerik */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Üst Aktif Proje / Sürüm Filtre Çubuğu (UI-3.1.1) */}
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Aktif Proje"
              value={activeProjectId ?? ''}
              onChange={(e) => {
                setActiveProjectId(e.target.value);
                setBuildVersion('ALL');
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Sürüm Filtresi"
              value={buildVersion}
              onChange={(e) => setBuildVersion(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            >
              <option value="ALL">Tüm Sürümler</option>
              {activeProject?.build_versions.map((v) => (
                <option key={v} value={v}>
                  v{v}
                </option>
              ))}
            </select>

            <select
              aria-label="Zaman Aralığı"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            >
              <option value="24h">Son 24 Saat</option>
              <option value="7d">Son 7 Gün</option>
              <option value="30d">Son 30 Gün</option>
              <option value="90d">Son 90 Gün (TTL)</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSimOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              <span>Canlı SDK Simülatörü (WF-04)</span>
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Tema değiştir"
              className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
            </button>
          </div>
        </header>

        {/* Mobil sekmeler */}
        <div className="md:hidden flex overflow-x-auto gap-1.5 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                tab === item.key ? 'bg-slate-900 text-white dark:bg-teal-600' : 'bg-slate-100 dark:bg-slate-800'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-5 lg:p-6 max-w-[1440px] w-full mx-auto">
          {tab === 'projects' && (
            <ProjectsView
              token={token}
              projects={projects}
              activeProjectId={activeProjectId}
              onSelectProject={setActiveProjectId}
              onRefreshProjects={refreshProjects}
            />
          )}
          {tab === 'profiles' && (
            <HardwareProfilesView token={token} projectId={activeProjectId} />
          )}
          {tab === 'report' && (
            <BottleneckReportView
              token={token}
              projectId={activeProjectId}
              buildVersion={buildVersion}
              profileTier={profileTier}
              range={range}
              dark={dark}
              refreshTick={refreshTick}
              onProfileTierChange={setProfileTier}
            />
          )}
          {tab === 'alerts' && (
            <AlertsView token={token} projectId={activeProjectId} refreshTick={refreshTick} />
          )}
          {tab === 'integrations' && (
            <IntegrationsView token={token} projectId={activeProjectId} />
          )}
        </main>
      </div>

      <UnitySimulatorDrawer
        open={simOpen}
        onClose={() => setSimOpen(false)}
        token={token}
        projectId={activeProjectId}
        projectName={activeProject?.name ?? ''}
        onDataInjected={() => {
          setRefreshTick((t) => t + 1);
          void refreshProjects();
        }}
      />
    </div>
  );
}
export default App;
