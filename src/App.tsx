import React, {
  Suspense,
  lazy,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Calendar,
  Download,
  Layers,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Tag,
  X,
} from 'lucide-react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AuthGateView } from './components/AuthGateView';
import { DailyFlowView } from './components/DailyFlowView';
import { IntroSplash } from './components/IntroSplash';
import { KuficLogo } from './components/KuficLogo';
import { BlobImage } from './components/MediaWidgets';
import { TagsView } from './components/TagsView';
import { DEFAULT_PRESS_SOURCES } from './constants/kelimat';
import {
  deleteCloudEntry,
  fetchCloudEntries,
  fetchCloudPressSources,
  saveCloudPressSources,
  upsertCloudEntriesBatch,
  upsertCloudEntry,
} from './services/cloudSyncService';
import { getSupabaseClient } from './services/supabaseClient';
import type { ActiveTab, DueStats, PressSource, WordEntry } from './types/kelimat';
import { getMatchCore, getTodayDateKey, stripHarakat } from './utils/arabic';
import { db } from './utils/db';
import {
  computeDueStats,
  getLastBrowserNotifAt,
  getReminderEnabled,
  getReminderSnoozeUntil,
  getSavedDailyNewLimit,
  markBrowserNotifSent,
  saveDailyNewLimit,
  setReminderEnabled as persistReminderEnabled,
  snoozeReminder,
} from './utils/srs';

// Code-split heavy views and modals for faster initial load
const AnkiReviewView = lazy(() => import('./components/AnkiReviewView'));
const DetailIndexCardModal = lazy(() => import('./components/DetailIndexCardModal'));
const EntryFormModal = lazy(() => import('./components/EntryFormModal'));
const SettingsModal = lazy(() => import('./components/SettingsModal'));

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface ConfirmState {
  message: string;
  onConfirm: () => Promise<void> | void;
}

