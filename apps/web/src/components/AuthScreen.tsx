import { useState, type FormEvent } from 'react';
import { Activity, ShieldCheck, Zap, ArrowRight, X, AlertCircle } from 'lucide-react';
import { apiRequest, ApiError, type User } from '../lib/api';

interface Props {
  onAuthenticated: (token: string, user: User) => void;
}

export function AuthScreen({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [kvkkConsent, setKvkkConsent] = useState(false);
  const [showKvkkModal, setShowKvkkModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/v1/auth/login' : '/v1/auth/register';
      const payload =
        mode === 'login'
          ? { email, password }
          : { full_name: fullName, email, password, kvkk_consent: kvkkConsent };
      const res = await apiRequest<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: payload,
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sunucuya bağlanılamadı.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin() {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: User }>('/v1/auth/demo-login', {
        method: 'POST',
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Demo girişi başarısız oldu.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        {/* Sol: Ürün Tanıtım & KPI Özeti */}
        <div className="lg:col-span-6 bg-slate-900 text-white p-8 lg:p-10 flex flex-col justify-between relative overflow-hidden">
          <div className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-teal-500/20 blur-3xl pointer-events-none" />
          <div className="relative z-10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-300 text-xs font-medium tracking-wide">
              <span>BMT-315 DÖNEM PROJESİ</span>
              <span>·</span>
              <span>GAZİ ÜNİVERSİTESİ</span>
            </div>

            <div className="mt-6 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-teal-500 flex items-center justify-center shadow-lg shadow-teal-500/30">
                <Activity className="w-6 h-6 text-slate-950" />
              </div>
              <div>
                <h1 className="text-3xl font-bold tracking-tight">BuildPulse</h1>
                <p className="text-xs text-slate-400">v1.0 MVP Prototip · Unity 6 LTS Destekli</p>
              </div>
            </div>

            <p className="mt-6 text-slate-300 leading-relaxed text-sm">
              Bağımsız oyun stüdyoları için uzaktan <strong className="text-white">P95 kare süresi</strong>,{' '}
              <strong className="text-white">kararlı durum OLS bellek sızıntısı</strong> ve{' '}
              <strong className="text-white">donanım segmenti kıyaslama</strong> platformu.
            </p>

            <div className="mt-8 grid grid-cols-3 gap-3">
              <div className="rounded-xl bg-slate-800/80 border border-slate-700/80 p-3">
                <div className="text-lg font-bold text-teal-300 tabular-nums">&lt; %1,5</div>
                <div className="text-[11px] text-slate-400 mt-0.5">Oyun İçi CPU Yükü</div>
              </div>
              <div className="rounded-xl bg-slate-800/80 border border-slate-700/80 p-3">
                <div className="text-lg font-bold text-sky-300 tabular-nums">&lt; 1,8 sn</div>
                <div className="text-[11px] text-slate-400 mt-0.5">50K Satır P95 Hız</div>
              </div>
              <div className="rounded-xl bg-slate-800/80 border border-slate-700/80 p-3">
                <div className="text-lg font-bold text-indigo-300 tabular-nums">90 Gün</div>
                <div className="text-[11px] text-slate-400 mt-0.5">KVKK TTL İmha</div>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-8 pt-6 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-teal-400" />
              6698 Sayılı KVKK Uyumlu · IP Logsuz
            </span>
            <span>Sentry + Discord Hazır</span>
          </div>
        </div>

        {/* Sağ: Giriş / Kayıt Formu */}
        <div className="lg:col-span-6 p-8 lg:p-10 flex flex-col justify-center">
          <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Giriş Yap
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Yeni Hesap Oluştur
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Ad Soyad
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Örn. Enes Özcan Güngör"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Kurumsal / Stüdyo E-Posta
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="gelistirici@studyo.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Parola
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'En az 8 karakter (Büyük, küçük, rakam)' : '••••••••'}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            {mode === 'register' && (
              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={kvkkConsent}
                  onChange={(e) => setKvkkConsent(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>
                  <button
                    type="button"
                    onClick={() => setShowKvkkModal(true)}
                    className="text-teal-700 dark:text-teal-400 underline font-medium"
                  >
                    6698 Sayılı KVKK Aydınlatma Metni
                  </button>
                  ’ni okudum ve onaylıyorum.
                </span>
              </label>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60"
            >
              <span>{mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur ve Başla'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider">veya</span>
            <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
          </div>

          <button
            type="button"
            onClick={handleDemoLogin}
            disabled={loading}
            className="w-full py-3 px-4 rounded-xl bg-teal-50 hover:bg-teal-100 dark:bg-teal-950/60 dark:hover:bg-teal-900/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-200 text-sm font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60"
          >
            <Zap className="w-4 h-4" />
            <span>Tek Tıkla Demo Stüdyo Girişi (BMT-315 Sunum)</span>
          </button>
          <p className="mt-2.5 text-center text-[11px] text-slate-500 dark:text-slate-400">
            50.000+ satır pilot telemetri, 2 Unity 6 projesi, Sentry çökme izi ve eşik kuralları hazır yüklenir.
          </p>
        </div>
      </div>

      {showKvkkModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold">6698 Sayılı KVKK Aydınlatma Metni</h2>
              <button
                type="button"
                onClick={() => setShowKvkkModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Kapat"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed">
              <p>
                <strong>Veri Sorumlusu:</strong> BuildPulse Platformu (Gazi Üniversitesi BMT-315 Akademik Prototip).
              </p>
              <p>
                <strong>Geliştirici Hesap Verileri:</strong> Ad-soyad ve e-posta adresiniz yalnızca çalışma alanı
                kimlik doğrulaması amacıyla saklanır; parolalar bcrypt (cost=12) ile özetlenir.
              </p>
              <p>
                <strong>Testçi Telemetri Verileri (Anonimlik):</strong> Oyun içi SDK; ad, IP adresi, MAC adresi veya
                yerel dosya yolu toplamaz. Her oturuma rastgele UUID v4 atanır ve ham zaman serisi kayıtları 90 gün
                sonunda otomatik olarak (TTL) kalıcı biçimde imha edilir.
              </p>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setKvkkConsent(true);
                  setShowKvkkModal(false);
                }}
                className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
              >
                Okudum ve Onaylıyorum
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
