import { useEffect, useState, type FormEvent } from 'react';
import { Webhook, ShieldCheck, Send, CheckCircle2, AlertCircle, Lock } from 'lucide-react';
import { apiRequest, ApiError, fmtDateTr, type IntegrationState } from '../lib/api';

interface Props {
  token: string;
  projectId: string | null;
}

export function IntegrationsView({ token, projectId }: Props) {
  const [state, setState] = useState<IntegrationState | null>(null);
  const [discordUrl, setDiscordUrl] = useState('');
  const [smtpRecipient, setSmtpRecipient] = useState('');
  const [sentryOrg, setSentryOrg] = useState('');
  const [sentryProject, setSentryProject] = useState('');
  const [sentrySecret, setSentrySecret] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  async function load() {
    if (!projectId) return;
    const res = await apiRequest<IntegrationState>(
      `/v1/workspace/projects/${projectId}/integrations`,
      { token },
    );
    setState(res);
    setSentryOrg(res.sentry_org_slug);
    setSentryProject(res.sentry_project_slug);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, token]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setError(null);
    setFieldError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ message: string }>(
        `/v1/workspace/projects/${projectId}/integrations`,
        {
          method: 'PUT',
          token,
          body: {
            discord_webhook_url: discordUrl || undefined,
            smtp_recipient: smtpRecipient || undefined,
            sentry_org_slug: sentryOrg,
            sentry_project_slug: sentryProject,
            sentry_webhook_secret: sentrySecret || undefined,
          },
        },
      );
      setMessage(res.message);
      setDiscordUrl('');
      setSmtpRecipient('');
      setSentrySecret('');
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setFieldError(err.field ?? null);
      } else {
        setError('Ayarlar kaydedilemedi.');
      }
    }
  }

  async function handleTest(channel: 'discord' | 'smtp') {
    if (!projectId) return;
    setError(null);
    setMessage(null);
    setTesting(channel);
    try {
      const res = await apiRequest<{ badge: string; message: string }>(
        `/v1/workspace/projects/${projectId}/integrations/test`,
        { method: 'POST', token, body: { channel, simulate: true } },
      );
      setMessage(`${res.badge} ${res.message}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Test gönderilemedi.');
    } finally {
      setTesting(null);
    }
  }

  if (!projectId) {
    return <div className="text-sm text-slate-500">Lütfen önce bir proje seçin.</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold tracking-tight">Dış Servis ve Hata Korelasyon Bağlantıları</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          UC-06 · Webhook adresleri ve gizli anahtarlar <strong className="text-slate-700 dark:text-slate-200">AES-256-GCM</strong> ile şifrelenerek saklanır ve SSRF koruması altında doğrulanır.
        </p>
      </div>

      {message && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Discord & SMTP */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Webhook className="w-4 h-4 text-indigo-600" />
              Harici Bildirim Servisi (Discord & SMTP)
            </div>
            {state?.discord_configured && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                [BAĞLI]
              </span>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Discord Webhook URL</label>
            <input
              type="text"
              value={discordUrl}
              onChange={(e) => setDiscordUrl(e.target.value)}
              placeholder={state?.discord_webhook_masked ?? 'https://discord.com/api/webhooks/...'}
              className={`w-full px-3 py-2 rounded-lg border text-xs font-mono bg-white dark:bg-slate-800 ${
                fieldError === 'discord_webhook_url'
                  ? 'border-red-500 ring-1 ring-red-500'
                  : 'border-slate-300 dark:border-slate-700'
              }`}
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3 h-3" />
                Kayıtlı: {state?.discord_webhook_masked ?? 'Tanımlanmadı'}
              </span>
              <button
                type="button"
                disabled={testing === 'discord'}
                onClick={() => void handleTest('discord')}
                className="text-indigo-600 dark:text-indigo-400 font-semibold inline-flex items-center gap-1 hover:underline"
              >
                <Send className="w-3 h-3" />
                Test Gönder
              </button>
            </div>
            {state?.discord_last_checked_at && (
              <div className="text-[10px] text-slate-400 mt-0.5">
                Son doğrulama: HTTP {state.discord_last_status} · {fmtDateTr(state.discord_last_checked_at)}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Yedek SMTP Bildirim E-Postası (STARTTLS 587)</label>
            <input
              type="email"
              value={smtpRecipient}
              onChange={(e) => setSmtpRecipient(e.target.value)}
              placeholder={state?.smtp_recipient_masked ?? 'uyari@studyo.com'}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <span>Kayıtlı: {state?.smtp_recipient_masked ?? 'Tanımlanmadı'}</span>
              <button
                type="button"
                disabled={testing === 'smtp'}
                onClick={() => void handleTest('smtp')}
                className="text-indigo-600 dark:text-indigo-400 font-semibold inline-flex items-center gap-1 hover:underline"
              >
                <Send className="w-3 h-3" />
                Test Gönder
              </button>
            </div>
          </div>
        </div>

        {/* Sentry Webhook (HMAC-SHA256) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm">
              <ShieldCheck className="w-4 h-4 text-teal-600" />
              Sentry Hata Korelasyon Webhook (HMAC-SHA256)
            </div>
            {state?.sentry_configured && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] font-bold">
                [İMZA DOĞRULAMA AKTİF]
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Organizasyon Slug</label>
              <input
                type="text"
                value={sentryOrg}
                onChange={(e) => setSentryOrg(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Proje Slug</label>
              <input
                type="text"
                value={sentryProject}
                onChange={(e) => setSentryProject(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">Webhook HMAC-SHA256 Sırrı (En az 8 karakter)</label>
            <input
              type="password"
              value={sentrySecret}
              onChange={(e) => setSentrySecret(e.target.value)}
              placeholder={state?.sentry_webhook_secret_masked ?? '••••••••••••'}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
            />
            <div className="mt-1 text-[11px] text-slate-500">
              Kayıtlı sır: <code className="font-mono">{state?.sentry_webhook_secret_masked ?? 'Tanımlanmadı'}</code>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 text-[11px]">
            <div className="font-semibold text-slate-700 dark:text-slate-300 mb-1">Gelen Webhook Uç Noktası:</div>
            <code className="font-mono text-teal-700 dark:text-teal-300 break-all">
              POST {state?.sentry_webhook_url}
            </code>
            <div className="text-slate-400 mt-1">
              Başlık: <code>Sentry-Hook-Signature</code> · Son çökme olayı: {fmtDateTr(state?.sentry_last_event_at)}
            </div>
          </div>
        </div>

        <div className="lg:col-span-2 flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-semibold"
          >
            Bağlantı Ayarlarını Şifreli Kaydet
          </button>
        </div>
      </form>
    </div>
  );
}