export default function App() {
  const [authUser, setAuthUser] = useState<SupabaseUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authRevision, setAuthRevision] = useState(0);
  const [legacyLocalCount, setLegacyLocalCount] = useState(0);
  const [showIntro, setShowIntro] = useState(true);

  const [entries, setEntries] = useState<WordEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [pressSources, setPressSources] = useState<PressSource[]>(DEFAULT_PRESS_SOURCES);

  const [activeTab, setActiveTab] = useState<ActiveTab>('daily');
  const [darkMode, setDarkMode] = useState(() => {
    try {
      const saved = localStorage.getItem('kelimat_theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('kelimat_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const [detailEntryId, setDetailEntryId] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<'new' | WordEntry | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [lightboxBlob, setLightboxBlob] = useState<Blob | string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Live Anki scheduler clock + gentle non-intrusive study invitation state
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dailyNewLimit, setDailyNewLimit] = useState(() => getSavedDailyNewLimit());
  const [reminderEnabled, setReminderEnabled] = useState(() => getReminderEnabled());
  const [reminderSnoozedUntil, setReminderSnoozedUntil] = useState(() => getReminderSnoozeUntil());

  useEffect(() => {
    const refreshClock = () => setNowTick(Date.now());
    const intervalId = window.setInterval(refreshClock, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshClock();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Sync Native StatusBar theme with Light/Dark mode on Android/iOS
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    StatusBar.setStyle({ style: darkMode ? Style.Dark : Style.Light }).catch(() => {});
    StatusBar.setBackgroundColor({ color: darkMode ? '#0D0E12' : '#FAF9F5' }).catch(() => {});
  }, [darkMode]);

  // Capture PWA Install Prompt on Chrome/Android/Desktop
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      showToast('Kelimat cihaza uygulama olarak kuruldu.');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPWA = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  }, [installPrompt]);

  // Native Android Hardware Back Button handling (close modal or return to daily tab)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = CapApp.addListener('backButton', ({ canGoBack }) => {
      if (lightboxBlob) setLightboxBlob(null);
      else if (confirmState) setConfirmState(null);
      else if (editingEntry) setEditingEntry(null);
      else if (showSettings) setShowSettings(false);
      else if (detailEntryId) setDetailEntryId(null);
      else if (activeTab !== 'daily') setActiveTab('daily');
      else if (!canGoBack) CapApp.exitApp();
    });
    return () => {
      listenerPromise.then((h) => h.remove()).catch(() => {});
    };
  }, [lightboxBlob, confirmState, editingEntry, showSettings, detailEntryId, activeTab]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const handleIntroDone = useCallback(() => {
    setShowIntro(false);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Listen to Supabase auth session (strict account gate)
  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) {
      setAuthUser(null);
      setAuthChecking(false);
      return;
    }

    let active = true;
    sb.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setAuthUser(data.session?.user ?? null);
        setAuthChecking(false);
      })
      .catch(() => {
        if (!active) return;
        setAuthUser(null);
        setAuthChecking(false);
      });

    const {
      data: { subscription },
    } = sb.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ?? null;
      setAuthUser((prev) => {
        if (
          prev?.id === nextUser?.id &&
          prev?.email === nextUser?.email &&
          prev?.user_metadata?.full_name === nextUser?.user_metadata?.full_name
        ) {
          return prev;
        }
        return nextUser;
      });
      setAuthChecking(false);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [authRevision]);

  const authUserId = authUser?.id ?? null;

  // Load authenticated user's private cloud entries (new accounts start completely empty!)
  useEffect(() => {
    if (!authUserId) {
      setEntries([]);
      setPressSources(DEFAULT_PRESS_SOURCES);
      setDetailEntryId(null);
      setEditingEntry(null);
      setShowSettings(false);
      setLoading(false);
      return;
    }

    let mounted = true;
    setLoading(true);

    async function loadUserWorkspace(userId: string) {
      try {
        const [cloudEntries, cloudSources, localLegacy] = await Promise.all([
          fetchCloudEntries(userId),
          fetchCloudPressSources(userId),
          db.getAllEntries().catch(() => [] as WordEntry[]),
        ]);

        if (!mounted) return;
        setEntries([...cloudEntries].sort((a, b) => b.createdAt - a.createdAt));
        setPressSources([...DEFAULT_PRESS_SOURCES, ...cloudSources]);
        setLegacyLocalCount(localLegacy.length);
        setLoading(false);
      } catch (err) {
        console.error('Cloud load error:', err);
        if (mounted) {
          showToast(
            err instanceof Error
              ? err.message
              : 'Bulut veritabanı okunamadı. Supabase SQL şemasının kurulu olduğundan emin olun.'
          );
          setEntries([]);
          setLoading(false);
        }
      }
    }

    loadUserWorkspace(authUserId);
    return () => {
      mounted = false;
    };
  }, [authUserId, showToast]);

  // Global ESC key to close top-most modal cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxBlob) setLightboxBlob(null);
        else if (confirmState) setConfirmState(null);
        else if (editingEntry) setEditingEntry(null);
        else if (showSettings) setShowSettings(false);
        else if (detailEntryId) setDetailEntryId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxBlob, confirmState, editingEntry, showSettings, detailEntryId]);

  const handleSaveEntry = useCallback(
    async (entry: WordEntry) => {
      if (!authUserId) {
        throw new Error('Oturum bulunamadı. Lütfen tekrar giriş yapın.');
      }
      try {
        const saved = await upsertCloudEntry(authUserId, {
          ...entry,
          wordPlain: stripHarakat(entry.word),
        });
        setEntries((prev) => {
          const exists = prev.some((e) => e.id === saved.id);
          const next = exists
            ? prev.map((e) => (e.id === saved.id ? saved : e))
            : [saved, ...prev];
          return next.sort((a, b) => b.createdAt - a.createdAt);
        });
        setEditingEntry(null);
        showToast('Kayıt hesabına kaydedildi.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Kayıt buluta yazılamadı.';
        showToast(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [authUserId, showToast]
  );

  const handleUpdateEntrySilent = useCallback(
    async (entry: WordEntry) => {
      if (!authUser) return;
      const normalized: WordEntry = {
        ...entry,
        wordPlain: stripHarakat(entry.word),
      };
      setEntries((prev) => prev.map((e) => (e.id === normalized.id ? normalized : e)));
      try {
        const saved = await upsertCloudEntry(authUser.id, normalized);
        setEntries((prev) => prev.map((e) => (e.id === saved.id ? saved : e)));
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Bulut senkronizasyonu başarısız.');
      }
    },
    [authUser, showToast]
  );

  const handleDeleteEntry = useCallback(
    (id: string) => {
      if (!authUser) return;
      const target = entries.find((e) => e.id === id);
      if (!target) return;
      setConfirmState({
        message:
          'Bu kelime kaydını ve bağlı tüm basın örneklerini kalıcı olarak silmek istiyor musunuz?',
        onConfirm: async () => {
          try {
            await deleteCloudEntry(authUser.id, target);
            setEntries((prev) => prev.filter((e) => e.id !== id));
            setDetailEntryId((curr) => (curr === id ? null : curr));
            setConfirmState(null);
            showToast('Kayıt hesabınızdan silindi.');
          } catch (err) {
            setConfirmState(null);
            showToast(err instanceof Error ? err.message : 'Kayıt silinemedi.');
          }
        },
      });
    },
    [authUser, entries, showToast]
  );

  // Deferred Search & Tag Filter (keeps typing 60fps even with large archives)
  const filteredEntries = useMemo(() => {
    const q = deferredSearch.trim();
    const qPlain = stripHarakat(q).toLowerCase();

    return entries.filter((entry) => {
      if (q) {
        const matchesWord =
          entry.wordPlain.toLowerCase().includes(qPlain) ||
          entry.meaning.toLowerCase().includes(qPlain) ||
          (entry.nuance || '').toLowerCase().includes(qPlain) ||
          (entry.morphology?.root || '').includes(q) ||
          (entry.synonyms || []).some((s) => stripHarakat(s).toLowerCase().includes(qPlain)) ||
          (entry.antonyms || []).some((a) => stripHarakat(a).toLowerCase().includes(qPlain)) ||
          (entry.contexts || []).some((c) => stripHarakat(c.sentence).toLowerCase().includes(qPlain));
        if (!matchesWord) return false;
      }

      if (activeTab === 'tags' && selectedTags.length > 0) {
        const entryTags = entry.typeTags || [];
        const matchesAnyTag = selectedTags.some((t) =>
          t === '__untagged__' ? entryTags.length === 0 : entryTags.includes(t)
        );
        if (!matchesAnyTag) return false;
      }

      return true;
    });
  }, [entries, deferredSearch, activeTab, selectedTags]);

  const groupedByDate = useMemo<Array<[string, WordEntry[]]>>(() => {
    const map = new Map<string, WordEntry[]>();
    for (const entry of filteredEntries) {
      const key = entry.dateKey || getTodayDateKey();
      const bucket = map.get(key);
      if (bucket) bucket.push(entry);
      else map.set(key, [entry]);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filteredEntries]);

  const dueStats = useMemo<DueStats>(
    () => computeDueStats(entries, nowTick, dailyNewLimit),
    [entries, nowTick, dailyNewLimit]
  );

  // Subtle tab-title badge when scheduled reviews / learning steps are due
  const dueScheduledCount = dueStats.reviewCount + dueStats.learningDueNow;
  useEffect(() => {
    if (!authUser) {
      document.title = 'Kelimat — كلمات';
      return;
    }
    document.title =
      dueScheduledCount > 0 ? `(${dueScheduledCount}) Kelimat — كلمات` : 'Kelimat — كلمات';
  }, [authUser, dueScheduledCount]);

  // Quiet optional browser notification (3-hour cooldown, never fires while already studying in Tekrar tab)
  useEffect(() => {
    if (!authUser || !reminderEnabled || activeTab === 'anki') return;
    if (dueScheduledCount <= 0) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const COOLDOWN_MS = 3 * 60 * 60 * 1000;
    const lastSent = getLastBrowserNotifAt();
    if (nowTick - lastSent < COOLDOWN_MS) return;

    try {
      const notif = new Notification('Kelimat — Tekrar Vakti', {
        body: `Tekrar süresi gelen ${dueScheduledCount} kelimen seni bekliyor.`,
        icon: './icon-192.png',
        silent: true,
        tag: 'kelimat-srs-due',
      });
      notif.onclick = () => {
        window.focus();
        setActiveTab('anki');
        notif.close();
      };
      markBrowserNotifSent(nowTick);
    } catch {
      // ignore Notification constructor restrictions on mobile WebViews
    }
  }, [authUser, reminderEnabled, activeTab, dueScheduledCount, nowTick]);

  const handleChangeDailyNewLimit = useCallback((limit: number) => {
    setDailyNewLimit(limit);
    saveDailyNewLimit(limit);
  }, []);

  const handleToggleReminder = useCallback(async () => {
    if (reminderEnabled) {
      setReminderEnabled(false);
      persistReminderEnabled(false);
      showToast('Sessiz tekrar bildirimi kapatıldı.');
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'denied') {
        showToast('Tarayıcı bildirim izni engelli — tarayıcı ayarlarından izin verebilirsiniz.');
        return;
      }
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission().catch(() => 'denied' as NotificationPermission);
      if (perm !== 'granted') {
        showToast('Bildirim izni verilmedi; yalnızca uygulama içi sakin davet gösterilecek.');
        return;
      }
    }
    setReminderEnabled(true);
    persistReminderEnabled(true);
    showToast('Vakti gelen kelimeler için sessiz bildirim açıldı.');
  }, [reminderEnabled, showToast]);

  const handleSnoozeInvitation = useCallback(() => {
    snoozeReminder(4);
    setReminderSnoozedUntil(Date.now() + 4 * 60 * 60 * 1000);
  }, []);

  const showGentleStudyInvite =
    !loading &&
    activeTab !== 'anki' &&
    dueStats.totalDue > 0 &&
    nowTick >= reminderSnoozedUntil;

  const activeDetailEntry = useMemo(
    () => entries.find((e) => e.id === detailEntryId) || null,
    [entries, detailEntryId]
  );

  // O(1) index map for synonym/antonym cross-linking
  const arabicIndexMap = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const e of entries) {
      const core = getMatchCore(e.word);
      if (core && !map.has(core)) map.set(core, e);
      if (e.wordPlain && !map.has(e.wordPlain)) map.set(e.wordPlain, e);
    }
    return map;
  }, [entries]);

  const findEntryByArabic = useCallback(
    (arabicText: string): WordEntry | null => {
      const core = getMatchCore(arabicText);
      if (core && arabicIndexMap.has(core)) return arabicIndexMap.get(core)!;
      const plain = stripHarakat(arabicText);
      return (plain && arabicIndexMap.get(plain)) || null;
    },
    [arabicIndexMap]
  );

  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }, []);

  const clearTags = useCallback(() => setSelectedTags([]), []);

  const handleUpdateCustomSources = useCallback(
    async (customList: PressSource[]) => {
      if (!authUser) return;
      await saveCloudPressSources(authUser.id, customList);
      setPressSources([...DEFAULT_PRESS_SOURCES, ...customList]);
      showToast('Basın kaynakları hesabına kaydedildi.');
    },
    [authUser, showToast]
  );

  const handleImportEntries = useCallback(
    async (imported: WordEntry[]) => {
      if (!authUser) return;
      try {
        const saved = await upsertCloudEntriesBatch(authUser.id, imported);
        const existingMap = new Map(entries.map((e) => [e.id, e]));
        for (const s of saved) existingMap.set(s.id, s);
        const merged = Array.from(existingMap.values()).sort((a, b) => b.createdAt - a.createdAt);
        setEntries(merged);
        showToast(`${saved.length} kayıt hesabınıza başarıyla aktarıldı.`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'İçe aktarma başarısız.');
      }
    },
    [authUser, entries, showToast]
  );

  const handleMigrateLegacyLocal = useCallback(async () => {
    if (!authUser) return;
    try {
      const localEntries = await db.getAllEntries();
      if (localEntries.length === 0) {
        setLegacyLocalCount(0);
        return;
      }
      const saved = await upsertCloudEntriesBatch(authUser.id, localEntries);
      const existingMap = new Map(entries.map((e) => [e.id, e]));
      for (const s of saved) existingMap.set(s.id, s);
      setEntries(Array.from(existingMap.values()).sort((a, b) => b.createdAt - a.createdAt));
      setLegacyLocalCount(0);
      showToast(`${saved.length} eski yerel kayıt bulut hesabınıza aktarıldı.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Yerel kayıt aktarımı başarısız.');
    }
  }, [authUser, entries, showToast]);

  const handleSignOut = useCallback(async () => {
    const sb = getSupabaseClient();
    if (sb) {
      await sb.auth.signOut();
    }
    setAuthUser(null);
    setEntries([]);
    setShowSettings(false);
    setDetailEntryId(null);
    setEditingEntry(null);
    showToast('Hesaptan çıkış yapıldı.');
  }, [showToast]);

  if (authChecking) {
    return (
      <>
        {showIntro && <IntroSplash onDone={handleIntroDone} />}
        <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center">
          <div className="text-center space-y-4 flex flex-col items-center">
            <KuficLogo variant="static" size={64} />
            <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
              OTURUM KONTROL EDİLİYOR...
            </div>
          </div>
        </div>
      </>
    );
  }

  if (!authUser) {
    return (
      <>
        {showIntro && <IntroSplash onDone={handleIntroDone} />}
        <AuthGateView
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onAuthSuccess={() => setAuthRevision((r) => r + 1)}
        />
      </>
    );
  }

  const userDisplayName =
    typeof authUser.user_metadata?.full_name === 'string'
      ? authUser.user_metadata.full_name
      : undefined;

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col selection:bg-[var(--accent)] selection:text-white">
      {showIntro && <IntroSplash onDone={handleIntroDone} />}
      {/* TOP BAR (ZURICH GALLERY SWISS MASTHEAD) */}
      <header className="sticky top-0 z-30 pt-safe bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)]">
        <div className="h-[3px] w-full flex">
          <div className="w-[84%] bg-[var(--accent)]" />
          <div className="w-[16%] bg-[var(--signal-red)]" />
        </div>

        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6">
          <div className="flex items-center gap-7 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('daily')}
              className="flex items-center gap-2.5 text-left group min-h-[44px]"
              aria-label="Kelimat Ana Sayfa"
            >
              <KuficLogo variant="interactive" size={38} className="shrink-0" />
              <span className="font-display font-bold tracking-[-0.03em] text-lg sm:text-[19px] text-[var(--text-primary)]">
                KELİMAT
              </span>
            </button>

            <nav className="hidden md:flex items-center h-16 gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('daily')}
                className={`h-full px-3.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 ${
                  activeTab === 'daily'
                    ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                    : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Calendar
                  className={`w-3.5 h-3.5 ${activeTab === 'daily' ? 'text-[var(--accent-text)]' : ''}`}
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                Günlük Akış
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('tags')}
                className={`h-full px-3.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 ${
                  activeTab === 'tags'
                    ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                    : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Tag
                  className={`w-3.5 h-3.5 ${activeTab === 'tags' ? 'text-[var(--accent-text)]' : ''}`}
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                Etiketler
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('anki')}
                className={`h-full px-3.5 text-[13px] font-medium border-b-2 transition-colors flex items-center gap-2 ${
                  activeTab === 'anki'
                    ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                    : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Layers
                  className={`w-3.5 h-3.5 ${activeTab === 'anki' ? 'text-[var(--accent-text)]' : ''}`}
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                Tekrar
                <span
                  className={`font-mono-swiss text-[11px] px-1.5 py-0.5 leading-none font-semibold ${
                    dueStats.totalDue > 0
                      ? 'bg-[var(--signal-red)] text-white'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  {dueStats.totalDue}
                </span>
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2 flex-1 md:flex-initial justify-end">
            {activeTab !== 'anki' && (
              <div className="relative flex-1 max-w-[260px]">
                <Search
                  className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Arapça veya Türkçe ara..."
                  className="w-full pl-9 pr-8 h-9 text-[13px] bg-[var(--bg-app)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Aramayı temizle"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setEditingEntry('new')}
              className="bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-3.5 h-9 min-w-[38px] text-[13px] font-medium flex items-center justify-center gap-1.5 shrink-0 transition-colors"
              aria-label="Yeni Kelime Ekle"
            >
              <Plus className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
              <span className="hidden sm:inline">Yeni Kayıt</span>
            </button>

            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPWA}
                className="h-9 px-2.5 border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-white text-xs font-medium flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                title="Kelimat uygulamasını cihazınıza kurun"
              >
                <Download className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                <span className="hidden lg:inline">Yükle</span>
              </button>
            )}

            <div className="flex items-center border border-[var(--border-subtle)] divide-x divide-[var(--border-subtle)] bg-[var(--bg-app)] shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="h-9 w-9 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                title={darkMode ? 'Aydınlık Tema' : 'Karanlık Tema'}
                aria-label={darkMode ? 'Aydınlık temaya geç' : 'Karanlık temaya geç'}
              >
                {darkMode ? (
                  <Sun className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowSettings(true)}
                className="h-9 w-9 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                title="Hesap / Ayarlar / Yedekleme / Kaynaklar"
                aria-label="Hesap, Ayarlar, Yedekleme ve Basın Kaynakları"
              >
                <Settings className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleSignOut}
                className="h-9 w-9 hover:bg-[var(--signal-red-soft)] text-[var(--text-secondary)] hover:text-[var(--signal-red)] flex items-center justify-center transition-colors"
                title={`Çıkış Yap (${authUser.email || ''})`}
                aria-label="Hesaptan çıkış yap"
              >
                <LogOut className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-24 md:pb-16 pt-8">
        {showGentleStudyInvite && (
          <div
            role="region"
            aria-label="Tekrar daveti"
            className={`mb-7 px-4 py-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] border-l-2 ${
              dueScheduledCount > 0 ? 'border-l-[var(--signal-red)]' : 'border-l-[var(--accent)]'
            } flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
          >
            <div className="flex items-center gap-2.5 text-xs sm:text-[13px] text-[var(--text-secondary)]">
              <span
                className={`w-1.5 h-1.5 shrink-0 ${
                  dueScheduledCount > 0 ? 'bg-[var(--signal-red)]' : 'bg-[var(--accent)]'
                }`}
                aria-hidden="true"
              />
              <span>
                {dueScheduledCount > 0 ? (
                  <>
                    Tekrar vakti gelen{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {dueScheduledCount} kelime
                    </strong>{' '}
                    seni bekliyor — kısa bir tazeleme yapmak ister misin?
                  </>
                ) : (
                  <>
                    Bugün çalışmaya hazır{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {dueStats.newCount} yeni kelime
                    </strong>{' '}
                    var.
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => setActiveTab('anki')}
                className="px-3 h-8 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition-colors"
              >
                Tekrara Geç
              </button>
              <button
                type="button"
                onClick={handleSnoozeInvitation}
                className="px-2.5 h-8 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                title="4 saat boyunca gizle"
              >
                Sonra
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-24 text-center font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
            VERİTABANI YÜKLENİYOR...
          </div>
        ) : activeTab === 'daily' ? (
          <DailyFlowView
            groupedByDate={groupedByDate}
            totalCount={entries.length}
            hasActiveSearch={Boolean(deferredSearch.trim())}
            onSelectEntry={setDetailEntryId}
            onEditEntry={setEditingEntry}
            onCreateNew={() => setEditingEntry('new')}
          />
        ) : activeTab === 'tags' ? (
          <TagsView
            allEntries={entries}
            entries={filteredEntries}
            selectedTags={selectedTags}
            onToggleTag={toggleTag}
            onClearTags={clearTags}
            onSelectEntry={setDetailEntryId}
            onEditEntry={setEditingEntry}
          />
        ) : (
          <Suspense
            fallback={
              <div className="py-24 text-center font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
                TEKRAR MODÜLÜ YÜKLENİYOR...
              </div>
            }
          >
            <AnkiReviewView
              entries={entries}
              dueStats={dueStats}
              dailyNewLimit={dailyNewLimit}
              onChangeDailyNewLimit={handleChangeDailyNewLimit}
              reminderEnabled={reminderEnabled}
              onToggleReminder={handleToggleReminder}
              onUpdateEntry={handleUpdateEntrySilent}
              onOpenLightbox={setLightboxBlob}
            />
          </Suspense>
        )}
      </main>

      {/* MOBILE BOTTOM NAVIGATION */}
      <nav
        aria-label="Alt navigasyon"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] grid grid-cols-3 pb-safe"
      >
        <button
          type="button"
          onClick={() => setActiveTab('daily')}
          aria-current={activeTab === 'daily' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-1 min-h-[56px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'daily'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <Calendar className="w-4 h-4" strokeWidth={activeTab === 'daily' ? 2.1 : 1.75} aria-hidden="true" />
          Günlük
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tags')}
          aria-current={activeTab === 'tags' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-1 min-h-[56px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'tags'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <Tag className="w-4 h-4" strokeWidth={activeTab === 'tags' ? 2.1 : 1.75} aria-hidden="true" />
          Etiketler
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('anki')}
          aria-current={activeTab === 'anki' ? 'page' : undefined}
          className={`flex flex-col items-center justify-center gap-1 min-h-[56px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'anki'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4" strokeWidth={activeTab === 'anki' ? 2.1 : 1.75} aria-hidden="true" />
            {dueStats.totalDue > 0 && (
              <span className="font-mono-swiss text-[10px] leading-none px-1.5 py-0.5 bg-[var(--signal-red)] text-white font-semibold">
                {dueStats.totalDue}
              </span>
            )}
          </div>
          Tekrar
        </button>
      </nav>

      {/* LAZY-LOADED MODALS */}
      <Suspense fallback={null}>
        {activeDetailEntry && (
          <DetailIndexCardModal
            entry={activeDetailEntry}
            pressSources={pressSources}
            findEntryByArabic={findEntryByArabic}
            onJumpToEntry={setDetailEntryId}
            onClose={() => setDetailEntryId(null)}
            onEdit={() => setEditingEntry(activeDetailEntry)}
            onDelete={() => handleDeleteEntry(activeDetailEntry.id)}
            onUpdateEntry={handleUpdateEntrySilent}
            onOpenLightbox={setLightboxBlob}
            showToast={showToast}
          />
        )}

        {editingEntry && (
          <EntryFormModal
            key={editingEntry === 'new' ? 'new' : editingEntry.id}
            initialEntry={editingEntry === 'new' ? null : editingEntry}
            pressSources={pressSources}
            onClose={() => setEditingEntry(null)}
            onSave={handleSaveEntry}
            showToast={showToast}
          />
        )}

        {showSettings && (
          <SettingsModal
            userEmail={authUser.email || undefined}
            userName={userDisplayName}
            legacyLocalCount={legacyLocalCount}
            onMigrateLegacyLocal={handleMigrateLegacyLocal}
            onSignOut={handleSignOut}
            entries={entries}
            pressSources={pressSources}
            onUpdateEntry={handleUpdateEntrySilent}
            onUpdateCustomSources={handleUpdateCustomSources}
            onImportEntries={handleImportEntries}
            onClose={() => setShowSettings(false)}
            showToast={showToast}
          />
        )}
      </Suspense>

      {/* LIGHTBOX OVERLAY */}
      {lightboxBlob && (
        <div
          onClick={() => setLightboxBlob(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setLightboxBlob(null)}
            className="absolute top-4 right-4 bg-[var(--bg-elevated)] text-[var(--text-primary)] p-2 border border-[var(--border-strong)]"
            aria-label="Görseli kapat"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
          <BlobImage
            blob={lightboxBlob instanceof Blob ? lightboxBlob : undefined}
            src={typeof lightboxBlob === 'string' ? lightboxBlob : undefined}
            className="max-w-full max-h-[90vh] object-contain border border-white"
          />
        </div>
      )}

      {/* CONFIRM MODAL */}
      {confirmState && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[var(--bg-elevated)] border-2 border-[var(--border-strong)] max-w-md w-full p-6">
            <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--signal-red)] mb-2 font-semibold flex items-center gap-2">
              <span className="w-2 h-2 bg-[var(--signal-red)] inline-block" />
              ONAY GEREKLİ
            </div>
            <p className="text-sm text-[var(--text-primary)] mb-6 leading-relaxed">
              {confirmState.message}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="px-4 min-h-[44px] text-xs font-semibold uppercase tracking-wider border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-primary)] transition-colors"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={confirmState.onConfirm}
                className="px-4 min-h-[44px] text-xs font-semibold uppercase tracking-wider bg-[var(--signal-red)] text-white hover:bg-[var(--signal-red-hover)] transition-colors"
              >
                Sil
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-6 right-4 sm:right-6 z-[60] bg-[var(--bg-ink)] text-[var(--text-on-ink)] px-4 py-2.5 text-xs font-mono-swiss border border-[var(--border-strong)] flex items-center gap-2"
        >
          <span className="w-2 h-2 bg-[var(--accent)]" />
          {toast}
        </div>
      )}
    </div>
  );
}
