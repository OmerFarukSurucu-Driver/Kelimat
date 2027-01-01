import React, {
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
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Sun,
  Tag,
  WifiOff,
  X,
} from 'lucide-react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { LanguageSwitcher, useI18n } from './i18n/I18nContext';
import { AuthGateView } from './components/AuthGateView';
import { DailyFlowView } from './components/DailyFlowView';
import DetailIndexCardModal from './components/DetailIndexCardModal';
import EntryFormModal from './components/EntryFormModal';
import { IntroSplash } from './components/IntroSplash';
import { KuficLogo } from './components/KuficLogo';
import { BlobImage } from './components/MediaWidgets';
import SettingsModal from './components/SettingsModal';
import SpacedReviewView from './components/SpacedReviewView';
import { TagsView } from './components/TagsView';
import WordGraphView from './components/WordGraphView';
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
  applyOutboxToEntries,
  enqueueOfflineDelete,
  enqueueOfflineUpsert,
  flushOfflineOutbox,
  getOfflineOutbox,
  loadOfflineSnapshot,
  removeOfflineOutboxItem,
  saveOfflineSnapshot,
} from './utils/offlineStore';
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

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('offline') ||
    msg.includes('err_internet_disconnected')
  );
}

interface ConfirmState {
  message: string;
  onConfirm: () => Promise<void> | void;
}

