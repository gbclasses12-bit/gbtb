import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileText,
  KeyRound,
  Loader2,
  MapPin,
  Phone,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiJson, setStudentToken } from '../lib/e2ee';
import { StudentProfile } from '../types/study';

export const STUDENT_CLASSES = [
  { key: 'all', label: 'All Classes & Batches' },
  { key: 'class-10', label: 'Class 10th (Matric Board)' },
  { key: 'class-9', label: 'Class 9th Foundation' },
  { key: 'class-11', label: 'Class 11th Science / Arts' },
  { key: 'class-12', label: 'Class 12th (Inter Board)' },
  { key: 'other', label: 'Polytechnic · CUET · Spoken English' },
] as const;

interface StudentAuthModalProps {
  isOpen: boolean;
  onLoginSuccess: (student: StudentProfile) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export function StudentAuthModal({
  isOpen,
  onLoginSuccess,
  onToast,
}: StudentAuthModalProps) {
  const [step, setStep] = useState<'mobile' | 'otp' | 'register'>('mobile');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [fullName, setFullName] = useState('');
  const [city, setCity] = useState('Patna');
  const [medium, setMedium] = useState<'Hindi' | 'English'>('Hindi');
  const [tempToken, setTempToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [inlineStatus, setInlineStatus] = useState<{
    text: string;
    kind: 'success' | 'info' | 'error';
  } | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  if (!isOpen) return null;

  const cleanMobile = mobile.replace(/[^0-9]/g, '').slice(-10);

  const handleSendOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (cleanMobile.length !== 10 || /^(\d)\1{9}$/.test(cleanMobile)) {
      const msg = 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
      return;
    }

    setLoading(true);
    setInlineStatus(null);
    try {
      const res = await apiJson<{
        success?: boolean;
        alreadySent?: boolean;
        message?: string;
        error?: string;
      }>('/api/v1/tb-auth/send-otp', {
        method: 'POST',
        body: { mobile: cleanMobile },
      });

      if (!res.ok || res.data?.success === false) {
        throw new Error(res.data?.message || res.data?.error || 'OTP भेजने में त्रुटि हुई');
      }

      const msg = res.data?.message || 'OTP आपके मोबाइल पर SMS द्वारा भेज दिया गया है!';
      setStep('otp');
      setOtp('');
      setResendCooldown(60);
      setInlineStatus({
        text: msg,
        kind: res.data?.alreadySent ? 'info' : 'success',
      });
      onToast(msg, res.data?.alreadySent ? 'info' : 'success');
    } catch (err: any) {
      const msg = err?.message || 'OTP भेजने में त्रुटि हुई';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const finalizeOtpLogin = (data: {
    student?: StudentProfile;
    studentToken?: string;
  }) => {
    if (data.studentToken) {
      setStudentToken(data.studentToken);
    }
    const profile: StudentProfile = data.student || {
      id: `stu_${cleanMobile.slice(-4)}`,
      name: fullName.trim() || 'GB Student',
      classKey: 'all',
      mobileHint: `******${cleanMobile.slice(-4)}`,
    };
    onToast(
      `स्वागत है ${profile.name}! सभी बैच और क्लासेस फ्री में अनलॉक हो गई हैं।`,
      'success'
    );
    onLoginSuccess(profile);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otp.replace(/[^0-9]/g, '').trim();
    if (code.length !== 6) {
      const msg = 'कृपया 6 अंकों का सही OTP दर्ज करें';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
      return;
    }

    setLoading(true);
    setInlineStatus(null);
    try {
      const res = await apiJson<{
        success?: boolean;
        isNewUser?: boolean;
        tempToken?: string;
        student?: StudentProfile;
        studentToken?: string;
        message?: string;
        error?: string;
      }>('/api/v1/tb-auth/verify-otp', {
        method: 'POST',
        body: { mobile: cleanMobile, code },
      });

      if (!res.ok || res.data?.success === false) {
        throw new Error(
          res.data?.message || res.data?.error || 'गलत OTP कोड। कृपया सही OTP दर्ज करें।'
        );
      }

      if (res.data?.isNewUser && res.data?.tempToken) {
        setTempToken(res.data.tempToken);
        setStep('register');
        const msg = 'OTP सत्यापित! कृपया अपना नाम दर्ज करें।';
        setInlineStatus({ text: msg, kind: 'success' });
        onToast(msg, 'info');
        return;
      }

      finalizeOtpLogin(res.data || {});
    } catch (err: any) {
      const msg = err?.message || 'OTP सत्यापन असफल रहा';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      const msg = 'कृपया अपना पूरा नाम दर्ज करें (कम से कम 2 अक्षर)';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
      return;
    }

    setLoading(true);
    setInlineStatus(null);
    try {
      const res = await apiJson<{
        success?: boolean;
        student?: StudentProfile;
        studentToken?: string;
        message?: string;
        error?: string;
      }>('/api/v1/tb-auth/complete-registration', {
        method: 'POST',
        body: {
          mobile: cleanMobile,
          fullName: fullName.trim().slice(0, 30),
          stateBoardId: '6963925feefd2beed5d50f7b',
          mediumId: medium === 'Hindi' ? '696398c0eefd2beed5d51922' : '69639948eefd2beed5d51961',
          city: city.trim() || 'Patna',
          tempToken,
        },
      });

      if (!res.ok || res.data?.success === false) {
        throw new Error(res.data?.message || res.data?.error || 'पंजीकरण में त्रुटि हुई');
      }

      finalizeOtpLogin(res.data || {});
    } catch (err: any) {
      const msg = err?.message || 'पंजीकरण में त्रुटि हुई';
      setInlineStatus({ text: msg, kind: 'error' });
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center overflow-y-auto bg-[#060913] text-slate-100 p-4 sm:p-6 relative">
      {/* Subtle architectural grid & ambient glow backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 65% 55% at 15% 10%, rgba(90,75,218,0.28), transparent 60%), radial-gradient(ellipse 55% 50% at 88% 92%, rgba(245,158,11,0.16), transparent 58%), linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px)',
          backgroundSize: '100% 100%, 100% 100%, 40px 40px, 40px 40px',
        }}
      />

      <div className="relative z-10 w-full max-w-[820px] overflow-hidden rounded-3xl border border-white/10 bg-[#0d1220]/95 shadow-[0_30px_90px_-20px_rgba(0,0,0,0.85)] backdrop-blur-xl md:grid md:grid-cols-12">
        {/* Left Brand Showcase Column */}
        <div className="relative hidden md:col-span-5 md:flex md:flex-col md:justify-between border-r border-white/10 bg-gradient-to-br from-[#131932] via-[#0e1428] to-[#0a0e1b] p-8 overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-24 h-64 w-64 rounded-full opacity-40 blur-3xl"
            style={{ background: 'radial-gradient(circle, #5a4bda 0%, transparent 70%)' }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -right-16 h-56 w-56 rounded-full opacity-30 blur-3xl"
            style={{ background: 'radial-gradient(circle, #f59e0b 0%, transparent 70%)' }}
          />

          <div className="relative space-y-6">
            <div className="flex items-center gap-3.5">
              <div className="relative h-14 w-14 shrink-0">
                <div
                  className="absolute inset-0 animate-spin rounded-full"
                  style={{
                    background:
                      'conic-gradient(from 0deg, #f59e0b 0deg, #7567ee 140deg, #f59e0b 280deg, #7567ee 360deg)',
                    animationDuration: '6s',
                  }}
                />
                <div className="absolute inset-[2px] rounded-full bg-[#0e1428]" />
                <div className="absolute inset-[4px] overflow-hidden rounded-full bg-white">
                  <img
                    src="/logo.png"
                    alt="GB STUDY"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
              <div>
                <h1
                  data-gb-brand="true"
                  className="text-xl font-extrabold tracking-wide text-white"
                >
                  GB STUDY
                </h1>
                <p className="text-xs font-medium text-amber-300/90">
                  Free Student Study Portal
                </p>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <h2 className="text-2xl font-bold leading-snug tracking-tight text-white [text-wrap:balance]">
                Your Complete Board &amp; Batch Classroom
              </h2>
              <p className="text-xs leading-relaxed text-slate-300/80">
                अपना मोबाइल नंबर और SMS OTP डालकर लॉगिन करें और सभी Batches, Live Classes व PDF Notes बिल्कुल मुफ्त में पढ़ें।
              </p>
            </div>

            <div className="divide-y divide-white/10 border-y border-white/10 text-xs text-slate-200">
              <div className="flex items-center gap-3 py-3">
                <PlayCircle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>HD Recorded &amp; Live Classrooms</span>
              </div>
              <div className="flex items-center gap-3 py-3">
                <FileText className="h-4 w-4 shrink-0 text-indigo-400" />
                <span>Board PDF Notes, DPPs &amp; Chapter Folders</span>
              </div>
              <div className="flex items-center gap-3 py-3">
                <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>100% Free Batch Access for Every Student</span>
              </div>
            </div>
          </div>

          <div className="relative flex items-center gap-2 pt-6 text-[11px] text-slate-400">
            <ShieldCheck className="h-4 w-4 shrink-0 text-amber-400/90" />
            <span>Mobile + SMS OTP Verified · Zero Payment Wall</span>
          </div>
        </div>

        {/* Right OTP Login Form Column */}
        <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
          {/* Mobile Brand Header */}
          <div className="mb-6 flex items-center gap-3.5 md:hidden">
            <div className="relative h-12 w-12 shrink-0">
              <div
                className="absolute inset-0 animate-spin rounded-full"
                style={{
                  background:
                    'conic-gradient(from 0deg, #f59e0b 0deg, #7567ee 140deg, #f59e0b 280deg, #7567ee 360deg)',
                  animationDuration: '6s',
                }}
              />
              <div className="absolute inset-[2px] rounded-full bg-[#0d1220]" />
              <div className="absolute inset-[4px] overflow-hidden rounded-full bg-white">
                <img
                  src="/logo.png"
                  alt="GB STUDY"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
            <div>
              <h1
                data-gb-brand="true"
                className="text-lg font-extrabold tracking-wide text-white"
              >
                GB STUDY
              </h1>
              <p className="text-xs text-slate-400">Free Student Study Portal</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Sign in to GB STUDY
            </h2>
            <p className="text-xs sm:text-sm text-slate-400">
              {step === 'mobile' &&
                'अपना 10 अंकों का मोबाइल नंबर दर्ज करके SMS OTP से लॉगिन करें।'}
              {step === 'otp' &&
                `+91 ${cleanMobile} पर भेजा गया 6 अंकों का SMS OTP दर्ज करें।`}
              {step === 'register' &&
                'नया नंबर सत्यापित! सभी फ्री बैच शुरू करने के लिए अपना नाम दर्ज करें।'}
            </p>
          </div>

          {/* Step Indicator Tabs */}
          <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
            <div
              className={`rounded-lg py-2 px-3 text-center text-xs font-semibold transition-all ${
                step === 'mobile'
                  ? 'bg-[#5a4bda] text-white shadow-[0_4px_14px_rgba(90,75,218,0.45)]'
                  : 'text-slate-400'
              }`}
            >
              1. Mobile Number
            </div>
            <div
              className={`rounded-lg py-2 px-3 text-center text-xs font-semibold transition-all ${
                step === 'otp' || step === 'register'
                  ? 'bg-[#5a4bda] text-white shadow-[0_4px_14px_rgba(90,75,218,0.45)]'
                  : 'text-slate-400'
              }`}
            >
              {step === 'register' ? '2. Student Profile' : '2. SMS OTP Verify'}
            </div>
          </div>

          {inlineStatus && (
            <div
              className={`mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                inlineStatus.kind === 'error'
                  ? 'border-red-500/30 bg-red-500/10 text-red-300'
                  : inlineStatus.kind === 'success'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              }`}
            >
              {inlineStatus.kind === 'error' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span className="leading-relaxed">{inlineStatus.text}</span>
            </div>
          )}

          {step === 'mobile' && (
            <form onSubmit={handleSendOtp} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="gb-home-otp-mobile"
                  className="block text-xs font-medium text-slate-300"
                >
                  Mobile Number / 10 अंकों का मोबाइल नंबर
                </label>
                <div className="flex items-center rounded-xl border border-white/12 bg-white/[0.04] transition-colors focus-within:border-amber-400/70 focus-within:bg-white/[0.06] focus-within:ring-2 focus-within:ring-amber-400/15">
                  <span className="flex items-center gap-1.5 pl-3.5 pr-2.5 py-3 text-xs font-bold text-slate-300 border-r border-white/10 font-mono-num shrink-0">
                    <Phone className="h-3.5 w-3.5 text-amber-400" />
                    +91
                  </span>
                  <input
                    id="gb-home-otp-mobile"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    autoFocus
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Enter 10-digit mobile number"
                    className="w-full bg-transparent py-3 px-3.5 text-sm font-mono-num text-white outline-none placeholder:font-sans placeholder:text-slate-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || cleanMobile.length !== 10}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#5a4bda] via-[#6c5ce7] to-[#4e3fd3] px-5 py-3.5 text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_12px_28px_-8px_rgba(90,75,218,0.65)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-55 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span>OTP प्राप्त करें (Get OTP)</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="gb-home-otp-code"
                    className="text-xs font-medium text-slate-300"
                  >
                    6-Digit SMS OTP (+91 {cleanMobile})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('mobile');
                      setOtp('');
                      setInlineStatus(null);
                    }}
                    className="text-xs font-semibold text-amber-300 hover:text-amber-200 hover:underline cursor-pointer"
                  >
                    Change Number
                  </button>
                </div>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-amber-400" />
                  <input
                    id="gb-home-otp-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    autoFocus
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="Enter 6-digit OTP"
                    className="w-full rounded-xl border border-white/12 bg-white/[0.04] py-3 pr-4 pl-10 text-base font-mono-num tracking-[0.25em] text-white outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-sm placeholder:text-slate-500 transition-colors focus:border-amber-400/70 focus:bg-white/[0.06] focus:ring-2 focus:ring-amber-400/15"
                  />
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    disabled={loading || resendCooldown > 0}
                    onClick={() => void handleSendOtp()}
                    className="text-xs font-semibold text-emerald-400 disabled:text-slate-500 hover:underline cursor-pointer font-mono-num"
                  >
                    {resendCooldown > 0
                      ? `Resend OTP in ${resendCooldown}s`
                      : 'Resend OTP'}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#5a4bda] via-[#6c5ce7] to-[#4e3fd3] px-5 py-3.5 text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_12px_28px_-8px_rgba(90,75,218,0.65)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-55 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span>Verify &amp; Continue to GB STUDY</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {step === 'register' && (
            <form onSubmit={handleCompleteRegistration} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="gb-home-reg-name"
                  className="block text-xs font-medium text-slate-300"
                >
                  Student Full Name / पूरा नाम
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    id="gb-home-reg-name"
                    type="text"
                    maxLength={30}
                    required
                    autoFocus
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full rounded-xl border border-white/12 bg-white/[0.04] py-3 pr-4 pl-10 text-sm text-white outline-none placeholder:text-slate-500 transition-colors focus:border-amber-400/70 focus:bg-white/[0.06] focus:ring-2 focus:ring-amber-400/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="gb-home-reg-city"
                    className="block text-xs font-medium text-slate-300"
                  >
                    City / शहर
                  </label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      id="gb-home-reg-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-white/12 bg-white/[0.04] py-2.5 pr-3 pl-9 text-sm text-white outline-none transition-colors focus:border-amber-400/70 focus:bg-white/[0.06]"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="gb-home-reg-medium"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Medium / माध्यम
                  </label>
                  <select
                    id="gb-home-reg-medium"
                    value={medium}
                    onChange={(e) => setMedium(e.target.value as 'Hindi' | 'English')}
                    className="w-full rounded-xl border border-white/12 bg-[#141a2e] py-2.5 px-3 text-sm text-white outline-none transition-colors focus:border-amber-400/70"
                  >
                    <option value="Hindi" className="bg-[#0d1220] text-white">
                      Hindi
                    </option>
                    <option value="English" className="bg-[#0d1220] text-white">
                      English
                    </option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || fullName.trim().length < 2}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#5a4bda] via-[#6c5ce7] to-[#4e3fd3] px-5 py-3.5 text-sm font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_12px_28px_-8px_rgba(90,75,218,0.65)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-55 cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <span>Complete Registration &amp; Start Free</span>
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          <p className="mt-5 text-center text-[11px] text-slate-500">
            100% Free Batches &amp; Notes · Every Student Gets Full Access on{' '}
            <span data-gb-brand="true" className="font-semibold text-slate-300">
              GB STUDY
            </span>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
