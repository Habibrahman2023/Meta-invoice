import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  FileText,
  Lock,
  Mail,
  Phone,
  User,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Server,
  KeyRound,
  ShieldCheck,
  Building2,
} from 'lucide-react';
import { supabase } from '../supabaseClient.js';
import { ApiClient, fetchRegistrationStatus } from '../lib/dataService';
import {
  ClientPortalBusinessMatch,
  ClientPortalStatementPayload,
  UserAccount,
} from '../types/invoice';
import { LanguageSwitcher, ThemeToggleButton, useLanguage } from '../lib/i18n';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset-password' | 'client';

interface AuthScreenProps {
  onMobileAuthSuccess: (token: string, user: UserAccount) => void;
  onSupabaseAuthSuccess: (
    accessToken: string,
    sessionUser?: { id: string; email?: string | null; user_metadata?: Record<string, any> } | null
  ) => Promise<void>;
  onClientPortalLogin?: (token: string, statement: ClientPortalStatementPayload) => void;
  recoveryMode?: boolean;
  onPasswordResetComplete?: (
    accessToken?: string | null,
    sessionUser?: { id: string; email?: string | null; user_metadata?: Record<string, any> } | null
  ) => Promise<void>;
  onCancelRecovery?: () => void;
  showLocalModeGuideLink?: boolean;
  onOpenSetupGuide?: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthScreen({
  onMobileAuthSuccess,
  onSupabaseAuthSuccess,
  onClientPortalLogin,
  recoveryMode = false,
  onPasswordResetComplete,
  onCancelRecovery,
  showLocalModeGuideLink = false,
  onOpenSetupGuide,
}: AuthScreenProps) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<AuthMode>(recoveryMode ? 'reset-password' : 'login');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regMobile, setRegMobile] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [supabaseError, setSupabaseError] = useState('');
  const [cloudNotice, setCloudNotice] = useState('');
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [ownerExists, setOwnerExists] = useState<boolean | null>(null);
  const [clientPhone, setClientPhone] = useState('');
  const [clientMatches, setClientMatches] = useState<ClientPortalBusinessMatch[]>([]);
  const [clientOpeningToken, setClientOpeningToken] = useState<string | null>(null);
  const [clientLookupAttempted, setClientLookupAttempted] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchRegistrationStatus().then((res) => {
      if (active) setOwnerExists(res.ownerExists);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (recoveryMode) {
      setMode('reset-password');
      setError('');
      setSupabaseError('');
      setCloudNotice('');
      setPassword('');
      setConfirmPassword('');
    }
  }, [recoveryMode]);

  const switchMode = (nextMode: AuthMode) => {
    if (mode === 'reset-password' && nextMode !== 'reset-password') {
      onCancelRecovery?.();
    }
    setMode(nextMode);
    setError('');
    setSupabaseError('');
    setCloudNotice('');
    setServerUnreachable(false);
    setClientMatches([]);
    setClientLookupAttempted(false);
    setClientOpeningToken(null);
    if (nextMode === 'register') {
      void fetchRegistrationStatus().then((res) => setOwnerExists(res.ownerExists));
    }
  };

  const handleSelectClientBusiness = async (match: ClientPortalBusinessMatch) => {
    setError('');
    setClientOpeningToken(match.selectionToken);
    try {
      const res = await new ApiClient(null).createClientPortalSession(match.selectionToken);
      onClientPortalLogin?.(res.token, res.statement);
    } catch (err: any) {
      setError(err?.message || 'Unable to open client statement right now.');
    } finally {
      setClientOpeningToken(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSupabaseError('');
    setCloudNotice('');
    setServerUnreachable(false);

    // 0) Passwordless Client Portal Phone Lookup
    if (mode === 'client') {
      const digits = clientPhone.replace(/[^\d]/g, '');
      if (digits.length < 7) {
        setError(t('clientPortal.errInvalidPhone'));
        return;
      }
      setLoading(true);
      setClientLookupAttempted(false);
      try {
        const res = await new ApiClient(null).lookupClientPortal(clientPhone.trim());
        setClientMatches(res.matches);
        setClientLookupAttempted(true);
        if (res.matches.length === 0) {
          setError(t('clientPortal.errNoMatch'));
        } else if (res.matches.length === 1) {
          await handleSelectClientBusiness(res.matches[0]);
        }
      } catch (err: any) {
        const isNetworkErr =
          err instanceof TypeError || /failed to fetch|network/i.test(String(err?.message || ''));
        if (isNetworkErr) {
          setServerUnreachable(true);
          setError(t('auth.serverIssueFallback'));
        } else {
          setError(err?.message || t('clientPortal.errNoMatch'));
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    // 0A) Request Password Reset Email
    if (mode === 'forgot') {
      const cleanedResetEmail = resetEmail.trim().toLowerCase();
      if (!EMAIL_RE.test(cleanedResetEmail)) {
        setError(t('auth.errEmail'));
        return;
      }

      setLoading(true);
      try {
        // Best-effort sync for legacy DB-only accounts so Supabase Auth can deliver the reset link
        await fetch('/api/auth/prepare-email-reset', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ email: cleanedResetEmail }),
        }).catch(() => {});

        const redirectTo =
          typeof window !== 'undefined' ? `${window.location.origin}/` : undefined;
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(cleanedResetEmail, {
          redirectTo,
        });
        if (resetErr) {
          throw new Error(resetErr.message || 'Unable to send password reset email.');
        }
        setCloudNotice(t('auth.resetEmailSent'));
      } catch (err: any) {
        setError(err?.message || 'Unable to send password reset email.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // 0B) Complete Password Reset (from email recovery link)
    if (mode === 'reset-password') {
      if (password.length < 6) {
        setError(t('auth.errPassword'));
        return;
      }
      if (password !== confirmPassword) {
        setError(t('auth.errPasswordMismatch'));
        return;
      }

      setLoading(true);
      try {
        const { data: updateData, error: updateErr } = await supabase.auth.updateUser({
          password,
        });
        if (updateErr) {
          throw new Error(updateErr.message || 'Unable to update password.');
        }

        const { data: sessionData } = await supabase.auth.getSession();
        const activeToken = sessionData.session?.access_token || null;
        const activeUser = sessionData.session?.user || updateData.user || null;

        // Keep local/Postgres password_hash in sync for mobile/email fallback login
        if (activeToken) {
          await fetch('/api/auth/sync-password-reset', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${activeToken}`,
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({ password }),
          }).catch(() => {});
        }

        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', '/');
        }
        setCloudNotice(t('auth.passwordUpdatedSuccess'));
        setPassword('');
        setConfirmPassword('');
        if (onPasswordResetComplete) {
          await onPasswordResetComplete(activeToken, activeUser);
        } else {
          switchMode('login');
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to update password right now.');
      } finally {
        setLoading(false);
      }
      return;
    }

    const cleanedIdentifier = identifier.trim();
    const isEmailLogin = mode === 'login' && cleanedIdentifier.includes('@');

    if (mode === 'register') {
      if (ownerExists === true) {
        setError(t('auth.registrationLockedDesc'));
        return;
      }
      const cleanedEmail = regEmail.trim().toLowerCase();
      const cleanedMobile = regMobile.trim();
      if (name.trim().length < 2) {
        setError(t('auth.errName'));
        return;
      }
      if (!cleanedEmail && !cleanedMobile) {
        setError(t('auth.errEmailOrMobile'));
        return;
      }
      if (cleanedEmail && !EMAIL_RE.test(cleanedEmail)) {
        setError(t('auth.errEmail'));
        return;
      }
      if (cleanedMobile && cleanedMobile.replace(/[\s\-()]/g, '').length < 7) {
        setError(t('auth.errMobile'));
        return;
      }
    } else {
      if (isEmailLogin && !EMAIL_RE.test(cleanedIdentifier)) {
        setError(t('auth.errEmail'));
        return;
      }
      if (!isEmailLogin && cleanedIdentifier.length < 7) {
        setError(t('auth.errIdentifier'));
        return;
      }
    }

    if (password.length < 6) {
      setError(t('auth.errPassword'));
      return;
    }

    setLoading(true);
    try {
      // 1) Sign Up (Email and/or Mobile Number -> auto-syncs Supabase Auth + creates store)
      if (mode === 'register') {
        const cleanedEmail = regEmail.trim().toLowerCase();
        const cleanedMobile = regMobile.trim();
        const regRes = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({
            name: name.trim(),
            email: cleanedEmail,
            mobileNumber: cleanedMobile,
            password,
          }),
        });
        const regData = await regRes.json().catch(() => ({}));
        if (regRes.status >= 500) {
          setServerUnreachable(true);
          throw new Error(t('auth.serverIssueFallback'));
        }
        if (!regRes.ok) {
          if (regRes.status === 403 && regData?.code === 'OWNER_ALREADY_EXISTS') {
            setOwnerExists(true);
            throw new Error(t('auth.registrationLockedDesc'));
          }
          throw new Error(regData.error || 'Registration failed.');
        }

        onMobileAuthSuccess(regData.token, { role: 'owner', ...regData.user });
        if (window.location.pathname !== '/') {
          window.history.replaceState(null, '', '/');
        }
        return;
      }

      // 2) Sign In with Supabase Auth when using Email
      if (isEmailLogin) {
        const { data: sbData, error: sbError } = await supabase.auth.signInWithPassword({
          email: cleanedIdentifier.toLowerCase(),
          password,
        });

        if (!sbError && sbData.session?.access_token) {
          await onSupabaseAuthSuccess(sbData.session.access_token, sbData.session.user);
          if (window.location.pathname !== '/') {
            window.history.replaceState(null, '', '/');
          }
          return;
        }

        // Fallback to local mobile/email account if user registered before Supabase migration
        try {
          const legacyRes = await fetch('/api/auth/login', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({ identifier: cleanedIdentifier, password }),
          });
          if (legacyRes.ok) {
            const legacyData = await legacyRes.json().catch(() => ({}));
            onMobileAuthSuccess(legacyData.token, { role: 'owner', ...legacyData.user });
            if (window.location.pathname !== '/') {
              window.history.replaceState(null, '', '/');
            }
            return;
          }
        } catch {
          // Ignore network error on legacy fallback and show Supabase error
        }

        setSupabaseError(sbError?.message || 'Invalid email or password.');
        return;
      }

      // 3) Mobile Number + Password Sign In
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ identifier: cleanedIdentifier, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.status >= 500) {
        setServerUnreachable(true);
        throw new Error(t('auth.serverIssueFallback'));
      }
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed.');
      }

      onMobileAuthSuccess(data.token, { role: 'owner', ...data.user });
      if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
    } catch (err: any) {
      const isNetworkErr =
        err instanceof TypeError || /failed to fetch|network/i.test(String(err?.message || ''));
      if (isNetworkErr) {
        setServerUnreachable(true);
        setError(t('auth.serverIssueFallback'));
      } else {
        setError(err?.message || 'Unable to sign in right now.');
      }
    } finally {
      setLoading(false);
    }
  };

  const isRegistrationLocked = mode === 'register' && ownerExists === true;

  const looksLikePhoneOnly =
    identifier.trim().length > 0 && !identifier.includes('@') && /^[+\d\s\-()]+$/.test(identifier);

  const headingTitle =
    mode === 'login'
      ? t('auth.welcomeBack')
      : mode === 'register'
        ? t('auth.createTitle')
        : mode === 'client'
          ? t('clientPortal.loginTitle')
          : mode === 'forgot'
            ? t('auth.forgotTitle')
            : t('auth.newPasswordTitle');

  const headingSubtitle =
    mode === 'login'
      ? t('auth.loginHint')
      : mode === 'register'
        ? t('auth.registerHint')
        : mode === 'client'
          ? t('clientPortal.loginSubtitle')
          : mode === 'forgot'
            ? t('auth.forgotHint')
            : t('auth.newPasswordHint');

  return (
    <div className="min-h-screen bg-[#070709] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-5xl bg-white rounded-[28px] overflow-hidden grid grid-cols-1 lg:grid-cols-12 shadow-2xl">
        {/* Left Obsidian Brand Showcase */}
        <div className="lg:col-span-5 bg-[#090A0D] text-white p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-10">
              <div
                data-keep-light="true"
                className="w-11 h-11 rounded-2xl bg-white flex items-center justify-center shadow-sm"
              >
                <FileText className="w-6 h-6 text-[#1677FF]" strokeWidth={2.3} />
              </div>
              <span className="text-xl font-bold tracking-tight font-display">
                {t('app.name')}
              </span>
            </div>

            <h1 className="text-3xl sm:text-[32px] font-bold leading-[1.2] tracking-tight text-balance mb-4">
              {t('auth.headline')}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed mb-8">{t('auth.subtitle')}</p>

            <div className="space-y-3.5 text-sm text-slate-300">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
                <span>{t('auth.bullet1')}</span>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
                <span>{t('auth.bullet2')}</span>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
                <span>{t('auth.bullet3')}</span>
              </div>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-white/10">
            <div className="grid grid-cols-2 gap-4">
              <div className="rounded-2xl bg-[#1677FF] p-4">
                <p className="text-xs text-blue-100 mb-1">{t('auth.defaultCurrency')}</p>
                <p className="text-lg font-bold tabular-nums">৳ BDT</p>
              </div>
              <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
                <p className="text-xs text-slate-400 mb-1">{t('auth.exportFormats')}</p>
                <p className="text-lg font-bold">{t('auth.pdfAndPrint')}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Authentication Form */}
        <div className="lg:col-span-7 p-8 sm:p-12 flex flex-col justify-center">
          <div className="max-w-md w-full mx-auto">
            <div className="flex items-center justify-between gap-3 mb-7 flex-wrap">
              {/* Segmented Mode Switcher */}
              {mode === 'login' || mode === 'register' || mode === 'client' ? (
                <div
                  data-segmented="true"
                  className="inline-flex items-center p-1 rounded-full bg-[#1677FF] max-w-full overflow-x-auto"
                >
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
                      mode === 'login'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {t('auth.loginTab')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
                      mode === 'register'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {t('auth.registerTab')}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('client')}
                    className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all whitespace-nowrap cursor-pointer ${
                      mode === 'client'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {t('clientPortal.tabLabel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-[#1677FF] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t('auth.backToLogin')}</span>
                </button>
              )}

              <div className="flex items-center gap-2">
                <ThemeToggleButton compact />
                <LanguageSwitcher />
              </div>
            </div>

            <div className="flex items-center gap-2.5 mb-1.5">
              {(mode === 'forgot' || mode === 'reset-password') && (
                <div className="w-8 h-8 rounded-xl bg-[#1677FF]/10 text-[#1677FF] flex items-center justify-center shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
              )}
              <h2 className="text-2xl font-bold text-slate-900">{headingTitle}</h2>
            </div>
            <p className="text-sm text-slate-500 mb-6">{headingSubtitle}</p>

            {error && (
              <div
                className={`mb-5 px-4 py-3 rounded-2xl border text-sm flex items-start gap-2.5 ${
                  serverUnreachable
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {serverUnreachable && (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <span>{error}</span>
              </div>
            )}

            {cloudNotice && (
              <div className="mb-5 px-4 py-3 rounded-2xl border bg-emerald-50 border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{cloudNotice}</span>
              </div>
            )}

            {mode === 'register' && ownerExists === true && (
              <div className="mb-5 px-4 py-3.5 rounded-2xl border bg-amber-50 border-amber-200 text-amber-900 text-sm space-y-2">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-amber-900">{t('auth.registrationLockedTitle')}</p>
                    <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
                      {t('auth.registrationLockedDesc')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1677FF] hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('auth.backToLogin')}
                </button>
              </div>
            )}

            {mode === 'register' && ownerExists === false && (
              <div className="mb-5 px-4 py-3.5 rounded-2xl border bg-emerald-50 border-emerald-200 text-emerald-900 text-sm flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-emerald-900">{t('auth.firstOwnerTitle')}</p>
                  <p className="text-xs text-emerald-800 mt-0.5 leading-relaxed">
                    {t('auth.firstOwnerDesc')}
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* CLIENT PORTAL PASSWORDLESS PHONE LOGIN */}
              {mode === 'client' && (
                <>
                  {clientMatches.length === 0 ? (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {t('clientPortal.phoneLabel')}
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            value={clientPhone}
                            onChange={(e) => setClientPhone(e.target.value)}
                            placeholder={t('clientPortal.phonePlaceholder')}
                            autoComplete="tel"
                            className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 font-mono outline-none transition-colors"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full mt-2 py-3.5 px-6 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                      >
                        <span>
                          {loading ? t('clientPortal.searching') : t('clientPortal.findAccountBtn')}
                        </span>
                        {!loading && <ArrowRight className="w-4 h-4" />}
                      </button>

                      {clientLookupAttempted && clientMatches.length === 0 && !error && (
                        <p className="text-xs text-slate-500 text-center">
                          {t('clientPortal.errNoMatch')}
                        </p>
                      )}
                    </>
                  ) : (
                    <div className="space-y-3.5">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">
                          {t('clientPortal.selectBusinessTitle')}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                          {t('clientPortal.selectBusinessDesc', { count: clientMatches.length })}
                        </p>
                      </div>

                      <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                        {clientMatches.map((match) => {
                          const isOpening = clientOpeningToken === match.selectionToken;
                          return (
                            <button
                              key={match.selectionToken}
                              type="button"
                              disabled={Boolean(clientOpeningToken)}
                              onClick={() => void handleSelectClientBusiness(match)}
                              className="w-full text-left p-3.5 rounded-2xl border border-slate-200 hover:border-[#1677FF] bg-[#F8F9FB] hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                <div className="w-9 h-9 rounded-xl bg-white border border-slate-200/80 text-[#1677FF] flex items-center justify-center shrink-0">
                                  <Building2 className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-slate-900 truncate">
                                    {match.businessName}
                                  </p>
                                  <p className="text-xs text-slate-600 truncate">
                                    {match.clientName}
                                  </p>
                                  {(match.businessPhone || match.businessAddress) && (
                                    <p className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                                      {[match.businessPhone, match.businessAddress]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 inline-flex items-center px-3 py-1.5 rounded-full bg-[#1677FF] text-white text-xs font-semibold whitespace-nowrap">
                                {isOpening
                                  ? t('clientPortal.openingStatement')
                                  : t('clientPortal.openStatementBtn')}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setClientMatches([]);
                          setClientLookupAttempted(false);
                          setError('');
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1677FF] hover:underline cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {t('clientPortal.tryAnotherPhone')}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* FORGOT PASSWORD VIEW */}
              {mode === 'forgot' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t('auth.emailForAccount')}
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder={t('auth.emailPlaceholder')}
                        autoComplete="email"
                        className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full mt-2 py-3.5 px-6 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                  >
                    {loading ? (
                      <span>{t('auth.sendingResetLink')}</span>
                    ) : (
                      <>
                        <span>{t('auth.sendResetLink')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </>
              )}

              {/* SET NEW PASSWORD VIEW (from Email Recovery Link) */}
              {mode === 'reset-password' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t('auth.newPasswordLabel')}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t('auth.passwordPlaceholder')}
                        autoComplete="new-password"
                        className="w-full pl-11 pr-11 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t('auth.confirmPasswordLabel')}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={t('auth.confirmPasswordPlaceholder')}
                        autoComplete="new-password"
                        className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full mt-2 py-3.5 px-6 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                  >
                    {loading ? (
                      <span>{t('auth.updatingPassword')}</span>
                    ) : (
                      <>
                        <span>{t('auth.updatePasswordBtn')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </>
              )}

              {/* LOGIN & REGISTER VIEWS */}
              {(mode === 'login' || mode === 'register') && (
                <>
                  {mode === 'register' && (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {t('auth.fullName')}
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={name}
                            disabled={loading || isRegistrationLocked}
                            onChange={(e) => setName(e.target.value)}
                            placeholder={t('auth.fullNamePlaceholder')}
                            autoComplete="name"
                            className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white disabled:opacity-60 text-sm text-slate-900 outline-none transition-colors"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {t('auth.emailForAccount')}
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                          <input
                            type="email"
                            value={regEmail}
                            disabled={loading || isRegistrationLocked}
                            onChange={(e) => setRegEmail(e.target.value)}
                            placeholder={t('auth.emailPlaceholder')}
                            autoComplete="email"
                            className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white disabled:opacity-60 text-sm text-slate-900 outline-none transition-colors"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          {t('auth.mobileOptional')}
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            value={regMobile}
                            disabled={loading || isRegistrationLocked}
                            onChange={(e) => setRegMobile(e.target.value)}
                            placeholder="01712345678"
                            autoComplete="tel"
                            className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white disabled:opacity-60 text-sm text-slate-900 font-mono outline-none transition-colors"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {mode === 'login' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        {t('auth.identifierLabel')}
                      </label>
                      <div className="relative">
                        {looksLikePhoneOnly ? (
                          <Phone className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                        ) : (
                          <Mail className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                        )}
                        <input
                          type="text"
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder={t('auth.identifierPlaceholder')}
                          autoComplete="username"
                          className="w-full pl-11 pr-4 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white text-sm text-slate-900 font-mono outline-none transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        {t('auth.password')}
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (identifier.includes('@')) {
                              setResetEmail(identifier.trim());
                            }
                            switchMode('forgot');
                          }}
                          className="text-xs font-semibold text-[#1677FF] hover:text-[#0E63E0] hover:underline cursor-pointer"
                        >
                          {t('auth.forgotPasswordLink')}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        disabled={loading || isRegistrationLocked}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t('auth.passwordPlaceholder')}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        className="w-full pl-11 pr-11 py-3 rounded-2xl bg-[#F4F5F7] border border-transparent focus:border-[#1677FF] focus:bg-white disabled:opacity-60 text-sm text-slate-900 outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading || isRegistrationLocked}
                    className="w-full mt-2 py-3.5 px-6 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer"
                  >
                    {loading ? (
                      <span>
                        {mode === 'login' ? t('auth.signingIn') : t('auth.creatingAccount')}
                      </span>
                    ) : (
                      <>
                        <span>
                          {mode === 'login'
                            ? t('auth.loginWithMobile')
                            : t('auth.createAccountBtn')}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>

                  {supabaseError && (
                    <p role="alert" className="text-xs font-medium text-red-600 text-center pt-1">
                      {supabaseError}
                    </p>
                  )}
                </>
              )}
            </form>

            <p className="mt-6 text-[11px] text-slate-400 text-center leading-relaxed">
              {mode === 'client' ? t('clientPortal.directLinkHint') : t('auth.failoverNote')}
            </p>

            {showLocalModeGuideLink && onOpenSetupGuide && (
              <div className="mt-4 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onOpenSetupGuide}
                  className="w-full py-2.5 px-4 rounded-2xl bg-amber-50 hover:bg-amber-100/80 border border-amber-200/80 text-amber-900 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>{t('setup.localNoticeBanner')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