export default function App() {
  const { lang, t } = useI18n();
  const [authUser, setAuthUser] = useState<SupabaseUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authRevision, setAuthRevision] = useState(0);
  const [legacyLocalCount, setLegacyLocalCount] = useState(0);
  const [showIntro, setShowIntro] = useState(true);

  const [entries, setEntries] = useState<WordEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [pressSources, setPressSources] = useState<PressSource[]>(DEFAULT_PRESS_SOURCES);

  const [activeTab, setActiveTab] = useState<ActiveTab>('daily');
  const [graphFocusEntryId, setGraphFocusEntryId] = useState<string | null>(null);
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
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const compactSearchInputRef = useRef<HTMLInputElement | null>(null);
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);

  const [detailEntryId, setDetailEntryId] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<'new' | WordEntry | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [lightboxBlob, setLightboxBlob] = useState<Blob | string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [passwordRecoveryOpen, setPasswordRecoveryOpen] = useState(() =>
    typeof window !== 'undefined' &&
    (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery'))
  );
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Live spaced-repetition scheduler clock + gentle non-intrusive study invitation state
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [dailyNewLimit, setDailyNewLimit] = useState(() => getSavedDailyNewLimit());
  const [reminderEnabled, setReminderEnabled] = useState(() => getReminderEnabled());
  const [reminderSnoozedUntil, setReminderSnoozedUntil] = useState(() => getReminderSnoozeUntil());
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const syncingRef = useRef(false);
  const lastSyncedAtRef = useRef<number>(0);
  const entriesRef = useRef<WordEntry[]>([]);
  const customSourcesRef = useRef<PressSource[]>([]);
  entriesRef.current = entries;
  customSourcesRef.current = pressSources.filter(
    (s) => !DEFAULT_PRESS_SOURCES.some((d) => d.id === s.id)
  );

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
      showToast(t('toastInstalled'));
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
    } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryOpen(true);
        setShowIntro(false);
      }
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

  // Offline-first workspace loader: instant local IndexedDB cache + background cloud sync
  useEffect(() => {
    if (!authUserId) {
      setEntries([]);
      setPressSources(DEFAULT_PRESS_SOURCES);
      setDetailEntryId(null);
      setEditingEntry(null);
      setShowSettings(false);
      setPendingSyncCount(0);
      setLastSyncedAt(null);
      setLoading(false);
      return;
    }

    let mounted = true;
    setLoading(true);

    async function loadUserWorkspace(userId: string) {
      // 1. Instant local snapshot restore (works 100% offline in subway/airplane mode!)
      const [snapshot, initialOutbox, localLegacy] = await Promise.all([
        loadOfflineSnapshot(userId),
        getOfflineOutbox(userId),
        db.getAllEntries().catch(() => [] as WordEntry[]),
      ]);
      if (!mounted) return;

      setLegacyLocalCount(localLegacy.length);
      setPendingSyncCount(initialOutbox.length);

      const hasLocalData = Boolean(snapshot) || initialOutbox.length > 0;
      if (hasLocalData) {
        const mergedLocal = applyOutboxToEntries(snapshot?.entries || [], initialOutbox);
        setEntries(mergedLocal);
        setPressSources([...DEFAULT_PRESS_SOURCES, ...(snapshot?.customSources || [])]);
        if (snapshot?.updatedAt) {
          setLastSyncedAt(snapshot.updatedAt);
          lastSyncedAtRef.current = snapshot.updatedAt;
        }
        setLoading(false);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!hasLocalData) {
          setEntries([]);
          setLoading(false);
        } else {
          showToast(t('toastLoadedFromCache'));
        }
        return;
      }

      // 2. Online: flush any queued offline mutations FIRST, then pull fresh cloud state
      try {
        syncingRef.current = true;
        setSyncing(true);
        const { remainingOutbox } = await flushOfflineOutbox(
          userId,
          upsertCloudEntry,
          deleteCloudEntry
        );
        const [cloudEntries, cloudSources] = await Promise.all([
          fetchCloudEntries(userId),
          fetchCloudPressSources(userId),
        ]);

        if (!mounted) return;
        const merged = applyOutboxToEntries(cloudEntries, remainingOutbox);
        const now = Date.now();
        setEntries(merged);
        setPressSources([...DEFAULT_PRESS_SOURCES, ...cloudSources]);
        setPendingSyncCount(remainingOutbox.length);
        lastSyncedAtRef.current = now;
        setLastSyncedAt(now);
        setLoading(false);
        await saveOfflineSnapshot(userId, merged, cloudSources);
      } catch (err) {
        console.error('Cloud load error:', err);
        if (mounted) {
          if (!hasLocalData) {
            showToast(err instanceof Error ? err.message : t('toastCloudLoadErr'));
            setEntries([]);
          } else if (isLikelyNetworkError(err)) {
            showToast(t('toastLoadedFromCache'));
          }
          setLoading(false);
        }
      } finally {
        syncingRef.current = false;
        if (mounted) setSyncing(false);
      }
    }

    loadUserWorkspace(authUserId);
    return () => {
      mounted = false;
    };
  }, [authUserId, showToast, t]);

  // Manual & auto-resume cloud synchronization (pushes offline queue + pulls latest cloud state)
  const handleSyncNow = useCallback(
    async (options?: { silent?: boolean; force?: boolean }) => {
      if (!authUserId || syncingRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        if (!options?.silent) {
          showToast(t('toastOfflineCannotSync'));
        }
        return;
      }
      if (
        options?.silent &&
        !options?.force &&
        Date.now() - lastSyncedAtRef.current < 15_000
      ) {
        return;
      }

      syncingRef.current = true;
      setSyncing(true);
      try {
        const { flushedCount, remainingOutbox } = await flushOfflineOutbox(
          authUserId,
          upsertCloudEntry,
          deleteCloudEntry
        );
        const [cloudEntries, cloudSources] = await Promise.all([
          fetchCloudEntries(authUserId),
          fetchCloudPressSources(authUserId),
        ]);
        const merged = applyOutboxToEntries(cloudEntries, remainingOutbox);
        const now = Date.now();
        setEntries(merged);
        setPressSources([...DEFAULT_PRESS_SOURCES, ...cloudSources]);
        setPendingSyncCount(remainingOutbox.length);
        setNowTick(now);
        lastSyncedAtRef.current = now;
        setLastSyncedAt(now);
        await saveOfflineSnapshot(authUserId, merged, cloudSources);

        if (flushedCount > 0) {
          showToast(t('toastSyncedWithPush', { pushed: flushedCount }));
        } else if (!options?.silent) {
          showToast(t('toastSynced', { count: merged.length }));
        }
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          setIsOnline(false);
        }
        if (!options?.silent) {
          showToast(err instanceof Error ? err.message : t('toastSyncFailed'));
        }
      } finally {
        syncingRef.current = false;
        setSyncing(false);
      }
    },
    [authUserId, showToast, t]
  );

  // Track online/offline status & auto-sync on reconnect / tab focus / mobile resume
  useEffect(() => {
    const onOffline = () => setIsOnline(false);
    const onOnline = () => {
      setIsOnline(true);
      if (authUserId) {
        handleSyncNow({ silent: true, force: true });
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && authUserId && navigator.onLine) {
        handleSyncNow({ silent: true });
      }
    };

    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);

    let nativeListener: Promise<{ remove: () => Promise<void> }> | null = null;
    if (Capacitor.isNativePlatform()) {
      nativeListener = CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && authUserId && navigator.onLine) {
          handleSyncNow({ silent: true });
        }
      });
    }

    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      nativeListener?.then((h) => h.remove()).catch(() => {});
    };
  }, [authUserId, handleSyncNow]);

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
        throw new Error(t('toastSessionMissing'));
      }
      const prepared: WordEntry = {
        ...entry,
        wordPlain: stripHarakat(entry.word),
      };

      const applyLocalList = (item: WordEntry) => {
        const exists = entriesRef.current.some((e) => e.id === item.id);
        const next = exists
          ? entriesRef.current.map((e) => (e.id === item.id ? item : e))
          : [item, ...entriesRef.current];
        const sorted = next.sort((a, b) => b.createdAt - a.createdAt);
        setEntries(sorted);
        saveOfflineSnapshot(authUserId, sorted, customSourcesRef.current);
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        applyLocalList(prepared);
        await enqueueOfflineUpsert(authUserId, prepared);
        const q = await getOfflineOutbox(authUserId);
        setPendingSyncCount(q.length);
        setEditingEntry(null);
        showToast(t('toastOfflineSaved'));
        return;
      }

      try {
        const saved = await upsertCloudEntry(authUserId, prepared);
        await removeOfflineOutboxItem(authUserId, saved.id);
        const q = await getOfflineOutbox(authUserId);
        setPendingSyncCount(q.length);
        applyLocalList(saved);
        setEditingEntry(null);
        showToast(t('toastEntrySaved'));
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          setIsOnline(false);
          applyLocalList(prepared);
          await enqueueOfflineUpsert(authUserId, prepared);
          const q = await getOfflineOutbox(authUserId);
          setPendingSyncCount(q.length);
          setEditingEntry(null);
          showToast(t('toastOfflineSaved'));
          return;
        }
        const msg = err instanceof Error ? err.message : t('toastEntrySaveErr');
        showToast(msg);
        throw err instanceof Error ? err : new Error(msg);
      }
    },
    [authUserId, showToast, t]
  );

  const handleUpdateEntrySilent = useCallback(
    async (entry: WordEntry) => {
      if (!authUser) return;
      const uid = authUser.id;
      const normalized: WordEntry = {
        ...entry,
        wordPlain: stripHarakat(entry.word),
      };
      const nextLocal = entriesRef.current.map((e) => (e.id === normalized.id ? normalized : e));
      setEntries(nextLocal);
      saveOfflineSnapshot(uid, nextLocal, customSourcesRef.current);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        await enqueueOfflineUpsert(uid, normalized);
        const q = await getOfflineOutbox(uid);
        setPendingSyncCount(q.length);
        return;
      }

      try {
        const saved = await upsertCloudEntry(uid, normalized);
        await removeOfflineOutboxItem(uid, saved.id);
        const q = await getOfflineOutbox(uid);
        setPendingSyncCount(q.length);
        const nextCloud = entriesRef.current.map((e) => (e.id === saved.id ? saved : e));
        setEntries(nextCloud);
        saveOfflineSnapshot(uid, nextCloud, customSourcesRef.current);
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          setIsOnline(false);
          await enqueueOfflineUpsert(uid, normalized);
          const q = await getOfflineOutbox(uid);
          setPendingSyncCount(q.length);
          return;
        }
        showToast(err instanceof Error ? err.message : t('toastSyncFailed'));
      }
    },
    [authUser, showToast, t]
  );

  const handleDeleteEntry = useCallback(
    (id: string) => {
      if (!authUser) return;
      const uid = authUser.id;
      const target = entries.find((e) => e.id === id);
      if (!target) return;
      setConfirmState({
        message: t('confirmDeleteEntry'),
        onConfirm: async () => {
          const removeLocally = () => {
            const next = entriesRef.current.filter((e) => e.id !== id);
            setEntries(next);
            setDetailEntryId((curr) => (curr === id ? null : curr));
            setConfirmState(null);
            saveOfflineSnapshot(uid, next, customSourcesRef.current);
          };

          if (typeof navigator !== 'undefined' && !navigator.onLine) {
            setIsOnline(false);
            removeLocally();
            await enqueueOfflineDelete(uid, target);
            const q = await getOfflineOutbox(uid);
            setPendingSyncCount(q.length);
            showToast(t('toastOfflineDeleted'));
            return;
          }

          try {
            await deleteCloudEntry(uid, target);
            await removeOfflineOutboxItem(uid, id);
            const q = await getOfflineOutbox(uid);
            setPendingSyncCount(q.length);
            removeLocally();
            showToast(t('toastEntryDeleted'));
          } catch (err) {
            if (isLikelyNetworkError(err)) {
              setIsOnline(false);
              removeLocally();
              await enqueueOfflineDelete(uid, target);
              const q = await getOfflineOutbox(uid);
              setPendingSyncCount(q.length);
              showToast(t('toastOfflineDeleted'));
              return;
            }
            setConfirmState(null);
            showToast(err instanceof Error ? err.message : t('toastEntryDeleteErr'));
          }
        },
      });
    },
    [authUser, entries, showToast, t]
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
    if (!authUser || !reminderEnabled || activeTab === 'review') return;
    if (dueScheduledCount <= 0) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const COOLDOWN_MS = 3 * 60 * 60 * 1000;
    const lastSent = getLastBrowserNotifAt();
    if (nowTick - lastSent < COOLDOWN_MS) return;

    try {
      const notif = new Notification(t('notifTitle'), {
        body: t('notifBody', { count: dueScheduledCount }),
        icon: './icon-192.png',
        silent: true,
        tag: 'kelimat-srs-due',
      });
      notif.onclick = () => {
        window.focus();
        setActiveTab('review');
        notif.close();
      };
      markBrowserNotifSent(nowTick);
    } catch {
      // ignore Notification constructor restrictions on mobile WebViews
    }
  }, [authUser, reminderEnabled, activeTab, dueScheduledCount, nowTick, t]);

  const handleChangeDailyNewLimit = useCallback((limit: number) => {
    setDailyNewLimit(limit);
    saveDailyNewLimit(limit);
  }, []);

  const handleToggleReminder = useCallback(async () => {
    if (reminderEnabled) {
      setReminderEnabled(false);
      persistReminderEnabled(false);
      showToast(t('toastReminderOff'));
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'denied') {
        showToast(t('toastReminderDenied'));
        return;
      }
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission().catch(() => 'denied' as NotificationPermission);
      if (perm !== 'granted') {
        showToast(t('toastReminderNotGranted'));
        return;
      }
    }
    setReminderEnabled(true);
    persistReminderEnabled(true);
    showToast(t('toastReminderOn'));
  }, [reminderEnabled, showToast, t]);

  const handleSnoozeInvitation = useCallback(() => {
    snoozeReminder(4);
    setReminderSnoozedUntil(Date.now() + 4 * 60 * 60 * 1000);
  }, []);

  const showGentleStudyInvite =
    !loading &&
    activeTab !== 'review' &&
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

  const handleViewInGraph = useCallback((id: string) => {
    setDetailEntryId(null);
    setGraphFocusEntryId(id);
    setActiveTab('graph');
  }, []);

  const handleUpdateCustomSources = useCallback(
    async (customList: PressSource[]) => {
      if (!authUser) return;
      await saveCloudPressSources(authUser.id, customList);
      setPressSources([...DEFAULT_PRESS_SOURCES, ...customList]);
      showToast(t('toastSourcesSaved'));
    },
    [authUser, showToast, t]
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
        saveOfflineSnapshot(authUser.id, merged, customSourcesRef.current);
        showToast(t('toastImported', { count: saved.length }));
      } catch (err) {
        showToast(err instanceof Error ? err.message : t('toastImportFailed'));
      }
    },
    [authUser, entries, showToast, t]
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
      showToast(t('toastMigrated', { count: saved.length }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('toastMigrateFailed'));
    }
  }, [authUser, entries, showToast, t]);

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
    showToast(t('toastSignedOut'));
  }, [showToast, t]);

  const handleUpdateRecoveredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError('');
    if (newPassword.length < 6) {
      setPasswordError(t('authErrPasswordMin'));
      return;
    }
    if (newPassword !== newPasswordConfirm) {
      setPasswordError(t('authErrPasswordMismatch'));
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) {
      setPasswordError(t('authErrGeneric'));
      return;
    }
    setPasswordBusy(true);
    try {
      const { error } = await sb.auth.updateUser({ password: newPassword });
      if (error) {
        setPasswordError(error.message || t('authErrGeneric'));
        return;
      }
      setNewPassword('');
      setNewPasswordConfirm('');
      setPasswordRecoveryOpen(false);
      if (window.location.hash.includes('access_token') || window.location.hash.includes('type=recovery')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      showToast(t('authPasswordUpdatedToast'));
    } finally {
      setPasswordBusy(false);
    }
  };

  if (authChecking) {
    return (
      <>
        {showIntro && <IntroSplash onDone={handleIntroDone} />}
        <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center">
          <div className="text-center space-y-4 flex flex-col items-center">
            <KuficLogo variant="static" size={64} />
            <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
              {t('checkingSession')}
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
    <div
      className={
        activeTab === 'graph'
          ? 'h-[100dvh] overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col selection:bg-[var(--accent)] selection:text-white'
          : 'min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col selection:bg-[var(--accent)] selection:text-white'
      }
    >
      {showIntro && <IntroSplash onDone={handleIntroDone} />}
      {/* TOP BAR (ZURICH GALLERY SWISS MASTHEAD) */}
      <header className="sticky top-0 z-30 pt-safe bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)]">
        <div className="h-[3px] w-full flex">
          <div className="w-[84%] bg-[var(--accent)]" />
          <div className="w-[16%] bg-[var(--signal-red)]" />
        </div>

        <div className="px-safe">
          <div className="max-w-6xl mx-auto px-3 sm:px-5 lg:px-6 h-14 sm:h-16 [@media(max-height:500px)]:h-12 flex items-center justify-between gap-2 lg:gap-4">
            <div className="flex items-center gap-3 lg:gap-6 shrink-0 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('daily');
                  setMobileMenuOpen(false);
                }}
                className="flex items-center gap-2 sm:gap-2.5 text-start group min-h-[40px]"
                aria-label={t('navHomeAria')}
              >
                <KuficLogo
                  variant="interactive"
                  size={32}
                  className="shrink-0 w-8 h-8 sm:w-[34px] sm:h-[34px] [@media(max-height:500px)]:w-7 [@media(max-height:500px)]:h-7"
                  label={t('brandLogoLabel')}
                />
                <span
                  className={
                    lang === 'ar'
                      ? 'font-arabic text-xl sm:text-2xl [@media(max-height:500px)]:text-xl font-bold text-[var(--text-primary)] leading-none'
                      : 'font-display font-bold tracking-[-0.03em] text-[17px] sm:text-[18px] lg:text-[19px] text-[var(--text-primary)]'
                  }
                >
                  {t('brandWordmark')}
                </span>
              </button>

              <nav className="hidden md:flex items-center h-14 sm:h-16 [@media(max-height:500px)]:h-12 gap-0.5 lg:gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('daily');
                    setMobileMenuOpen(false);
                  }}
                  className={`h-full px-2.5 lg:px-3.5 text-xs lg:text-[13px] font-medium border-b-2 transition-colors flex items-center gap-1.5 lg:gap-2 whitespace-nowrap ${
                    activeTab === 'daily'
                      ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                      : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Calendar
                    className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'daily' ? 'text-[var(--accent-text)]' : ''}`}
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  {t('navDaily')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('tags');
                    setMobileMenuOpen(false);
                  }}
                  className={`h-full px-2.5 lg:px-3.5 text-xs lg:text-[13px] font-medium border-b-2 transition-colors flex items-center gap-1.5 lg:gap-2 whitespace-nowrap ${
                    activeTab === 'tags'
                      ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                      : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Tag
                    className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'tags' ? 'text-[var(--accent-text)]' : ''}`}
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  {t('navTags')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('graph');
                    setMobileMenuOpen(false);
                  }}
                  className={`h-full px-2.5 lg:px-3.5 text-xs lg:text-[13px] font-medium border-b-2 transition-colors flex items-center gap-1.5 lg:gap-2 whitespace-nowrap ${
                    activeTab === 'graph'
                      ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                      : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Share2
                    className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'graph' ? 'text-[var(--accent-text)]' : ''}`}
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  {t('navGraph')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('review');
                    setMobileMenuOpen(false);
                  }}
                  className={`h-full px-2.5 lg:px-3.5 text-xs lg:text-[13px] font-medium border-b-2 transition-colors flex items-center gap-1.5 lg:gap-2 whitespace-nowrap ${
                    activeTab === 'review'
                      ? 'border-b-[var(--accent)] text-[var(--text-primary)] font-semibold'
                      : 'border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Layers
                    className={`w-3.5 h-3.5 shrink-0 ${activeTab === 'review' ? 'text-[var(--accent-text)]' : ''}`}
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  {t('navReview')}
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

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 justify-end min-w-0">
              {/* Inline Search: desktop (lg+) */}
              {activeTab !== 'review' && (
                <div className="hidden lg:block relative w-[180px] xl:w-[225px]">
                  <Search
                    className="w-3.5 h-3.5 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('searchPlaceholder')}
                    className="w-full ps-9 pe-8 h-9 text-[13px] bg-[var(--bg-app)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label={t('clearSearch')}
                      className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}

              {/* Mobile & Tablet (< lg): Clean Search Toggle Button */}
              {activeTab !== 'review' && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !compactSearchOpen;
                    setCompactSearchOpen(next);
                    if (next) {
                      setMobileMenuOpen(false);
                      requestAnimationFrame(() => compactSearchInputRef.current?.focus());
                    }
                  }}
                  aria-expanded={compactSearchOpen || Boolean(searchQuery)}
                  aria-label={t('searchPlaceholder')}
                  title={t('searchPlaceholder')}
                  className={`flex lg:hidden h-9 w-9 items-center justify-center border transition-colors shrink-0 ${
                    compactSearchOpen || searchQuery
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Search className="w-4 h-4" strokeWidth={1.85} aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setEditingEntry('new');
                }}
                className="bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white px-2.5 xl:px-3.5 h-9 min-w-[36px] text-[13px] font-medium flex items-center justify-center gap-1.5 shrink-0 transition-colors"
                aria-label={t('newEntryAria')}
                title={t('newEntry')}
              >
                <Plus className="w-4 h-4" strokeWidth={2.25} aria-hidden="true" />
                <span className="hidden xl:inline">{t('newEntry')}</span>
              </button>

              <LanguageSwitcher compact />

              {/* Mobile & Tablet (< lg): Collapsible Utility Drawer Trigger */}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen((v) => {
                    const next = !v;
                    if (next && !searchQuery) setCompactSearchOpen(false);
                    return next;
                  });
                }}
                aria-expanded={mobileMenuOpen}
                aria-label={t('navMenuAria')}
                title={t('navMenuAria')}
                className={`relative flex lg:hidden h-9 w-9 items-center justify-center border transition-colors shrink-0 ${
                  mobileMenuOpen
                    ? 'border-[var(--border-strong)] bg-[var(--bg-ink)] text-[var(--text-on-ink)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {mobileMenuOpen ? (
                  <X className="w-4 h-4" strokeWidth={1.9} aria-hidden="true" />
                ) : (
                  <Menu className="w-4 h-4" strokeWidth={1.85} aria-hidden="true" />
                )}
                {!mobileMenuOpen && (!isOnline || pendingSyncCount > 0) && (
                  <span
                    className="absolute -top-1 -end-1 min-w-[14px] h-3.5 px-1 bg-[var(--signal-red)] text-white font-mono-swiss text-[9px] font-bold flex items-center justify-center leading-none"
                    aria-hidden="true"
                  >
                    {pendingSyncCount > 0 ? (pendingSyncCount > 9 ? '9+' : pendingSyncCount) : '!'}
                  </span>
                )}
              </button>

              {/* Desktop (lg+): Direct Install, Language Switcher & 4-Button Utility Strip */}
              {installPrompt && (
                <button
                  type="button"
                  onClick={handleInstallPWA}
                  className="hidden lg:flex h-9 px-2.5 border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-white text-xs font-medium items-center justify-center gap-1.5 shrink-0 transition-colors"
                  title={t('installAppTitle')}
                >
                  <Download className="w-3.5 h-3.5" strokeWidth={2} aria-hidden="true" />
                  <span className="hidden xl:inline">{t('installApp')}</span>
                </button>
              )}

              <div className="hidden lg:flex items-center border border-[var(--border-subtle)] divide-x divide-[var(--border-subtle)] rtl:divide-x-reverse bg-[var(--bg-app)] shrink-0">
                <button
                  type="button"
                  onClick={() => handleSyncNow()}
                  disabled={syncing}
                  className="relative h-9 w-9 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-text)] disabled:opacity-60 flex items-center justify-center transition-colors"
                  title={
                    !isOnline
                      ? t('offlineModeBadge')
                      : lastSyncedAt
                      ? `${t('syncTitle')} (${t('syncLastAt', {
                          time: new Date(lastSyncedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          }),
                        })})`
                      : t('syncTitle')
                  }
                  aria-label={syncing ? t('syncing') : t('syncNow')}
                >
                  {!isOnline ? (
                    <WifiOff className="w-4 h-4 text-[var(--signal-red)]" strokeWidth={1.85} aria-hidden="true" />
                  ) : (
                    <RefreshCw
                      className={`w-4 h-4 ${syncing ? 'animate-spin text-[var(--accent-text)]' : ''}`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  {pendingSyncCount > 0 && (
                    <span className="absolute -top-1 -end-1 min-w-[16px] h-4 px-1 bg-[var(--signal-red)] text-white font-mono-swiss text-[9px] font-bold flex items-center justify-center leading-none">
                      {pendingSyncCount > 9 ? '9+' : pendingSyncCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="h-9 w-9 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center transition-colors"
                  title={darkMode ? t('themeLight') : t('themeDark')}
                  aria-label={darkMode ? t('switchToLight') : t('switchToDark')}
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
                  title={t('settingsTitle')}
                  aria-label={t('settingsAria')}
                >
                  <Settings className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="h-9 w-9 hover:bg-[var(--signal-red-soft)] text-[var(--text-secondary)] hover:text-[var(--signal-red)] flex items-center justify-center transition-colors"
                  title={`${t('signOut')} (${authUser.email || ''})`}
                  aria-label={t('signOutAria')}
                >
                  <LogOut className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Toggleable Mobile & Tablet Search Row (< lg) */}
        {activeTab !== 'review' && (compactSearchOpen || Boolean(searchQuery)) && (
          <div className="lg:hidden border-t border-[var(--border-subtle)] px-safe bg-[var(--bg-elevated)]">
            <div className="max-w-6xl mx-auto px-3 sm:px-5 py-2 [@media(max-height:500px)]:py-1.5">
              <div className="relative">
                <Search
                  className="w-4 h-4 text-[var(--text-muted)] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
                <input
                  ref={compactSearchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('searchPlaceholder')}
                  className="w-full ps-9 pe-9 h-10 [@media(max-height:500px)]:h-9 text-base bg-[var(--bg-app)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:bg-[var(--bg-elevated)] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCompactSearchOpen(false);
                  }}
                  aria-label={t('clearSearch')}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 h-8 w-8 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Collapsible Mobile & Tablet Utility Tray (< lg) */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[var(--border-strong)] px-safe bg-[var(--bg-elevated)] shadow-lg">
            <div className="max-w-6xl mx-auto px-3 sm:px-5 py-3 space-y-2.5">
              <div className="grid grid-cols-2 sm:grid-cols-4 border border-[var(--border-subtle)] bg-[var(--bg-app)]">
                <button
                  type="button"
                  onClick={() => {
                    handleSyncNow();
                  }}
                  disabled={syncing}
                  className="relative px-3 py-2.5 min-h-[46px] border-e border-b sm:border-b-0 border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-60 flex items-center gap-2 transition-colors text-start"
                >
                  {!isOnline ? (
                    <WifiOff className="w-4 h-4 text-[var(--signal-red)] shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  ) : (
                    <RefreshCw
                      className={`w-4 h-4 shrink-0 ${syncing ? 'animate-spin text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'}`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate">
                    {!isOnline ? t('offlineModeBadge') : syncing ? t('syncing') : t('syncNow')}
                  </span>
                  {pendingSyncCount > 0 && (
                    <span className="ms-auto min-w-[18px] h-[18px] px-1 bg-[var(--signal-red)] text-white font-mono-swiss text-[10px] font-bold flex items-center justify-center leading-none shrink-0">
                      {pendingSyncCount > 9 ? '9+' : pendingSyncCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="px-3 py-2.5 min-h-[46px] border-b sm:border-b-0 sm:border-e border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] flex items-center gap-2 transition-colors text-start"
                >
                  {darkMode ? (
                    <Sun className="w-4 h-4 text-[var(--text-secondary)] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Moon className="w-4 h-4 text-[var(--text-secondary)] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <span className="truncate">{darkMode ? t('themeLight') : t('themeDark')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowSettings(true);
                  }}
                  className="px-3 py-2.5 min-h-[46px] border-e border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] flex items-center gap-2 transition-colors text-start"
                >
                  <Settings className="w-4 h-4 text-[var(--text-secondary)] shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">{t('settingsShort')}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleSignOut();
                  }}
                  className="px-3 py-2.5 min-h-[46px] hover:bg-[var(--signal-red-soft)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--signal-red)] flex items-center gap-2 transition-colors text-start"
                >
                  <LogOut className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">{t('signOut')}</span>
                </button>
              </div>

              {(authUser.email || installPrompt) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  {authUser.email && (
                    <span
                      dir="ltr"
                      className="font-mono-swiss text-[11px] text-[var(--text-muted)] truncate max-w-[220px] sm:max-w-[320px]"
                    >
                      {authUser.email}
                    </span>
                  )}
                  {installPrompt && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        handleInstallPWA();
                      }}
                      className="h-7 px-2 border border-[var(--accent)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-white text-[11px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <Download className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                      {t('installApp')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Backdrop to dismiss collapsible mobile header menu on outside tap */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden fixed inset-0 z-20 bg-black/25"
          aria-hidden="true"
        />
      )}

      {/* MAIN CONTENT AREA */}
      <main
        className={
          activeTab === 'graph'
            ? 'flex-1 w-full min-h-0 flex flex-col overflow-hidden pb-[calc(58px+var(--safe-bottom))] [@media(max-height:500px)]:pb-[calc(44px+var(--safe-bottom))] md:pb-0'
            : 'flex-1 w-full px-safe pb-[calc(84px+var(--safe-bottom))] [@media(max-height:500px)]:pb-[calc(62px+var(--safe-bottom))] md:pb-16 pt-5 sm:pt-8 [@media(max-height:500px)]:pt-4'
        }
      >
        <div className={activeTab === 'graph' ? 'flex-1 w-full min-h-0 flex flex-col' : 'max-w-6xl w-full mx-auto px-3.5 sm:px-6'}>
        {(!isOnline || pendingSyncCount > 0) && activeTab !== 'graph' && (
          <div className="mb-5 px-4 py-2.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] border-s-2 border-s-[var(--signal-red)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <WifiOff className="w-3.5 h-3.5 text-[var(--signal-red)] shrink-0" aria-hidden="true" />
              <span>{t('offlineBannerText')}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pendingSyncCount > 0 && (
                <span className="font-mono-swiss text-[11px] font-semibold text-[var(--signal-red)]">
                  {t('offlinePendingBadge', { count: pendingSyncCount })}
                </span>
              )}
              {isOnline && pendingSyncCount > 0 && (
                <button
                  type="button"
                  onClick={() => handleSyncNow()}
                  disabled={syncing}
                  className="px-2.5 h-7 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[11px] font-medium transition-colors"
                >
                  {syncing ? t('syncing') : t('syncNow')}
                </button>
              )}
            </div>
          </div>
        )}

        {showGentleStudyInvite && (
          <div
            role="region"
            aria-label={t('studyInviteRegion')}
            className={`mb-7 px-4 py-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] border-s-2 ${
              dueScheduledCount > 0 ? 'border-s-[var(--signal-red)]' : 'border-s-[var(--accent)]'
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
                    {t('studyInviteDuePrefix')}{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {t('studyInviteDueCount', { count: dueScheduledCount })}
                    </strong>{' '}
                    {t('studyInviteDueSuffix')}
                  </>
                ) : (
                  <>
                    {t('studyInviteNewPrefix')}{' '}
                    <strong className="text-[var(--text-primary)] font-semibold">
                      {t('studyInviteNewCount', { count: dueStats.newCount })}
                    </strong>{' '}
                    {t('studyInviteNewSuffix')}
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
              <button
                type="button"
                onClick={() => setActiveTab('review')}
                className="px-3 h-8 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-medium transition-colors"
              >
                {t('goToReview')}
              </button>
              <button
                type="button"
                onClick={handleSnoozeInvitation}
                className="px-2.5 h-8 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                title={t('snooze4hTitle')}
              >
                {t('later')}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-24 text-center font-mono-swiss text-xs uppercase tracking-widest text-[var(--text-secondary)]">
            {t('loadingDatabase')}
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
        ) : activeTab === 'graph' ? (
          <WordGraphView
            allEntries={entries}
            entries={filteredEntries}
            darkMode={darkMode}
            focusEntryId={graphFocusEntryId}
            onFocusEntry={setGraphFocusEntryId}
            onOpenDetailCard={setDetailEntryId}
            onCreateNew={() => setEditingEntry('new')}
          />
        ) : (
          <SpacedReviewView
            entries={entries}
            dueStats={dueStats}
            dailyNewLimit={dailyNewLimit}
            onChangeDailyNewLimit={handleChangeDailyNewLimit}
            reminderEnabled={reminderEnabled}
            onToggleReminder={handleToggleReminder}
            onUpdateEntry={handleUpdateEntrySilent}
            onOpenLightbox={setLightboxBlob}
            onOpenDetailCard={setDetailEntryId}
          />
        )}
        </div>
      </main>

      {/* MOBILE BOTTOM NAVIGATION */}
      <nav
        aria-label={t('bottomNavAria')}
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--bg-elevated)] border-t border-[var(--border-subtle)] grid grid-cols-4 pb-safe px-safe"
      >
        <button
          type="button"
          onClick={() => setActiveTab('daily')}
          aria-current={activeTab === 'daily' ? 'page' : undefined}
          className={`flex flex-col [@media(max-height:500px)]:flex-row items-center justify-center gap-1 [@media(max-height:500px)]:gap-1.5 min-h-[56px] [@media(max-height:500px)]:min-h-[42px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'daily'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <Calendar className="w-4 h-4 shrink-0" strokeWidth={activeTab === 'daily' ? 2.1 : 1.75} aria-hidden="true" />
          <span className="truncate">{t('navDailyShort')}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tags')}
          aria-current={activeTab === 'tags' ? 'page' : undefined}
          className={`flex flex-col [@media(max-height:500px)]:flex-row items-center justify-center gap-1 [@media(max-height:500px)]:gap-1.5 min-h-[56px] [@media(max-height:500px)]:min-h-[42px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'tags'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <Tag className="w-4 h-4 shrink-0" strokeWidth={activeTab === 'tags' ? 2.1 : 1.75} aria-hidden="true" />
          <span className="truncate">{t('navTags')}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('graph')}
          aria-current={activeTab === 'graph' ? 'page' : undefined}
          className={`flex flex-col [@media(max-height:500px)]:flex-row items-center justify-center gap-1 [@media(max-height:500px)]:gap-1.5 min-h-[56px] [@media(max-height:500px)]:min-h-[42px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'graph'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <Share2 className="w-4 h-4 shrink-0" strokeWidth={activeTab === 'graph' ? 2.1 : 1.75} aria-hidden="true" />
          <span className="truncate">{t('navGraph')}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('review')}
          aria-current={activeTab === 'review' ? 'page' : undefined}
          className={`flex flex-col [@media(max-height:500px)]:flex-row items-center justify-center gap-1 [@media(max-height:500px)]:gap-1.5 min-h-[56px] [@media(max-height:500px)]:min-h-[42px] text-[11px] font-medium border-t-2 transition-colors ${
            activeTab === 'review'
              ? 'border-t-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'border-t-transparent text-[var(--text-secondary)] active:bg-[var(--bg-surface)]'
          }`}
        >
          <div className="flex items-center gap-1">
            <Layers className="w-4 h-4 shrink-0" strokeWidth={activeTab === 'review' ? 2.1 : 1.75} aria-hidden="true" />
            {dueStats.totalDue > 0 && (
              <span className="font-mono-swiss text-[10px] leading-none px-1.5 py-0.5 bg-[var(--signal-red)] text-white font-semibold">
                {dueStats.totalDue}
              </span>
            )}
          </div>
          <span className="truncate">{t('navReview')}</span>
        </button>
      </nav>

      {/* MODALS (statically bundled for instant open & 100% offline / deploy-safe reliability) */}
      {activeDetailEntry && (
        <DetailIndexCardModal
          entry={activeDetailEntry}
          pressSources={pressSources}
          findEntryByArabic={findEntryByArabic}
          onJumpToEntry={setDetailEntryId}
          onViewInGraph={() => handleViewInGraph(activeDetailEntry.id)}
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
          syncing={syncing}
          lastSyncedAt={lastSyncedAt}
          onSyncNow={() => handleSyncNow()}
          onChangeDailyNewLimit={handleChangeDailyNewLimit}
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

      {/* LIGHTBOX OVERLAY */}
      {lightboxBlob && (
        <div
          onClick={() => setLightboxBlob(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setLightboxBlob(null)}
            className="absolute top-4 end-4 bg-[var(--bg-elevated)] text-[var(--text-primary)] p-2 border border-[var(--border-strong)]"
            aria-label={t('closeImage')}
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

      {/* PASSWORD RECOVERY MODAL (opens automatically when arriving from reset email link) */}
      {passwordRecoveryOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateRecoveredPassword}
            className="bg-[var(--bg-elevated)] border-t-2 border-t-[var(--accent)] border-x border-b border-[var(--border-strong)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--accent-text)] font-semibold flex items-center gap-2">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                {t('authNewPasswordTitle')}
              </div>
              <button
                type="button"
                onClick={() => setPasswordRecoveryOpen(false)}
                className="p-1 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)]"
                aria-label={t('detailCloseTitle')}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {t('authNewPasswordDesc')}
            </p>

            {passwordError && (
              <div className="p-3 border-s-[3px] border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)]">
                {passwordError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t('authNewPasswordLabel')}
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('authPasswordPlaceholder')}
                    className="w-full ps-3 pe-10 h-10 text-base sm:text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    className="absolute end-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    aria-label={showNewPassword ? t('authHidePassword') : t('authShowPassword')}
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t('authNewPasswordConfirmLabel')}
                </label>
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={newPasswordConfirm}
                  onChange={(e) => setNewPasswordConfirm(e.target.value)}
                  placeholder={t('authPasswordConfirmPlaceholder')}
                  className="w-full px-3 h-10 text-base sm:text-sm bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPasswordRecoveryOpen(false)}
                disabled={passwordBusy}
                className="px-4 h-10 text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              >
                {t('cancelShort')}
              </button>
              <button
                type="submit"
                disabled={passwordBusy}
                className="px-5 h-10 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white disabled:opacity-60 inline-flex items-center gap-2 transition-colors"
              >
                {passwordBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('authUpdatePasswordBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CONFIRM MODAL */}
      {confirmState && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-[var(--bg-elevated)] border-2 border-[var(--border-strong)] max-w-md w-full p-6">
            <div className="font-mono-swiss text-xs uppercase tracking-widest text-[var(--signal-red)] mb-2 font-semibold flex items-center gap-2">
              <span className="w-2 h-2 bg-[var(--signal-red)] inline-block" />
              {t('confirmRequired')}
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
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={confirmState.onConfirm}
                className="px-4 min-h-[44px] text-xs font-semibold uppercase tracking-wider bg-[var(--signal-red)] text-white hover:bg-[var(--signal-red-hover)] transition-colors"
              >
                {t('delete')}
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
          className="fixed bottom-[calc(68px+var(--safe-bottom))] md:bottom-6 inset-x-3 sm:inset-x-auto sm:end-6 z-[60] bg-[var(--bg-ink)] text-[var(--text-on-ink)] px-4 py-2.5 text-xs font-mono-swiss border border-[var(--border-strong)] flex items-center gap-2 shadow-lg"
        >
          <span className="w-2 h-2 bg-[var(--accent)] shrink-0" />
          <span className="min-w-0 break-words">{toast}</span>
        </div>
      )}
    </div>
  );
}
