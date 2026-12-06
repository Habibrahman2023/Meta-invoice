import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Database,
  FileText,
  Globe,
  KeyRound,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { LanguageSwitcher, useLanguage } from '../lib/i18n';

export interface ServerSetupStatus {
  ready: boolean;
  dbDriver: 'postgres' | 'sqlite';
  checks: {
    supabaseUrl: boolean;
    supabasePublicKey: boolean;
    databaseUrl: boolean;
    databaseConnected: boolean;
    serviceRoleKey: boolean;
    serviceRoleVerified: boolean;
    publicTablesReady: boolean;
  };
  usingEnvUrl: boolean;
  usingEnvPublicKey: boolean;
  databaseError: string;
  authAdminError: string;
}

const ENV_TEMPLATE = `# Supabase Project (Frontend + Server)
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_PUBLIC_KEY=sb_publishable_YOUR_KEY
VITE_SUPABASE_PUBLIC_KEY=sb_publishable_YOUR_KEY

# Automatic PostgreSQL Tables & Permanent Storage (Session Pooler URI)
DATABASE_URL=postgresql://postgres.YOUR_PROJECT_REF:YOUR_DB_PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres

# Automatic Supabase Auth User Sync (Server-Side Secret Key)
SUPABASE_SERVICE_ROLE_KEY=sb_secret_YOUR_SERVICE_ROLE_KEY`;

interface SetupGuideScreenProps {
  status: ServerSetupStatus;
  openedFromSettings?: boolean;
  onRecheck: () => Promise<ServerSetupStatus | null>;
  onContinue: () => void;
}

