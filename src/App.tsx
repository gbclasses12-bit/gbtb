import { CheckCircle2, Info, ShieldAlert, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { BatchDetail } from './components/BatchDetail';
import { BatchesHome, HistoryEntry } from './components/BatchesHome';
import { Header, ThemeMode } from './components/Header';
import { LiveStreamsModal } from './components/LiveStreamsModal';
import { OtpAuthModal } from './components/OtpAuthModal';
import { PdfViewerModal } from './components/PdfViewerModal';
import { SecurityGate } from './components/SecurityGate';
import { NavSection, SideDrawer } from './components/SideDrawer';
import { StudentAuthModal } from './components/StudentAuthModal';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { CURATED_BATCHES, mergeBatchesList } from './lib/batchHelpers';
import { apiJson, initPlayerShieldGlobals, setStudentToken } from './lib/e2ee';
import {
  getClearanceToken,
  installAntiCopyGuards,
  isShieldIntact,
  verifyLogoAssetSha256,
} from './lib/gbShield';
import {
  BatchItem,
  LiveStreamItem,
  ParsedContentItem,
  StudentProfile,
  TreeFolderNode,
  VideoPlaybackContext,
} from './types/study';

const ENROLLMENTS_KEY = 'gbstudy_enrollments';
const LEGACY_ENROLLMENTS_KEYS = ['spidystudy_enrollments', 'targetboard_enrollments'];
const THEME_MODE_KEY = 'USER_THEME';
const LEGACY_THEME_KEY = 'gbstudy_theme';
const HISTORY_KEY = 'gbstudy_history';

function loadInitialEnrollments(): string[] {
  try {
    const raw =
      localStorage.getItem(ENROLLMENTS_KEY) ||
      LEGACY_ENROLLMENTS_KEYS.map((k) => localStorage.getItem(k)).find(Boolean);
    return raw ? JSON.parse(raw).map(String) : [];
  } catch {
    return [];
  }
}

function loadInitialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_MODE_KEY);
    if (saved === 'LIGHT' || saved === 'DARK' || saved === 'SYSTEM') {
      return saved;
    }
    const legacy = localStorage.getItem(LEGACY_THEME_KEY);
    if (legacy === 'dark') return 'DARK';
    if (legacy === 'light') return 'LIGHT';
    return 'SYSTEM';
  } catch {
    return 'SYSTEM';
  }
}

function loadInitialHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function clearBrowserSessionPii() {
  try {
    localStorage.removeItem('tb_token');
    localStorage.removeItem('token');
    localStorage.removeItem('tb_user');
    localStorage.removeItem('tb_session_id');
    localStorage.removeItem('spidy_login_timestamp');
    sessionStorage.removeItem('gb_manual_logout');
  } catch {
    // ignore storage restrictions
  }
}

