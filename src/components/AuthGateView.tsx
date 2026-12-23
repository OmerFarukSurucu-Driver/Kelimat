import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, LogIn, Moon, Settings2, Sun, UserPlus } from 'lucide-react';
import { KuficLogo } from './KuficLogo';
import { LanguageSwitcher, useI18n } from '../i18n/I18nContext';
import type { TranslationKey } from '../i18n/translations';
import {
  getSupabaseClient,
  getSupabaseConfig,
  isSupabaseConfigured,
  saveLocalSupabaseConfig,
} from '../services/supabaseClient';

interface AuthGateViewProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onAuthSuccess: () => void;
}

type AuthMode = 'login' | 'signup' | 'reset';

function mapAuthError(
  msg: string,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return t('authErrInvalidCreds');
  }
  if (lower.includes('email not confirmed')) {
    return t('authErrNotConfirmed');
  }
  if (lower.includes('user already registered')) {
    return t('authErrAlreadyRegistered');
  }
  if (lower.includes('password should be at least')) {
    return t('authErrPasswordMin');
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return t('authErrRateLimit');
  }
  if (lower.includes('invalid email')) {
    return t('authErrInvalidEmail');
  }
  return msg;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  darkMode,
  onToggleDarkMode,
  onAuthSuccess,
}) => {
  const { t, lang } = useI18n();
  const [configured, setConfigured] = useState(() => isSupabaseConfigured());
  const [showConfigPanel, setShowConfigPanel] = useState(() => !isSupabaseConfigured());

  // Supabase connection config fields (fallback when VITE_SUPABASE_* env vars are not set yet)
  const initialCfg = getSupabaseConfig();
  const [sbUrl, setSbUrl] = useState(initialCfg.url);
  const [sbAnonKey, setSbAnonKey] = useState(initialCfg.anonKey);

  // Auth form fields
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const handleSaveSupabaseConfig = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    const trimmedUrl = sbUrl.trim().replace(/\/+$/, '');
    const trimmedKey = sbAnonKey.trim();
    if (!trimmedUrl.startsWith('https://') || trimmedKey.length < 20) {
      setErrorMsg(t('authConfigInvalid'));
      return;
    }
    saveLocalSupabaseConfig(trimmedUrl, trimmedKey);
    setConfigured(true);
    setShowConfigPanel(false);
    setInfoMsg(t('authConfigSaved'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const sb = getSupabaseClient();
    if (!sb) {
      setShowConfigPanel(true);
      setErrorMsg(t('authConfigMissing'));
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMsg(t('authErrEmailRequired'));
      return;
    }

    setBusy(true);
    try {
      if (mode === 'reset') {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
        if (error) {
          setErrorMsg(mapAuthError(error.message, t));
        } else {
          setInfoMsg(t('authErrResetSent'));
          setMode('login');
        }
        return;
      }

      if (password.length < 6) {
        setErrorMsg(t('authErrPasswordMin'));
        return;
      }

      if (mode === 'signup') {
        if (password !== passwordConfirm) {
          setErrorMsg(t('authErrPasswordMismatch'));
          return;
        }
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { data, error } = await sb.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: redirectTo,
            data: fullName.trim() ? { full_name: fullName.trim() } : undefined,
          },
        });
        if (error) {
          setErrorMsg(mapAuthError(error.message, t));
          return;
        }
        if (data.session) {
          onAuthSuccess();
        } else {
          setInfoMsg(t('authErrSignupConfirm'));
          setMode('login');
        }
        return;
      }

      // Login
      const { error } = await sb.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error) {
        setErrorMsg(mapAuthError(error.message, t));
        return;
      }
      onAuthSuccess();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : t('authErrGeneric'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col">
      {/* Top Iconic Dual-Color Swiss Bar */}
      <div className="h-[3px] w-full flex shrink-0">
        <div className="w-[84%] bg-[var(--accent)]" />
        <div className="w-[16%] bg-[var(--signal-red)]" />
      </div>

      {/* Whisper-quiet Top Right Controls */}
      <header className="w-full px-safe">
        <div className="px-4 sm:px-6 h-14 [@media(max-height:520px)]:h-11 flex items-center justify-end gap-2">
          <LanguageSwitcher compact />
          <div className="flex items-center border border-[var(--border-subtle)] divide-x divide-[var(--border-subtle)] rtl:divide-x-reverse bg-[var(--bg-elevated)]">
            {getSupabaseConfig().source !== 'env' && (
              <button
                type="button"
                onClick={() => setShowConfigPanel((v) => !v)}
                className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  showConfigPanel
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
                }`}
                title={t('authServerTitle')}
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('authServerBtn')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="h-9 w-9 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
              title={darkMode ? t('themeLight') : t('themeDark')}
              aria-label={darkMode ? t('switchToLight') : t('switchToDark')}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Centered Gallery Auth Stage — Pure Quiet Authority */}
      <main className="flex-1 flex items-center justify-center px-safe">
        <div className="max-w-[430px] w-full px-4 sm:px-6 pb-14 [@media(max-height:520px)]:pb-6 pt-2 space-y-8 [@media(max-height:520px)]:space-y-4">
          <div className="flex flex-col [@media(max-height:520px)]:flex-row [@media(max-height:520px)]:justify-center [@media(max-height:520px)]:gap-4 items-center text-center group">
            <div className="p-4 [@media(max-height:520px)]:p-2 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <KuficLogo
                variant="interactive"
                size={112}
                className="w-28 h-28 [@media(max-height:520px)]:w-14 [@media(max-height:520px)]:h-14"
                label={t('brandLogoLabel')}
              />
            </div>
            <div className="flex flex-col items-center">
              <h1
                className={`mt-5 [@media(max-height:520px)]:mt-0 font-bold text-[var(--text-primary)] ${
                  lang === 'ar'
                    ? 'font-arabic text-3xl sm:text-4xl [@media(max-height:520px)]:text-2xl'
                    : 'font-display text-xl sm:text-2xl tracking-[0.2em] ps-[0.2em]'
                }`}
              >
                {t('brandWordmark')}
              </h1>
              <div className="mt-2.5 [@media(max-height:520px)]:mt-1.5 w-10 h-[2px] bg-[var(--signal-red)]" />
            </div>
          </div>

          <div>
            {showConfigPanel ? (
              <form
                onSubmit={handleSaveSupabaseConfig}
                className="border-t-2 border-t-[var(--signal-red)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 sm:p-7 space-y-5"
              >
                <div>
                  <div className="font-mono-swiss text-[11px] uppercase tracking-wider text-[var(--signal-red)] font-semibold flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5" />
                    {t('authConfigTag')}
                  </div>
                  <h2 className="mt-1.5 font-display text-xl font-bold text-[var(--text-primary)]">
                    {t('authConfigHeading')}
                  </h2>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                    {t('authConfigDesc')}
                  </p>
                </div>

                {errorMsg && (
                  <div className="p-3 border-s-[3px] border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)]">
                    {errorMsg}
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                      Supabase Project URL
                    </label>
                    <input
                      type="url"
                      dir="ltr"
                      required
                      value={sbUrl}
                      onChange={(e) => setSbUrl(e.target.value)}
                      placeholder="https://xxxxxxxxxxxx.supabase.co"
                      className="w-full px-3 py-2.5 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                      Supabase Anon / Publishable Key
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      required
                      value={sbAnonKey}
                      onChange={(e) => setSbAnonKey(e.target.value)}
                      placeholder="eyJhbGciOi... / sb_publishable_..."
                      className="w-full px-3 py-2.5 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  {configured && (
                    <button
                      type="button"
                      onClick={() => setShowConfigPanel(false)}
                      className="h-10 px-4 text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                    >
                      {t('cancelShort')}
                    </button>
                  )}
                  <button
                    type="submit"
                    className="h-10 px-5 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white transition-colors"
                  >
                    {t('authSaveAndContinue')}
                  </button>
                </div>
              </form>
            ) : (
              <div className="border-t-2 border-t-[var(--accent)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                {/* Mode Tabs */}
                <div className="grid grid-cols-2 border-b border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setErrorMsg('');
                      setInfoMsg('');
                    }}
                    className={`py-3.5 text-sm font-medium border-b-2 transition-colors flex items-center justify-center gap-2 ${
                      mode === 'login' || mode === 'reset'
                        ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold bg-[var(--bg-elevated)]'
                        : 'border-b-transparent text-[var(--text-secondary)] bg-[var(--bg-app)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <LogIn className="w-4 h-4" />
                    {t('authTabLogin')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setErrorMsg('');
                      setInfoMsg('');
                    }}
                    className={`py-3.5 text-sm font-medium border-s border-[var(--border-subtle)] border-b-2 transition-colors flex items-center justify-center gap-2 ${
                      mode === 'signup'
                        ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold bg-[var(--bg-elevated)]'
                        : 'border-b-transparent text-[var(--text-secondary)] bg-[var(--bg-app)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <UserPlus className="w-4 h-4" />
                    {t('authTabSignup')}
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-4">
                  {mode === 'reset' && (
                    <div className="pb-1">
                      <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                        {t('authForgotPassword')}
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        {t('authResetBanner')}
                      </p>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="p-3 border-s-[3px] border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)]">
                      {errorMsg}
                    </div>
                  )}

                  {infoMsg && (
                    <div className="p-3 border-s-[3px] border-[var(--accent)] bg-[var(--accent-soft)] text-xs text-[var(--text-primary)]">
                      {infoMsg}
                    </div>
                  )}

                  {mode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('authFullName')}
                      </label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={t('authFullNamePlaceholder')}
                        autoComplete="name"
                        className="w-full px-3.5 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      {t('authEmail')}
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t('authEmailPlaceholder')}
                      autoComplete="email"
                      className="w-full px-3.5 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('authPassword')}
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={t('authPasswordPlaceholder')}
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          className="w-full ps-3.5 pe-10 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          aria-label={showPassword ? t('authHidePassword') : t('authShowPassword')}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {mode === 'login' && (
                        <div className="mt-1.5 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setMode('reset');
                              setErrorMsg('');
                              setInfoMsg('');
                            }}
                            className="text-xs text-[var(--accent-text)] hover:underline"
                          >
                            {t('authForgotPassword')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {mode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        {t('authPasswordConfirm')}
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={passwordConfirm}
                        onChange={(e) => setPasswordConfirm(e.target.value)}
                        placeholder={t('authPasswordConfirmPlaceholder')}
                        autoComplete="new-password"
                        className="w-full px-3.5 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                      />
                    </div>
                  )}

                  <div className="pt-2 flex flex-col gap-2.5">
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-11 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      {mode === 'login'
                        ? t('authSubmitLogin')
                        : mode === 'signup'
                        ? t('authSubmitSignup')
                        : t('authSubmitReset')}
                    </button>

                    {mode === 'reset' && (
                      <button
                        type="button"
                        onClick={() => setMode('login')}
                        className="w-full h-10 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        {t('authBackToLogin')}
                      </button>
                    )}
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
