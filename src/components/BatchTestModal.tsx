import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck2,
  HelpCircle,
  LayoutGrid,
  Loader2,
  RotateCcw,
  Send,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiJson } from '../lib/e2ee';
import {
  BatchTestItem,
  TestQuestionItem,
  TestResultSummary,
  TestSolutionItem,
} from '../types/study';

export interface SavedTestScore {
  score: number;
  totalQuestions: number;
  percentage: number;
  attemptAt: number;
}

interface BatchTestModalProps {
  test: BatchTestItem;
  batchTitle: string;
  onClose: () => void;
  onSavedScore?: (testId: string, saved: SavedTestScore) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type TestPhase = 'instructions' | 'quiz' | 'result' | 'solutions';
type PaletteStatus = 'not-visited' | 'not-answered' | 'answered' | 'marked' | 'answered-marked';
type SolutionFilter = 'all' | 'correct' | 'wrong' | 'skipped';

const TEST_SCORES_KEY = 'gbstudy_test_scores_v1';

export function loadSavedTestScores(): Record<string, SavedTestScore> {
  try {
    const raw = localStorage.getItem(TEST_SCORES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveTestScoreRecord(testId: string, entry: SavedTestScore) {
  try {
    const all = loadSavedTestScores();
    all[testId] = entry;
    localStorage.setItem(TEST_SCORES_KEY, JSON.stringify(all));
  } catch {
    // ignore storage errors
  }
}

function proxyImageUrlIfExternal(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.startsWith('/') || s.startsWith('data:image/')) return s;
  if (s.startsWith('http://') || s.startsWith('https://')) {
    return `/api/v1/tb-image?url=${encodeURIComponent(s)}`;
  }
  return '';
}

function renderSafeRichHtml(htmlOrText: string): React.ReactNode {
  const raw = String(htmlOrText || '').trim();
  if (!raw) return null;
  if (!/[<>]/.test(raw)) {
    return <span>{raw}</span>;
  }

  try {
    const doc = new DOMParser().parseFromString(raw, 'text/html');
    let keyCounter = 0;

    const convertNode = (node: ChildNode): React.ReactNode => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return null;
      }
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      const key = `n_${keyCounter++}`;

      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') {
        return null;
      }
      if (tag === 'br') {
        return <br key={key} />;
      }
      if (tag === 'img') {
        const src = proxyImageUrlIfExternal(el.getAttribute('src') || '');
        if (!src) return null;
        return (
          <img
            key={key}
            src={src}
            alt={el.getAttribute('alt') || 'Question figure'}
            referrerPolicy="no-referrer"
            className="my-2 max-h-64 rounded-lg border border-border object-contain bg-white"
          />
        );
      }

      const children = Array.from(el.childNodes).map(convertNode);

      if (tag === 'b' || tag === 'strong') return <strong key={key}>{children}</strong>;
      if (tag === 'i' || tag === 'em') return <em key={key}>{children}</em>;
      if (tag === 'u') return <u key={key}>{children}</u>;
      if (tag === 'sup') return <sup key={key}>{children}</sup>;
      if (tag === 'sub') return <sub key={key}>{children}</sub>;
      if (tag === 'p' || tag === 'div') {
        return (
          <span key={key} className="block mb-1 last:mb-0">
            {children}
          </span>
        );
      }
      if (tag === 'ul') {
        return (
          <ul key={key} className="list-disc pl-5 my-1 space-y-0.5">
            {children}
          </ul>
        );
      }
      if (tag === 'ol') {
        return (
          <ol key={key} className="list-decimal pl-5 my-1 space-y-0.5">
            {children}
          </ol>
        );
      }
      if (tag === 'li') {
        return <li key={key}>{children}</li>;
      }
      return <React.Fragment key={key}>{children}</React.Fragment>;
    };

    const nodes = Array.from(doc.body.childNodes).map(convertNode);
    return <>{nodes}</>;
  } catch {
    return <span>{raw.replace(/<[^>]+>/g, ' ').trim()}</span>;
  }
}