export function SetupGuideScreen({
  status,
  openedFromSettings = false,
  onRecheck,
  onContinue,
}: SetupGuideScreenProps) {
  const { t } = useLanguage();
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warn'; text: string } | null>(null);

  const handleCopyEnv = async () => {
    try {
      await navigator.clipboard.writeText(ENV_TEMPLATE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback copy for restricted iframes
      const ta = document.createElement('textarea');
      ta.value = ENV_TEMPLATE;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2200);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleRecheckClick = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const next = await onRecheck();
      if (next?.ready) {
        setFeedback({ type: 'success', text: t('setup.recheckSuccess') });
      } else {
        setFeedback({ type: 'warn', text: t('setup.recheckStillMissing') });
      }
    } finally {
      setChecking(false);
    }
  };

  const statusRows = [
    {
      key: 'SUPABASE_URL',
      sub: t('setup.varUrlDesc'),
      ok: status.checks.supabaseUrl,
      stateLabel: status.checks.supabaseUrl
        ? status.usingEnvUrl
          ? t('setup.badgeConfigured')
          : t('setup.badgeDefault')
        : t('setup.badgeMissing'),
      tone: status.checks.supabaseUrl
        ? status.usingEnvUrl
          ? 'emerald'
          : 'blue'
        : 'amber',
      error: '',
    },
    {
      key: 'SUPABASE_PUBLIC_KEY',
      sub: t('setup.varKeyDesc'),
      ok: status.checks.supabasePublicKey,
      stateLabel: status.checks.supabasePublicKey
        ? status.usingEnvPublicKey
          ? t('setup.badgeConfigured')
          : t('setup.badgeDefault')
        : t('setup.badgeMissing'),
      tone: status.checks.supabasePublicKey
        ? status.usingEnvPublicKey
          ? 'emerald'
          : 'blue'
        : 'amber',
      error: '',
    },
    {
      key: 'DATABASE_URL',
      sub: t('setup.varDbDesc'),
      ok: status.checks.databaseConnected,
      stateLabel: status.checks.databaseConnected
        ? t('setup.badgeConnected')
        : status.checks.databaseUrl
          ? t('setup.badgeError')
          : t('setup.badgeMissing'),
      tone: status.checks.databaseConnected
        ? 'emerald'
        : status.checks.databaseUrl
          ? 'red'
          : 'amber',
      error: status.checks.databaseConnected ? '' : status.databaseError,
    },
    {
      key: 'SUPABASE_SERVICE_ROLE_KEY',
      sub: t('setup.varServiceDesc'),
      ok: status.checks.serviceRoleVerified,
      stateLabel: status.checks.serviceRoleVerified
        ? t('setup.badgeConnected')
        : status.checks.serviceRoleKey
          ? t('setup.badgeError')
          : t('setup.badgeMissing'),
      tone: status.checks.serviceRoleVerified
        ? 'emerald'
        : status.checks.serviceRoleKey
          ? 'red'
          : 'amber',
      error: status.checks.serviceRoleVerified ? '' : status.authAdminError,
    },
  ] as const;

  const steps = [
    {
      num: '1',
      icon: KeyRound,
      title: t('setup.step1Title'),
      desc: t('setup.step1Desc'),
    },
    {
      num: '2',
      icon: Database,
      title: t('setup.step2Title'),
      desc: t('setup.step2Desc'),
    },
    {
      num: '3',
      icon: ShieldCheck,
      title: t('setup.step3Title'),
      desc: t('setup.step3Desc'),
    },
    {
      num: '4',
      icon: Globe,
      title: t('setup.step4Title'),
      desc: t('setup.step4Desc'),
    },
  ];

  return (
    <div className="min-h-screen bg-[#070709] text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="w-full max-w-5xl mx-auto px-4 sm:px-6 pt-6 pb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-[#1677FF] text-white flex items-center justify-center shadow-lg shadow-[#1677FF]/25 shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white tracking-tight truncate">
              {t('app.name')}
            </div>
            <div className="text-[11px] font-medium text-slate-400 truncate">
              {t('setup.badge')}
            </div>
          </div>
        </div>
        <LanguageSwitcher />
      </header>

      {/* Main Content Card */}
      <main className="w-full max-w-5xl mx-auto px-4 sm:px-6 pb-10 flex-1">
        <div className="bg-white rounded-[28px] shadow-2xl border border-slate-200/80 overflow-hidden">
          {/* Header Banner */}
          <div className="px-6 sm:px-8 pt-7 pb-6 border-b border-slate-100 bg-gradient-to-br from-[#F8FAFF] via-white to-white">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#1677FF]">
                <Server className="w-4 h-4" />
                <span>
                  {status.dbDriver === 'postgres'
                    ? t('setup.driverPostgres')
                    : t('setup.driverSqlite')}
                </span>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-lg ${
                  status.ready
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {status.ready ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                <span>
                  {status.ready ? t('setup.statusAllReady') : t('setup.statusNeedsSetup')}
                </span>
              </div>
            </div>

            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {t('setup.title')}
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed max-w-3xl">
              {t('setup.subtitle')}
            </p>
          </div>

          <div className="p-6 sm:p-8 space-y-8">
            {/* Live Status Checklist */}
            <section>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                {t('setup.statusTitle')}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {statusRows.map((row) => {
                  const badgeClasses =
                    row.tone === 'emerald'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : row.tone === 'blue'
                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                        : row.tone === 'red'
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200';

                  return (
                    <div
                      key={row.key}
                      className="rounded-2xl border border-slate-200/90 bg-[#F9FAFB] p-4 flex flex-col justify-between gap-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <code className="text-xs font-bold text-slate-900 bg-white border border-slate-200 px-2 py-0.5 rounded-md break-all">
                          {row.key}
                        </code>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-md border shrink-0 ${badgeClasses}`}
                        >
                          {row.ok ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : row.tone === 'red' ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          {row.stateLabel}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{row.sub}</p>
                      {row.error && (
                        <p className="text-[11px] text-red-600 font-medium bg-red-50/70 border border-red-100 rounded-lg px-2.5 py-1.5 break-words">
                          {row.error}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 4-Step Instructions */}
            <section>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                {t('setup.stepsTitle')}
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {steps.map((step) => {
                  const Icon = step.icon;
                  return (
                    <div
                      key={step.num}
                      className="rounded-2xl border border-slate-200/80 bg-white p-4 flex items-start gap-3.5"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#1677FF]/10 text-[#1677FF] flex items-center justify-center shrink-0 font-bold text-sm">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900">
                          {step.num}. {step.title}
                        </div>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{step.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Copyable .env Template */}
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t('setup.envTitle')}
                </h2>
                <button
                  type="button"
                  onClick={handleCopyEnv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{t('setup.copiedEnv')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t('setup.copyEnv')}</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="rounded-2xl bg-[#0E1015] text-slate-100 p-4 sm:p-5 text-[11px] sm:text-xs font-mono leading-relaxed overflow-x-auto border border-slate-800 select-all">
                <code>{ENV_TEMPLATE}</code>
              </pre>
            </section>

            {/* Security Notice */}
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-slate-900">{t('setup.securityTitle')}</div>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {t('setup.securityDesc')}
                </p>
              </div>
            </div>

            {feedback && (
              <div
                role="status"
                className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border border-amber-200'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            {/* Footer Action Buttons */}
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={checking}
                  onClick={handleRecheckClick}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-2xl bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold transition-colors shadow-sm cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                  <span>{checking ? t('setup.recheckingBtn') : t('setup.recheckBtn')}</span>
                </button>

                <button
                  type="button"
                  onClick={onContinue}
                  className={`inline-flex items-center justify-center gap-2 px-6 py-3 rounded-2xl text-sm font-semibold transition-colors cursor-pointer ${
                    status.ready || openedFromSettings
                      ? 'bg-slate-900 hover:bg-slate-800 text-white'
                      : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-300'
                  }`}
                >
                  <span>
                    {openedFromSettings
                      ? t('setup.backToAppBtn')
                      : status.ready
                        ? t('setup.continueAppBtn')
                        : t('setup.continueLocalBtn')}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {!status.ready && (
                <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-amber-900 leading-relaxed">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{t('setup.localWarning')}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