export default function App() {
  const [batches, setBatches] = useState<BatchItem[]>(CURATED_BATCHES);
  const [loadingBatches, setLoadingBatches] = useState(true);
  const [enrolledIds, setEnrolledIds] = useState<string[]>(loadInitialEnrollments);
  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [selectedBatch, setSelectedBatch] = useState<BatchItem | null>(null);
  const [folderStack, setFolderStack] = useState<TreeFolderNode[]>([]);

  const [liveStreams, setLiveStreams] = useState<LiveStreamItem[]>([]);
  const [activeVideo, setActiveVideo] = useState<VideoPlaybackContext | null>(null);
  const [activePdf, setActivePdf] = useState<ParsedContentItem | null>(null);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>(loadInitialHistory);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [liveModalOpen, setLiveModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [authVersion, setAuthVersion] = useState(0);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [studentProfile, setStudentProfile] = useState<StudentProfile | null>(null);
  const [studentAuthChecked, setStudentAuthChecked] = useState(false);
  const [loadingLive, setLoadingLive] = useState(false);
  const [securityTampered, setSecurityTampered] = useState<boolean>(() => !isShieldIntact());
  const [humanVerified, setHumanVerified] = useState<boolean>(() => !!getClearanceToken());

  const [themeMode, setThemeMode] = useState<ThemeMode>(loadInitialThemeMode);
  const [resolvedDark, setResolvedDark] = useState<boolean>(false);

  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'info' | 'error';
  } | null>(null);

  const showToast = useCallback(
    (message: string, type: 'success' | 'info' | 'error' = 'info') => {
      setToast({ message, type });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Sync Tailwind dark class on <html> supporting LIGHT / DARK / SYSTEM
  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const isDark =
        themeMode === 'DARK' ? true : themeMode === 'LIGHT' ? false : mq.matches;
      root.classList.toggle('dark', isDark);
      setResolvedDark(isDark);
      try {
        localStorage.setItem(THEME_MODE_KEY, themeMode);
        localStorage.setItem(LEGACY_THEME_KEY, isDark ? 'dark' : 'light');
      } catch {
        // ignore
      }
    };

    apply();
    if (themeMode === 'SYSTEM') {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [themeMode]);

  // Anti-copy, anti-inspect & continuous cryptographic brand/icon/domain integrity guard
  useEffect(() => {
    const cleanupCopyGuards = installAntiCopyGuards();
    let cancelled = false;

    const runIntegrityCheck = async () => {
      const domOk = isShieldIntact();
      const logoOk = await verifyLogoAssetSha256();
      if (!cancelled && (!domOk || !logoOk)) {
        setSecurityTampered(true);
      }
    };

    void runIntegrityCheck();

    const observer = new MutationObserver(() => {
      if (!isShieldIntact()) {
        setSecurityTampered(true);
      }
    });
    if (document.head) {
      observer.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
    }

    const timer = setInterval(() => {
      void runIntegrityCheck();
    }, 5000);

    const onRequireSecurityCheck = () => {
      setHumanVerified(false);
    };
    window.addEventListener('gb-require-security-check', onRequireSecurityCheck);

    return () => {
      cancelled = true;
      cleanupCopyGuards();
      observer.disconnect();
      clearInterval(timer);
      window.removeEventListener('gb-require-security-check', onRequireSecurityCheck);
    };
  }, []);

  // Capture any legacy local token cleanly to server shared session, then scrub PII from browser storage
  useEffect(() => {
    initPlayerShieldGlobals();
    if (!humanVerified) return;
    let cancelled = false;

    async function syncServerSession() {
      const existingToken = localStorage.getItem('tb_token') || localStorage.getItem('token') || '';
      const existingUserRaw = localStorage.getItem('tb_user');
      const hasValidLocalToken =
        existingToken.length > 20 && !existingToken.startsWith('tb_user_token_');

      if (hasValidLocalToken) {
        let parsedUser: any = null;
        try {
          parsedUser = existingUserRaw ? JSON.parse(existingUserRaw) : null;
        } catch {
          parsedUser = null;
        }
        try {
          await apiJson('/api/v1/tb/save-student-session', {
            method: 'POST',
            body: {
              token: existingToken,
              user: parsedUser,
              mobile: parsedUser?.mobile || '',
              sessionId: localStorage.getItem('tb_session_id') || '',
            },
          });
        } catch {
          // ignore upload retry
        }
      }

      clearBrowserSessionPii();

      try {
        const stuRes = await apiJson<{
          loggedIn?: boolean;
          student?: StudentProfile | null;
          studentToken?: string;
        }>('/api/v1/student-auth/session', { cache: 'no-store' });
        if (!cancelled && stuRes.ok) {
          if (stuRes.data?.loggedIn && stuRes.data?.student) {
            if (stuRes.data.studentToken) setStudentToken(stuRes.data.studentToken);
            setStudentProfile(stuRes.data.student);
          } else {
            setStudentToken('');
            setStudentProfile(null);
          }
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setStudentAuthChecked(true);
      }

      try {
        const res = await apiJson<{ hasSession?: boolean; authenticated?: boolean }>(
          '/api/v1/tb/shared-session',
          { cache: 'no-store' }
        );
        if (!cancelled && res.ok && (res.data?.hasSession || res.data?.authenticated)) {
          setIsAuthenticated(true);
          setAuthVersion((v) => v + 1);
        } else if (!cancelled && res.ok) {
          setIsAuthenticated(false);
        }
      } catch {
        // ignore
      }
    }

    syncServerSession();
    const onRequireStudentLogin = () => {
      setStudentToken('');
      setStudentProfile(null);
      setStudentAuthChecked(true);
    };
    window.addEventListener('gb-require-student-login', onRequireStudentLogin);
    return () => {
      cancelled = true;
      window.removeEventListener('gb-require-student-login', onRequireStudentLogin);
    };
  }, [humanVerified]);

  const fetchLiveStreams = useCallback(async (force = false) => {
    setLoadingLive(true);
    try {
      const liveRes = await apiJson<{ activeStreams?: any[] }>(
        `/api/v1/tb/active-live-streams${force ? '?force=1' : ''}`,
        { cache: 'no-store' }
      );
      if (liveRes.ok && Array.isArray(liveRes.data?.activeStreams)) {
        setLiveStreams(
          liveRes.data.activeStreams.map((s: any, idx: number) => {
            const cId = s.courseId?._id || s.courseId || s.course?._id || s.course;
            return {
              id: String(s._id || s.id || s.streamId || idx),
              title: s.title || s.name || 'Live Class',
              courseId: cId ? String(cId) : undefined,
              courseIds: Array.isArray(s.courseIds)
                ? s.courseIds.map(String)
                : cId
                  ? [String(cId)]
                  : [],
              courseTitle: s.courseTitle || s.courseId?.title || s.course?.title,
              assetId: s.tpAssetId || s.assetId,
              hlsUrl: s.hlsUrl,
              bannerUrl:
                s.bannerUrl ||
                s.banner ||
                s.thumbnail ||
                s.poster ||
                s.image ||
                s.courseId?.thumbnail ||
                s.courseId?.courseImage ||
                s.course?.thumbnail ||
                s.course?.courseImage ||
                s.teacher?.profileImage ||
                s.teacher?.image,
              teacher:
                s.teacher?.fullName ||
                s.teacher?.name ||
                s.teacherName ||
                (typeof s.teacher === 'string' ? s.teacher : '') ||
                s.description ||
                '',
              startTime: s.startTime || s.scheduledStart || s.scheduledAt,
              status: s.status || 'LIVE',
            };
          })
        );
      }
    } catch {
      // ignore
    } finally {
      setLoadingLive(false);
    }
  }, []);

  // Load real batches.json and poll real active live streams every 15s (only after student login)
  useEffect(() => {
    if (!humanVerified || !studentProfile) return;
    let cancelled = false;

    async function loadCatalog(force = false) {
      try {
        const res = await apiJson<{ new?: any[] }>(
          `/batches.json${force || authVersion > 0 ? '?force=1' : ''}`,
          { cache: 'no-store' }
        );
        if (!cancelled && res.ok && Array.isArray(res.data?.new) && res.data.new.length > 0) {
          const nextList = mergeBatchesList([], res.data.new);
          setBatches(nextList);
          setSelectedBatch((prev) => {
            if (!prev) return prev;
            const updated = nextList.find((b) => b.id.toLowerCase() === prev.id.toLowerCase());
            return updated ? { ...prev, ...updated } : prev;
          });
        }
      } catch {
        // Keep curated list
      } finally {
        if (!cancelled) setLoadingBatches(false);
      }
    }

    void loadCatalog(authVersion > 0);
    void fetchLiveStreams(authVersion > 0);

    const livePoll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchLiveStreams(false);
      }
    }, 10_000);

    const catalogPoll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadCatalog(false);
      }
    }, 90_000);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void fetchLiveStreams(false);
      }
    };
    const onFocusOrOnline = () => {
      void fetchLiveStreams(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    return () => {
      cancelled = true;
      clearInterval(livePoll);
      clearInterval(catalogPoll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    };
  }, [humanVerified, studentProfile, authVersion, fetchLiveStreams]);

  // Support deep link /?batch=<id>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const batchId = params.get('batch') || params.get('id');
    if (batchId && !selectedBatch) {
      const match = batches.find((b) => b.id.toLowerCase() === batchId.toLowerCase());
      if (match) {
        setSelectedBatch(match);
        setFolderStack([]);
      }
    }
  }, [batches, selectedBatch]);

  const recordHistory = useCallback((lecture: ParsedContentItem, batchTitle?: string) => {
    const entry: HistoryEntry = {
      id: lecture.id,
      title: lecture.title,
      batchTitle,
      thumbnailUrl: lecture.thumbnailUrl,
      watchedAt: Date.now(),
      lecture,
    };
    setHistoryEntries((prev) => {
      const next = [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 30);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleToggleEnroll = (batchId: string) => {
    setEnrolledIds((prev) => {
      const exists = prev.some((id) => id.toLowerCase() === batchId.toLowerCase());
      const next = exists
        ? prev.filter((id) => id.toLowerCase() !== batchId.toLowerCase())
        : [...prev, batchId];
      try {
        localStorage.setItem(ENROLLMENTS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      const batchTitle = batches.find((b) => b.id.toLowerCase() === batchId.toLowerCase())?.title;
      showToast(
        exists
          ? `Unenrolled${batchTitle ? ` from "${batchTitle}"` : ''}.`
          : `Successfully enrolled${batchTitle ? ` in "${batchTitle}"` : ''}!`,
        'success'
      );
      return next;
    });
  };

  const handleSelectBatch = (batch: BatchItem) => {
    setSelectedBatch(batch);
    setFolderStack([]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePushFolder = (folder: TreeFolderNode) => {
    setFolderStack((prev) => [...prev, folder]);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePopToIndex = (index: number) => {
    if (index < 0) {
      setFolderStack([]);
    } else {
      setFolderStack((prev) => prev.slice(0, index + 1));
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBack = () => {
    if (folderStack.length > 0) {
      setFolderStack((prev) => prev.slice(0, prev.length - 1));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (selectedBatch) {
      setSelectedBatch(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (activeSection !== 'home') {
      setActiveSection('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRequireAuth = useCallback(() => {
    setAuthModalOpen(true);
  }, []);

  const handleUpdateStudentName = useCallback(
    async (nextName: string) => {
      const res = await apiJson<{
        success?: boolean;
        student?: StudentProfile;
        studentToken?: string;
        message?: string;
      }>('/api/v1/student-auth/update-profile', {
        method: 'POST',
        body: { fullName: nextName },
      });
      if (res.ok && res.data?.success && res.data.student) {
        if (res.data.studentToken) setStudentToken(res.data.studentToken);
        setStudentProfile(res.data.student);
        showToast('प्रोफ़ाइल नाम अपडेट हो गया!', 'success');
      } else {
        showToast(res.data?.message || 'नाम अपडेट नहीं हो सका', 'error');
      }
    },
    [showToast]
  );

  const handleStudentLogout = useCallback(async () => {
    try {
      await apiJson('/api/v1/student-auth/logout', { method: 'POST', body: {} });
    } catch {
      // ignore
    }
    setStudentToken('');
    setStudentProfile(null);
    setSelectedBatch(null);
    setFolderStack([]);
    setActiveVideo(null);
    setActivePdf(null);
    showToast('लॉगआउट सफल। नया छात्र लॉगिन कर सकते हैं।', 'info');
  }, [showToast]);

  if (securityTampered) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6 select-none">
        <div className="max-w-md w-full rounded-2xl bg-slate-900 border border-red-500/40 p-7 text-center shadow-2xl space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-red-500/15 border border-red-500/30 mx-auto flex items-center justify-center">
            <ShieldAlert className="w-8 h-8 text-red-400" />
          </div>
          <h1 className="font-bold text-xl text-red-400">
            GB STUDY Brand Integrity Lock
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            यह वेबसाइट क्रिप्टोग्राफ़िक रूप से <strong>GB STUDY</strong> के मूल नाम, आधिकारिक आइकन (SHA-256) और अधिकृत सर्वर डोमेन से लॉक है। किसी दूसरे नाम, आइकन या दूसरे अकाउंट पर क्लोन करना स्थायी रूप से ब्लॉक है।
          </p>
        </div>
      </div>
    );
  }

  if (!humanVerified) {
    return <SecurityGate onVerified={() => setHumanVerified(true)} />;
  }

  if (!studentAuthChecked) {
    return (
      <div className="min-h-screen w-full bg-[#060913] text-slate-200 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3">
          <img
            src="/logo.png"
            alt="GB STUDY"
            className="w-12 h-12 rounded-full object-cover border border-white/15"
          />
          <p className="text-xs font-medium text-slate-400">Loading GB STUDY...</p>
        </div>
      </div>
    );
  }

  if (studentAuthChecked && !studentProfile) {
    return (
      <>
        <StudentAuthModal
          isOpen={true}
          onLoginSuccess={(student) => {
            setStudentProfile(student);
            setIsAuthenticated(true);
            setAuthModalOpen(false);
            setAuthVersion((v) => v + 1);
          }}
          onToast={showToast}
        />
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="nt-toast-in fixed top-4 right-4 z-[90] flex items-center gap-2.5 rounded-lg border border-border bg-background px-4 py-3 text-xs sm:text-sm font-medium text-foreground shadow-lg max-w-[90vw]"
          >
            {toast.type === 'success' && (
              <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
            )}
            {toast.type === 'error' && (
              <XCircle className="h-4 w-4 text-red-500 shrink-0" />
            )}
            {toast.type === 'info' && (
              <Info className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94] shrink-0" />
            )}
            <span className="truncate">{toast.message}</span>
          </div>
        )}
      </>
    );
  }

  const canGoBack = !!selectedBatch || activeSection !== 'home';

  return (
    <div className="flex min-h-screen w-full max-w-full overflow-x-hidden bg-background text-foreground">
      <SideDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeSection={activeSection}
        enrolledCount={enrolledIds.length}
        liveCount={liveStreams.length}
        student={studentProfile}
        onUpdateStudentName={handleUpdateStudentName}
        onStudentLogout={handleStudentLogout}
        onSelectSection={(sec) => {
          setSelectedBatch(null);
          setFolderStack([]);
          setActiveSection(sec);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenLiveStreams={() => {
          setLiveModalOpen(true);
          void fetchLiveStreams(true);
        }}
      />

      <div className="flex min-w-0 w-full max-w-full flex-1 flex-col xl:ml-64">
        <Header
          canGoBack={canGoBack}
          onBack={handleBack}
          onOpenDrawer={() => setDrawerOpen(true)}
          themeMode={themeMode}
          resolvedDark={resolvedDark}
          onChangeThemeMode={setThemeMode}
        />

        <main className="min-w-0 w-full max-w-full flex-1 overflow-x-hidden">
          {!selectedBatch ? (
            <BatchesHome
              batches={batches}
              loading={loadingBatches}
              enrolledIds={enrolledIds}
              activeSection={activeSection}
              liveStreams={liveStreams}
              historyEntries={historyEntries}
              onClearHistory={() => {
                setHistoryEntries([]);
                try {
                  localStorage.removeItem(HISTORY_KEY);
                } catch {
                  // ignore
                }
                showToast('Watch history cleared', 'info');
              }}
              onReplayHistory={(entry) =>
                setActiveVideo({
                  lecture: entry.lecture,
                  siblingLectures: [entry.lecture],
                  relatedPdfs: [],
                  courseId: entry.lecture.courseId,
                })
              }
              onToggleEnroll={handleToggleEnroll}
              onSelectBatch={handleSelectBatch}
              onOpenLiveStreams={() => {
                setLiveModalOpen(true);
                void fetchLiveStreams(true);
              }}
              onResetToAll={() => {
                setSelectedBatch(null);
                setFolderStack([]);
                setActiveSection('home');
              }}
            />
          ) : (
            <BatchDetail
              batch={selectedBatch}
              authVersion={authVersion}
              isAuthenticated={isAuthenticated}
              onRequireAuth={handleRequireAuth}
              folderStack={folderStack}
              onPushFolder={handlePushFolder}
              onPopToIndex={handlePopToIndex}
              liveStreams={liveStreams}
              onRefreshLive={() => void fetchLiveStreams(true)}
              onOpenVideo={(lecture, siblingLectures, relatedPdfs) => {
                recordHistory(lecture, selectedBatch.title);
                setActiveVideo({
                  lecture,
                  siblingLectures,
                  relatedPdfs,
                  courseId: selectedBatch.id,
                });
              }}
              onOpenPdf={(pdf) => setActivePdf(pdf)}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      <LiveStreamsModal
        isOpen={liveModalOpen}
        onClose={() => setLiveModalOpen(false)}
        streams={liveStreams}
        batches={batches}
        loading={loadingLive}
        onRefresh={() => void fetchLiveStreams(true)}
        onPlayStream={(item) => {
          recordHistory(item, 'Live / Scheduled Class');
          setActiveVideo({
            lecture: item,
            siblingLectures: [item],
            relatedPdfs: [],
            courseId: item.courseId,
          });
        }}
      />

      {activeVideo && (
        <VideoPlayerModal
          context={activeVideo}
          authVersion={authVersion}
          onClose={() => setActiveVideo(null)}
          onSelectLecture={(lecture) => {
            recordHistory(lecture, selectedBatch?.title);
            setActiveVideo((prev) => (prev ? { ...prev, lecture } : null));
          }}
          onOpenPdf={(pdf) => setActivePdf(pdf)}
          onRequireAuth={handleRequireAuth}
        />
      )}

      {activePdf && (
        <PdfViewerModal pdf={activePdf} onClose={() => setActivePdf(null)} />
      )}

      <OtpAuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLoginSuccess={(student) => {
          clearBrowserSessionPii();
          if (student) setStudentProfile(student);
          setIsAuthenticated(true);
          setAuthVersion((v) => v + 1);
        }}
        onToast={showToast}
      />

      {/* Top-right Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="nt-toast-in fixed top-4 right-4 z-[90] flex items-center gap-2.5 rounded-lg border border-border bg-background px-4 py-3 text-xs sm:text-sm font-medium text-foreground shadow-lg max-w-[90vw]"
        >
          {toast.type === 'success' && (
            <CheckCircle2 className="h-4 w-4 text-green-500 shrink-0" />
          )}
          {toast.type === 'error' && (
            <XCircle className="h-4 w-4 text-red-500 shrink-0" />
          )}
          {toast.type === 'info' && (
            <Info className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94] shrink-0" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