export function BatchTestModal({
  test,
  batchTitle,
  onClose,
  onSavedScore,
  onToast,
}: BatchTestModalProps) {
  const [phase, setPhase] = useState<TestPhase>('instructions');
  const [loadingStart, setLoadingStart] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false);

  const [questions, setQuestions] = useState<TestQuestionItem[]>([]);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [statuses, setStatuses] = useState<Record<string, PaletteStatus>>({});
  const [remainingSeconds, setRemainingSeconds] = useState((test.totalTime || 15) * 60);

  const [resultSummary, setResultSummary] = useState<TestResultSummary | null>(null);
  const [solutions, setSolutions] = useState<TestSolutionItem[]>([]);
  const [solutionFilter, setSolutionFilter] = useState<SolutionFilter>('all');

  const autoSubmitTriggeredRef = useRef(false);

  const startTest = useCallback(async () => {
    if (loadingStart) return;
    setLoadingStart(true);
    try {
      const res = await apiJson<{
        success?: boolean;
        attemptId?: string | null;
        questions?: TestQuestionItem[];
        message?: string;
        error?: string;
      }>(`/api/v1/tb/tests/${encodeURIComponent(test.id)}/start`, {
        method: 'POST',
        body: { testId: test.id },
        cache: 'no-store',
      });

      if (!res.ok || !res.data?.success || !Array.isArray(res.data.questions) || res.data.questions.length === 0) {
        onToast(res.data?.message || res.data?.error || 'इस टेस्ट के प्रश्न लोड नहीं हो सके।', 'error');
        setLoadingStart(false);
        return;
      }

      const loadedQs = res.data.questions;
      const initStatus: Record<string, PaletteStatus> = {};
      loadedQs.forEach((q, idx) => {
        initStatus[q.id] = idx === 0 ? 'not-answered' : 'not-visited';
      });

      setQuestions(loadedQs);
      setAttemptId(res.data.attemptId || null);
      setAnswers({});
      setStatuses(initStatus);
      setCurrentIndex(0);
      setRemainingSeconds(Math.max(1, test.totalTime || Math.ceil(loadedQs.length * 0.75)) * 60);
      setResultSummary(null);
      setSolutions([]);
      autoSubmitTriggeredRef.current = false;
      setPhase('quiz');
    } catch {
      onToast('टेस्ट शुरू करने में नेटवर्क समस्या आई।', 'error');
    } finally {
      setLoadingStart(false);
    }
  }, [loadingStart, onToast, test.id, test.totalTime]);

  const handleSubmitTest = useCallback(async () => {
    if (submitting || questions.length === 0) return;
    setConfirmOpen(false);
    setMobilePaletteOpen(false);
    setSubmitting(true);

    try {
      const payloadAnswers = questions
        .filter((q) => typeof answers[q.id] === 'number')
        .map((q) => ({ questionId: q.id, selectedOption: answers[q.id] }));

      const res = await apiJson<{
        success?: boolean;
        result?: TestResultSummary;
        solutions?: TestSolutionItem[];
        message?: string;
        error?: string;
      }>(`/api/v1/tb/tests/${encodeURIComponent(test.id)}/submit`, {
        method: 'POST',
        body: {
          attemptId: attemptId || '',
          answers: payloadAnswers,
        },
      });

      if (!res.ok || !res.data?.success || !res.data.result) {
        onToast(res.data?.message || res.data?.error || 'टेस्ट सबमिट नहीं हो सका। पुनः प्रयास करें।', 'error');
        setSubmitting(false);
        return;
      }

      const finalResult = res.data.result;
      setResultSummary(finalResult);
      setSolutions(Array.isArray(res.data.solutions) ? res.data.solutions : []);
      setSolutionFilter('all');
      setPhase('result');

      const savedRecord: SavedTestScore = {
        score: finalResult.score,
        totalQuestions: finalResult.totalQuestions || questions.length,
        percentage: Math.round(finalResult.percentage),
        attemptAt: Date.now(),
      };
      saveTestScoreRecord(test.id, savedRecord);
      onSavedScore?.(test.id, savedRecord);
      onToast('टेस्ट सफलतापूर्वक सबमिट हो गया!', 'success');
    } catch {
      onToast('सबमिट करने में नेटवर्क समस्या आई।', 'error');
    } finally {
      setSubmitting(false);
    }
  }, [answers, attemptId, onSavedScore, onToast, questions, submitting, test.id]);

  // Countdown timer during active quiz
  useEffect(() => {
    if (phase !== 'quiz') return;
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          if (!autoSubmitTriggeredRef.current) {
            autoSubmitTriggeredRef.current = true;
            setTimeout(() => {
              void handleSubmitTest();
            }, 50);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, handleSubmitTest]);

  // Keyboard navigation during quiz
  useEffect(() => {
    if (phase !== 'quiz' || confirmOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, confirmOpen, questions.length]);

  const currentQuestion = questions[currentIndex];

  const goToQuestion = (targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const targetQ = questions[targetIdx];
    setStatuses((prev) => {
      if (prev[targetQ.id] === 'not-visited') {
        return { ...prev, [targetQ.id]: 'not-answered' };
      }
      return prev;
    });
    setCurrentIndex(targetIdx);
    setMobilePaletteOpen(false);
  };

  const handleSelectOption = (optionIdx: number) => {
    if (!currentQuestion) return;
    const qid = currentQuestion.id;
    const currentlySelected = answers[qid];
    const isMarked =
      statuses[qid] === 'marked' || statuses[qid] === 'answered-marked';

    if (currentlySelected === optionIdx) {
      setAnswers((prev) => {
        const next = { ...prev };
        delete next[qid];
        return next;
      });
      setStatuses((prev) => ({
        ...prev,
        [qid]: isMarked ? 'marked' : 'not-answered',
      }));
    } else {
      setAnswers((prev) => ({ ...prev, [qid]: optionIdx }));
      setStatuses((prev) => ({
        ...prev,
        [qid]: isMarked ? 'answered-marked' : 'answered',
      }));
    }
  };

  const handleClearResponse = () => {
    if (!currentQuestion) return;
    const qid = currentQuestion.id;
    const isMarked =
      statuses[qid] === 'marked' || statuses[qid] === 'answered-marked';
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[qid];
      return next;
    });
    setStatuses((prev) => ({
      ...prev,
      [qid]: isMarked ? 'marked' : 'not-answered',
    }));
  };

  const handleToggleMarkForReview = () => {
    if (!currentQuestion) return;
    const qid = currentQuestion.id;
    const hasAns = typeof answers[qid] === 'number';
    setStatuses((prev) => {
      const cur = prev[qid];
      const currentlyMarked = cur === 'marked' || cur === 'answered-marked';
      if (currentlyMarked) {
        return { ...prev, [qid]: hasAns ? 'answered' : 'not-answered' };
      }
      return { ...prev, [qid]: hasAns ? 'answered-marked' : 'marked' };
    });
  };

  const counts = useMemo(() => {
    let answered = 0;
    let marked = 0;
    let notAnswered = 0;
    let notVisited = 0;
    for (const q of questions) {
      const st = statuses[q.id] || 'not-visited';
      if (st === 'answered' || st === 'answered-marked') answered++;
      if (st === 'marked' || st === 'answered-marked') marked++;
      if (st === 'not-answered') notAnswered++;
      if (st === 'not-visited') notVisited++;
    }
    return { answered, marked, notAnswered, notVisited };
  }, [questions, statuses]);

  const filteredSolutions = useMemo(() => {
    if (solutionFilter === 'all') return solutions;
    return solutions.filter((s) => s.status === solutionFilter);
  }, [solutions, solutionFilter]);

  const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const secs = String(remainingSeconds % 60).padStart(2, '0');
  const isTimerLow = remainingSeconds <= 120;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background text-foreground overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 border-b border-border bg-background px-3 sm:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close test"
            className="w-9 h-9 rounded-lg flex items-center justify-center border border-border hover:bg-muted transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-foreground truncate">{test.title}</h2>
            <p className="text-[11px] text-muted-foreground truncate">
              {test.subject} · {batchTitle}
            </p>
          </div>
        </div>

        {phase === 'quiz' && (
          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold font-mono-num ${
                isTimerLow
                  ? 'border-red-500/40 bg-red-500/10 text-red-500'
                  : 'border-border bg-muted text-foreground'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{mins}:{secs}</span>
            </div>

            <button
              type="button"
              onClick={() => setMobilePaletteOpen((v) => !v)}
              className="lg:hidden inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted cursor-pointer"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="font-mono-num">{counts.answered}/{questions.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00b862] hover:bg-[#00a357] px-3 sm:px-4 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>Submit</span>
            </button>
          </div>
        )}

        {phase === 'solutions' && (
          <button
            type="button"
            onClick={() => setPhase('result')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted cursor-pointer shrink-0"
          >
            <Trophy className="w-3.5 h-3.5 text-[#5a4bda] dark:text-[#29ff94]" />
            <span>Scorecard</span>
          </button>
        )}
      </header>

      {/* Main Content Body */}
      <div className="flex-1 overflow-y-auto">
        {/* PHASE 1: INSTRUCTIONS */}
        {phase === 'instructions' && (
          <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12">
            <div className="rounded-2xl border border-border bg-background p-5 sm:p-8 divshadow space-y-6">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-[#7567ee]/10 text-[#5a4bda] dark:bg-[#3dc280]/10 dark:text-[#29ff94] flex items-center justify-center shrink-0">
                  <FileCheck2 className="w-6 h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#5a4bda] dark:text-[#29ff94]">
                    {test.subject} Mock Test
                  </p>
                  <h1 className="mt-1 text-lg sm:text-xl font-bold text-foreground leading-snug">
                    {test.title}
                  </h1>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 border-y border-border py-4 text-center">
                <div>
                  <p className="text-lg sm:text-xl font-bold text-foreground font-mono-num">
                    {test.totalQuestions || 'MCQ'}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Questions</p>
                </div>
                <div>
                  <p className="text-lg sm:text-xl font-bold text-foreground font-mono-num">
                    {test.totalTime || 15} min
                  </p>
                  <p className="text-[11px] text-muted-foreground">Duration</p>
                </div>
                <div>
                  <p className="text-lg sm:text-xl font-bold text-foreground font-mono-num">
                    +1 / 0
                  </p>
                  <p className="text-[11px] text-muted-foreground">Marking</p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm text-muted-foreground leading-relaxed">
                <p className="font-semibold text-foreground">महत्वपूर्ण निर्देश (Instructions):</p>
                <ul className="space-y-1.5 list-disc pl-5">
                  <li>प्रत्येक प्रश्न के लिए 4 विकल्प दिए गए हैं। सही विकल्प पर क्लिक करके उत्तर चुनें।</li>
                  <li>किसी भी प्रश्न को बाद में देखने के लिए <strong>Mark for Review</strong> का उपयोग कर सकते हैं।</li>
                  <li>समय समाप्त होने पर टेस्ट अपने आप सबमिट हो जाएगा।</li>
                  <li>सबमिट करते ही आपको तुरंत रैंक, स्कोरकार्ड और सभी प्रश्नों का सही उत्तर (Solutions) मिलेगा।</li>
                </ul>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 px-5 rounded-xl border border-border text-sm font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={startTest}
                  disabled={loadingStart}
                  className="h-11 flex-1 rounded-xl bg-[#00b862] hover:bg-[#00a357] text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {loadingStart ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Loading Questions...</span>
                    </>
                  ) : (
                    <>
                      <span>Start Test Now</span>
                      <ChevronRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 2: ACTIVE CBT QUIZ */}
        {phase === 'quiz' && currentQuestion && (
          <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 sm:py-6 flex flex-col lg:flex-row gap-5">
            {/* Left: Question Area */}
            <div className="flex-1 min-w-0 space-y-4">
              <div className="rounded-2xl border border-border bg-background p-4 sm:p-6 divshadow space-y-5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-7 items-center rounded-md bg-[#7567ee]/12 px-2.5 text-xs font-bold text-[#5a4bda] dark:bg-[#3dc280]/15 dark:text-[#29ff94] font-mono-num">
                      Question {currentIndex + 1} / {questions.length}
                    </span>
                    <span className="text-xs text-muted-foreground font-mono-num">
                      +{currentQuestion.marks || 1} Marks
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleToggleMarkForReview}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      statuses[currentQuestion.id] === 'marked' ||
                      statuses[currentQuestion.id] === 'answered-marked'
                        ? 'border-[#5a4bda] bg-[#5a4bda]/10 text-[#5a4bda] dark:border-[#29ff94] dark:bg-[#29ff94]/10 dark:text-[#29ff94]'
                        : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" />
                    <span>
                      {statuses[currentQuestion.id] === 'marked' ||
                      statuses[currentQuestion.id] === 'answered-marked'
                        ? 'Marked'
                        : 'Mark Review'}
                    </span>
                  </button>
                </div>

                {/* Question Text & Optional Image */}
                <div className="text-sm sm:text-base font-medium text-foreground leading-relaxed select-text">
                  {renderSafeRichHtml(currentQuestion.questionHtml)}
                  {currentQuestion.questionImage && (
                    <img
                      src={proxyImageUrlIfExternal(currentQuestion.questionImage)}
                      alt="Question visual"
                      referrerPolicy="no-referrer"
                      className="mt-3 max-h-72 rounded-lg border border-border object-contain bg-white"
                    />
                  )}
                </div>

                {/* Options */}
                <div className="space-y-2.5 pt-1">
                  {currentQuestion.options.map((opt, idx) => {
                    const isSelected = answers[currentQuestion.id] === idx;
                    const label = String.fromCharCode(65 + idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSelectOption(idx)}
                        className={`w-full text-left flex items-start gap-3 rounded-xl border p-3.5 sm:p-4 transition-all cursor-pointer ${
                          isSelected
                            ? 'border-[#5a4bda] bg-[#7567ee]/10 dark:border-[#29ff94] dark:bg-[#29ff94]/10 ring-1 ring-[#5a4bda]/40 dark:ring-[#29ff94]/40'
                            : 'border-border bg-background hover:bg-muted/60'
                        }`}
                      >
                        <span
                          className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold font-mono-num transition-colors ${
                            isSelected
                              ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-slate-950'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {label}
                        </span>
                        <div className="flex-1 min-w-0 text-sm text-foreground leading-relaxed">
                          {renderSafeRichHtml(opt.text)}
                          {opt.image && (
                            <img
                              src={proxyImageUrlIfExternal(opt.image)}
                              alt={`Option ${label}`}
                              referrerPolicy="no-referrer"
                              className="mt-2 max-h-40 rounded border border-border object-contain bg-white"
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Bottom Action Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border pt-4">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentIndex === 0}
                      onClick={() => goToQuestion(currentIndex - 1)}
                      className="inline-flex h-10 items-center gap-1 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Previous</span>
                    </button>

                    <button
                      type="button"
                      disabled={typeof answers[currentQuestion.id] !== 'number'}
                      onClick={handleClearResponse}
                      className="inline-flex h-10 items-center rounded-lg border border-border px-3 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>

                  {currentIndex < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => goToQuestion(currentIndex + 1)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#5a4bda] hover:bg-[#493bc8] dark:bg-[#00b862] dark:hover:bg-[#00a357] px-4 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      <span>Save & Next</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmOpen(true)}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#00b862] hover:bg-[#00a357] px-4 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Finish & Submit</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Question Palette (Desktop always visible; Mobile modal toggle) */}
            <aside
              className={`${
                mobilePaletteOpen
                  ? 'fixed inset-0 z-50 bg-black/50 flex justify-end lg:static lg:bg-transparent'
                  : 'hidden lg:block'
              } lg:w-72 shrink-0`}
              onClick={() => setMobilePaletteOpen(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-80 max-w-[85vw] lg:w-full h-full lg:h-auto bg-background border-l lg:border border-border lg:rounded-2xl p-4 divshadow flex flex-col gap-4 overflow-y-auto"
              >
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <h3 className="text-sm font-bold text-foreground">Question Palette</h3>
                  <button
                    type="button"
                    onClick={() => setMobilePaletteOpen(false)}
                    className="lg:hidden p-1 rounded hover:bg-muted cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-medium text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-emerald-500 shrink-0" />
                    <span>Answered ({counts.answered})</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-rose-500 shrink-0" />
                    <span>Skipped ({counts.notAnswered})</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-[#5a4bda] shrink-0" />
                    <span>Marked ({counts.marked})</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-3 w-3 rounded bg-muted border border-border shrink-0" />
                    <span>Not Visited ({counts.notVisited})</span>
                  </div>
                </div>

                <div className="grid grid-cols-5 gap-2">
                  {questions.map((q, idx) => {
                    const st = statuses[q.id] || 'not-visited';
                    const isCurrent = idx === currentIndex;
                    let cls = 'bg-muted text-muted-foreground border-border';
                    if (st === 'answered') cls = 'bg-emerald-500 text-white border-emerald-600';
                    else if (st === 'answered-marked' || st === 'marked') {
                      cls = 'bg-[#5a4bda] text-white border-[#4a3bc4]';
                    } else if (st === 'not-answered') {
                      cls = 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30';
                    }
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => goToQuestion(idx)}
                        className={`h-9 rounded-lg border text-xs font-bold font-mono-num transition-transform cursor-pointer ${cls} ${
                          isCurrent ? 'ring-2 ring-foreground scale-105' : 'hover:opacity-90'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* PHASE 3: RESULT SCORECARD */}
        {phase === 'result' && resultSummary && (
          <div className="max-w-2xl mx-auto px-4 py-8">
            <div className="rounded-2xl border border-border bg-background p-6 sm:p-8 divshadow text-center space-y-6">
              <div className="mx-auto w-16 h-16 rounded-2xl bg-[#00b862]/15 text-[#00b862] flex items-center justify-center">
                <Trophy className="w-8 h-8" />
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Test Completed
                </p>
                <h2 className="mt-1 text-3xl sm:text-4xl font-extrabold text-foreground font-mono-num">
                  {resultSummary.score} / {resultSummary.totalMarks}
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {resultSummary.percentage >= 80
                    ? 'शानदार प्रदर्शन! आपकी तैयारी बहुत मजबूत है।'
                    : resultSummary.percentage >= 50
                      ? 'अच्छा प्रयास! गलत प्रश्नों का हल जरूर देखें।'
                      : 'अभ्यास जारी रखें — Solutions देखकर दोबारा टेस्ट दें!'}
                </p>
              </div>

              <div className="max-w-xs mx-auto space-y-1.5">
                <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-[#00b862] rounded-full transition-all duration-700"
                    style={{ width: `${Math.max(2, Math.min(100, resultSummary.percentage))}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground font-mono-num">
                  Percentage: {Math.round(resultSummary.percentage)}% · Accuracy: {Math.round(resultSummary.accuracy)}%
                  {resultSummary.timeTaken ? ` · ${resultSummary.timeTaken}` : ''}
                </p>
                {resultSummary.rank != null && (
                  <p className="text-xs font-semibold text-[#5a4bda] dark:text-[#29ff94] font-mono-num">
                    Rank #{resultSummary.rank}
                    {resultSummary.totalStudents ? ` out of ${resultSummary.totalStudents} students` : ''}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 pt-2">
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3">
                  <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 font-mono-num">
                    {resultSummary.correctCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Correct</p>
                </div>
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3">
                  <p className="text-xl font-bold text-rose-600 dark:text-rose-400 font-mono-num">
                    {resultSummary.wrongCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Wrong</p>
                </div>
                <div className="rounded-xl border border-border bg-muted/60 p-3">
                  <p className="text-xl font-bold text-foreground font-mono-num">
                    {resultSummary.skippedCount}
                  </p>
                  <p className="text-[11px] text-muted-foreground">Skipped</p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                {solutions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setPhase('solutions')}
                    className="h-11 flex-1 rounded-xl bg-[#5a4bda] hover:bg-[#493bc8] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <HelpCircle className="w-4 h-4" />
                    <span>View Solutions ({solutions.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void startTest()}
                  className="h-11 flex-1 rounded-xl bg-[#00b862] hover:bg-[#00a357] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Re-attempt Test</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-11 px-5 rounded-xl border border-border text-sm font-semibold hover:bg-muted transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PHASE 4: DETAILED SOLUTIONS REVIEW */}
        {phase === 'solutions' && (
          <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-bold text-foreground">
                Answer Key & Solutions
              </h2>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                {(
                  [
                    { key: 'all', label: `All (${solutions.length})` },
                    { key: 'correct', label: `Correct (${solutions.filter((s) => s.status === 'correct').length})` },
                    { key: 'wrong', label: `Wrong (${solutions.filter((s) => s.status === 'wrong').length})` },
                    { key: 'skipped', label: `Skipped (${solutions.filter((s) => s.status === 'skipped').length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setSolutionFilter(tab.key)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      solutionFilter === tab.key
                        ? 'bg-foreground text-background'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {filteredSolutions.map((sol, idx) => (
                <div
                  key={sol.questionId || idx}
                  className="rounded-2xl border border-border bg-background p-4 sm:p-5 divshadow space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex gap-2 text-sm sm:text-base font-medium text-foreground">
                      <span className="font-bold text-[#5a4bda] dark:text-[#29ff94] font-mono-num shrink-0">
                        Q{idx + 1}.
                      </span>
                      <div className="min-w-0">{renderSafeRichHtml(sol.questionHtml)}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${
                        sol.status === 'correct'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : sol.status === 'wrong'
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {sol.status}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {sol.options.map((opt, optIdx) => {
                      const isRight = opt.isCorrect || optIdx === sol.correctOption;
                      const isUserWrong = sol.selectedOption === optIdx && !isRight;
                      return (
                        <div
                          key={optIdx}
                          className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs sm:text-sm ${
                            isRight
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-foreground'
                              : isUserWrong
                                ? 'border-rose-500/40 bg-rose-500/10 text-foreground'
                                : 'border-border bg-background text-muted-foreground'
                          }`}
                        >
                          <span className="font-bold font-mono-num shrink-0">
                            {String.fromCharCode(65 + optIdx)}.
                          </span>
                          <div className="flex-1 min-w-0">
                            {renderSafeRichHtml(opt.text)}
                          </div>
                          {isRight && (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                          )}
                          {isUserWrong && (
                            <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {sol.explanation && sol.explanation.trim().length > 0 && (
                    <div className="rounded-xl bg-muted/60 border border-border p-3 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">Explanation: </span>
                      {renderSafeRichHtml(sol.explanation)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Submit Confirmation Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-background p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-foreground">Submit Test?</h3>
            <p className="text-xs sm:text-sm text-muted-foreground">
              क्या आप वाकई टेस्ट सबमिट करना चाहते हैं?
            </p>
            <div className="grid grid-cols-3 gap-2 text-center text-xs bg-muted/60 rounded-xl p-3 font-mono-num">
              <div>
                <p className="font-bold text-emerald-600 dark:text-emerald-400">{counts.answered}</p>
                <p className="text-[11px] text-muted-foreground">Answered</p>
              </div>
              <div>
                <p className="font-bold text-[#5a4bda] dark:text-[#29ff94]">{counts.marked}</p>
                <p className="text-[11px] text-muted-foreground">Marked</p>
              </div>
              <div>
                <p className="font-bold text-rose-500">{questions.length - counts.answered}</p>
                <p className="text-[11px] text-muted-foreground">Blank</p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="h-10 flex-1 rounded-xl border border-border text-xs font-semibold hover:bg-muted cursor-pointer"
              >
                Continue Test
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitTest()}
                className="h-10 flex-1 rounded-xl bg-[#00b862] hover:bg-[#00a357] text-white text-xs font-semibold cursor-pointer"
              >
                Yes, Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
