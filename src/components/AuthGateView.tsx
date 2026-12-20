import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, LogIn, Moon, Settings2, Sun, UserPlus } from 'lucide-react';
import { KuficLogo } from './KuficLogo';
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

function mapAuthErrorTR(msg: string): string {
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'E-posta veya şifre hatalı. Kontrol edip tekrar deneyin.';
  }
  if (lower.includes('email not confirmed')) {
    return 'E-posta adresiniz henüz doğrulanmamış. Gelen kutunuzdaki onay bağlantısına tıklayın.';
  }
  if (lower.includes('user already registered')) {
    return 'Bu e-posta adresiyle zaten bir hesap kayıtlı. Giriş Yap sekmesini kullanın.';
  }
  if (lower.includes('password should be at least')) {
    return 'Şifre en az 6 karakter olmalıdır.';
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Çok fazla deneme yapıldı. Lütfen 1 dakika bekleyip tekrar deneyin.';
  }
  if (lower.includes('invalid email')) {
    return 'Geçerli bir e-posta adresi girin.';
  }
  return msg;
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({
  darkMode,
  onToggleDarkMode,
  onAuthSuccess,
}) => {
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
      setErrorMsg('Geçerli bir Supabase Project URL (https://...) ve Publishable/Anon Key girin.');
      return;
    }
    saveLocalSupabaseConfig(trimmedUrl, trimmedKey);
    setConfigured(true);
    setShowConfigPanel(false);
    setInfoMsg('Supabase bağlantısı kaydedildi. Şimdi hesabınızla giriş yapabilir veya kayıt olabilirsiniz.');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    const sb = getSupabaseClient();
    if (!sb) {
      setShowConfigPanel(true);
      setErrorMsg('Önce Supabase bağlantı bilgilerini girin.');
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMsg('Lütfen e-posta adresinizi girin.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'reset') {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
        if (error) {
          setErrorMsg(mapAuthErrorTR(error.message));
        } else {
          setInfoMsg('Şifre sıfırlama bağlantısı e-posta adresinize gönderildi.');
          setMode('login');
        }
        return;
      }

      if (password.length < 6) {
        setErrorMsg('Şifre en az 6 karakter olmalıdır.');
        return;
      }

      if (mode === 'signup') {
        if (password !== passwordConfirm) {
          setErrorMsg('Şifreler birbiriyle eşleşmiyor.');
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
          setErrorMsg(mapAuthErrorTR(error.message));
          return;
        }
        if (data.session) {
          onAuthSuccess();
        } else {
          setInfoMsg(
            'Hesabınız oluşturuldu! E-posta kutunuza gönderilen doğrulama bağlantısına tıkladıktan sonra giriş yapabilirsiniz.'
          );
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
        setErrorMsg(mapAuthErrorTR(error.message));
        return;
      }
      onAuthSuccess();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Bağlantı hatası oluştu.');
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

      {/* Minimal Top Masthead */}
      <header className="max-w-5xl w-full mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5 group">
          <KuficLogo variant="interactive" size={32} className="shrink-0" />
          <span className="font-display font-bold tracking-[-0.03em] text-xl text-[var(--text-primary)]">
            KELİMAT
          </span>
        </div>

        <div className="flex items-center border border-[var(--border-subtle)] divide-x divide-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          {getSupabaseConfig().source !== 'env' && (
            <button
              type="button"
              onClick={() => setShowConfigPanel((v) => !v)}
              className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
                showConfigPanel
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
              }`}
              title="Supabase Sunucu Bağlantısı"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sunucu</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="h-9 w-9 flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors"
            title={darkMode ? 'Aydınlık Tema' : 'Karanlık Tema'}
            aria-label={darkMode ? 'Aydınlık temaya geç' : 'Karanlık temaya geç'}
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Split Editorial Auth Stage */}
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left Editorial Typographic Column */}
          <div className="lg:col-span-5 space-y-6 pt-2">
            <div>
              <div className="inline-flex p-4 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] group">
                <KuficLogo variant="interactive" size={104} label="Kelimat Kûfî Amblem" />
              </div>
              <h1 className="mt-5 font-display text-2xl sm:text-3xl font-bold tracking-[-0.03em] leading-tight text-[var(--text-primary)]">
                Kişisel Arapça sözlük ve aralıklı tekrar defterin.
              </h1>
              <p className="mt-3 text-sm text-[var(--text-secondary)] leading-relaxed">
                Kelimelerini, mazi-kök-harf-i cer notlarını, canlı basın bağlamlarını ve tekrar
                geçmişini kendi hesabında güvenle sakla; telefon ve bilgisayardan kesintisiz çalış.
              </p>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-5 space-y-2.5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 bg-[var(--accent)] shrink-0" />
                <span>Her kullanıcıya özel bulut defteri (Row Level Security)</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 bg-[var(--accent)] shrink-0" />
                <span>Canlı Arap basını örnekleri ve isteğe bağlı ücretsiz Gemini YZ</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 bg-[var(--signal-red)] shrink-0" />
                <span>Anki SM-2 aralıklı tekrar ve takvim yoğunluk takibi</span>
              </div>
            </div>
          </div>

          {/* Right Elevated Gallery Auth Plate */}
          <div className="lg:col-span-7">
            {showConfigPanel ? (
              <form
                onSubmit={handleSaveSupabaseConfig}
                className="border-t-2 border-t-[var(--signal-red)] border-x border-b border-x-[var(--border-subtle)] border-b-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 sm:p-7 space-y-5"
              >
                <div>
                  <div className="font-mono-swiss text-[11px] uppercase tracking-wider text-[var(--signal-red)] font-semibold flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5" />
                    Supabase Bağlantı Kurulumu
                  </div>
                  <h2 className="mt-1.5 font-display text-xl font-bold text-[var(--text-primary)]">
                    Hesap veritabanını bağla
                  </h2>
                  <p className="mt-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                    Ücretsiz <a href="https://supabase.com" target="_blank" rel="noopener noreferrer" className="text-[var(--accent-text)] hover:underline font-medium">Supabase</a> projenizdeki <strong>Project Settings → API</strong> sayfasından <strong>Project URL</strong> ve <strong>anon / publishable</strong> anahtarını girin. (Kalıcı yayın için aynı iki değeri GitHub Repo Secrets’a <code className="font-mono-swiss">VITE_SUPABASE_URL</code> ve <code className="font-mono-swiss">VITE_SUPABASE_ANON_KEY</code> olarak ekleyin.)
                  </p>
                </div>

                {errorMsg && (
                  <div className="p-3 border-l-[3px] border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)]">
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
                      required
                      value={sbAnonKey}
                      onChange={(e) => setSbAnonKey(e.target.value)}
                      placeholder="eyJhbGciOi... veya sb_publishable_..."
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
                      İptal
                    </button>
                  )}
                  <button
                    type="submit"
                    className="h-10 px-5 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white transition-colors"
                  >
                    Bağlantıyı Kaydet ve Devam Et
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
                    Giriş Yap
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setErrorMsg('');
                      setInfoMsg('');
                    }}
                    className={`py-3.5 text-sm font-medium border-l border-[var(--border-subtle)] border-b-2 transition-colors flex items-center justify-center gap-2 ${
                      mode === 'signup'
                        ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold bg-[var(--bg-elevated)]'
                        : 'border-b-transparent text-[var(--text-secondary)] bg-[var(--bg-app)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <UserPlus className="w-4 h-4" />
                    Hesap Oluştur
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-4">
                  {mode === 'reset' && (
                    <div className="pb-1">
                      <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                        Şifre sıfırlama
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)] mt-1">
                        Kayıtlı e-posta adresinizi yazın, yenileme bağlantısı gönderelim.
                      </p>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="p-3 border-l-[3px] border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)]">
                      {errorMsg}
                    </div>
                  )}

                  {infoMsg && (
                    <div className="p-3 border-l-[3px] border-[var(--accent)] bg-[var(--accent-soft)] text-xs text-[var(--text-primary)]">
                      {infoMsg}
                    </div>
                  )}

                  {mode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        Ad Soyad (isteğe bağlı)
                      </label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Örn. Ömer Faruk"
                        autoComplete="name"
                        className="w-full px-3.5 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                      E-posta adresi
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="ornek@eposta.com"
                      autoComplete="email"
                      className="w-full px-3.5 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-medium text-[var(--text-secondary)]">
                          Şifre
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('reset');
                              setErrorMsg('');
                              setInfoMsg('');
                            }}
                            className="text-xs text-[var(--accent-text)] hover:underline"
                          >
                            Şifremi unuttum
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="En az 6 karakter"
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          className="w-full pl-3.5 pr-10 h-11 text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === 'signup' && (
                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        Şifre (tekrar)
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={passwordConfirm}
                        onChange={(e) => setPasswordConfirm(e.target.value)}
                        placeholder="Şifrenizi tekrar girin"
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
                        ? 'Giriş Yap'
                        : mode === 'signup'
                        ? 'Hesap Oluştur'
                        : 'Sıfırlama Bağlantısı Gönder'}
                    </button>

                    {mode === 'reset' && (
                      <button
                        type="button"
                        onClick={() => setMode('login')}
                        className="w-full h-10 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                      >
                        Giriş ekranına dön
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
