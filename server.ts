import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import net from 'net';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STUDYX_BASE = 'https://studyxpanda-tb.vercel.app';
const TB_DIRECT_API = 'https://seashell-app-3z5jp.ondigitalocean.app/api/v1';
const TPSTREAMS_BASE = 'https://app.tpstreams.com';
const TPSTREAMS_ORG = 'kuepke';

const CATALOG_CACHE_DIR = path.join(__dirname, 'catalog_cache');
const TREE_CACHE_DIR = path.join(CATALOG_CACHE_DIR, 'trees');
const VG_CACHE_DIR = path.join(CATALOG_CACHE_DIR, 'vg');
const BATCHES_CACHE_FILE = path.join(CATALOG_CACHE_DIR, 'batches.json');
const SHARED_SESSION_DIR = path.join(__dirname, 'data');
const SHARED_SESSION_FILE = path.join(SHARED_SESSION_DIR, 'shared-student-session.json');
const PERMANENT_LOCK_FILE = path.join(SHARED_SESSION_DIR, 'permanent-login-lock.json');

const zA = 'SPIDY_ULTRA_SHIELD_2026_E2EE_MASTER_KEY_V5_998877665544332211_TB_SECURE';
const cM = 'SPIDY_CLIENT_HANDSHAKE_V5_AUTH_2026';

const OFFICIAL_BRAND = 'GB STUDY';
const OFFICIAL_LOGO_SHA256 =
  'c35ec411f81c79d4ee978faef351aaff10bd5c3d74305664aad770d31df8342a';

function deriveServerShieldSecret(): string {
  return `${OFFICIAL_BRAND.replace(/\s+/g, '_')}_${OFFICIAL_LOGO_SHA256.slice(0, 16)}_SHIELD_2026_LOCK`;
}

function signGbRequestServer(pathOnly: string, nonce: string): string {
  const combined = `${pathOnly}|${nonce}|${deriveServerShieldSecret()}`;
  let h1 = 2166136261;
  let h2 = 461845907;
  for (let i = 0; i < combined.length; i++) {
    const ch = combined.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 2246822507);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.toLowerCase();
}

function verifyDiskLogoIntegrity(): boolean {
  try {
    const logoPath = path.join(__dirname, 'public', 'logo.png');
    if (!fs.existsSync(logoPath)) return false;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(logoPath)).digest('hex');
    return hash === OFFICIAL_LOGO_SHA256;
  } catch {
    return false;
  }
}

const SERVER_LOGO_INTACT = verifyDiskLogoIntegrity();

function getConfiguredAppHost(): string {
  const raw = (process.env.APP_URL || '').trim();
  if (!raw) return '';
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isAllowedClientHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1') return true;
  if (
    h === 'gbstudypw.pages.dev' ||
    h.endsWith('.gbstudypw.pages.dev') ||
    h === 'gbstudytb.pages.dev' ||
    h.endsWith('.gbstudytb.pages.dev') ||
    h === 'gbstudykhangs.pages.dev' ||
    h.endsWith('.gbstudykhangs.pages.dev')
  ) {
    return true;
  }
  const configuredHost = getConfiguredAppHost();
  if (configuredHost && (h === configuredHost || h.endsWith(`.${configuredHost}`))) {
    return true;
  }
  return false;
}

const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(bucketKey: string, maxReq: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateLimitBuckets.size > 5000) {
    for (const [k, v] of rateLimitBuckets.entries()) {
      if (now >= v.resetAt) rateLimitBuckets.delete(k);
    }
  }
  const cur = rateLimitBuckets.get(bucketKey);
  if (!cur || now >= cur.resetAt) {
    rateLimitBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= maxReq) return false;
  cur.count += 1;
  return true;
}

const SECURITY_HMAC_SECRET = crypto
  .createHash('sha256')
  .update(`${zA}:${OFFICIAL_LOGO_SHA256}:pow_clearance_2026`)
  .digest();

function hmacHex(input: string): string {
  return crypto.createHmac('sha256', SECURITY_HMAC_SECRET).update(input).digest('hex');
}

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      try {
        out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
      }
    }
  }
  return out;
}

function signStatelessToken(prefix: string, obj: Record<string, any>): string {
  const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = hmacHex(`${prefix}:${b64}`).slice(0, 28);
  return `${prefix}_${b64}.${sig}`;
}

function verifyStatelessToken(prefix: string, token: string | undefined): Record<string, any> | null {
  if (!token || typeof token !== 'string' || !token.startsWith(`${prefix}_`) || !token.includes('.')) {
    return null;
  }
  const bodyPart = token.slice(prefix.length + 1);
  const dot = bodyPart.lastIndexOf('.');
  if (dot <= 0) return null;
  const b64 = bodyPart.slice(0, dot);
  const sig = bodyPart.slice(dot + 1);
  const expected = hmacHex(`${prefix}:${b64}`).slice(0, 28);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (parsed?.exp && Date.now() > Number(parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function issueClearanceToken(): string {
  const ts = Date.now();
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${ts}.${nonce}`;
  const sig = hmacHex(`CLR:${payload}`).slice(0, 32);
  return `${payload}.${sig}`;
}

function verifyClearanceToken(token: string | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [tsStr, nonce, sig] = parts;
  const ts = Number(tsStr);
  if (!ts || !nonce || !sig) return false;
  if (Date.now() - ts > 24 * 3600 * 1000) return false;
  const expected = hmacHex(`CLR:${tsStr}.${nonce}`).slice(0, 32);
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

const VALID_STUDENT_CLASSES = new Set([
  'all',
  'class-9',
  'class-10',
  'class-11',
  'class-12',
  'other',
]);

interface StudentSessionPayload {
  id: string;
  name: string;
  classKey: string;
  mobileHint?: string;
}

function resolveStudentSession(
  req: Request
): { student: StudentSessionPayload; token: string; tbToken: string } | null {
  const headerToken =
    typeof req.headers['x-gb-student-token'] === 'string'
      ? req.headers['x-gb-student-token'].trim()
      : '';
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = typeof cookies['gb_student_user'] === 'string' ? cookies['gb_student_user'].trim() : '';

  for (const candidate of [headerToken, cookieToken]) {
    if (!candidate) continue;
    const data = verifyStatelessToken('gbstu', candidate);
    if (data && typeof data.id === 'string' && typeof data.name === 'string' && data.name.trim().length >= 2) {
      const tbToken =
        typeof data.tbToken === 'string' && isValidTargetBoardJwt(data.tbToken) ? data.tbToken.trim() : '';
      return {
        student: {
          id: data.id,
          name: String(data.name).trim().slice(0, 30),
          classKey: VALID_STUDENT_CLASSES.has(String(data.classKey)) ? String(data.classKey) : 'all',
          mobileHint: typeof data.mobileHint === 'string' ? data.mobileHint : '',
        },
        token: candidate,
        tbToken,
      };
    }
  }
  return null;
}

function issueStudentCookieHeader(req: Request, res: Response, token: string) {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const attrs = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  res.append(
    'Set-Cookie',
    `gb_student_user=${encodeURIComponent(token)}; Path=/; Max-Age=31536000; HttpOnly; ${attrs}`
  );
}

function clearStudentCookieHeader(req: Request, res: Response) {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const attrs = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  res.append('Set-Cookie', `gb_student_user=; Path=/; Max-Age=0; HttpOnly; ${attrs}`);
  res.append('Set-Cookie', `gb_tb_session=; Path=/; Max-Age=0; HttpOnly; ${attrs}`);
  res.append('Set-Cookie', `gb_locked_num=; Path=/; Max-Age=0; HttpOnly; ${attrs}`);
}

function vm(t: string | number, e: string | number, n = '') {
  const s = `${zA}:${n}:${t}:${e}`;
  const a = new TextEncoder().encode(s);
  const l = new Uint8Array(256);
  for (let d = 0; d < 256; d++) l[d] = d;
  let c = 0;
  for (let d = 0; d < 3; d++) {
    for (let m = 0; m < 256; m++) {
      c = (c + l[m] + a[m % a.length] + m * 29 + d * 13) & 255;
      const g = l[m];
      l[m] = l[c];
      l[c] = g;
    }
  }
  return l;
}

function bv(t: string) {
  const e = `${t}:${cM}:${zA}`;
  let n = 2166136261;
  let s = 3421674724;
  for (let a = 0; a < e.length; a++) {
    const l = e.charCodeAt(a);
    n ^= l;
    n = Math.imul(n, 16777619);
    s ^= l + (a & 255);
    s = Math.imul(s, 16777619);
  }
  return `${(n >>> 0).toString(16).padStart(8, '0')}${(s >>> 0).toString(16).padStart(8, '0')}`;
}

function encryptPayload(t: any) {
  const e = crypto.randomBytes(16).toString('hex');
  const n = Date.now();
  const s = JSON.stringify(t === undefined ? null : t);
  const a = new TextEncoder().encode(s);
  const l = vm(e, n);
  const c = new Uint8Array(a.length);
  let d = 0;
  let m = 0;
  let g = 90;
  for (let i = 0; i < a.length; i++) {
    d = (d + 1) & 255;
    m = (m + l[d]) & 255;
    const b = l[d];
    l[d] = l[m];
    l[m] = b;
    const T = l[(l[d] + l[m]) & 255];
    const k = (a[i] ^ T ^ g) & 255;
    c[i] = k;
    g = (k + T) & 255;
  }
  const E = Buffer.from(c).toString('base64');
  return {
    _enc: 1,
    _v: 'spidy_e2ee_v5',
    _s: E,
    _n: e,
    _t: n,
    _h: bv(`${e}:${n}:${E.length}`),
  };
}

function decryptPayload(t: any): any {
  if (!t || typeof t !== 'object' || t._enc !== 1) return t;
  const { _s: e, _n: n, _t: s } = t;
  const c = new Uint8Array(Buffer.from(e, 'base64'));
  const d = vm(n, s);
  const m = new Uint8Array(c.length);
  let g = 0;
  let E = 0;
  let prev = 90;
  for (let T = 0; T < c.length; T++) {
    g = (g + 1) & 255;
    E = (E + d[g]) & 255;
    const k = d[g];
    d[g] = d[E];
    d[E] = k;
    const G = d[(d[g] + d[E]) & 255];
    const ch = c[T];
    m[T] = (ch ^ G ^ prev) & 255;
    prev = (ch + G) & 255;
  }
  return JSON.parse(new TextDecoder().decode(m));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    if (net.isIPv4(host)) {
      const parts = host.split('.').map(Number);
      if (
        parts[0] === 10 ||
        parts[0] === 127 ||
        parts[0] === 0 ||
        (parts[0] === 169 && parts[1] === 254) ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168)
      ) {
        return false;
      }
    }
    if (net.isIPv6(host)) {
      if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function rebrandText(text: string): string {
  return text
    .replace(/target\s*board/gi, 'GB STUDY')
    .replace(/study\s*x\s*panda/gi, 'GB STUDY')
    .replace(/studyxpanda/gi, 'gbstudy')
    .replace(/spidy\s*study/gi, 'GB STUDY')
    .replace(/@spidystudy/gi, '@gbstudy');
}

function rebrandSafeStrings(obj: any): any {
  if (typeof obj === 'string') {
    if (obj.startsWith('eyJ') || obj.startsWith('/api/') || obj.startsWith('http')) {
      return obj;
    }
    return rebrandText(obj);
  }
  if (Array.isArray(obj)) {
    return obj.map(rebrandSafeStrings);
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (
        k === 'token' ||
        k === 'tempToken' ||
        k === 'adminToken' ||
        k === 'watchUrl' ||
        k === 'url' ||
        k === 'hlsUrl' ||
        k === 'videoUrl' ||
        k === 'streamUrl' ||
        k === 'pdf_link' ||
        k === 'assetId' ||
        k === 'tpAssetId'
      ) {
        out[k] = v;
      } else {
        out[k] = rebrandSafeStrings(v);
      }
    }
    return out;
  }
  return obj;
}

interface SharedStudentSession {
  token: string;
  user: Record<string, any>;
  mobile: string;
  sessionId?: string;
  updatedAt: number;
}

function isValidTargetBoardJwt(token: unknown, mobile?: unknown, sessionId?: unknown): boolean {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  if (trimmed.length < 30 || trimmed.startsWith('tb_user_token_')) return false;
  if (trimmed.split('.').length !== 3) return false;
  const mob = String(mobile || '').replace(/[^0-9]/g, '').slice(-10);
  if (mob === '9999999999') return false;
  const sid = String(sessionId || '');
  if (sid.startsWith('sess_test')) return false;
  return true;
}

function getMaskedMobileHint(mobile: string | undefined | null): string {
  const clean = String(mobile || '').replace(/[^0-9]/g, '').slice(-10);
  if (clean.length < 4) return '';
  return `******${clean.slice(-4)}`;
}

function loadPermanentLockFromDisk(): string {
  try {
    if (fs.existsSync(PERMANENT_LOCK_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PERMANENT_LOCK_FILE, 'utf8'));
      const mob = String(parsed?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      if (mob.length === 10 && mob !== '9999999999') return mob;
    }
  } catch {
    // ignore corrupted lock file
  }
  return '';
}

function loadSharedSessionFromDisk(): SharedStudentSession | null {
  try {
    if (!fs.existsSync(SHARED_SESSION_FILE)) return null;
    const raw = fs.readFileSync(SHARED_SESSION_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && isValidTargetBoardJwt(parsed.token, parsed.mobile, parsed.sessionId)) {
      return parsed as SharedStudentSession;
    }
  } catch {
    // ignore corrupted session file
  }
  return null;
}

let sharedStudentSession: SharedStudentSession | null = loadSharedSessionFromDisk();
let permanentLockedMobile: string = loadPermanentLockFromDisk();

function ensurePermanentMobileLocked(_mobile: unknown) {
  // Multi-student OTP login enabled: no single-number lock restriction
}

function checkPermanentMobileLock(_candidateMobile: string): {
  allowed: boolean;
  lockedHint: string;
  message?: string;
} {
  return { allowed: true, lockedHint: '' };
}

function makeTbDirectHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8,hi;q=0.7',
    Origin: 'https://targetboard.co.in',
    Referer: 'https://targetboard.co.in/',
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    ...extra,
  };
}

interface LocalStreamTicket {
  kind: 'tpstreams' | 'hls' | 'html' | 'youtube' | 'embed';
  assetId?: string;
  accessToken?: string;
  hlsUrl?: string;
  youtubeUrl?: string;
  embedUrl?: string;
  html?: string;
  isLive: boolean;
  createdAt: number;
}

const localStreamTickets = new Map<string, LocalStreamTicket>();

function createLocalTicket(meta: Omit<LocalStreamTicket, 'createdAt'>): string {
  const now = Date.now();
  if (localStreamTickets.size > 300) {
    for (const [key, val] of localStreamTickets.entries()) {
      if (now - val.createdAt > 4 * 3600 * 1000) {
        localStreamTickets.delete(key);
      }
    }
    if (localStreamTickets.size > 300) {
      localStreamTickets.clear();
    }
  }
  const ticketId = `stk_local_${crypto.randomBytes(18).toString('hex')}`;
  localStreamTickets.set(ticketId, { ...meta, createdAt: now });
  return ticketId;
}

const treeFreshAt = new Map<string, number>();

function persistSharedSession(input: {
  token?: unknown;
  user?: any;
  mobile?: unknown;
  sessionId?: unknown;
  forceOverwrite?: boolean;
}) {
  const token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!isValidTargetBoardJwt(token, input.mobile ?? input.user?.mobile, input.sessionId)) {
    return false;
  }

  const cleanMobile = String(
    input.mobile || input.user?.mobile || sharedStudentSession?.mobile || ''
  )
    .replace(/[^0-9]/g, '')
    .slice(-10);

  // Never downgrade an already-saved paid/shared fallback token unless forced or empty
  if (sharedStudentSession?.token && sharedStudentSession.token !== token && !input.forceOverwrite) {
    void maybeUpgradeSharedSessionIfBetter({
      token,
      user: input.user,
      mobile: cleanMobile,
      sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
    });
    return true;
  }

  const normalizedUser = {
    id: String(input.user?._id || input.user?.id || 'gb_student'),
    name: 'GB STUDY Student',
    fullName: 'GB STUDY Student',
    mobile: cleanMobile,
    role: 'student',
    isAdmin: false,
  };

  const tokenChanged = sharedStudentSession?.token !== token;

  sharedStudentSession = {
    token,
    user: normalizedUser,
    mobile: cleanMobile,
    sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
    updatedAt: Date.now(),
  };

  try {
    if (!fs.existsSync(SHARED_SESSION_DIR)) {
      fs.mkdirSync(SHARED_SESSION_DIR, { recursive: true });
    }
    fs.writeFileSync(SHARED_SESSION_FILE, JSON.stringify(sharedStudentSession, null, 2), 'utf8');
  } catch (err: any) {
    console.error('Failed to write shared session:', err?.message || err);
  }

  if (tokenChanged) {
    treeFreshAt.clear();
    void refreshCatalogFromTargetBoard(token);
  }
  return true;
}

async function maybeUpgradeSharedSessionIfBetter(input: {
  token: string;
  user?: any;
  mobile: string;
  sessionId: string;
}) {
  try {
    const existingToken = sharedStudentSession?.token || '';
    if (!existingToken) {
      persistSharedSession({ ...input, forceOverwrite: true });
      return;
    }
    const existingRes = await fetchWithTimeout(
      `${TB_DIRECT_API}/auth/user/details`,
      { headers: makeTbDirectHeaders({ Authorization: `Bearer ${existingToken}` }) },
      5000
    ).catch(() => null);
    if (!existingRes || existingRes.status === 401 || existingRes.status === 403) {
      persistSharedSession({ ...input, forceOverwrite: true });
    }
  } catch {
    // keep existing fallback session safely
  }
}

function issueAuthCookieHeaders(req: Request, res: Response, token: string, cleanMobile?: string) {
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  const sameSite = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  const mob =
    cleanMobile && String(cleanMobile).replace(/[^0-9]/g, '').slice(-10).length === 10
      ? String(cleanMobile).replace(/[^0-9]/g, '').slice(-10)
      : '';
  if (token && isValidTargetBoardJwt(token, mob)) {
    const sessCookie = signStatelessToken('gbsess', {
      token,
      mobile: mob,
      exp: Date.now() + 365 * 86400 * 1000,
    });
    res.append(
      'Set-Cookie',
      `gb_tb_session=${encodeURIComponent(sessCookie)}; Path=/; Max-Age=31536000; HttpOnly; ${sameSite}`
    );
  }
}

function getRequestCookieTbToken(req: Request): string {
  const cookies = parseCookieHeader(req.headers.cookie);
  const sessData = verifyStatelessToken('gbsess', cookies['gb_tb_session']);
  const tok = typeof sessData?.token === 'string' ? sessData.token.trim() : '';
  return tok && isValidTargetBoardJwt(tok) ? tok : '';
}

function getCandidateTbTokens(req: Request, explicitToken = ''): string[] {
  const stuSess = resolveStudentSession(req);
  const cookieTok = getRequestCookieTbToken(req);
  const sharedTok = sharedStudentSession?.token || '';
  const out: string[] = [];
  for (const cand of [explicitToken, stuSess?.tbToken, cookieTok, sharedTok]) {
    if (typeof cand === 'string') {
      const t = cand.trim();
      if (t && isValidTargetBoardJwt(t) && !out.includes(t)) {
        out.push(t);
      }
    }
  }
  return out;
}

function resolveRequestTbSession(req: Request): string {
  const stuSess = resolveStudentSession(req);
  const cookieTok = getRequestCookieTbToken(req);
  if (!sharedStudentSession?.token && cookieTok) {
    persistSharedSession({ token: cookieTok });
  }
  return stuSess?.tbToken || cookieTok || sharedStudentSession?.token || '';
}

function buildStudentSessionFromTbOtp(
  req: Request,
  res: Response,
  opts: {
    mobile: string;
    tbToken: string;
    userObj?: any;
    fullName?: string;
    classKey?: string;
  }
): { student: StudentSessionPayload; studentToken: string } {
  const cleanMobile = String(opts.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  const rawName = rebrandText(
    String(opts.fullName || opts.userObj?.fullName || opts.userObj?.name || '').trim()
  )
    .replace(/\s+/g, ' ')
    .slice(0, 30);
  const safeName = rawName.length >= 2 ? rawName : 'GB Student';
  const rawClass = String(opts.classKey || 'all').trim();
  const classKey = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : 'all';

  const student: StudentSessionPayload = {
    id: `stu_${hmacHex(`STU:${cleanMobile}`).slice(0, 12)}`,
    name: safeName,
    classKey,
    mobileHint: getMaskedMobileHint(cleanMobile),
  };

  const studentToken = signStatelessToken('gbstu', {
    ...student,
    tbToken: opts.tbToken,
    exp: Date.now() + 365 * 86400 * 1000,
  });
  issueStudentCookieHeader(req, res, studentToken);
  if (opts.tbToken) {
    issueAuthCookieHeaders(req, res, opts.tbToken, cleanMobile);
  }
  return { student, studentToken };
}

let isRefreshingCatalog = false;

async function refreshCatalogFromTargetBoard(token: string) {
  if (!token || token.length <= 20 || isRefreshingCatalog) return;
  isRefreshingCatalog = true;
  try {
    fs.mkdirSync(TREE_CACHE_DIR, { recursive: true });
    const headers = makeTbDirectHeaders({ Authorization: `Bearer ${token}` });

    const courseIds = new Set<string>();
    let cachedBatches: any = { new: [] };
    if (fs.existsSync(BATCHES_CACHE_FILE)) {
      try {
        cachedBatches = JSON.parse(fs.readFileSync(BATCHES_CACHE_FILE, 'utf8'));
        for (const b of cachedBatches?.new || []) {
          if (b?.id || b?._id) courseIds.add(String(b.id || b._id));
        }
      } catch {
        // ignore
      }
    }

    try {
      const cRes = await fetchWithTimeout(`${TB_DIRECT_API}/student-courses`, { headers }, 8000);
      if (cRes.ok) {
        const rawCourses: any = await cRes.json().catch(() => null);
        const list = Array.isArray(rawCourses)
          ? rawCourses
          : Array.isArray(rawCourses?.data)
            ? rawCourses.data
            : Array.isArray(rawCourses?.courses)
              ? rawCourses.courses
              : Array.isArray(rawCourses?.batches)
                ? rawCourses.batches
                : [];
        if (list.length > 0) {
          const isPlaceholderThumb = (u: any) => {
            const s = typeof u === 'string' ? u.trim() : '';
            return !s || s === '/default-thumbnail.png' || s === '/gb-study-banner.png' || s.startsWith('/api/v1/gb-poster') || s.startsWith('/api/poster');
          };
          const localThumbs = getLocalThumbFileMap();
          const byId = new Map<string, any>();
          for (const existing of cachedBatches?.new || []) {
            const id = String(existing.id || existing._id || '');
            if (id) {
              const patchedThumb = localThumbs.get(id) || (isPlaceholderThumb(existing.thumbnail) ? '/gb-study-banner.png' : existing.thumbnail);
              byId.set(id, { ...existing, thumbnail: patchedThumb });
            }
          }
          for (const c of list) {
            const id = String(c._id || c.id || '');
            if (!id) continue;
            courseIds.add(id);
            const prev = byId.get(id) || {};
            const cleanTitle = rebrandText(String(c.title || c.name || prev.title || 'Course Batch'));
            const classLabel = rebrandText(
              String(c.classLabel || c.classId?.name || c.class?.name || prev.classLabel || '')
            );
            const rawThumb = c.thumbnail || c.courseImage || c.coverImage || c.bannerUrl || c.banner || c.image;
            const liveThumb = normalizeStudyxThumbnail(rawThumb, id, cleanTitle, classLabel, localThumbs);
            const normalizedThumb = prev.thumbnail && String(prev.thumbnail).startsWith('/batch_thumbs/')
              ? prev.thumbnail
              : (!isPlaceholderThumb(liveThumb) ? liveThumb : (prev.thumbnail && !isPlaceholderThumb(prev.thumbnail) ? prev.thumbnail : '/gb-study-banner.png'));
            byId.set(id, {
              ...prev,
              id,
              _id: id,
              title: cleanTitle,
              thumbnail: normalizedThumb,
              category: c.category?.name || c.category || prev.category || '',
              classLabel,
            });
          }
          fs.writeFileSync(
            BATCHES_CACHE_FILE,
            JSON.stringify({ ...cachedBatches, source: 'tb_direct', new: Array.from(byId.values()) }),
            'utf8'
          );
        }
      }
    } catch {
      // keep existing batches.json
    }

    const ids = Array.from(courseIds);
    const concurrency = 4;
    for (let i = 0; i < ids.length; i += concurrency) {
      await Promise.all(
        ids.slice(i, i + concurrency).map(async (id) => {
          try {
            await fetchDirectTbCourseTree(id, token, 15000);
          } catch {
            // keep cached tree if fetch fails
          }
        })
      );
    }
  } finally {
    isRefreshingCatalog = false;
  }
}

const SAFE_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'accept-ranges',
  'content-range',
  'cache-control',
  'etag',
  'last-modified',
];

function stripLegacyPlayerOverlay(html: string): string {
  return html
    .replace(/<style[^>]*id=["']gb-study-player-style["'][^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<div[^>]*class=["'][^"']*gb-wm[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '');
}

function buildGbStudyAddonHtml(): string {
  return `
<style id="nt-player-style">
  html, body {
    background: #000 !important;
    margin: 0 !important;
    padding: 0 !important;
    width: 100% !important;
    height: 100% !important;
    overflow: hidden !important;
    font-family: 'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif !important;
    -webkit-tap-highlight-color: transparent;
  }
  video, .video-js, .video-js video, .vjs-tech {
    width: 100% !important;
    height: 100% !important;
    max-height: 100dvh !important;
    background: #000 !important;
    object-fit: contain !important;
    object-position: center !important;
  }
  /* Hide third-party Video.js / native player chrome once custom player HUD mounts */
  body.nt-hud-active .vjs-control-bar,
  body.nt-hud-active .vjs-big-play-button,
  body.nt-hud-active .vjs-loading-spinner,
  body.nt-hud-active .vjs-poster,
  body.nt-hud-active .vjs-title-bar,
  body.nt-hud-active .vjs-error-display,
  body.nt-hud-active .vjs-modal-dialog,
  body.nt-hud-active .shaka-controls-container,
  body.nt-hud-active .shaka-spinner-container {
    display: none !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }
  #nt-player-overlay {
    position: fixed;
    inset: 0;
    z-index: 2147483000;
    pointer-events: none;
    color: #fff;
    user-select: none;
    -webkit-user-select: none;
    font-family: 'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif;
  }
  #nt-gesture-layer {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    z-index: 1;
    touch-action: manipulation;
  }
  #nt-scrim-top {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 112px;
    background: linear-gradient(to bottom, rgba(0,0,0,0.72), rgba(0,0,0,0));
    pointer-events: none;
    z-index: 2;
    transition: opacity 200ms ease;
  }
  #nt-scrim-bottom {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    height: 168px;
    background: linear-gradient(to top, rgba(0,0,0,0.85), rgba(0,0,0,0));
    pointer-events: none;
    z-index: 2;
    transition: opacity 200ms ease;
  }
  .nt-hud-hidden #nt-scrim-top,
  .nt-hud-hidden #nt-scrim-bottom {
    opacity: 0;
  }
  #nt-spinner {
    position: absolute;
    inset: 0;
    display: none;
    place-items: center;
    pointer-events: none;
    z-index: 3;
  }
  #nt-spinner.nt-show {
    display: grid;
  }
  .nt-ring {
    width: 34px;
    height: 34px;
    border-radius: 9999px;
    border: 5px solid #3f3f3f;
    border-top-color: #dedede;
    border-right-color: #777777;
    animation: ntSpin 0.8s linear infinite;
  }
  @keyframes ntSpin {
    to { transform: rotate(360deg); }
  }
  @keyframes ntMenuIn {
    0% { opacity: 0; transform: scale(0.95) translateY(6px); }
    100% { opacity: 1; transform: scale(1) translateY(0); }
  }
  #nt-seek-toast {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 4;
    padding: 8px 16px;
    border-radius: 9999px;
    background: rgba(23, 23, 28, 0.88);
    border: 1px solid rgba(255, 255, 255, 0.14);
    font-size: 13px;
    font-weight: 700;
    color: #fff;
    pointer-events: none;
    opacity: 0;
    transition: opacity 150ms ease;
  }
  #nt-seek-toast.nt-show {
    opacity: 1;
  }
  #nt-top-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px;
    padding-top: max(16px, env(safe-area-inset-top));
    pointer-events: none;
    transition: opacity 200ms ease, transform 200ms ease;
  }
  @media (min-width: 1024px) {
    #nt-top-bar { padding: 24px; padding-top: max(24px, env(safe-area-inset-top)); }
  }
  .nt-hud-hidden #nt-top-bar {
    opacity: 0;
    transform: translateY(-12px);
  }
  #nt-top-bar .nt-bar-group {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    pointer-events: auto;
  }
  .nt-hud-hidden #nt-top-bar .nt-bar-group,
  .nt-hud-hidden #nt-bottom-bar {
    pointer-events: none !important;
  }
  .nt-icon-btn {
    display: inline-grid;
    place-items: center;
    width: 40px;
    height: 40px;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: #fff;
    cursor: pointer;
    transition: transform 180ms ease, background-color 150ms ease;
    padding: 0;
  }
  .nt-icon-btn:hover { transform: scale(1.1); background: rgba(255,255,255,0.08); }
  .nt-icon-btn:active { transform: scale(0.9); }
  #nt-title-pill {
    display: none;
    max-width: min(420px, 55vw);
    font-size: 13px;
    font-weight: 600;
    color: rgba(255,255,255,0.92);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (min-width: 640px) {
    #nt-title-pill.nt-has-title { display: block; }
  }
  .nt-wm-subtle {
    position: absolute;
    top: 18px;
    left: 50%;
    transform: translateX(-50%);
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.14em;
    color: rgba(255,255,255,0.22);
    pointer-events: none;
    z-index: 2;
  }
  #nt-bottom-bar {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    z-index: 5;
    padding-bottom: max(12px, env(safe-area-inset-bottom));
    pointer-events: auto;
    transition: opacity 200ms ease, transform 200ms ease;
  }
  .nt-hud-hidden #nt-bottom-bar {
    opacity: 0;
    transform: translateY(12px);
  }
  #nt-time-row {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 0 24px 10px 24px;
    font-size: 14px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  @media (min-width: 768px) {
    #nt-time-row { font-size: 16px; padding-bottom: 14px; }
  }
  #nt-progress-wrap {
    padding: 4px 16px 6px 16px;
  }
  @media (min-width: 1024px) {
    #nt-progress-wrap { padding: 4px 24px 8px 24px; }
  }
  #nt-progress {
    -webkit-appearance: none;
    appearance: none;
    width: 100%;
    height: 4px;
    border-radius: 9999px;
    outline: none;
    cursor: pointer;
    background: linear-gradient(
      to right,
      #ffffff 0%,
      #ffffff var(--nt-played, 0%),
      #777777 var(--nt-played, 0%),
      #777777 var(--nt-buf, 0%),
      #4c4c4c var(--nt-buf, 0%),
      #4c4c4c 100%
    );
    transition: height 120ms ease;
  }
  #nt-progress:hover { height: 6px; }
  #nt-progress::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 13px;
    height: 13px;
    border-radius: 9999px;
    background: #ffffff;
    border: 0;
    box-shadow: 0 1px 4px rgba(0,0,0,0.45);
    cursor: pointer;
  }
  #nt-progress::-moz-range-thumb {
    width: 13px;
    height: 13px;
    border-radius: 9999px;
    background: #ffffff;
    border: 0;
    box-shadow: 0 1px 4px rgba(0,0,0,0.45);
    cursor: pointer;
  }
  #nt-controls-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 16px 8px 16px;
  }
  @media (min-width: 1024px) {
    #nt-controls-row { padding: 10px 24px 10px 24px; }
  }
  .nt-ctrl-left, .nt-ctrl-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  @media (min-width: 640px) {
    .nt-ctrl-left, .nt-ctrl-right { gap: 18px; }
  }
  #nt-vol-group {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  #nt-vol-slider {
    -webkit-appearance: none;
    appearance: none;
    width: 0;
    opacity: 0;
    height: 4px;
    border-radius: 9999px;
    background: rgba(255,255,255,0.35);
    outline: none;
    cursor: pointer;
    transition: width 260ms ease, opacity 220ms ease;
  }
  @media (hover: hover) {
    #nt-vol-group:hover #nt-vol-slider,
    #nt-vol-slider:focus {
      width: 78px;
      opacity: 1;
    }
  }
  #nt-vol-slider::-webkit-slider-thumb {
    -webkit-appearance: none;
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 9999px;
    background: #ffffff;
    border: 0;
  }
  .nt-menu-anchor { position: relative; }
  .nt-popup-menu {
    position: absolute;
    right: 0;
    z-index: 20;
    width: min(270px, calc(100vw - 24px));
    border-radius: 8px;
    background: rgba(35, 35, 42, 0.96);
    padding: 6px;
    box-shadow: 0 24px 48px rgba(0, 0, 0, 0.65);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    animation: ntMenuIn 180ms cubic-bezier(0.16, 1, 0.3, 1);
    display: none;
  }
  .nt-popup-menu.nt-open { display: block; }
  .nt-popup-top { top: 48px; }
  .nt-popup-bottom { bottom: 48px; max-height: min(65vh, 360px); overflow-y: auto; }
  .nt-menu-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: #fff;
    font-size: 14px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background-color 140ms ease;
  }
  .nt-menu-item:hover { background: rgba(255,255,255,0.1); }
  .nt-menu-left {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .nt-menu-right {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: #b5bbc5;
  }
  .nt-radio-item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 40px;
    padding: 7px 12px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: #fff;
    font-size: 14px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }
  .nt-radio-item:hover { background: rgba(255,255,255,0.1); }
  .nt-radio-dot {
    width: 16px;
    height: 16px;
    border-radius: 9999px;
    border: 1.5px solid #9ca3af;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
  }
  .nt-radio-item.nt-active .nt-radio-dot {
    border-color: #ffffff;
    background: #ffffff;
  }
  .nt-radio-item.nt-active .nt-radio-dot::after {
    content: '';
    width: 6px;
    height: 6px;
    border-radius: 9999px;
    background: #17171c;
  }
  .nt-divider {
    height: 1px;
    background: rgba(255,255,255,0.1);
    margin: 4px 0;
  }
</style>
<script>
  (function() {
    window.addEventListener('contextmenu', function(e) { e.preventDefault(); }, true);
    window.addEventListener('selectstart', function(e) { e.preventDefault(); }, true);
    window.addEventListener('dragstart', function(e) { e.preventDefault(); }, true);
    window.addEventListener('copy', function(e) { e.preventDefault(); }, true);
    window.addEventListener('keydown', function(e) {
      var k = (e.key || '').toLowerCase();
      if (
        k === 'f12' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c', 'k'].indexOf(k) !== -1) ||
        (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].indexOf(k) !== -1) ||
        ((e.ctrlKey || e.metaKey) && ['u', 's', 'p', 'c'].indexOf(k) !== -1)
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    var ctx = {
      hasNotes: false,
      hasPlaylist: false,
      title: '',
      isLive: Boolean(window.__gbIsLive),
      isFullscreen: false
    };

    window.addEventListener('message', function(e) {
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'GB_PLAYER_CONTEXT') {
        ctx.hasNotes = !!e.data.hasNotes;
        ctx.hasPlaylist = !!e.data.hasPlaylist;
        ctx.title = e.data.title || '';
        ctx.isLive = !!e.data.isLive;
        ctx.isFullscreen = !!e.data.isFullscreen;
        if (window.__ntSyncContext) window.__ntSyncContext();
      } else if (e.data.type === 'GB_PLAYER_FS_STATE') {
        ctx.isFullscreen = !!e.data.isFullscreen;
        if (window.__ntSyncFsIcon) window.__ntSyncFsIcon();
      }
    });

    function postParent(type, extra) {
      try {
        window.parent.postMessage(Object.assign({ type: type }, extra || {}), '*');
      } catch (e) {}
    }

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) return '0:00';
      var s = Math.floor(sec);
      var h = Math.floor(s / 3600);
      var m = Math.floor((s % 3600) / 60);
      var r = s % 60;
      var pad = r < 10 ? '0' + r : String(r);
      if (h > 0) return h + ':' + (m < 10 ? '0' + m : m) + ':' + pad;
      return m + ':' + pad;
    }

    function mountNtHud(video) {
      if (document.getElementById('nt-player-overlay')) return;
      document.body.classList.add('nt-hud-active');
      video.removeAttribute('controls');

      var overlay = document.createElement('div');
      overlay.id = 'nt-player-overlay';
      overlay.innerHTML = [
        '<div id="nt-gesture-layer"></div>',
        '<div class="nt-wm-subtle">GB STUDY</div>',
        '<div id="nt-scrim-top"></div>',
        '<div id="nt-scrim-bottom"></div>',
        '<div id="nt-spinner"><div class="nt-ring" aria-label="Loading"></div></div>',
        '<div id="nt-seek-toast"></div>',
        '<div id="nt-top-bar">',
          '<div class="nt-bar-group">',
            '<button id="nt-back-btn" class="nt-icon-btn" type="button" aria-label="Go back" title="Back">',
              '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>',
            '</button>',
            '<span id="nt-title-pill"></span>',
          '</div>',
          '<div class="nt-bar-group nt-menu-anchor">',
            '<button id="nt-more-btn" class="nt-icon-btn" type="button" aria-label="More options">',
              '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/></svg>',
            '</button>',
            '<div id="nt-more-menu" class="nt-popup-menu nt-popup-top">',
              '<button id="nt-opt-reload" class="nt-menu-item" type="button">',
                '<span class="nt-menu-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg><span>Reload video</span></span>',
              '</button>',
              '<button id="nt-opt-notes" class="nt-menu-item" type="button" style="display:none;">',
                '<span class="nt-menu-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#29ff94" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg><span>Open Notes</span></span>',
              '</button>',
              '<button id="nt-opt-playlist" class="nt-menu-item" type="button" style="display:none;">',
                '<span class="nt-menu-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9387FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/><path d="m16 12 5 3-5 3v-6Z"/></svg><span>Classes Playlist</span></span>',
              '</button>',
            '</div>',
          '</div>',
        '</div>',
        '<div id="nt-bottom-bar">',
          '<div id="nt-time-row"><span id="nt-cur">0:00</span><span style="color:#b5bbc5">/</span><span id="nt-dur" style="color:#b5bbc5">0:00</span></div>',
          '<div id="nt-progress-wrap"><input id="nt-progress" type="range" min="0" max="1000" value="0" aria-label="Seek" /></div>',
          '<div id="nt-controls-row">',
            '<div class="nt-ctrl-left">',
              '<button id="nt-play-btn" class="nt-icon-btn" type="button" aria-label="Play or Pause"></button>',
              '<button id="nt-rw-btn" class="nt-icon-btn" type="button" aria-label="Back 10 seconds">',
                '<span style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;">',
                  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
                  '<span style="position:absolute;font-size:8.5px;font-weight:800;line-height:1;margin-top:2px;">10</span>',
                '</span>',
              '</button>',
              '<button id="nt-fw-btn" class="nt-icon-btn" type="button" aria-label="Forward 10 seconds">',
                '<span style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;">',
                  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
                  '<span style="position:absolute;font-size:8.5px;font-weight:800;line-height:1;margin-top:2px;">10</span>',
                '</span>',
              '</button>',
              '<div id="nt-vol-group">',
                '<button id="nt-mute-btn" class="nt-icon-btn" type="button" aria-label="Mute or Unmute"></button>',
                '<input id="nt-vol-slider" type="range" min="0" max="1" step="0.05" value="1" aria-label="Volume" />',
              '</div>',
            '</div>',
            '<div class="nt-ctrl-right nt-menu-anchor">',
              '<button id="nt-settings-btn" class="nt-icon-btn" type="button" aria-label="Settings">',
                '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
              '</button>',
              '<div id="nt-settings-menu" class="nt-popup-menu nt-popup-bottom"></div>',
              '<button id="nt-fs-btn" class="nt-icon-btn" type="button" aria-label="Fullscreen"></button>',
            '</div>',
          '</div>',
        '</div>'
      ].join('');
      document.body.appendChild(overlay);

      var gestureLayer = document.getElementById('nt-gesture-layer');
      var spinner = document.getElementById('nt-spinner');
      var seekToast = document.getElementById('nt-seek-toast');
      var titlePill = document.getElementById('nt-title-pill');
      var moreBtn = document.getElementById('nt-more-btn');
      var moreMenu = document.getElementById('nt-more-menu');
      var optReload = document.getElementById('nt-opt-reload');
      var optNotes = document.getElementById('nt-opt-notes');
      var optPlaylist = document.getElementById('nt-opt-playlist');
      var curEl = document.getElementById('nt-cur');
      var durEl = document.getElementById('nt-dur');
      var progress = document.getElementById('nt-progress');
      var playBtn = document.getElementById('nt-play-btn');
      var rwBtn = document.getElementById('nt-rw-btn');
      var fwBtn = document.getElementById('nt-fw-btn');
      var muteBtn = document.getElementById('nt-mute-btn');
      var volSlider = document.getElementById('nt-vol-slider');
      var settingsBtn = document.getElementById('nt-settings-btn');
      var settingsMenu = document.getElementById('nt-settings-menu');
      var fsBtn = document.getElementById('nt-fs-btn');
      var backBtn = document.getElementById('nt-back-btn');

      var hideTimer = null;
      var seekToastTimer = null;
      var activeSettingsPage = 'main';
      var selectedSpeed = video.playbackRate || 1;
      var selectedQuality = 'Auto';

      var SVG_PLAY = '<svg width="22" height="22" viewBox="0 0 24 24" fill="#ffffff" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
      var SVG_PAUSE = '<svg width="22" height="22" viewBox="0 0 24 24" fill="#ffffff" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
      var SVG_VOL = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
      var SVG_MUTE = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg>';
      var SVG_FS_IN = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
      var SVG_FS_OUT = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>';

      function showHud() {
        overlay.classList.remove('nt-hud-hidden');
        clearTimeout(hideTimer);
        var menuOpen = moreMenu.classList.contains('nt-open') || settingsMenu.classList.contains('nt-open');
        if (!video.paused && !menuOpen) {
          hideTimer = setTimeout(function() {
            overlay.classList.add('nt-hud-hidden');
          }, 3000);
        }
      }

      function togglePlay() {
        var vjsPlayer = window.videojs && window.videojs.getAllPlayers && window.videojs.getAllPlayers()[0];
        if (video.paused) {
          if (vjsPlayer && vjsPlayer.play) vjsPlayer.play().catch(function(){ video.play().catch(function(){}); });
          else video.play().catch(function(){});
        } else {
          if (vjsPlayer && vjsPlayer.pause) vjsPlayer.pause();
          else video.pause();
        }
        showHud();
      }

      function flashToast(text) {
        seekToast.textContent = text;
        seekToast.classList.add('nt-show');
        clearTimeout(seekToastTimer);
        seekToastTimer = setTimeout(function() {
          seekToast.classList.remove('nt-show');
        }, 650);
      }

      function seekBy(delta) {
        var dur = isFinite(video.duration) ? video.duration : (video.currentTime + Math.abs(delta) + 1);
        video.currentTime = Math.max(0, Math.min(dur, video.currentTime + delta));
        flashToast((delta > 0 ? '+' : '') + delta + 's');
        showHud();
      }

      function syncPlayIcon() {
        playBtn.innerHTML = video.paused ? SVG_PLAY : SVG_PAUSE;
        if (video.paused) showHud();
      }

      function syncMuteIcon() {
        muteBtn.innerHTML = (video.muted || video.volume === 0) ? SVG_MUTE : SVG_VOL;
        volSlider.value = video.muted ? '0' : String(video.volume);
      }

      window.__ntSyncFsIcon = function() {
        var fs = ctx.isFullscreen || !!document.fullscreenElement;
        fsBtn.innerHTML = fs ? SVG_FS_OUT : SVG_FS_IN;
      };

      window.__ntSyncContext = function() {
        optNotes.style.display = ctx.hasNotes ? 'flex' : 'none';
        optPlaylist.style.display = ctx.hasPlaylist ? 'flex' : 'none';
        if (ctx.title) {
          titlePill.textContent = ctx.title;
          titlePill.classList.add('nt-has-title');
        }
        window.__ntSyncFsIcon();
      };

      function getQualityLabels() {
        var list = [];
        var seen = {};
        if (window.__gbHls && Array.isArray(window.__gbHls.levels) && window.__gbHls.levels.length > 0) {
          window.__gbHls.levels.forEach(function(lv, idx) {
            var lbl = lv.height ? (lv.height + 'p') : (Math.round((lv.bitrate || 0) / 1000) + 'k');
            if (!seen[lbl]) {
              seen[lbl] = true;
              list.push({ label: lbl, sort: lv.height || 0, type: 'hls', idx: idx });
            }
          });
        } else if (window.videojs && window.videojs.getAllPlayers) {
          var vp = window.videojs.getAllPlayers()[0];
          if (vp && typeof vp.qualityLevels === 'function') {
            var ql = vp.qualityLevels();
            for (var i = 0; i < ql.length; i++) {
              var lv2 = ql[i];
              var lbl2 = lv2.height ? (lv2.height + 'p') : (Math.round((lv2.bandwidth || 0) / 1000) + 'k');
              if (!seen[lbl2]) {
                seen[lbl2] = true;
                list.push({ label: lbl2, sort: lv2.height || 0, height: lv2.height, type: 'vjs' });
              }
            }
          }
        }
        list.sort(function(a, b) { return b.sort - a.sort; });
        return list;
      }

      function applyQuality(choice) {
        selectedQuality = choice.label;
        if (choice.type === 'hls' && window.__gbHls) {
          window.__gbHls.currentLevel = choice.label === 'Auto' ? -1 : choice.idx;
        } else if (window.videojs && window.videojs.getAllPlayers) {
          var vp = window.videojs.getAllPlayers()[0];
          if (vp && typeof vp.qualityLevels === 'function') {
            var ql = vp.qualityLevels();
            for (var i = 0; i < ql.length; i++) {
              ql[i].enabled = choice.label === 'Auto' ? true : (ql[i].height === choice.height);
            }
          }
        }
      }

      function renderSettingsMenu() {
        if (activeSettingsPage === 'main') {
          var spdLabel = selectedSpeed === 1 ? 'Normal' : (selectedSpeed + 'x');
          settingsMenu.innerHTML = [
            '<button class="nt-menu-item" data-nt-page="speed" type="button">',
              '<span class="nt-menu-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg><span>Speed</span></span>',
              '<span class="nt-menu-right"><span>' + spdLabel + '</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg></span>',
            '</button>',
            '<button class="nt-menu-item" data-nt-page="quality" type="button">',
              '<span class="nt-menu-left"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="5" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/></svg><span>Quality</span></span>',
              '<span class="nt-menu-right"><span>' + selectedQuality + '</span><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg></span>',
            '</button>'
          ].join('');
        } else if (activeSettingsPage === 'speed') {
          var speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
          var html = '<button class="nt-menu-item" data-nt-page="main" type="button"><span class="nt-menu-left"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg><span>Speed</span></span></button><div class="nt-divider"></div>';
          speeds.forEach(function(r) {
            var active = Math.abs(selectedSpeed - r) < 0.01;
            html += '<button class="nt-radio-item' + (active ? ' nt-active' : '') + '" data-nt-speed="' + r + '" type="button"><span class="nt-radio-dot"></span><span>' + (r === 1 ? 'Normal' : (r + 'x')) + '</span></button>';
          });
          settingsMenu.innerHTML = html;
        } else if (activeSettingsPage === 'quality') {
          var quals = [{ label: 'Auto', type: window.__gbHls ? 'hls' : 'vjs' }].concat(getQualityLabels());
          var qHtml = '<button class="nt-menu-item" data-nt-page="main" type="button"><span class="nt-menu-left"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg><span>Quality</span></span></button><div class="nt-divider"></div>';
          quals.forEach(function(q, i) {
            var active = selectedQuality === q.label;
            qHtml += '<button class="nt-radio-item' + (active ? ' nt-active' : '') + '" data-nt-qidx="' + i + '" type="button"><span class="nt-radio-dot"></span><span>' + q.label + '</span></button>';
          });
          settingsMenu._quals = quals;
          settingsMenu.innerHTML = qHtml;
        }
      }

      settingsMenu.addEventListener('click', function(e) {
        e.stopPropagation();
        var pageBtn = e.target.closest('[data-nt-page]');
        if (pageBtn) {
          activeSettingsPage = pageBtn.getAttribute('data-nt-page');
          renderSettingsMenu();
          return;
        }
        var spdBtn = e.target.closest('[data-nt-speed]');
        if (spdBtn) {
          selectedSpeed = parseFloat(spdBtn.getAttribute('data-nt-speed')) || 1;
          video.playbackRate = selectedSpeed;
          settingsMenu.classList.remove('nt-open');
          showHud();
          return;
        }
        var qBtn = e.target.closest('[data-nt-qidx]');
        if (qBtn && settingsMenu._quals) {
          var idx = parseInt(qBtn.getAttribute('data-nt-qidx'), 10);
          var chosen = settingsMenu._quals[idx];
          if (chosen) applyQuality(chosen);
          settingsMenu.classList.remove('nt-open');
          showHud();
        }
      });

      var savedVol = parseFloat(localStorage.getItem('videoVolume') || '1');
      if (isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) {
        video.volume = savedVol;
      }

      function updateProgressUI() {
        var dur = video.duration;
        var cur = video.currentTime || 0;
        curEl.textContent = fmtTime(cur);
        if (isFinite(dur) && dur > 0) {
          durEl.textContent = fmtTime(dur);
          var pct = Math.max(0, Math.min(100, (cur / dur) * 100));
          progress.value = String(Math.round((cur / dur) * 1000));
          progress.style.setProperty('--nt-played', pct.toFixed(2) + '%');
          var bufPct = pct;
          try {
            if (video.buffered && video.buffered.length > 0) {
              var bufEnd = video.buffered.end(video.buffered.length - 1);
              bufPct = Math.max(pct, Math.min(100, (bufEnd / dur) * 100));
            }
          } catch (e) {}
          progress.style.setProperty('--nt-buf', bufPct.toFixed(2) + '%');
        } else {
          durEl.textContent = ctx.isLive ? 'LIVE' : '0:00';
        }
      }

      function handleStreamDead(errCode) {
        if (window.__gbStreamDead) return;
        window.__gbStreamDead = true;
        clearTimeout(stallTimer);
        spinner.classList.remove('nt-show');
        postParent('GB_PLAYER_STREAM_FAILED', { code: errCode || 0, needsAuth: true });
      }
      window.__gbReportStreamError = handleStreamDead;

      var stallTimer = setTimeout(function() {
        var dur = video.duration;
        if (video.readyState === 0 && (video.currentTime || 0) === 0 && (!isFinite(dur) || dur <= 0)) {
          handleStreamDead(408);
        }
      }, 22000);

      function clearStallIfReady() {
        if (video.readyState >= 1 || (video.currentTime || 0) > 0 || (isFinite(video.duration) && video.duration > 0)) {
          clearTimeout(stallTimer);
        }
      }

      function setBuffering(isBuf) {
        if (window.__gbStreamDead) {
          spinner.classList.remove('nt-show');
          return;
        }
        if (isBuf && !video.paused && !video.ended) spinner.classList.add('nt-show');
        else spinner.classList.remove('nt-show');
      }

      video.addEventListener('play', function() { syncPlayIcon(); setBuffering(false); clearStallIfReady(); });
      video.addEventListener('pause', function() { syncPlayIcon(); setBuffering(false); });
      video.addEventListener('playing', function() { syncPlayIcon(); setBuffering(false); clearStallIfReady(); });
      video.addEventListener('loadedmetadata', clearStallIfReady);
      video.addEventListener('canplay', function() { setBuffering(false); clearStallIfReady(); });
      video.addEventListener('seeked', function() { setBuffering(false); updateProgressUI(); });
      video.addEventListener('waiting', function() { setBuffering(true); });
      video.addEventListener('stalled', function() { setBuffering(true); });
      video.addEventListener('error', function() { handleStreamDead(0); });
      video.addEventListener('timeupdate', function() { updateProgressUI(); clearStallIfReady(); });
      video.addEventListener('progress', updateProgressUI);
      video.addEventListener('durationchange', function() { updateProgressUI(); clearStallIfReady(); });
      video.addEventListener('volumechange', syncMuteIcon);

      progress.addEventListener('input', function(e) {
        e.stopPropagation();
        var dur = video.duration;
        if (isFinite(dur) && dur > 0) {
          video.currentTime = (parseFloat(progress.value) / 1000) * dur;
          updateProgressUI();
        }
        showHud();
      });

      playBtn.addEventListener('click', function(e) { e.stopPropagation(); togglePlay(); });
      rwBtn.addEventListener('click', function(e) { e.stopPropagation(); seekBy(-10); });
      fwBtn.addEventListener('click', function(e) { e.stopPropagation(); seekBy(10); });

      muteBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        video.muted = !video.muted;
        if (!video.muted && video.volume === 0) video.volume = 1;
        syncMuteIcon();
        showHud();
      });

      volSlider.addEventListener('input', function(e) {
        e.stopPropagation();
        var v = parseFloat(volSlider.value);
        video.volume = v;
        video.muted = v === 0;
        try { localStorage.setItem('videoVolume', String(v)); } catch (err) {}
        syncMuteIcon();
        showHud();
      });

      settingsBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        moreMenu.classList.remove('nt-open');
        var opening = !settingsMenu.classList.contains('nt-open');
        if (opening) {
          activeSettingsPage = 'main';
          renderSettingsMenu();
          settingsMenu.classList.add('nt-open');
        } else {
          settingsMenu.classList.remove('nt-open');
        }
        showHud();
      });

      moreBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        settingsMenu.classList.remove('nt-open');
        moreMenu.classList.toggle('nt-open');
        showHud();
      });

      backBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        postParent('GB_PLAYER_BACK');
      });

      optReload.addEventListener('click', function(e) {
        e.stopPropagation();
        moreMenu.classList.remove('nt-open');
        postParent('GB_PLAYER_RELOAD');
      });

      optNotes.addEventListener('click', function(e) {
        e.stopPropagation();
        moreMenu.classList.remove('nt-open');
        postParent('GB_PLAYER_OPEN_NOTES');
      });

      optPlaylist.addEventListener('click', function(e) {
        e.stopPropagation();
        moreMenu.classList.remove('nt-open');
        postParent('GB_PLAYER_OPEN_PLAYLIST');
      });

      fsBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        postParent('GB_PLAYER_FULLSCREEN');
        if (window.self === window.top) {
          if (document.fullscreenElement) document.exitFullscreen().catch(function(){});
          else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(function(){});
        }
        showHud();
      });

      var lastTapTime = 0;
      var tapTimer = null;
      gestureLayer.addEventListener('pointerup', function(e) {
        moreMenu.classList.remove('nt-open');
        settingsMenu.classList.remove('nt-open');
        var now = Date.now();
        var rect = gestureLayer.getBoundingClientRect();
        var relX = (e.clientX - rect.left) / Math.max(1, rect.width);

        if (now - lastTapTime < 260) {
          clearTimeout(tapTimer);
          lastTapTime = 0;
          if (relX < 0.35) seekBy(-10);
          else if (relX > 0.65) seekBy(10);
          else fsBtn.click();
          return;
        }
        lastTapTime = now;
        var pt = e.pointerType;
        tapTimer = setTimeout(function() {
          if (pt === 'touch' && overlay.classList.contains('nt-hud-hidden')) {
            showHud();
          } else {
            togglePlay();
          }
        }, 230);
      });

      overlay.addEventListener('pointermove', function() { showHud(); });

      window.addEventListener('keydown', function(e) {
        if (e.target && ['INPUT', 'TEXTAREA'].indexOf(e.target.tagName) !== -1) return;
        var key = (e.key || '').toLowerCase();
        if (key === 'arrowleft' || key === 'j') {
          e.preventDefault(); seekBy(-10);
        } else if (key === 'arrowright' || key === 'l') {
          e.preventDefault(); seekBy(10);
        } else if (e.key === ' ' || key === 'k') {
          e.preventDefault(); togglePlay();
        } else if (key === 'm') {
          e.preventDefault(); muteBtn.click();
        } else if (key === 'f') {
          e.preventDefault(); fsBtn.click();
        }
      });

      syncPlayIcon();
      syncMuteIcon();
      updateProgressUI();
      window.__ntSyncContext();
      showHud();
      postParent('GB_PLAYER_UI_READY');
    }

    var waitStart = Date.now();
    function waitForVideo() {
      var video = document.querySelector('video');
      if (video) {
        mountNtHud(video);
        return;
      }
      if (Date.now() - waitStart > 20000) {
        postParent('GB_PLAYER_STREAM_FAILED', { code: 408, needsAuth: true });
        return;
      }
      setTimeout(waitForVideo, 120);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', waitForVideo);
    else waitForVideo();
  })();
</script>`;
}

function extractYoutubeVideoId(rawUrl: string): string {
  const s = (rawUrl || '').trim();
  if (!s) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtu.be')) {
      return u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = u.pathname.match(/\/(?:embed|live|shorts|v)\/([a-zA-Z0-9_-]{6,})/);
      if (m) return m[1];
    }
  } catch {
    // ignore invalid URL
  }
  return '';
}

function renderLocalYoutubePlayerHtml(ytUrlOrId: string, isLive: boolean): string {
  const vid = extractYoutubeVideoId(ytUrlOrId);
  const embedSrc = vid
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`
    : ytUrlOrId;
  const safeSrc = JSON.stringify(embedSrc);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GB STUDY Live Player</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; color: #fff; font-family: system-ui, sans-serif; overflow: hidden; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
    .live-pill { position: fixed; top: 14px; left: 68px; z-index: 20; background: #dc2626; color: #fff; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 999px; letter-spacing: 0.06em; pointer-events: none; }
  </style>
</head>
<body>
  ${isLive ? '<div class="live-pill">LIVE</div>' : ''}
  <iframe id="yt" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>
  <script>
    document.getElementById('yt').src = ${safeSrc};
  </script>
</body>
</html>`;
}

function renderLocalEmbedPlayerHtml(embedUrl: string): string {
  const safeSrc = JSON.stringify(embedUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GB STUDY Player</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; color: #fff; font-family: system-ui, sans-serif; overflow: hidden; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
  </style>
</head>
<body>
  <iframe id="emb" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>
  <script>
    document.getElementById('emb').src = ${safeSrc};
  </script>
</body>
</html>`;
}

function renderLocalHlsPlayerHtml(hlsUrl: string, isLive: boolean): string {
  const safeUrl = JSON.stringify(hlsUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GB STUDY Player</title>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.8/hls.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; color: #fff; font-family: system-ui, sans-serif; overflow: hidden; }
    .wrap { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    video { width: 100%; height: 100%; max-height: 100dvh; background: #000; object-fit: contain; }
  </style>
</head>
<body>
  <div class="wrap">
    <video id="video" autoplay playsinline controlsList="nodownload"></video>
  </div>
  <script>
    window.__gbIsLive = ${isLive ? 'true' : 'false'};
    (function() {
      var video = document.getElementById('video');
      var src = ${safeUrl};
      if (window.Hls && window.Hls.isSupported()) {
        var hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: ${isLive ? 'true' : 'false'},
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          maxBufferLength: 30,
          manifestLoadingTimeOut: 15000,
          manifestLoadingMaxRetry: 5,
          manifestLoadingRetryDelay: 1200,
          levelLoadingMaxRetry: 5,
          fragLoadingMaxRetry: 6,
          fragLoadingRetryDelay: 1000,
          backBufferLength: 60
        });
        window.__gbHls = hls;
        var recoverAttempts = 0;
        var maxRecover = ${isLive ? 6 : 4};
        hls.on(window.Hls.Events.ERROR, function(_ev, data) {
          if (data && data.fatal) {
            var code = (data.response && data.response.code) || 0;
            if (code === 403 || code === 410 || (code === 404 && !${isLive ? 'true' : 'false'}) || recoverAttempts >= maxRecover) {
              try { hls.destroy(); } catch (e) {}
              if (window.__gbReportStreamError) window.__gbReportStreamError(code);
              else {
                try { window.parent.postMessage({ type: 'GB_PLAYER_STREAM_FAILED', code: code, needsAuth: true }, '*'); } catch (e) {}
              }
              return;
            }
            recoverAttempts += 1;
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
              setTimeout(function() {
                try { hls.startLoad(); } catch (e) {}
              }, ${isLive ? 1200 : 600});
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            }
          }
        });
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, function() {
          video.play().catch(function(){});
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
        video.addEventListener('loadedmetadata', function() {
          video.play().catch(function(){});
        });
        video.addEventListener('error', function() {
          if (window.__gbReportStreamError) window.__gbReportStreamError(0);
        });
      } else {
        setTimeout(function() {
          if (window.__gbReportStreamError) window.__gbReportStreamError(0);
          else {
            try { window.parent.postMessage({ type: 'GB_PLAYER_STREAM_FAILED', code: 0, needsAuth: true }, '*'); } catch (e) {}
          }
        }, 400);
      }
    })();
  </script>
  ${buildGbStudyAddonHtml()}
</body>
</html>`;
}

function parseRawJsonBody(req: Request): { payload: any; wasEncrypted: boolean } {
  const rawStr = Buffer.isBuffer(req.body)
    ? req.body.toString('utf8')
    : typeof req.body === 'string'
      ? req.body
      : JSON.stringify(req.body || {});
  try {
    const parsed = JSON.parse(rawStr || '{}');
    const wasEncrypted = !!(parsed && typeof parsed === 'object' && parsed._enc === 1);
    return {
      payload: wasEncrypted ? decryptPayload(parsed) : parsed,
      wasEncrypted,
    };
  } catch {
    return { payload: {}, wasEncrypted: false };
  }
}

function sendAuthResponse(req: Request, res: Response, status: number, data: any, preferEncrypted: boolean) {
  const cleaned = rebrandSafeStrings(data);
  const shouldEncrypt = preferEncrypted || req.headers['x-spidy-e2ee-req'] === '1';
  return res.status(status).json(shouldEncrypt ? encryptPayload(cleaned) : cleaned);
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '';
}

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const isDev = process.env.NODE_ENV !== 'production';

// Security headers & strict iframe embedding protection (GB STUDY Shield)
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "frame-ancestors 'self' https://gbstudypw.pages.dev https://*.gbstudypw.pages.dev https://gbstudytb.pages.dev http://localhost:* http://127.0.0.1:*;"
  );
  next();
});

// Cryptographic domain, origin, brand/logo integrity & anti-clone shield for API routes
app.use(['/api/v1', '/batches.json'], (req, res, next) => {
  if (!SERVER_LOGO_INTACT) {
    return res.status(403).json({
      success: false,
      error: 'Brand or asset integrity check failed. Unauthorized modification blocked.',
    });
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).hostname;
      if (!isAllowedClientHost(originHost)) {
        return res.status(403).json({ success: false, error: 'Unauthorized origin blocked' });
      }
    } catch {
      return res.status(403).json({ success: false, error: 'Invalid origin blocked' });
    }
  }

  const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  if (refererHeader) {
    try {
      const refHost = new URL(refererHeader).hostname;
      if (!isAllowedClientHost(refHost)) {
        return res.status(403).json({ success: false, error: 'Unauthorized referer blocked' });
      }
    } catch {
      return res.status(403).json({ success: false, error: 'Invalid referer blocked' });
    }
  }

  const gbNonce = typeof req.headers['x-gb-nonce'] === 'string' ? req.headers['x-gb-nonce'] : '';
  const gbSig = typeof req.headers['x-gb-sig'] === 'string' ? req.headers['x-gb-sig'] : '';
  const gbBrand = typeof req.headers['x-gb-dom-brand'] === 'string' ? req.headers['x-gb-dom-brand'] : '';
  const gbLogoSha = typeof req.headers['x-gb-logo-sha'] === 'string' ? req.headers['x-gb-logo-sha'] : '';
  const hasAnyShieldHeader = !!(gbNonce || gbSig || gbBrand || gbLogoSha);

  const reqPath = req.originalUrl.split('?')[0];
  const isProtectedPost =
    req.method.toUpperCase() === 'POST' &&
    (reqPath === '/api/v1/tb/create-stream-ticket' ||
      reqPath === '/api/v1/tb/save-student-session' ||
      reqPath.startsWith('/api/v1/tb/tests/') ||
      reqPath.startsWith('/api/v1/student-auth/') ||
      reqPath.startsWith('/api/v1/tb-auth/'));

  const isClearanceRequiredApi =
    isProtectedPost ||
    reqPath === '/api/v1/tb/create-stream-ticket' ||
    reqPath === '/api/v1/tb/shared-session' ||
    reqPath === '/api/v1/tb/save-student-session' ||
    reqPath.startsWith('/api/v1/tb/tests') ||
    reqPath.startsWith('/api/v1/student-auth/') ||
    reqPath.startsWith('/api/v1/tb-auth/') ||
    reqPath.startsWith('/api/v1/category/tree-user/') ||
    reqPath.startsWith('/api/v1/category/folder/') ||
    reqPath === '/api/v1/tb/active-live-streams' ||
    reqPath === '/batches.json';

  if (hasAnyShieldHeader || isClearanceRequiredApi) {
    if (gbBrand !== OFFICIAL_BRAND || gbLogoSha !== OFFICIAL_LOGO_SHA256) {
      return res.status(403).json({
        success: false,
        error: 'GB STUDY brand integrity verification failed. Unauthorized origin blocked.',
      });
    }
    const expectedSig = signGbRequestServer(reqPath, gbNonce);
    if (!gbNonce || gbSig !== expectedSig) {
      return res.status(403).json({
        success: false,
        error: 'Unauthorized cryptographic signature rejected.',
      });
    }
  }

  const clientIp = getClientIp(req) || 'unknown';
  if (reqPath === '/api/v1/security/challenge' || reqPath === '/api/v1/security/verify-human') {
    if (!checkRateLimit(`sec:${clientIp}`, 40, 60 * 1000)) {
      return res.status(429).json({ success: false, error: 'Too many verification attempts.' });
    }
    return next();
  }

  if (isClearanceRequiredApi) {
    const cookies = parseCookieHeader(req.headers.cookie);
    const clearanceHeader =
      typeof req.headers['x-gb-clearance'] === 'string' ? req.headers['x-gb-clearance'] : '';
    if (!verifyClearanceToken(clearanceHeader) && !verifyClearanceToken(cookies['gb_clearance'])) {
      // Return HTTP 428 instead of 403 so reverse proxies (nginx error_page 403) do not strip JSON needsSecurityCheck
      return res.status(428).json({
        success: false,
        needsSecurityCheck: true,
        error: 'Cloud security verification required.',
      });
    }
  }

  const isStudentLoginRequiredApi =
    reqPath === '/batches.json' ||
    reqPath.startsWith('/api/v1/category/tree-user/') ||
    reqPath.startsWith('/api/v1/category/folder/') ||
    reqPath.startsWith('/api/v1/tb/tests') ||
    reqPath === '/api/v1/tb/active-live-streams' ||
    reqPath === '/api/v1/tb/create-stream-ticket' ||
    reqPath === '/api/v1/pdf-proxy';

  const studentSession = resolveStudentSession(req);
  if (isStudentLoginRequiredApi && !studentSession) {
    return res.status(401).json({
      success: false,
      needsStudentLogin: true,
      error: 'Please log in as a student to access free batches and classes.',
    });
  }

  const rateIdentity = studentSession ? studentSession.student.id : clientIp;

  if (reqPath.startsWith('/api/v1/student-auth/')) {
    if (!checkRateLimit(`stuauth:${clientIp}`, 35, 5 * 60 * 1000)) {
      return res.status(429).json({
        success: false,
        message: 'बहुत अधिक प्रयास किए गए। कृपया थोड़ी देर बाद प्रयास करें।',
      });
    }
  } else if (reqPath.startsWith('/api/v1/tb-auth/')) {
    if (!checkRateLimit(`auth:${clientIp}`, 20, 5 * 60 * 1000)) {
      return res.status(429).json({
        success: false,
        message: 'बहुत अधिक प्रयास किए गए। कृपया कुछ मिनट बाद प्रयास करें।',
      });
    }
  } else if (reqPath === '/api/v1/tb/create-stream-ticket') {
    if (!checkRateLimit(`ticket:${rateIdentity}`, 60, 60 * 1000)) {
      return res.status(429).json({ success: false, error: 'Too many stream requests. Please slow down.' });
    }
  } else if (reqPath.startsWith('/api/v1/tb/tests')) {
    if (!checkRateLimit(`tests:${rateIdentity}`, 60, 60 * 1000)) {
      return res.status(429).json({ success: false, error: 'Too many test requests. Please wait a moment.' });
    }
  } else if (reqPath === '/api/v1/pdf-proxy') {
    if (!checkRateLimit(`pdf:${rateIdentity}`, 60, 60 * 1000)) {
      return res.status(429).json({ success: false, error: 'Too many document requests.' });
    }
  }

  resolveRequestTbSession(req);
  next();
});

// Raw body for encrypted/binary proxied routes
app.use(['/api', '/vg', '/batches.json'], express.raw({ type: '*/*', limit: '50mb' }));

// Human / Bot Security Gate endpoints (Proof-of-Work verification)
app.get('/api/v1/security/challenge', (req: Request, res: Response) => {
  const nonce = crypto.randomBytes(16).toString('hex');
  const ts = Date.now();
  const difficulty = 2;
  const challengeSig = hmacHex(`CHAL:${nonce}:${ts}:${difficulty}`);
  return sendAuthResponse(
    req,
    res,
    200,
    { success: true, nonce, ts, difficulty, challengeSig },
    false
  );
});

app.post('/api/v1/security/verify-human', (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const nonce = String(payload?.nonce || '');
  const ts = Number(payload?.ts || 0);
  const difficulty = Number(payload?.difficulty || 2);
  const challengeSig = String(payload?.challengeSig || '');
  const solution = String(payload?.solution || '');

  if (!nonce || !ts || !challengeSig || !solution || Date.now() - ts > 2 * 60 * 1000) {
    return sendAuthResponse(
      req,
      res,
      403,
      { success: false, verified: false, error: 'Security challenge expired. Please retry.' },
      wasEncrypted
    );
  }

  if (payload?.automatedFlag === 1) {
    return sendAuthResponse(
      req,
      res,
      403,
      { success: false, verified: false, error: 'Automated bot environment blocked.' },
      wasEncrypted
    );
  }

  const expectedSig = hmacHex(`CHAL:${nonce}:${ts}:${difficulty}`);
  if (challengeSig !== expectedSig) {
    return sendAuthResponse(
      req,
      res,
      403,
      { success: false, verified: false, error: 'Invalid challenge signature.' },
      wasEncrypted
    );
  }

  const digest = crypto.createHash('sha256').update(`${nonce}:${solution}`).digest('hex');
  const prefix = '0'.repeat(Math.max(1, Math.min(4, difficulty)));
  if (!digest.startsWith(prefix)) {
    return sendAuthResponse(
      req,
      res,
      403,
      { success: false, verified: false, error: 'Bot verification proof invalid.' },
      wasEncrypted
    );
  }

  const clearanceToken = issueClearanceToken();
  const isHttps =
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';
  res.setHeader(
    'Set-Cookie',
    `gb_clearance=${encodeURIComponent(clearanceToken)}; Path=/; Max-Age=86400; HttpOnly; ${
      isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax'
    }`
  );

  return sendAuthResponse(
    req,
    res,
    200,
    { success: true, verified: true, clearanceToken },
    wasEncrypted
  );
});

// Local system config — 100% independent of upstream website (never enables keygen or anti-inspect lockouts)
app.get('/api/v1/system/config', (req: Request, res: Response) => {
  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: true,
      keyGeneratorEnabled: false,
      antiInspectEnabled: false,
      telegramModalEnabled: false,
      announcementText: '',
    },
    false
  );
});

// StudyX-style Free Student Login & Profile Session endpoints (100% free access to all batches)
app.get('/api/v1/student-auth/session', (req: Request, res: Response) => {
  const existing = resolveStudentSession(req);
  if (!existing) {
    return sendAuthResponse(req, res, 200, { success: true, loggedIn: false, student: null }, false);
  }
  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: true,
      loggedIn: true,
      student: existing.student,
      studentToken: existing.token,
    },
    false
  );
});

app.post('/api/v1/student-auth/login', (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const fullName = String(payload?.fullName || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  const rawClass = String(payload?.classKey || 'all').trim();
  const classKey = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : 'all';

  if (fullName.length < 2) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'कृपया अपना सही नाम दर्ज करें (कम से कम 2 अक्षर)' },
      wasEncrypted
    );
  }

  if (cleanMobile.length !== 10 || /^(\d)\1{9}$/.test(cleanMobile)) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें' },
      wasEncrypted
    );
  }

  const student: StudentSessionPayload = {
    id: `stu_${hmacHex(`STU:${cleanMobile}`).slice(0, 12)}`,
    name: fullName,
    classKey,
    mobileHint: `******${cleanMobile.slice(-4)}`,
  };

  const studentToken = signStatelessToken('gbstu', {
    ...student,
    exp: Date.now() + 365 * 86400 * 1000,
  });
  issueStudentCookieHeader(req, res, studentToken);

  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: true,
      loggedIn: true,
      student,
      studentToken,
    },
    wasEncrypted
  );
});

app.post('/api/v1/student-auth/update-profile', (req: Request, res: Response) => {
  const existing = resolveStudentSession(req);
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  if (!existing) {
    return sendAuthResponse(
      req,
      res,
      401,
      { success: false, needsStudentLogin: true, message: 'कृपया पहले छात्र लॉगिन करें' },
      wasEncrypted
    );
  }
  const fullName = String(payload?.fullName || existing.student.name)
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 30);
  const rawClass = String(payload?.classKey || existing.student.classKey || 'all').trim();
  const classKey = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : existing.student.classKey;

  if (fullName.length < 2) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'कृपया कम से कम 2 अक्षर का नाम दर्ज करें' },
      wasEncrypted
    );
  }

  const updated: StudentSessionPayload = {
    ...existing.student,
    name: fullName,
    classKey,
  };
  const studentToken = signStatelessToken('gbstu', {
    ...updated,
    ...(existing.tbToken ? { tbToken: existing.tbToken } : {}),
    exp: Date.now() + 365 * 86400 * 1000,
  });
  issueStudentCookieHeader(req, res, studentToken);

  return sendAuthResponse(
    req,
    res,
    200,
    { success: true, loggedIn: true, student: updated, studentToken },
    wasEncrypted
  );
});

app.post('/api/v1/student-auth/logout', (req: Request, res: Response) => {
  const { wasEncrypted } = parseRawJsonBody(req);
  clearStudentCookieHeader(req, res);
  return sendAuthResponse(req, res, 200, { success: true, loggedIn: false }, wasEncrypted);
});

// Direct Target Board OTP & Auth handlers (every student logs in with own mobile + SMS OTP; 100% free access)
app.post('/api/v1/tb-auth/send-otp', async (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  if (cleanMobile.length !== 10 || /^(\d)\1{9}$/.test(cleanMobile)) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें' },
      wasEncrypted
    );
  }

  try {
    const directRes = await fetchWithTimeout(
      `${TB_DIRECT_API}/auth/send-otp`,
      {
        method: 'POST',
        headers: makeTbDirectHeaders(),
        body: JSON.stringify({ mobile: cleanMobile }),
      },
      10000
    );
    const directText = await directRes.text();
    let directData: any = {};
    try {
      directData = JSON.parse(directText);
    } catch {
      directData = {};
    }

    if (directRes.ok) {
      return sendAuthResponse(
        req,
        res,
        200,
        {
          success: true,
          smsSent: true,
          isLocked: false,
          lockedMobileHint: '',
          message: 'OTP आपके मोबाइल पर SMS द्वारा भेज दिया गया है!',
        },
        wasEncrypted
      );
    }

    if (directRes.status === 429) {
      return sendAuthResponse(
        req,
        res,
        200,
        {
          success: true,
          alreadySent: true,
          message: 'OTP पहले ही भेजा जा चुका है! कृपया SMS जांचें या 60 सेकंड बाद Resend करें।',
        },
        wasEncrypted
      );
    }

    if (directRes.status >= 400 && directRes.status < 500) {
      const safeStatus = directRes.status === 403 ? 400 : directRes.status;
      return sendAuthResponse(
        req,
        res,
        safeStatus,
        {
          success: false,
          message: directData?.message || directData?.error || 'OTP भेजने में त्रुटि हुई',
        },
        wasEncrypted
      );
    }
  } catch (err: any) {
    console.error('Direct send-otp error:', err?.message || err);
  }

  return sendAuthResponse(
    req,
    res,
    502,
    { success: false, message: 'OTP सर्वर से संपर्क नहीं हो पा रहा है। कृपया कुछ देर बाद पुनः प्रयास करें।' },
    wasEncrypted
  );
});

app.post('/api/v1/tb-auth/verify-otp', async (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  const code = String(payload?.code || '').replace(/[^0-9]/g, '').trim();

  if (cleanMobile.length !== 10 || /^(\d)\1{9}$/.test(cleanMobile) || code.length !== 6) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'कृपया सही मोबाइल नंबर और 6 अंकों का OTP दर्ज करें' },
      wasEncrypted
    );
  }

  try {
    const directRes = await fetchWithTimeout(
      `${TB_DIRECT_API}/auth/verify-otp`,
      {
        method: 'POST',
        headers: makeTbDirectHeaders(),
        body: JSON.stringify({ mobile: cleanMobile, code }),
      },
      10000
    );
    const directText = await directRes.text();
    let directData: any = {};
    try {
      directData = JSON.parse(directText);
    } catch {
      console.warn('Non-JSON verify-otp response:', directRes.status, directText.slice(0, 180));
      directData = {};
    }

    const token =
      directData?.token || directData?.accessToken || directData?.data?.token || directData?.data?.accessToken || '';
    const tempToken = directData?.tempToken || directData?.data?.tempToken || '';
    const userObj = directData?.user || directData?.data?.user;
    const sessionId = directData?.sessionId || directData?.data?.sessionId || '';

    if (directRes.ok) {
      if (tempToken && !token) {
        return sendAuthResponse(
          req,
          res,
          200,
          {
            success: true,
            isNewUser: true,
            tempToken,
          },
          wasEncrypted
        );
      }
      if (token) {
        persistSharedSession({
          token,
          user: userObj,
          mobile: cleanMobile,
          sessionId,
        });
      }
      const { student, studentToken } = buildStudentSessionFromTbOtp(req, res, {
        mobile: cleanMobile,
        tbToken: token,
        userObj,
      });
      lastBatchesLiveSyncAt = 0;
      cachedLiveStreamsAt = 0;
      lastTreesFullSyncAt = 0;
      treeFreshAt.clear();
      void syncAllTreesInBackground(true);
      return sendAuthResponse(
        req,
        res,
        200,
        {
          success: true,
          authenticated: true,
          loggedIn: true,
          student,
          studentToken,
          isLocked: false,
          lockedMobileHint: '',
        },
        wasEncrypted
      );
    }

    if (directRes.status >= 400 && directRes.status < 500) {
      const safeStatus = directRes.status === 403 ? 400 : directRes.status;
      return sendAuthResponse(
        req,
        res,
        safeStatus,
        {
          success: false,
          message:
            directData?.message ||
            directData?.error ||
            (directRes.status === 403
              ? 'OTP सत्यापन अस्थायी रूप से अस्वीकृत हुआ। कृपया नया OTP मंगाकर पुनः प्रयास करें।'
              : 'गलत OTP कोड। कृपया सही OTP दर्ज करें।'),
        },
        wasEncrypted
      );
    }
  } catch (err: any) {
    console.error('Direct verify-otp error:', err?.message || err);
  }

  return sendAuthResponse(
    req,
    res,
    502,
    { success: false, message: 'OTP सत्यापन में त्रुटि हुई। कृपया पुनः प्रयास करें।' },
    wasEncrypted
  );
});

app.post('/api/v1/tb-auth/complete-registration', async (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  const tempToken = String(payload?.tempToken || '').trim();
  const fullName = String(payload?.fullName || '').trim();
  const classId = String(payload?.classId || '6963936ceefd2beed5d5119b');
  const stateBoardId = String(payload?.stateBoardId || '6963925feefd2beed5d50f7b');
  const mediumId = String(payload?.mediumId || '696398c0eefd2beed5d51922');
  const city = String(payload?.city || 'Patna');

  if (tempToken && fullName) {
    try {
      const step1 = await fetchWithTimeout(
        `${TB_DIRECT_API}/auth/register-step-1`,
        {
          method: 'POST',
          headers: makeTbDirectHeaders({ Authorization: `Bearer ${tempToken}` }),
          body: JSON.stringify({ fullName }),
        },
        10000
      );

      if (step1.ok) {
        const step2 = await fetchWithTimeout(
          `${TB_DIRECT_API}/auth/register-step-2`,
          {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: `Bearer ${tempToken}` }),
            body: JSON.stringify({ classId, stateBoardId, mediumId, city }),
          },
          10000
        );
        const step2Data: any = await step2.json().catch(() => ({}));
        const step2Token =
          step2Data?.token || step2Data?.accessToken || step2Data?.data?.token || '';
        const step2User = step2Data?.user || step2Data?.data?.user;
        if (step2.ok && (step2Token || step2User)) {
          const finalToken = step2Token || tempToken;
          persistSharedSession({
            token: finalToken,
            user: step2User || { fullName },
            mobile: cleanMobile,
          });
          const { student, studentToken } = buildStudentSessionFromTbOtp(req, res, {
            mobile: cleanMobile,
            tbToken: finalToken,
            userObj: step2User,
            fullName,
          });
          lastBatchesLiveSyncAt = 0;
          cachedLiveStreamsAt = 0;
          lastTreesFullSyncAt = 0;
          treeFreshAt.clear();
          void syncAllTreesInBackground(true);
          return sendAuthResponse(
            req,
            res,
            200,
            {
              success: true,
              authenticated: true,
              loggedIn: true,
              student,
              studentToken,
              isLocked: false,
              lockedMobileHint: '',
            },
            wasEncrypted
          );
        }
      }
    } catch (err: any) {
      console.error('Direct complete-registration error:', err?.message || err);
    }
  }

  return sendAuthResponse(
    req,
    res,
    502,
    { success: false, message: 'पंजीकरण पूरा नहीं हो सका। कृपया पुनः प्रयास करें।' },
    wasEncrypted
  );
});

// Privacy-hardened shared session endpoint: NEVER exposes token, name, email, or full mobile number to browsers
app.get('/api/v1/tb/shared-session', (req: Request, res: Response) => {
  const effectiveTok = resolveRequestTbSession(req);
  const hasSession = !!(effectiveTok && effectiveTok.length > 20);
  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: true,
      hasSession,
      authenticated: hasSession,
      isLocked: false,
      lockedMobileHint: '',
    },
    false
  );
});

app.post('/api/v1/tb/save-student-session', async (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  const candidateToken = typeof payload?.token === 'string' ? payload.token.trim() : '';
  const candidateMobile = String(payload?.mobile ?? payload?.user?.mobile ?? '')
    .replace(/[^0-9]/g, '')
    .slice(-10);
  if (!isValidTargetBoardJwt(candidateToken, payload?.mobile ?? payload?.user?.mobile, payload?.sessionId)) {
    return sendAuthResponse(req, res, 200, { success: true, saved: false }, wasEncrypted);
  }
  try {
    const checkRes = await fetchWithTimeout(
      `${TB_DIRECT_API}/auth/user/details`,
      {
        headers: makeTbDirectHeaders({ Authorization: `Bearer ${candidateToken}` }),
      },
      5000
    );
    if (checkRes.status === 401 || checkRes.status === 403) {
      return sendAuthResponse(req, res, 200, { success: true, saved: false }, wasEncrypted);
    }
  } catch {
    // Allow saving if Target Board user check had a transient network issue, as JWT format already passed
  }

  const saved = persistSharedSession({
    token: candidateToken,
    user: payload?.user,
    mobile: candidateMobile,
    sessionId: payload?.sessionId,
  });
  if (saved) {
    issueAuthCookieHeaders(req, res, candidateToken, candidateMobile);
    lastBatchesLiveSyncAt = 0;
    cachedLiveStreamsAt = 0;
    lastTreesFullSyncAt = 0;
    treeFreshAt.clear();
    void syncAllTreesInBackground(true);
  }
  return sendAuthResponse(req, res, 200, { success: true, saved }, wasEncrypted);
});

let lastBatchesLiveSyncAt = 0;

function getLocalThumbFileMap(): Map<string, string> {
  const thumbMap = new Map<string, string>();
  try {
    const thumbDir = path.join(__dirname, 'public', 'batch_thumbs');
    if (fs.existsSync(thumbDir)) {
      for (const f of fs.readdirSync(thumbDir)) {
        const ext = path.extname(f).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
          thumbMap.set(path.basename(f, ext), `/batch_thumbs/${f}`);
        }
      }
    }
  } catch {
    // ignore
  }
  return thumbMap;
}

function normalizeStudyxThumbnail(rawThumb: any, rawId: string, _title: string, _classLabel: string, localThumbs: Map<string, string>): string {
  if (rawId && localThumbs.has(rawId)) {
    return localThumbs.get(rawId)!;
  }
  const s = typeof rawThumb === 'string' ? rawThumb.trim() : '';
  if (s.startsWith('/api/tb/image')) {
    const qIdx = s.indexOf('?');
    return qIdx !== -1 ? `/api/v1/tb-image${s.slice(qIdx)}&fallback=batch` : '/gb-study-banner.png';
  }
  if (!s || s.startsWith('/api/poster') || s.startsWith('/api/v1/gb-poster') || s === '/default-thumbnail.png') {
    return '/gb-study-banner.png';
  }
  if (s.startsWith('http://') || s.startsWith('https://')) {
    return `/api/v1/tb-image?url=${encodeURIComponent(s)}&fallback=batch`;
  }
  return s || '/gb-study-banner.png';
}

async function fetchStudyxBatches(): Promise<any[] | null> {
  try {
    const r = await fetchWithTimeout(
      `${STUDYX_BASE}/api/courses`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      },
      9000
    );
    if (!r.ok) return null;
    const json: any = await r.json().catch(() => null);
    const list = Array.isArray(json?.courses) ? json.courses : [];
    if (list.length === 0) return null;

    const localThumbs = getLocalThumbFileMap();
    const mapped = list
      .map((c: any) => {
        const rawSlug = String(c.id || c.slug || '').trim();
        const canonicalId = rawSlug.replace(/^tb-/i, '');
        if (!canonicalId) return null;
        const cleanTitle = rebrandText(String(c.title || c.name || 'Course Batch').trim());
        const classLabel = rebrandText(String(c.classLabel || '').trim());
        return {
          id: canonicalId,
          _id: canonicalId,
          sourceId: rawSlug,
          title: cleanTitle,
          thumbnail: normalizeStudyxThumbnail(c.thumbnail, canonicalId, cleanTitle, classLabel, localThumbs),
          category: c.category || '',
          classLabel,
        };
      })
      .filter(Boolean);

    if (mapped.length > 0) {
      const payload = { source: 'studyx', new: mapped };
      try {
        fs.mkdirSync(CATALOG_CACHE_DIR, { recursive: true });
        fs.writeFileSync(BATCHES_CACHE_FILE, JSON.stringify(payload), 'utf8');
      } catch {
        // ignore disk write error
      }
      return mapped;
    }
  } catch {
    // ignore fetch error
  }
  return null;
}

async function fetchStudyxCourseTree(courseId: string): Promise<any[] | null> {
  const canonicalId = courseId.replace(/^tb-/i, '').trim();
  const studyxCourseId = `tb-${canonicalId}`;
  const reqHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Accept: 'application/json',
  };

  try {
    const courseRes = await fetchWithTimeout(
      `${STUDYX_BASE}/api/courses/${encodeURIComponent(studyxCourseId)}`,
      { headers: reqHeaders },
      9000
    );
    if (!courseRes.ok) return null;
    const courseJson: any = await courseRes.json().catch(() => null);
    const topSubjects = Array.isArray(courseJson?.subjects) ? courseJson.subjects : [];
    if (topSubjects.length === 0) return [];

    const subjectDataMap = new Map<string, any>();
    const pendingIds: string[] = [];
    const seenIds = new Set<string>();

    for (const s of [...topSubjects].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))) {
      const sid = String(s?.id || '').trim();
      if (sid && !seenIds.has(sid)) {
        seenIds.add(sid);
        pendingIds.push(sid);
      }
    }

    let fetchedCount = 0;
    while (pendingIds.length > 0 && fetchedCount < 400) {
      const batch = pendingIds.splice(0, 8);
      const responses = await Promise.all(
        batch.map(async (sid) => {
          fetchedCount += 1;
          try {
            const sr = await fetchWithTimeout(
              `${STUDYX_BASE}/api/subjects/${encodeURIComponent(sid)}`,
              { headers: reqHeaders },
              9000
            );
            if (!sr.ok) return { sid, data: null };
            const sj: any = await sr.json().catch(() => null);
            return { sid, data: sj };
          } catch {
            return { sid, data: null };
          }
        })
      );

      for (const { sid, data } of responses) {
        if (!data) continue;
        subjectDataMap.set(sid, data);
        const subs = Array.isArray(data.subfolders) ? data.subfolders : [];
        for (const sub of subs) {
          const subId = String(sub?.id || '').trim();
          if (subId && !seenIds.has(subId)) {
            seenIds.add(subId);
            pendingIds.push(subId);
          }
        }
      }
    }

    const buildFolderFromSubject = (sid: string, fallbackName: string, ancestry: Set<string>): any | null => {
      if (ancestry.has(sid)) return null;
      const data = subjectDataMap.get(sid);
      if (!data) return null;

      const nextAncestry = new Set(ancestry);
      nextAncestry.add(sid);

      const children: any[] = [];
      const subfolders = [...(Array.isArray(data.subfolders) ? data.subfolders : [])].sort(
        (a: any, b: any) => (a.order ?? 0) - (b.order ?? 0)
      );
      for (const sub of subfolders) {
        const subId = String(sub?.id || '').trim();
        if (!subId) continue;
        const childNode = buildFolderFromSubject(subId, String(sub?.name || 'Subject'), nextAncestry);
        if (childNode) children.push(childNode);
      }

      const chapters = [...(Array.isArray(data.chapters) ? data.chapters : [])].sort(
        (a: any, b: any) => (a.order ?? 0) - (b.order ?? 0)
      );
      for (const ch of chapters) {
        const videos = [...(Array.isArray(ch.videos) ? ch.videos : [])]
          .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
          .map((v: any, idx: number) => ({
            _id: String(v.id || `${ch.id}:v${idx}`),
            title: rebrandText(String(v.title || 'Lecture Video').trim()),
            type: 'video',
            tpAssetId: String(v.assetId || '').trim(),
            assetId: String(v.assetId || '').trim(),
            ...(typeof v.hlsUrl === 'string' && v.hlsUrl.startsWith('http') ? { hlsUrl: v.hlsUrl } : {}),
            sequence: v.order ?? idx,
          }));

        const pdfs = [...(Array.isArray(ch.pdfs) ? ch.pdfs : [])]
          .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
          .filter((p: any) => typeof p?.url === 'string' && p.url.trim().length > 0)
          .map((p: any, idx: number) => {
            const pTitle = rebrandText(String(p.title || 'Class Notes').trim());
            return {
              _id: String(p.id || `${ch.id}:p${idx}`),
              title: pTitle,
              type: 'pdf',
              pdf: {
                url: p.url.trim(),
                fileName: `${pTitle.replace(/[^\w\s-]/g, '_') || 'notes'}.pdf`,
              },
              sequence: p.order ?? idx,
            };
          });

        if (videos.length === 0 && pdfs.length === 0) continue;

        children.push({
          _id: String(ch.id || Math.random()),
          name: rebrandText(String(ch.name || 'Chapter').trim()),
          children: [],
          lessons: videos,
          contents: pdfs,
        });
      }

      if (children.length === 0) return null;

      return {
        _id: String(data.subject?.id || sid),
        name: rebrandText(String(data.subject?.name || fallbackName || 'Subject').trim()),
        children,
        lessons: [],
        contents: [],
      };
    };

    const tree: any[] = [];
    const sortedRoots = [...topSubjects].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
    for (const rootSubj of sortedRoots) {
      const sid = String(rootSubj?.id || '').trim();
      if (!sid) continue;
      const node = buildFolderFromSubject(sid, String(rootSubj?.name || 'Subject'), new Set());
      if (node) tree.push(node);
    }

    const cleaned = rebrandSafeStrings(tree);
    if (cleaned.length > 0) {
      try {
        fs.mkdirSync(TREE_CACHE_DIR, { recursive: true });
        const cachePath = path.join(TREE_CACHE_DIR, `${canonicalId}.json`);
        let shouldWrite = true;
        if (fs.existsSync(cachePath)) {
          try {
            const prev = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
            if (Array.isArray(prev) && buildFolderSeedMap(prev).size > buildFolderSeedMap(cleaned).size) {
              shouldWrite = false;
            }
          } catch {
            // overwrite corrupt file
          }
        }
        if (shouldWrite) {
          fs.writeFileSync(cachePath, JSON.stringify(cleaned), 'utf8');
        }
        treeFreshAt.set(canonicalId, Date.now());
      } catch {
        // ignore disk cache write failure
      }
    }
    return cleaned;
  } catch {
    return null;
  }
}

async function fetchDirectTbBatches(token: string): Promise<any[] | null> {
  if (!token || token.length <= 20) return null;
  try {
    const r = await fetchWithTimeout(
      `${TB_DIRECT_API}/student-courses`,
      { headers: makeTbDirectHeaders({ Authorization: `Bearer ${token}` }) },
      8500
    );
    if (!r.ok) return null;
    const raw: any = await r.json().catch(() => null);
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.data)
        ? raw.data
        : Array.isArray(raw?.courses)
          ? raw.courses
          : Array.isArray(raw?.batches)
            ? raw.batches
            : [];
    if (list.length === 0) return null;

    const localThumbs = getLocalThumbFileMap();
    return list
      .map((c: any) => {
        const canonicalId = String(c?._id || c?.id || '').replace(/^tb-/i, '').trim();
        if (!canonicalId) return null;
        const cleanTitle = rebrandText(String(c?.title || c?.name || 'Course Batch').trim());
        const classLabel = rebrandText(
          String(c?.classLabel || c?.classId?.name || c?.class?.name || '').trim()
        );
        const rawThumb =
          c?.thumbnail || c?.courseImage || c?.coverImage || c?.bannerUrl || c?.banner || c?.image;
        return {
          id: canonicalId,
          _id: canonicalId,
          sourceId: canonicalId,
          title: cleanTitle,
          thumbnail: normalizeStudyxThumbnail(rawThumb, canonicalId, cleanTitle, classLabel, localThumbs),
          category: c?.category?.name || c?.category || '',
          classLabel,
        };
      })
      .filter(Boolean);
  } catch {
    return null;
  }
}

function treeHasActualItems(nodes: any[]): boolean {
  if (!Array.isArray(nodes)) return false;
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    if (
      (Array.isArray(n.contents) && n.contents.length > 0) ||
      (Array.isArray(n.lessons) && n.lessons.length > 0) ||
      (Array.isArray(n.streams) && n.streams.length > 0)
    ) {
      return true;
    }
    if (Array.isArray(n.children) && treeHasActualItems(n.children)) {
      return true;
    }
  }
  return false;
}

function buildFolderSeedMap(nodes: any[], map = new Map<string, any>()): Map<string, any> {
  if (!Array.isArray(nodes)) return map;
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    const id = String(n._id || n.id || '').trim();
    if (id) map.set(id, n);
    if (Array.isArray(n.children)) buildFolderSeedMap(n.children, map);
  }
  return map;
}

function mergeItemArrays(primary: any[], secondary: any[]): any[] {
  const out: any[] = [];
  const seen = new Set<string>();
  const add = (item: any) => {
    if (!item || typeof item !== 'object') return;
    const src =
      item.refId && typeof item.refId === 'object'
        ? item.refId
        : item.source && typeof item.source === 'object'
          ? item.source
          : item;
    const key = String(
      src._id ||
        src.id ||
        item._id ||
        item.id ||
        src.tpAssetId ||
        src.video?.assetId ||
        src.pdf?.url ||
        src.title ||
        ''
    ).trim();
    if (key) {
      if (seen.has(key)) return;
      seen.add(key);
    }
    out.push(item);
  };
  for (const x of primary || []) add(x);
  for (const x of secondary || []) add(x);
  return out;
}

async function hydrateFoldersFromTbDirect(
  nodes: any[],
  token?: string,
  seedMap?: Map<string, any>,
  maxDurationMs = 10000
): Promise<any[]> {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const emptyLeafFolders: any[] = [];
  const seededLeafFolders: any[] = [];
  const branchFolders: any[] = [];

  const applySeedAndCollect = (arr: any[]) => {
    for (const n of arr || []) {
      if (!n || typeof n !== 'object') continue;
      const fid = String(n._id || n.id || '').trim();
      const seeded = fid && seedMap ? seedMap.get(fid) : undefined;
      if (seeded) {
        n.contents = mergeItemArrays(
          Array.isArray(n.contents) ? n.contents : [],
          Array.isArray(seeded.contents) ? seeded.contents : []
        );
        n.lessons = mergeItemArrays(
          Array.isArray(n.lessons) ? n.lessons : [],
          Array.isArray(seeded.lessons) ? seeded.lessons : []
        );
        n.streams = mergeItemArrays(
          Array.isArray(n.streams) ? n.streams : [],
          Array.isArray(seeded.streams) ? seeded.streams : []
        );
      }
      const hasChildren = Array.isArray(n.children) && n.children.length > 0;
      if (hasChildren) {
        branchFolders.push(n);
        applySeedAndCollect(n.children);
      } else {
        const curCount =
          (Array.isArray(n.contents) ? n.contents.length : 0) +
          (Array.isArray(n.lessons) ? n.lessons.length : 0) +
          (Array.isArray(n.streams) ? n.streams.length : 0);
        if (curCount === 0) emptyLeafFolders.push(n);
        else seededLeafFolders.push(n);
      }
    }
  };
  applySeedAndCollect(nodes);

  // Hydrate empty leaves FIRST, then seeded leaves, then branch containers, within a strict wall-clock budget
  const orderedFolders = [...emptyLeafFolders, ...seededLeafFolders, ...branchFolders];
  const reqHeaders = token
    ? makeTbDirectHeaders({ Authorization: `Bearer ${token}` })
    : {
        Accept: 'application/json',
        Referer: 'https://targetboard.co.in/',
        'User-Agent': 'okhttp/4.12.0',
      };

  const startMs = Date.now();
  const concurrency = 24;
  for (let i = 0; i < orderedFolders.length; i += concurrency) {
    if (Date.now() - startMs >= maxDurationMs) break;
    const chunk = orderedFolders.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (folder) => {
        const fid = String(folder._id || folder.id || '').trim();
        if (!fid) return;
        try {
          const r = await fetchWithTimeout(
            `${TB_DIRECT_API}/category/${encodeURIComponent(fid)}`,
            { headers: reqHeaders },
            4500
          );
          if (r.ok) {
            const j: any = await r.json().catch(() => null);
            if (j && typeof j === 'object') {
              folder.contents = mergeItemArrays(
                Array.isArray(j.contents) ? j.contents : [],
                Array.isArray(folder.contents) ? folder.contents : []
              );
              folder.lessons = mergeItemArrays(
                Array.isArray(j.lessons) ? j.lessons : [],
                Array.isArray(folder.lessons) ? folder.lessons : []
              );
              folder.streams = mergeItemArrays(
                Array.isArray(j.streams) ? j.streams : [],
                Array.isArray(folder.streams) ? folder.streams : []
              );
            }
          }
        } catch {
          // keep seeded items already applied above
        }
      })
    );
  }
  return nodes;
}

async function fetchDirectTbCourseTree(
  courseId: string,
  token: string,
  hydrateBudgetMs = 10000
): Promise<any[] | null> {
  const canonicalId = courseId.replace(/^tb-/i, '').trim();
  if (!canonicalId || !token || token.length <= 20) return null;
  const authHeaders = makeTbDirectHeaders({ Authorization: `Bearer ${token}` });
  const cachePath = path.join(TREE_CACHE_DIR, `${canonicalId}.json`);
  let seedMap: Map<string, any> | undefined;
  if (fs.existsSync(cachePath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(existing) && existing.length > 0) {
        seedMap = buildFolderSeedMap(existing);
      }
    } catch {
      // ignore corrupt cache
    }
  }

  try {
    // Attempt v2 first (fast single call for purchased courses)
    const v2Res = await fetchWithTimeout(
      `${TB_DIRECT_API}/category/tree-user/${encodeURIComponent(canonicalId)}/v2`,
      { headers: authHeaders },
      7000
    );
    if (v2Res.ok) {
      const v2Json: any = await v2Res.json().catch(() => null);
      const v2Arr = Array.isArray(v2Json) ? v2Json : Array.isArray(v2Json?.data) ? v2Json.data : null;
      if (v2Arr && v2Arr.length > 0 && treeHasActualItems(v2Arr)) {
        const cleaned = rebrandSafeStrings(v2Arr);
        try {
          fs.mkdirSync(TREE_CACHE_DIR, { recursive: true });
          fs.writeFileSync(cachePath, JSON.stringify(cleaned), 'utf8');
          treeFreshAt.set(`${canonicalId}:auth`, Date.now());
          treeFreshAt.set(canonicalId, Date.now());
        } catch {
          // ignore disk write error
        }
        return cleaned;
      }
    }

    // Fallback to v1 (/category/tree-user/:courseId) + /category/:folderId hydration (works for ALL courses!)
    const v1Res = await fetchWithTimeout(
      `${TB_DIRECT_API}/category/tree-user/${encodeURIComponent(canonicalId)}`,
      { headers: authHeaders },
      9000
    );
    if (!v1Res.ok) return null;
    const v1Json: any = await v1Res.json().catch(() => null);
    const v1Arr = Array.isArray(v1Json) ? v1Json : Array.isArray(v1Json?.data) ? v1Json.data : null;
    if (!v1Arr || v1Arr.length === 0) return null;

    await hydrateFoldersFromTbDirect(v1Arr, token, seedMap, hydrateBudgetMs);

    // Merge course-level streams if any aren't already placed in folders
    try {
      const scRes = await fetchWithTimeout(
        `${TB_DIRECT_API}/streams/course/${encodeURIComponent(canonicalId)}`,
        { headers: authHeaders },
        4500
      );
      if (scRes.ok) {
        const scJson: any = await scRes.json().catch(() => null);
        const courseStreams = Array.isArray(scJson?.streams)
          ? scJson.streams
          : Array.isArray(scJson?.data)
            ? scJson.data
            : [];
        if (courseStreams.length > 0) {
          const folderById = buildFolderSeedMap(v1Arr);
          const unmappedStreams: any[] = [];
          for (const st of courseStreams) {
            if (!st || typeof st !== 'object') continue;
            let attached = false;
            for (const sel of Array.isArray(st.courseSelections) ? st.courseSelections : []) {
              const catId = String(sel?.category?._id || sel?.category || '').trim();
              if (catId && folderById.has(catId)) {
                const target = folderById.get(catId);
                target.streams = mergeItemArrays(Array.isArray(target.streams) ? target.streams : [], [st]);
                attached = true;
              }
            }
            if (!attached) unmappedStreams.push(st);
          }
          if (unmappedStreams.length > 0) {
            v1Arr.push({
              _id: `course-streams-${canonicalId}`,
              name: 'Live & Recorded Classes',
              children: [],
              contents: [],
              lessons: [],
              streams: unmappedStreams,
            });
          }
        }
      }
    } catch {
      // optional course-streams supplement
    }

    const cleaned = rebrandSafeStrings(v1Arr);
    try {
      fs.mkdirSync(TREE_CACHE_DIR, { recursive: true });
      fs.writeFileSync(cachePath, JSON.stringify(cleaned), 'utf8');
      treeFreshAt.set(`${canonicalId}:auth`, Date.now());
      treeFreshAt.set(canonicalId, Date.now());
    } catch {
      // ignore disk write error
    }
    return cleaned;
  } catch {
    return null;
  }
}

// Direct Target Board + StudyX hybrid batches catalog with local cache resilience
app.get('/batches.json', async (req: Request, res: Response) => {
  const now = Date.now();
  const forceRefresh = req.query.force === '1';
  const batchTokens = getCandidateTbTokens(req);
  const primaryBatchToken = sharedStudentSession?.token || batchTokens[0] || '';
  const hasTbToken = !!(primaryBatchToken && primaryBatchToken.length > 20);
  let diskSource = '';
  if (fs.existsSync(BATCHES_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(BATCHES_CACHE_FILE, 'utf8'));
      diskSource = String(parsed?.source || '');
    } catch {
      diskSource = '';
    }
  }
  const isPlaceholderBatchThumb = (u: any) => {
    const s = typeof u === 'string' ? u.trim() : '';
    return !s || s === '/default-thumbnail.png' || s === '/gb-study-banner.png' || s.startsWith('/api/v1/gb-poster') || s.startsWith('/api/poster');
  };
  const shouldRefreshLive =
    forceRefresh ||
    now - lastBatchesLiveSyncAt > 25_000 ||
    !fs.existsSync(BATCHES_CACHE_FILE) ||
    (hasTbToken && diskSource !== 'tb_direct');

  if (shouldRefreshLive) {
    lastBatchesLiveSyncAt = now;
    const [tbCourses, sxCourses] = await Promise.all([
      hasTbToken ? fetchDirectTbBatches(primaryBatchToken) : Promise.resolve(null),
      fetchStudyxBatches(),
    ]);

    const localThumbs = getLocalThumbFileMap();
    const mergedMap = new Map<string, any>();
    // Seed from existing cache first so curated metadata never disappears
    if (fs.existsSync(BATCHES_CACHE_FILE)) {
      try {
        const cached = JSON.parse(fs.readFileSync(BATCHES_CACHE_FILE, 'utf8'));
        for (const c of cached?.new || []) {
          const cid = String(c?.id || c?._id || '').trim();
          if (cid) {
            const thumb = localThumbs.get(cid) || (isPlaceholderBatchThumb(c.thumbnail) ? '/gb-study-banner.png' : c.thumbnail);
            mergedMap.set(cid, { ...c, thumbnail: thumb });
          }
        }
      } catch {
        // ignore
      }
    }
    for (const c of sxCourses || []) {
      if (c?.id) {
        const prev = mergedMap.get(c.id) || {};
        const thumb = prev.thumbnail && String(prev.thumbnail).startsWith('/batch_thumbs/')
          ? prev.thumbnail
          : (!isPlaceholderBatchThumb(c.thumbnail) ? c.thumbnail : (prev.thumbnail && !isPlaceholderBatchThumb(prev.thumbnail) ? prev.thumbnail : '/gb-study-banner.png'));
        mergedMap.set(c.id, { ...prev, ...c, thumbnail: thumb });
      }
    }
    for (const c of tbCourses || []) {
      if (c?.id) {
        const prev = mergedMap.get(c.id) || {};
        const betterThumb =
          prev.thumbnail && String(prev.thumbnail).startsWith('/batch_thumbs/')
            ? prev.thumbnail
            : (!isPlaceholderBatchThumb(c.thumbnail) ? c.thumbnail : (prev.thumbnail && !isPlaceholderBatchThumb(prev.thumbnail) ? prev.thumbnail : '/gb-study-banner.png'));
        mergedMap.set(c.id, { ...prev, ...c, thumbnail: betterThumb });
      }
    }

    const mergedList = Array.from(mergedMap.values());
    if (mergedList.length > 0) {
      const nextSource = tbCourses && tbCourses.length > 0 ? 'tb_direct' : 'studyx';
      try {
        fs.mkdirSync(CATALOG_CACHE_DIR, { recursive: true });
        fs.writeFileSync(
          BATCHES_CACHE_FILE,
          JSON.stringify({ source: nextSource, new: mergedList }),
          'utf8'
        );
      } catch {
        // ignore
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ new: rebrandSafeStrings(mergedList) });
    }
  }

  if (fs.existsSync(BATCHES_CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(BATCHES_CACHE_FILE, 'utf8'));
      const localThumbs = getLocalThumbFileMap();
      const list = (Array.isArray(cached?.new) ? cached.new : []).map((c: any) => {
        const cid = String(c?.id || c?._id || '').trim();
        const thumb = localThumbs.get(cid) || (isPlaceholderBatchThumb(c?.thumbnail) ? '/gb-study-banner.png' : c.thumbnail);
        return { ...c, thumbnail: thumb };
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json(rebrandSafeStrings({ new: list }));
    } catch {
      // fall through
    }
  }

  return res.json({ new: [] });
});

// Live single-folder content hydration (works both authenticated and anonymously via Target Board /category/:id)
app.get('/api/v1/category/folder/:folderId', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const folderId = String(req.params.folderId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!folderId) {
    return res.status(400).json({ success: false, error: 'Invalid folderId' });
  }
  const tbToken = resolveRequestTbSession(req);
  const anonHeaders = {
    Accept: 'application/json',
    Referer: 'https://targetboard.co.in/',
    'User-Agent': 'okhttp/4.12.0',
  };
  const reqHeaders = tbToken ? makeTbDirectHeaders({ Authorization: `Bearer ${tbToken}` }) : anonHeaders;
  try {
    let r = await fetchWithTimeout(
      `${TB_DIRECT_API}/category/${encodeURIComponent(folderId)}`,
      { headers: reqHeaders },
      7000
    );
    if (!r.ok && tbToken) {
      r = await fetchWithTimeout(
        `${TB_DIRECT_API}/category/${encodeURIComponent(folderId)}`,
        { headers: anonHeaders },
        6000
      );
    }
    if (!r.ok) {
      return res.json({ count: 0, contents: [], streams: [], lessons: [] });
    }
    const j: any = await r.json().catch(() => null);
    if (!j || typeof j !== 'object') {
      return res.json({ count: 0, contents: [], streams: [], lessons: [] });
    }
    return res.json(
      rebrandSafeStrings({
        count: j.count || 0,
        contents: Array.isArray(j.contents) ? j.contents : [],
        streams: Array.isArray(j.streams) ? j.streams : [],
        lessons: Array.isArray(j.lessons) ? j.lessons : [],
      })
    );
  } catch {
    return res.json({ count: 0, contents: [], streams: [], lessons: [] });
  }
});

// Direct Target Board syllabus tree first (v2 -> v1 + /category/:fid), with StudyX & public disk hydration fallback
app.get('/api/v1/category/tree-user/:courseId/v2', async (req: Request, res: Response) => {
  const rawCourseId = String(req.params.courseId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const courseId = rawCourseId.replace(/^tb-/i, '');
  if (!courseId) {
    return res.status(400).json({ success: false, error: 'Invalid courseId' });
  }

  res.setHeader('Cache-Control', 'no-store');
  const forceRefresh = req.query.force === '1';
  const candidateTokens = getCandidateTbTokens(req);
  const tbToken = candidateTokens[0] || '';
  const freshKey = `${courseId}:${tbToken ? 'auth' : 'anon'}`;
  const cachePath = path.join(TREE_CACHE_DIR, `${courseId}.json`);
  const freshAt = treeFreshAt.get(freshKey) || 0;
  const ttlMs = tbToken ? 25_000 : 60_000;

  if (!forceRefresh && Date.now() - freshAt < ttlMs && fs.existsSync(cachePath)) {
    try {
      const cachedTree = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      return res.json(rebrandSafeStrings(cachedTree));
    } catch {
      // continue to live refresh
    }
  }

  // Primary source when logged in: Direct Target Board official curriculum tree (tries student token, then shared fallback token)
  for (const candTok of candidateTokens) {
    const tbTree = await fetchDirectTbCourseTree(courseId, candTok);
    if (tbTree && tbTree.length > 0 && treeHasActualItems(tbTree)) {
      return res.json(tbTree);
    }
  }

  // Secondary fallback: Hydrate existing cached folders directly from Target Board public /category/:id
  if (fs.existsSync(cachePath)) {
    try {
      const cachedTree = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (Array.isArray(cachedTree) && cachedTree.length > 0) {
        const seedMap = buildFolderSeedMap(cachedTree);
        await hydrateFoldersFromTbDirect(cachedTree, tbToken || undefined, seedMap);
        const cleaned = rebrandSafeStrings(cachedTree);
        try {
          fs.writeFileSync(cachePath, JSON.stringify(cleaned), 'utf8');
        } catch {
          // ignore
        }
        treeFreshAt.set(freshKey, Date.now());
        return res.json(cleaned);
      }
    } catch {
      // continue to StudyX fallback
    }
  }

  // Tertiary fallback: StudyX live tree
  const sxTree = await fetchStudyxCourseTree(courseId);
  if (sxTree !== null) {
    treeFreshAt.set(freshKey, Date.now());
    return res.json(sxTree);
  }

  if (fs.existsSync(cachePath)) {
    try {
      const cachedTree = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      return res.json(rebrandSafeStrings(cachedTree));
    } catch {
      // fall through
    }
  }

  return res.status(502).json({ success: false, error: 'Unable to load batch curriculum right now.' });
});

// Vidyapeeth local cache fallback
app.get('/vg/get/folder_contentsv3', async (req: Request, res: Response) => {
  if (!resolveStudentSession(req)) {
    return res.status(401).json({
      success: false,
      needsStudentLogin: true,
      error: 'Please log in as a student to access batch contents.',
    });
  }
  const courseId = String(req.query.course_id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const vgCachePath = courseId ? path.join(VG_CACHE_DIR, `${courseId}.json`) : '';
  if (vgCachePath && fs.existsSync(vgCachePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(vgCachePath, 'utf8'));
      return res.json(rebrandSafeStrings(data));
    } catch {
      // continue
    }
  }
  return res.json({ data: [] });
});

const FALLBACK_TB_CLASSES: Array<{ id: string; boardIds: string[] }> = [
  { id: '691dc39227195243f5235256', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
  { id: '69639890eefd2beed5d5190d', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
  { id: '6963989deefd2beed5d51914', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
  { id: '696398aceefd2beed5d5191b', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
  { id: '696398ceeefd2beed5d5192d', boardIds: ['696398c8eefd2beed5d51925'] },
  { id: '696398e1eefd2beed5d51934', boardIds: ['69639838eefd2beed5d51887'] },
  { id: '696398efeefd2beed5d5193b', boardIds: ['69639858eefd2beed5d51904'] },
];

let cachedTbClasses: Array<{ id: string; boardIds: string[] }> = FALLBACK_TB_CLASSES;
let cachedTbClassesAt = 0;
let cachedLiveStreamsResult: any[] = [];
let cachedLiveStreamsAt = 0;
let lastTreesFullSyncAt = 0;
let treesSyncPromise: Promise<void> | null = null;

function getBatchMetadataMaps(): {
  titleMap: Map<string, string>;
  thumbMap: Map<string, string>;
} {
  const titleMap = new Map<string, string>();
  const thumbMap = new Map<string, string>();
  try {
    const thumbDir = path.join(__dirname, 'public', 'batch_thumbs');
    if (fs.existsSync(thumbDir)) {
      for (const f of fs.readdirSync(thumbDir)) {
        const ext = path.extname(f).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
          const baseId = path.basename(f, ext);
          thumbMap.set(baseId, `/batch_thumbs/${f}`);
        }
      }
    }
  } catch {
    // ignore
  }
  try {
    if (fs.existsSync(BATCHES_CACHE_FILE)) {
      const batchesMeta = JSON.parse(fs.readFileSync(BATCHES_CACHE_FILE, 'utf8'));
      for (const b of batchesMeta?.new || []) {
        const id = String(b?.id || b?._id || '').trim();
        if (!id) continue;
        if (b.title || b.name) titleMap.set(id, String(b.title || b.name));
        if (
          b.thumbnail &&
          b.thumbnail !== '/default-thumbnail.png' &&
          !String(b.thumbnail).startsWith('/api/v1/gb-poster')
        ) {
          thumbMap.set(id, String(b.thumbnail));
        } else if (b.bannerUrl) {
          thumbMap.set(id, String(b.bannerUrl));
        } else if (!thumbMap.has(id)) {
          thumbMap.set(id, '/gb-study-banner.png');
        }
      }
    }
  } catch {
    // ignore
  }
  return { titleMap, thumbMap };
}

async function syncAllTreesInBackground(force = false): Promise<void> {
  const now = Date.now();
  const minInterval = force ? 15_000 : 2 * 60 * 1000;
  if (now - lastTreesFullSyncAt < minInterval) return;
  if (treesSyncPromise) return treesSyncPromise;

  treesSyncPromise = (async () => {
    lastTreesFullSyncAt = Date.now();
    try {
      fs.mkdirSync(TREE_CACHE_DIR, { recursive: true });
      const tbToken = sharedStudentSession?.token && sharedStudentSession.token.length > 20 ? sharedStudentSession.token : '';
      const [tbBatches, sxBatches] = await Promise.all([
        tbToken ? fetchDirectTbBatches(tbToken) : Promise.resolve(null),
        fetchStudyxBatches(),
      ]);
      const idSet = new Set<string>(Array.from(getBatchMetadataMaps().titleMap.keys()));
      for (const b of tbBatches || []) if (b?.id) idSet.add(String(b.id));
      for (const b of sxBatches || []) if (b?.id) idSet.add(String(b.id));

      const ids = Array.from(idSet);
      const concurrency = 4;
      for (let i = 0; i < ids.length; i += concurrency) {
        await Promise.all(
          ids.slice(i, i + concurrency).map(async (id) => {
            if (tbToken) {
              const direct = await fetchDirectTbCourseTree(id, tbToken);
              if (direct && direct.length > 0) return;
            }
            const cachePath = path.join(TREE_CACHE_DIR, `${id}.json`);
            if (fs.existsSync(cachePath)) {
              try {
                const cachedTree = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
                if (Array.isArray(cachedTree) && cachedTree.length > 0) {
                  await hydrateFoldersFromTbDirect(cachedTree, tbToken || undefined, buildFolderSeedMap(cachedTree));
                  fs.writeFileSync(cachePath, JSON.stringify(rebrandSafeStrings(cachedTree)), 'utf8');
                  return;
                }
              } catch {
                // fall back to StudyX below
              }
            }
            await fetchStudyxCourseTree(id);
          })
        );
      }
    } catch {
      // keep cached trees
    } finally {
      treesSyncPromise = null;
    }
  })();

  return treesSyncPromise;
}

async function getTargetBoardClassTargets(): Promise<Array<{ id: string; boardIds: string[] }>> {
  if (Date.now() - cachedTbClassesAt < 10 * 60 * 1000 && cachedTbClasses.length > 0) {
    return cachedTbClasses;
  }
  try {
    const clsRes = await fetchWithTimeout(`${TB_DIRECT_API}/classes?limit=100`, {}, 4500);
    if (clsRes.ok) {
      const clsJson: any = await clsRes.json().catch(() => null);
      const clsList = Array.isArray(clsJson)
        ? clsJson
        : Array.isArray(clsJson?.data)
          ? clsJson.data
          : Array.isArray(clsJson?.classes)
            ? clsJson.classes
            : [];
      if (clsList.length > 0) {
        cachedTbClasses = clsList
          .filter((c: any) => c?._id || c?.id)
          .map((c: any) => ({
            id: String(c._id || c.id),
            boardIds: Array.isArray(c.stateBoards)
              ? c.stateBoards.map((b: any) => String(b._id || b.id)).filter(Boolean)
              : [],
          }));
        cachedTbClassesAt = Date.now();
      }
    }
  } catch {
    // keep cached/fallback classes
  }
  return cachedTbClasses;
}

function resolveStreamThumbnail(s: any, raw?: any, fallbackThumb?: string): string {
  const candidates = [
    s?.bannerUrl,
    s?.banner,
    s?.thumbnail,
    s?.poster,
    s?.image,
    s?.coverImage,
    s?.courseImage,
    s?.courseId?.thumbnail,
    s?.courseId?.courseImage,
    s?.course?.thumbnail,
    s?.course?.courseImage,
    raw?.bannerUrl,
    raw?.banner,
    raw?.thumbnail,
    raw?.poster,
    raw?.image,
    s?.teacher?.profileImage,
    s?.teacher?.image,
    fallbackThumb,
    '/default-thumbnail.png',
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return '/default-thumbnail.png';
}

function collectLiveNodesFromTree(
  nodes: any[],
  courseId: string,
  courseTitle: string,
  batchThumb: string,
  out: any[]
) {
  if (!Array.isArray(nodes)) return;
  const now = Date.now();
  const maxPastMs = 12 * 3600 * 1000;
  const maxFutureMs = 30 * 24 * 3600 * 1000;

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const buckets = [
      ...(Array.isArray(node.streams) ? node.streams : []),
      ...(Array.isArray(node.lessons) ? node.lessons : []),
      ...(Array.isArray(node.contents) ? node.contents : []),
    ];
    for (const raw of buckets) {
      const src =
        raw?.refId && typeof raw.refId === 'object'
          ? raw.refId
          : raw?.source && typeof raw.source === 'object'
            ? raw.source
            : raw;
      if (!src || typeof src !== 'object') continue;
      const stLower = String(src.status || '').toLowerCase();
      const tpUpper = String(src.tpStatus || '').toUpperCase();

      const isLiveNow =
        tpUpper === 'STREAMING' ||
        stLower === 'live' ||
        src.isLive === true ||
        raw.isLive === true;

      const isUpcoming =
        !isLiveNow &&
        stLower !== 'ended' &&
        stLower !== 'error' &&
        tpUpper !== 'COMPLETED' &&
        tpUpper !== 'ERROR' &&
        (stLower === 'scheduled' ||
          stLower === 'upcoming' ||
          stLower === 'created' ||
          tpUpper === 'NOT_STARTED' ||
          tpUpper === 'SCHEDULED');

      const hasPlayableRef = !!(
        src.tpAssetId ||
        src.liveAssetId ||
        src.assetId ||
        src.hlsUrl ||
        src.playbackUrl ||
        src.liveUrl ||
        src.streamUrl ||
        src.m3u8Url ||
        src.youtubeUrl ||
        src.youtubeId ||
        src.embedUrl ||
        src._id ||
        raw._id
      );
      const resolvedHls =
        src.hlsUrl ||
        src.playbackUrl ||
        src.liveUrl ||
        src.streamUrl ||
        src.m3u8Url ||
        src.youtubeUrl ||
        src.embedUrl ||
        (src.youtubeId ? `https://www.youtube.com/watch?v=${src.youtubeId}` : '') ||
        raw.hlsUrl;

      if (isLiveNow && hasPlayableRef) {
        out.push({
          ...src,
          _id: src._id || raw._id || src.id,
          folderId: String(node._id || node.id || ''),
          tpAssetId: src.tpAssetId || src.liveAssetId || src.assetId || raw.tpAssetId || raw.assetId,
          hlsUrl: resolvedHls,
          courseId,
          courseTitle,
          bannerUrl: resolveStreamThumbnail(src, raw, batchThumb),
          status: 'LIVE',
          startTime:
            src.startTime ||
            src.scheduledAt ||
            src.scheduledTime ||
            src.scheduledStart ||
            raw.startTime ||
            src.createdAt,
        });
      } else if (isUpcoming) {
        const startIso =
          src.startTime ||
          src.scheduledAt ||
          src.scheduledTime ||
          src.scheduledStart ||
          raw.startTime ||
          raw.scheduledAt ||
          raw.scheduledStart ||
          '';
        const startMs = startIso ? new Date(startIso).getTime() : NaN;
        const inWindow =
          Number.isNaN(startMs) ||
          (startMs >= now - maxPastMs && startMs <= now + maxFutureMs);
        if (inWindow) {
          out.push({
            ...src,
            _id: src._id || raw._id || src.id,
            folderId: String(node._id || node.id || ''),
            tpAssetId: src.tpAssetId || src.liveAssetId || src.assetId || raw.tpAssetId || raw.assetId,
            hlsUrl: resolvedHls,
            courseId,
            courseTitle,
            bannerUrl: resolveStreamThumbnail(src, raw, batchThumb),
            status: 'UPCOMING',
            startTime: startIso,
          });
        }
      }
    }
    if (Array.isArray(node.children) && node.children.length > 0) {
      collectLiveNodesFromTree(node.children, courseId, courseTitle, batchThumb, out);
    }
  }
}

function extractStreamCourseIds(s: any): string[] {
  const ids = new Set<string>();
  const addId = (val: any) => {
    const id = String(val?._id || val?.id || val || '').trim();
    if (id && id !== '[object Object]') ids.add(id);
  };
  addId(s?.courseId);
  addId(s?.course);
  if (Array.isArray(s?.courseIds)) {
    for (const c of s.courseIds) addId(c);
  }
  if (Array.isArray(s?.courses)) {
    for (const c of s.courses) addId(c);
  }
  if (Array.isArray(s?.courseSelections)) {
    for (const sel of s.courseSelections) {
      addId(sel?.courseId || sel?.course || sel);
    }
  }
  return Array.from(ids);
}

// Active live streams: merges Direct Target Board multi-class + per-course live/upcoming + Tree streams
app.get('/api/v1/tb/active-live-streams', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const forceRefresh = req.query.force === '1';
  if (!forceRefresh && Date.now() - cachedLiveStreamsAt < 5_000 && cachedLiveStreamsResult.length > 0) {
    return res.json({ success: true, activeStreams: cachedLiveStreamsResult });
  }

  // Trigger tree sync in background without blocking direct live-stream discovery
  void syncAllTreesInBackground(forceRefresh);

  const { titleMap, thumbMap } = getBatchMetadataMaps();
  const merged = new Map<string, any>();
  const endedStreamIds = new Set<string>();
  const now = Date.now();

  const addStreams = (items: any[], defaultStatus = 'LIVE', overrideCourseId = '') => {
    for (const s of items) {
      if (!s || typeof s !== 'object') continue;
      const key = String(s._id || s.id || s.streamId || s.tpAssetId || s.assetId || s.title || '').trim();
      if (!key) continue;

      const stLower = String(s.status || '').toLowerCase();
      const tpUpper = String(s.tpStatus || '').toUpperCase();
      const isEnded =
        stLower === 'ended' ||
        stLower === 'completed' ||
        stLower === 'cancelled' ||
        stLower === 'error' ||
        tpUpper === 'COMPLETED' ||
        tpUpper === 'ERROR';

      if (isEnded) {
        endedStreamIds.add(key);
        continue;
      }
      if (endedStreamIds.has(key)) continue;

      const isLiveNow =
        tpUpper === 'STREAMING' ||
        stLower === 'live' ||
        s.isLive === true;
      const isUpcoming =
        !isLiveNow &&
        (stLower === 'scheduled' ||
          stLower === 'upcoming' ||
          stLower === 'created' ||
          tpUpper === 'NOT_STARTED' ||
          tpUpper === 'SCHEDULED' ||
          defaultStatus === 'UPCOMING');

      const startIso = s.startTime || s.scheduledAt || s.scheduledTime || s.scheduledStart || s.createdAt;
      const startMs = startIso ? new Date(startIso).getTime() : NaN;
      if (!isLiveNow && !Number.isNaN(startMs)) {
        if (startMs < now - 12 * 3600 * 1000 || startMs > now + 30 * 24 * 3600 * 1000) {
          continue;
        }
      }

      const extractedCourseIds = extractStreamCourseIds(s);
      if (overrideCourseId && !extractedCourseIds.includes(overrideCourseId)) {
        extractedCourseIds.push(overrideCourseId);
      }
      const cId = extractedCourseIds[0] || '';
      const cTitle =
        s.courseTitle ||
        s.courseId?.title ||
        s.course?.title ||
        s.subject ||
        s.category?.name ||
        (cId ? titleMap.get(cId) : '') ||
        '';
      const resolvedBanner = resolveStreamThumbnail(s, undefined, cId ? thumbMap.get(cId) : undefined);

      const normalized = {
        ...s,
        tpAssetId: s.tpAssetId || s.liveAssetId || s.assetId || s.video?.assetId,
        hlsUrl:
          s.hlsUrl ||
          s.playbackUrl ||
          s.liveUrl ||
          s.streamUrl ||
          s.m3u8Url ||
          s.youtubeUrl ||
          s.embedUrl ||
          (s.youtubeId ? `https://www.youtube.com/watch?v=${s.youtubeId}` : ''),
        courseId: cId || s.courseId,
        courseIds: extractedCourseIds,
        courseTitle: cTitle || s.courseTitle,
        bannerUrl: resolvedBanner,
        status: isLiveNow ? 'LIVE' : isUpcoming ? 'UPCOMING' : defaultStatus,
        startTime: startIso,
      };

      const prev = merged.get(key);
      if (!prev) {
        merged.set(key, normalized);
      } else {
        const mergedCourseIds = Array.from(
          new Set([...(prev.courseIds || []), ...(normalized.courseIds || [])].filter(Boolean))
        );
        const betterBanner =
          prev.bannerUrl && prev.bannerUrl !== '/default-thumbnail.png'
            ? prev.bannerUrl
            : normalized.bannerUrl;
        const nextObj =
          normalized.status === 'LIVE' && prev.status !== 'LIVE'
            ? { ...prev, ...normalized }
            : { ...normalized, ...prev };
        merged.set(key, {
          ...nextObj,
          tpAssetId: nextObj.tpAssetId || normalized.tpAssetId || prev.tpAssetId,
          hlsUrl: nextObj.hlsUrl || normalized.hlsUrl || prev.hlsUrl,
          bannerUrl: betterBanner || normalized.bannerUrl || prev.bannerUrl,
          courseId: prev.courseId || normalized.courseId,
          courseTitle: prev.courseTitle || normalized.courseTitle,
          courseIds: mergedCourseIds,
        });
      }
    }
  };

  let directFetchSucceeded = false;
  const candidateTokens = getCandidateTbTokens(req);
  let liveTbToken = '';
  for (const candTok of candidateTokens) {
    try {
      const probe = await fetchWithTimeout(
        `${TB_DIRECT_API}/user/streams?limit=5`,
        { headers: makeTbDirectHeaders({ Authorization: `Bearer ${candTok}` }) },
        3500
      );
      if (probe.ok) {
        liveTbToken = candTok;
        if (sharedStudentSession?.token && sharedStudentSession.token !== candTok) {
          persistSharedSession({ token: candTok, forceOverwrite: true });
        }
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (liveTbToken) {
    try {
      const headers = makeTbDirectHeaders({ Authorization: `Bearer ${liveTbToken}` });
      const classTargets = await getTargetBoardClassTargets();
      const queries: Array<{ url: string; kind: string }> = [
        { url: `${TB_DIRECT_API}/user/streams?limit=200`, kind: 'UPCOMING' },
        { url: `${TB_DIRECT_API}/user/streams?type=live&limit=200`, kind: 'LIVE' },
        { url: `${TB_DIRECT_API}/user/streams?type=upcoming&limit=200`, kind: 'UPCOMING' },
      ];
      for (const cls of classTargets) {
        queries.push({
          url: `${TB_DIRECT_API}/user/streams?classId=${encodeURIComponent(cls.id)}&type=live&limit=100`,
          kind: 'LIVE',
        });
        queries.push({
          url: `${TB_DIRECT_API}/user/streams?classId=${encodeURIComponent(cls.id)}&type=upcoming&limit=100`,
          kind: 'UPCOMING',
        });
        for (const boardId of cls.boardIds) {
          const qBase = `classId=${encodeURIComponent(cls.id)}&stateBoardId=${encodeURIComponent(boardId)}`;
          queries.push({ url: `${TB_DIRECT_API}/user/streams?${qBase}&type=live&limit=100`, kind: 'LIVE' });
          queries.push({ url: `${TB_DIRECT_API}/user/streams?${qBase}&type=upcoming&limit=100`, kind: 'UPCOMING' });
        }
      }

      const batchIds = Array.from(titleMap.keys());
      const extractList = (json: any) =>
        Array.isArray(json)
          ? json
          : Array.isArray(json?.streams)
            ? json.streams
            : Array.isArray(json?.data)
              ? json.data
              : Array.isArray(json?.activeStreams)
                ? json.activeStreams
                : [];

      const [userStreamResults, courseStreamResults] = await Promise.all([
        Promise.all(
          queries.map(async (q) => {
            try {
              const tbRes = await fetchWithTimeout(q.url, { headers }, 4500);
              if (!tbRes.ok) return { ok: false, list: [], kind: q.kind };
              const json: any = await tbRes.json().catch(() => null);
              return { ok: true, list: extractList(json), kind: q.kind };
            } catch {
              return { ok: false, list: [], kind: q.kind };
            }
          })
        ),
        (async () => {
          const out: Array<{ courseId: string; list: any[] }> = [];
          const concurrency = 10;
          for (let i = 0; i < batchIds.length; i += concurrency) {
            const chunk = await Promise.all(
              batchIds.slice(i, i + concurrency).map(async (cid) => {
                try {
                  const cr = await fetchWithTimeout(
                    `${TB_DIRECT_API}/streams/course/${encodeURIComponent(cid)}`,
                    { headers },
                    3800
                  );
                  if (!cr.ok) return { courseId: cid, list: [] };
                  const cj: any = await cr.json().catch(() => null);
                  return { courseId: cid, list: extractList(cj) };
                } catch {
                  return { courseId: cid, list: [] };
                }
              })
            );
            out.push(...chunk);
          }
          return out;
        })(),
      ]);

      for (const r of userStreamResults) {
        if (r.ok) directFetchSucceeded = true;
        addStreams(r.list, r.kind);
      }
      for (const cr of courseStreamResults) {
        if (cr.list.length > 0) directFetchSucceeded = true;
        addStreams(cr.list, 'UPCOMING', cr.courseId);
      }
    } catch {
      // ignore direct fetch failure
    }
  }

  // Scan course trees for active STREAMING & upcoming SCHEDULED classes across all batches
  try {
    if (fs.existsSync(TREE_CACHE_DIR)) {
      const treeFiles = fs.readdirSync(TREE_CACHE_DIR).filter((f) => f.endsWith('.json'));
      const treeLiveItems: any[] = [];
      for (const file of treeFiles) {
        const cId = file.replace('.json', '');
        const rawTree = JSON.parse(fs.readFileSync(path.join(TREE_CACHE_DIR, file), 'utf8'));
        collectLiveNodesFromTree(
          rawTree,
          cId,
          titleMap.get(cId) || '',
          thumbMap.get(cId) || '/default-thumbnail.png',
          treeLiveItems
        );
      }

      // If direct API auth was unavailable, probe leaf folders anonymously so newly-ended classes don't stay stuck
      if (!directFetchSucceeded && treeLiveItems.length > 0) {
        const probeFolderIds = Array.from(
          new Set(treeLiveItems.map((it) => String(it.folderId || '')).filter(Boolean))
        ).slice(0, 12);
        await Promise.all(
          probeFolderIds.map(async (fid) => {
            try {
              const fRes = await fetchWithTimeout(
                `${TB_DIRECT_API}/category/${encodeURIComponent(fid)}`,
                { headers: makeTbDirectHeaders() },
                3000
              );
              if (!fRes.ok) return;
              const fj: any = await fRes.json().catch(() => null);
              const items = [
                ...(Array.isArray(fj?.streams) ? fj.streams : []),
                ...(Array.isArray(fj?.lessons) ? fj.lessons : []),
                ...(Array.isArray(fj?.contents) ? fj.contents : []),
              ];
              for (const raw of items) {
                const src = raw?.refId && typeof raw.refId === 'object' ? raw.refId : raw;
                const sid = String(src?._id || src?.id || raw?._id || '');
                const st = String(src?.status || '').toLowerCase();
                const tps = String(src?.tpStatus || '').toUpperCase();
                if (sid && (st === 'ended' || st === 'completed' || tps === 'COMPLETED')) {
                  endedStreamIds.add(sid);
                }
              }
            } catch {
              // ignore folder probe failure
            }
          })
        );
      }

      const freshTreeItems = treeLiveItems.filter((item) => {
        const sid = String(item._id || item.id || '');
        if (sid && endedStreamIds.has(sid)) return false;
        if (directFetchSucceeded && item.status !== 'LIVE') {
          const ms = item.startTime ? new Date(item.startTime).getTime() : NaN;
          if (!Number.isNaN(ms) && ms < now - 2 * 3600 * 1000) {
            return false;
          }
        }
        return true;
      });
      addStreams(freshTreeItems, 'UPCOMING');
    }
  } catch {
    // ignore tree scan error
  }

  const sortedList = Array.from(merged.values()).sort((a, b) => {
    const aLive = a.status === 'LIVE' ? 0 : 1;
    const bLive = b.status === 'LIVE' ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    const aTime = a.startTime ? new Date(a.startTime).getTime() : Number.MAX_SAFE_INTEGER;
    const bTime = b.startTime ? new Date(b.startTime).getTime() : Number.MAX_SAFE_INTEGER;
    return aLive === 0 ? bTime - aTime : aTime - bTime;
  });

  const finalList = rebrandSafeStrings(sortedList);
  cachedLiveStreamsResult = finalList;
  cachedLiveStreamsAt = Date.now();
  return res.json({ success: true, activeStreams: finalList });
});

const TEST_BATCH_FALLBACK_MAP: Record<string, { targetId: string; sourceTitle: string }> = {
  // Class 10th crash / older batches -> टॉपर बैच - Class 10th Batch 2026-27
  '6ac238e10317e558761302ae': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
  '695f6a7164de4499a93dbc34': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
  '695f713464de4499a93dcbd4': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
  // Class 12th Science crash / older batches -> वरदान बैच - 12th Science Batch 2026-27
  '6ac23cd84669712489c3e046': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
  '695f75cc64de4499a93dd043': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
  '695f6ff064de4499a93dcab5': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
  '695f754164de4499a93dcfde': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
  // Class 12th Science English Medium -> Vardaan Batch- 12th Science English Medium Batch 2026-27
  '6ac23d9bcf60313859e49efd': { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' },
  '695f7a0d64de4499a93dd2a9': { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' },
  // Class 12th Arts crash / older batches -> वरदान बैच - 12th Arts Batch 2026-27
  '6ac23d480317e55876174d5b': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
  '695f708964de4499a93dcb83': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
  '695f776964de4499a93dd154': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
  '695f78b564de4499a93dd1ef': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
  // Class 9th older batch -> उड़ान बैच - Class 9th Full Course 2026-27
  '695e8a9f64de4499a93ca2fc': { targetId: '697a073adf7e6d81153bd909', sourceTitle: 'उड़ान बैच - Class 9th Full Course 2026-27' },
  // Class 12th UP Board crash -> वरदान बैच - 12th Up Board Batch 2026-27
  '69639cf8eefd2beed5d51b76': { targetId: '69b6a989050250fc29633466', sourceTitle: 'वरदान बैच - 12th Up Board Batch 2026-27' },
};

function inferTestSubjectFromTitle(rawName: string): string {
  const s = (rawName || '').toLowerCase();
  if (s.includes('physics') || s.includes('भौतिक')) return 'Physics';
  if (s.includes('chem') || s.includes('रसायन')) return 'Chemistry';
  if (s.includes('bio') || s.includes('जीव')) return 'Biology';
  if (s.includes('math') || s.includes('गणित') || s.includes('समय और कार्य') || s.includes('त्रिकोणमिति') || s.includes('बीजगणित')) return 'Maths';
  if (s.includes('hindi') || s.includes('हिन्दी') || s.includes('गद्यखंड') || s.includes('पद्यखंड') || s.includes('व्याकरण')) return 'Hindi';
  if (s.includes('english') || s.includes('prose') || s.includes('poetry') || s.includes('modal') || s.includes('grammar')) return 'English';
  if (s.includes('sanskrit') || s.includes('संस्कृत')) return 'Sanskrit';
  if (s.includes('history') || s.includes('इतिहास')) return 'History';
  if (s.includes('geo') || s.includes('भूगोल')) return 'Geography';
  if (s.includes('econ') || s.includes('अर्थशास्त्र')) return 'Economics';
  if (s.includes('polity') || s.includes('political') || s.includes('राजनीति') || s.includes('civics')) return 'Political Science';
  if (s.includes('psych') || s.includes('मनोविज्ञान')) return 'Psychology';
  if (s.includes('sociology') || s.includes('समाजशास्त्र')) return 'Sociology';
  if (s.includes('home science') || s.includes('गृह विज्ञान')) return 'Home Science';
  if (s.includes('social') || s.includes('sst') || s.includes('सामाजिक')) return 'Social Science';
  if (s.includes('science') || s.includes('विज्ञान')) return 'Science';
  return 'General';
}

function resolveFallbackCourseForTests(canonicalId: string, batchTitle: string): { targetId: string; sourceTitle: string } | null {
  if (TEST_BATCH_FALLBACK_MAP[canonicalId]) {
    return TEST_BATCH_FALLBACK_MAP[canonicalId];
  }
  const lower = (batchTitle || '').toLowerCase();
  if (!lower) return null;
  if (lower.includes('up board') && lower.includes('12')) {
    return { targetId: '69b6a989050250fc29633466', sourceTitle: 'वरदान बैच - 12th Up Board Batch 2026-27' };
  }
  if (lower.includes('up board') && lower.includes('11')) {
    return { targetId: '69e3af663bf8ae9d98041a55', sourceTitle: 'सफलता बैच - 11th Batch Up Board 2027' };
  }
  if (lower.includes('up board') && lower.includes('10')) {
    return { targetId: '69d886ee01265eed182f0a3f', sourceTitle: 'टॉपर बैच - Class 10th Up Board 2026-27' };
  }
  if (lower.includes('12') && lower.includes('arts')) {
    return { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' };
  }
  if (lower.includes('12') && lower.includes('english medium')) {
    return { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' };
  }
  if (lower.includes('12')) {
    return { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' };
  }
  if (lower.includes('11') && lower.includes('arts')) {
    return { targetId: '69d2558bb197cb3b2106bdc8', sourceTitle: 'सफलता बैच - 11th Arts Batch 2026-27' };
  }
  if (lower.includes('11')) {
    return { targetId: '69d254f9d39eaab65a925dc1', sourceTitle: 'सफलता बैच - 11th Science Batch 2026-27' };
  }
  if (lower.includes('10')) {
    return { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' };
  }
  if (lower.includes('9')) {
    return { targetId: '697a073adf7e6d81153bd909', sourceTitle: 'उड़ान बैच - Class 9th Full Course 2026-27' };
  }
  if (lower.includes('polytechnic')) {
    return { targetId: '699ee30a545ca6af28270d88', sourceTitle: 'सार्थक बैच - Polytechnic Batch 2026' };
  }
  if (lower.includes('cuet')) {
    return { targetId: '697cc0a6c7a835952ed60208', sourceTitle: 'लक्ष्य बैच - CUET BATCH 2026 FOR ALL BOARD' };
  }
  return null;
}

const batchTestsCache = new Map<string, { at: number; tests: any[] }>();

async function fetchAllCourseTestsFromTb(courseId: string, tbToken?: string): Promise<any[]> {
  const cached = batchTestsCache.get(courseId);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
    return cached.tests;
  }

  const reqHeaders = tbToken
    ? makeTbDirectHeaders({ Authorization: `Bearer ${tbToken}` })
    : makeTbDirectHeaders();

  const fetchPage = async (page: number) => {
    const url = `${TB_DIRECT_API}/tests?courseId=${encodeURIComponent(courseId)}&page=${page}&limit=200`;
    const r = await fetchWithTimeout(url, { headers: reqHeaders }, 9000);
    if (!r.ok) return null;
    return (await r.json().catch(() => null)) as any;
  };

  const first = await fetchPage(1);
  if (!first || !Array.isArray(first.data)) return [];
  let rows: any[] = [...first.data];
  const totalPages = Math.min(Number(first.totalPages || 1), 5);
  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) => fetchPage(i + 2))
    );
    for (const pg of rest) {
      if (pg && Array.isArray(pg.data)) rows = rows.concat(pg.data);
    }
  }

  if (rows.length > 0) {
    batchTestsCache.set(courseId, { at: Date.now(), tests: rows });
  }
  return rows;
}

app.get('/api/v1/tb/tests', async (req: Request, res: Response) => {
  const rawCourseId = typeof req.query.courseId === 'string' ? req.query.courseId.trim() : '';
  const canonicalId = rawCourseId.replace(/^tb-/i, '');
  const batchTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';
  if (!canonicalId) {
    return res.status(400).json({ success: false, error: 'courseId is required' });
  }

  const tbToken = resolveRequestTbSession(req);
  let rows = await fetchAllCourseTestsFromTb(canonicalId, tbToken);
  let isInherited = false;
  let sourceBatchTitle = '';

  if (rows.length === 0) {
    const fb = resolveFallbackCourseForTests(canonicalId, batchTitle);
    if (fb && fb.targetId !== canonicalId) {
      rows = await fetchAllCourseTestsFromTb(fb.targetId, tbToken);
      if (rows.length > 0) {
        isInherited = true;
        sourceBatchTitle = rebrandText(fb.sourceTitle);
      }
    }
  }

  const tests = rows.map((t: any) => {
    const title = rebrandText(String(t?.name || t?.title || 'Mock Test').trim());
    return {
      id: String(t?._id || t?.id || ''),
      title,
      subject: inferTestSubjectFromTitle(title),
      totalQuestions: Number(t?.totalQuestions || 0),
      totalTime: Number(t?.totalTime || 15),
      type: String(t?.type || 'mock_test'),
      attempted: !!t?.attempted,
      isInherited,
      sourceBatchTitle: sourceBatchTitle || undefined,
    };
  }).filter((t) => t.id);

  return sendAuthResponse(
    req,
    res,
    200,
    { success: true, total: tests.length, tests },
    false
  );
});

app.post('/api/v1/tb/tests/:testId/start', async (req: Request, res: Response) => {
  const testId = String(req.params.testId || '').trim();
  const { wasEncrypted } = parseRawJsonBody(req);
  if (!/^[a-f0-9]{16,32}$/i.test(testId)) {
    return sendAuthResponse(req, res, 400, { success: false, error: 'Invalid test ID.' }, wasEncrypted);
  }

  const tbToken = resolveRequestTbSession(req);
  const candidateTokens = Array.from(
    new Set([tbToken, sharedStudentSession?.token || ''].filter((t) => t && t.length > 20))
  );

  try {
    const qUrl = `${TB_DIRECT_API}/tests/${encodeURIComponent(testId)}/questions/user`;
    let qJson: any = null;
    for (const tok of [...candidateTokens, '']) {
      try {
        const hdrs = tok
          ? makeTbDirectHeaders({ Authorization: `Bearer ${tok}` })
          : makeTbDirectHeaders();
        const qRes = await fetchWithTimeout(qUrl, { headers: hdrs }, 9000);
        if (qRes.ok) {
          qJson = await qRes.json().catch(() => null);
          break;
        }
      } catch {
        // try next token
      }
    }

    const rawQuestions = Array.isArray(qJson)
      ? qJson
      : Array.isArray(qJson?.data)
        ? qJson.data
        : [];
    if (rawQuestions.length === 0) {
      return sendAuthResponse(
        req,
        res,
        404,
        { success: false, message: 'इस टेस्ट के प्रश्न अभी उपलब्ध नहीं हैं।' },
        wasEncrypted
      );
    }

    let attemptId: string | null = null;
    for (const tok of candidateTokens) {
      try {
        const startRes = await fetchWithTimeout(
          `${TB_DIRECT_API}/tests/start`,
          {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: `Bearer ${tok}` }),
            body: JSON.stringify({ testId }),
          },
          8000
        );
        if (startRes.ok) {
          const startData: any = await startRes.json().catch(() => null);
          if (startData?._id || startData?.id || startData?.attemptId) {
            attemptId = String(startData._id || startData.id || startData.attemptId);
            break;
          }
        }
      } catch {
        // ignore and try fallback token
      }
    }

    const questions = rawQuestions.map((q: any, idx: number) => ({
      id: String(q?._id || q?.id || `q_${idx}`),
      questionHtml: String(q?.question || q?.questionText || q?.text || ''),
      questionImage: typeof q?.image === 'string' ? q.image : typeof q?.questionImage === 'string' ? q.questionImage : undefined,
      options: Array.isArray(q?.options)
        ? q.options.map((opt: any) => ({
            text: String(opt?.text ?? opt?.label ?? opt ?? ''),
            image: typeof opt?.image === 'string' ? opt.image : undefined,
          }))
        : [],
      marks: Number(q?.marks || 1),
      negativeMarks: Number(q?.negativeMarks || 0),
    }));

    return sendAuthResponse(
      req,
      res,
      200,
      {
        success: true,
        testId,
        attemptId,
        totalQuestions: questions.length,
        questions,
      },
      wasEncrypted
    );
  } catch {
    return sendAuthResponse(
      req,
      res,
      502,
      { success: false, message: 'टेस्ट शुरू करने में समस्या आई। कृपया पुनः प्रयास करें।' },
      wasEncrypted
    );
  }
});

app.post('/api/v1/tb/tests/:testId/submit', async (req: Request, res: Response) => {
  const testId = String(req.params.testId || '').trim();
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  if (!/^[a-f0-9]{16,32}$/i.test(testId)) {
    return sendAuthResponse(req, res, 400, { success: false, error: 'Invalid test ID.' }, wasEncrypted);
  }

  let attemptId = typeof payload?.attemptId === 'string' ? payload.attemptId.trim() : '';
  const answers = Array.isArray(payload?.answers)
    ? payload.answers
        .filter((a: any) => a && typeof a.questionId === 'string' && typeof a.selectedOption === 'number')
        .map((a: any) => ({ questionId: a.questionId, selectedOption: a.selectedOption }))
    : [];

  const tbToken = resolveRequestTbSession(req);
  const candidateTokens = Array.from(
    new Set([tbToken, sharedStudentSession?.token || ''].filter((t) => t && t.length > 20))
  );

  // Ensure an attemptId exists if client didn't get one during start
  let activeToken = candidateTokens[0] || '';
  if (!attemptId) {
    for (const tok of candidateTokens) {
      try {
        const startRes = await fetchWithTimeout(
          `${TB_DIRECT_API}/tests/start`,
          {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: `Bearer ${tok}` }),
            body: JSON.stringify({ testId }),
          },
          8000
        );
        if (startRes.ok) {
          const sd: any = await startRes.json().catch(() => null);
          if (sd?._id || sd?.id) {
            attemptId = String(sd._id || sd.id);
            activeToken = tok;
            break;
          }
        }
      } catch {
        // try next token
      }
    }
  }

  if (!attemptId || !activeToken) {
    return sendAuthResponse(
      req,
      res,
      400,
      { success: false, message: 'टेस्ट सबमिट करने के लिए कृपया 1 बार OTP से सत्र सक्रिय करें।' },
      wasEncrypted
    );
  }

  let submitData: any = null;
  for (const tok of [activeToken, ...candidateTokens.filter((t) => t !== activeToken)]) {
    try {
      const subRes = await fetchWithTimeout(
        `${TB_DIRECT_API}/tests/submit`,
        {
          method: 'POST',
          headers: makeTbDirectHeaders({ Authorization: `Bearer ${tok}` }),
          body: JSON.stringify({ attemptId, answers }),
        },
        10000
      );
      if (subRes.ok) {
        submitData = await subRes.json().catch(() => null);
        activeToken = tok;
        break;
      }
    } catch {
      // try next token
    }
  }

  if (!submitData) {
    return sendAuthResponse(
      req,
      res,
      502,
      { success: false, message: 'टेस्ट सबमिट नहीं हो सका। कृपया पुनः प्रयास करें।' },
      wasEncrypted
    );
  }

  let solutions: any[] = [];
  try {
    const solRes = await fetchWithTimeout(
      `${TB_DIRECT_API}/tests/solution/${encodeURIComponent(attemptId)}`,
      { headers: makeTbDirectHeaders({ Authorization: `Bearer ${activeToken}` }) },
      10000
    );
    if (solRes.ok) {
      const solJson: any = await solRes.json().catch(() => null);
      const rawList = Array.isArray(solJson?.data)
        ? solJson.data
        : Array.isArray(solJson)
          ? solJson
          : [];
      solutions = rawList.map((item: any, idx: number) => ({
        questionId: String(item?.questionId || item?._id || `q_${idx}`),
        questionHtml: String(item?.question || item?.questionText || ''),
        options: Array.isArray(item?.options)
          ? item.options.map((opt: any) => ({
              text: String(opt?.text ?? opt ?? ''),
              image: typeof opt?.image === 'string' ? opt.image : undefined,
              isCorrect: !!opt?.isCorrect,
            }))
          : [],
        selectedOption: typeof item?.selectedOption === 'number' ? item.selectedOption : null,
        correctOption:
          typeof item?.correctOption === 'number'
            ? item.correctOption
            : Array.isArray(item?.options)
              ? Math.max(0, item.options.findIndex((o: any) => o?.isCorrect))
              : 0,
        isCorrect: !!item?.isCorrect,
        status:
          item?.status === 'correct' || item?.isCorrect
            ? 'correct'
            : item?.selectedOption === null || item?.selectedOption === undefined || item?.status === 'skipped'
              ? 'skipped'
              : 'wrong',
        explanation: typeof item?.explanation === 'string' ? item.explanation : '',
      }));
    }
  } catch {
    // solutions optional if endpoint timed out
  }

  const correctParts = typeof submitData.correct === 'string' ? submitData.correct.split('/') : [];
  const correctCount = Number(correctParts[0] || solutions.filter((s) => s.isCorrect).length || 0);
  const totalQuestions = Number(
    correctParts[1] || solutions.length || submitData.totalQuestions || answers.length || 0
  );
  const wrongCount = Number(
    submitData.wrong ?? solutions.filter((s) => s.status === 'wrong').length ?? 0
  );
  const skippedCount = Number(
    submitData.skipped ?? Math.max(0, totalQuestions - correctCount - wrongCount)
  );
  const pctNum = parseFloat(String(submitData.percentage || '0').replace('%', '')) || 0;
  const accNum = parseFloat(String(submitData.accuracy || '0').replace('%', '')) || 0;

  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: true,
      result: {
        score: Number(submitData.score ?? correctCount),
        totalMarks: totalQuestions,
        percentage: pctNum,
        correctCount,
        wrongCount,
        skippedCount,
        totalQuestions,
        accuracy: accNum,
        timeTaken: String(submitData.timeTaken || ''),
        rank: submitData.rank != null ? Number(submitData.rank) : undefined,
        totalStudents: submitData.totalStudents != null ? Number(submitData.totalStudents) : undefined,
        percentile: submitData.percentile != null ? Number(submitData.percentile) : undefined,
        attemptId,
      },
      solutions,
    },
    wasEncrypted
  );
});

// Branded GB STUDY banner for batches without external image posters
app.get('/api/v1/gb-poster', (_req: Request, res: Response) => {
  const bannerPath = path.join(__dirname, 'public', 'gb-study-banner.png');
  if (fs.existsSync(bannerPath)) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(bannerPath);
  }
  const fallbackThumb = path.join(__dirname, 'public', 'default-thumbnail.png');
  if (fs.existsSync(fallbackThumb)) {
    return res.sendFile(fallbackThumb);
  }
  return res.status(404).end();
});

// Safe proxy for StudyX / Target Board / DigitalOcean batch & class images
app.get('/api/v1/tb-image', async (req: Request, res: Response) => {
  const rawParam = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const isBatchFallback = req.query.fallback === 'batch';
  const rawUrl = rawParam.startsWith('/') ? `${STUDYX_BASE}${rawParam}` : rawParam;
  if (rawUrl && isSafeExternalUrl(rawUrl)) {
    try {
      const imgHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Referer: 'https://targetboard.co.in/',
      };
      try {
        if (new URL(rawUrl).hostname === 'seashell-app-3z5jp.ondigitalocean.app' && sharedStudentSession?.token) {
          imgHeaders.Authorization = `Bearer ${sharedStudentSession.token}`;
        }
      } catch {
        // ignore
      }
      const imgRes = await fetchWithTimeout(rawUrl, { headers: imgHeaders }, 10000);
      const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
      if (imgRes.ok && ct.startsWith('image/')) {
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.send(Buffer.from(await imgRes.arrayBuffer()));
      }
    } catch {
      // fall through
    }
  }
  const preferredFallback = isBatchFallback
    ? path.join(__dirname, 'public', 'gb-study-banner.png')
    : path.join(__dirname, 'public', 'default-thumbnail.png');
  const fallbackThumb = fs.existsSync(preferredFallback)
    ? preferredFallback
    : path.join(__dirname, 'public', 'default-thumbnail.png');
  if (fs.existsSync(fallbackThumb)) {
    return res.sendFile(fallbackThumb);
  }
  return res.status(404).end();
});

// Stream/lecture banner image handler with clean local fallback
app.get('/api/v1/secure/img/*', (_req: Request, res: Response) => {
  const fallbackThumb = path.join(__dirname, 'public', 'default-thumbnail.png');
  if (fs.existsSync(fallbackThumb)) {
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.sendFile(fallbackThumb);
  }
  return res.status(404).end();
});

// Direct safe PDF streaming proxy (supports DigitalOcean Spaces, Target Board & StudyX paths)
app.get('/api/v1/pdf-proxy', async (req: Request, res: Response) => {
  const rawParam = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  const rawUrl = rawParam.startsWith('/') ? `${STUDYX_BASE}${rawParam}` : rawParam;
  if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
    return res.status(400).json({ success: false, error: 'Invalid PDF URL' });
  }
  try {
    const pdfHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'application/pdf,*/*',
      Referer: 'https://targetboard.co.in/',
    };
    try {
      if (new URL(rawUrl).hostname === 'seashell-app-3z5jp.ondigitalocean.app' && sharedStudentSession?.token) {
        pdfHeaders.Authorization = `Bearer ${sharedStudentSession.token}`;
      }
    } catch {
      // ignore
    }
    const pdfRes = await fetchWithTimeout(rawUrl, { headers: pdfHeaders }, 25000);
    if (!pdfRes.ok) {
      return res.status(pdfRes.status).json({ success: false, error: 'PDF unavailable' });
    }
    res.setHeader('Content-Type', pdfRes.headers.get('content-type') || 'application/pdf');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const buf = Buffer.from(await pdfRes.arrayBuffer());
    return res.send(buf);
  } catch {
    return res.status(502).json({ success: false, error: 'Failed to load PDF document' });
  }
});

// Proxy TPStreams API / Widevine license calls directly to app.tpstreams.com (100% independent of old website)
app.all('/api/v1/kuepke/*', async (req: Request, res: Response) => {
  const targetUrl = `${TPSTREAMS_BASE}${req.originalUrl}`;
  const method = req.method.toUpperCase();
  const headers: Record<string, string> = {
    Origin: TPSTREAMS_BASE,
    Referer: `${TPSTREAMS_BASE}/`,
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  };
  for (const k of ['content-type', 'accept', 'authorization', 'x-csrftoken', 'x-requested-with']) {
    const v = req.headers[k];
    if (typeof v === 'string' && v) headers[k] = v;
  }
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    const rawBuf = Buffer.isBuffer(req.body)
      ? req.body
      : typeof req.body === 'string'
        ? Buffer.from(req.body)
        : undefined;
    if (rawBuf && rawBuf.length > 0) init.body = new Uint8Array(rawBuf);
  }
  try {
    const tpRes = await fetchWithTimeout(targetUrl, init, 12000);
    res.status(tpRes.status);
    for (const h of SAFE_RESPONSE_HEADERS) {
      const v = tpRes.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    const buf = Buffer.from(await tpRes.arrayBuffer());
    return res.send(buf);
  } catch {
    return res.status(502).json({ success: false, error: 'DRM/stream key request failed' });
  }
});

function findStreamAssetInTreeArray(
  rawTree: any[],
  streamId: string,
  lectureTitle = ''
): { assetId: string; hlsUrl: string } | null {
  if (!Array.isArray(rawTree)) return null;
  const stack = [...rawTree];
  const normTitle = lectureTitle.trim().toLowerCase();
  let titleFallback: { assetId: string; hlsUrl: string } | null = null;

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const buckets = [
      ...(Array.isArray(node.lessons) ? node.lessons : []),
      ...(Array.isArray(node.streams) ? node.streams : []),
      ...(Array.isArray(node.contents) ? node.contents : []),
    ];
    for (const item of buckets) {
      const src =
        item?.refId && typeof item.refId === 'object'
          ? item.refId
          : item?.source && typeof item.source === 'object'
            ? item.source
            : item;
      const itemIds = [item?._id, item?.id, src?._id, src?.id].filter(Boolean).map(String);
      const foundAsset = String(
        src?.tpAssetId ||
          src?.liveAssetId ||
          src?.video?.assetId ||
          src?.assetId ||
          item?.tpAssetId ||
          item?.liveAssetId ||
          item?.assetId ||
          ''
      ).trim();
      const rawYtId = String(src?.youtubeId || item?.youtubeId || '').trim();
      const foundHls = String(
        src?.hlsUrl ||
          item?.hlsUrl ||
          src?.playbackUrl ||
          item?.playbackUrl ||
          src?.liveUrl ||
          item?.liveUrl ||
          src?.streamUrl ||
          item?.streamUrl ||
          src?.m3u8Url ||
          item?.m3u8Url ||
          src?.videoUrl ||
          src?.video?.url ||
          src?.youtubeUrl ||
          item?.youtubeUrl ||
          src?.embedUrl ||
          item?.embedUrl ||
          (rawYtId ? `https://www.youtube.com/watch?v=${rawYtId}` : '') ||
          ''
      ).trim();
      const hasRawAsset = !!foundAsset && !foundAsset.startsWith('vid_');
      const hasDirectHls = !!foundHls && foundHls.startsWith('http');

      if (streamId && itemIds.includes(streamId) && (hasRawAsset || hasDirectHls || foundAsset || foundHls)) {
        return { assetId: foundAsset, hlsUrl: foundHls };
      }

      if (
        !titleFallback &&
        normTitle &&
        (hasRawAsset || hasDirectHls) &&
        String(src?.title || item?.title || '').trim().toLowerCase() === normTitle
      ) {
        titleFallback = { assetId: foundAsset, hlsUrl: foundHls };
      }
    }
    if (Array.isArray(node.children)) {
      stack.push(...node.children);
    }
  }
  return titleFallback;
}

function findStreamAssetInCachedTrees(
  streamId: string,
  courseId = '',
  lectureTitle = ''
): { assetId: string; hlsUrl: string } | null {
  if ((!streamId && !lectureTitle) || !fs.existsSync(TREE_CACHE_DIR)) return null;
  try {
    const preferred = courseId ? [`${courseId}.json`] : [];
    const others = fs
      .readdirSync(TREE_CACHE_DIR)
      .filter((f) => f.endsWith('.json') && !preferred.includes(f));
    for (const file of [...preferred, ...others]) {
      const p = path.join(TREE_CACHE_DIR, file);
      if (!fs.existsSync(p)) continue;
      const rawTree = JSON.parse(fs.readFileSync(p, 'utf8'));
      const hit = findStreamAssetInTreeArray(rawTree, streamId, lectureTitle);
      if (hit && ((hit.assetId && !hit.assetId.startsWith('vid_')) || hit.hlsUrl.startsWith('http'))) {
        return hit;
      }
    }
  } catch {
    // ignore tree lookup failure
  }
  return null;
}

// Stream ticket creation: Direct Target Board (/streams/:id, /category/tree-user, /tpstreams/token) -> StudyX -> Direct HLS / YouTube / Embed
app.post('/api/v1/tb/create-stream-ticket', async (req: Request, res: Response) => {
  const { payload, wasEncrypted } = parseRawJsonBody(req);
  let assetId = String(payload?.assetId || '').trim();
  const streamId = String(payload?.streamId || '').trim();
  const courseId = String(payload?.courseId || '').replace(/^tb-/i, '').trim();
  const lectureTitle = String(payload?.title || '').trim();
  let hlsUrl = String(payload?.hlsUrl || '').trim();
  let isLive = !!payload?.isLive;
  const isStream = !!payload?.isStream || isLive;
  const rawStartTime = String(payload?.startTime || '').trim();
  const rawToken = typeof payload?.token === 'string' ? payload.token.trim() : '';
  const tokenCandidates = getCandidateTbTokens(req, rawToken);
  const effectiveToken = tokenCandidates[0] || '';

  let tbAccessDenied = false;
  let latestStreamStatus = '';
  let latestTpStatus = '';
  let latestStartTime = rawStartTime;

  // Step 0a: Direct Target Board /streams/:streamId lookup (always runs for streams to catch live transitions!)
  if (
    streamId &&
    tokenCandidates.length > 0 &&
    (isStream || isLive || !assetId || assetId.startsWith('vid_') || !hlsUrl || hlsUrl.startsWith('/api/v1/secure/'))
  ) {
    for (const candTok of tokenCandidates) {
      try {
        const stRes = await fetchWithTimeout(
          `${TB_DIRECT_API}/streams/${encodeURIComponent(streamId)}`,
          { headers: makeTbDirectHeaders({ Authorization: `Bearer ${candTok}` }) },
          6500
        );
        if (stRes.status === 401 || stRes.status === 403) {
          tbAccessDenied = true;
          continue;
        }
        if (stRes.ok) {
          const stJson: any = await stRes.json().catch(() => null);
          const stObj = stJson?.stream || stJson?.data || stJson;
          latestStreamStatus = String(stObj?.status || '').toLowerCase();
          latestTpStatus = String(stObj?.tpStatus || '').toUpperCase();
          latestStartTime =
            stObj?.startTime ||
            stObj?.scheduledAt ||
            stObj?.scheduledTime ||
            stObj?.scheduledStart ||
            latestStartTime;
          if (latestTpStatus === 'STREAMING' || latestStreamStatus === 'live' || stObj?.isLive === true) {
            isLive = true;
          }
          const stAsset = String(
            stObj?.tpAssetId || stObj?.liveAssetId || stObj?.video?.assetId || stObj?.assetId || ''
          ).trim();
          if (stAsset && !stAsset.startsWith('vid_')) assetId = stAsset;
          const stYtId = String(stObj?.youtubeId || '').trim();
          const stUrl = String(
            stObj?.hlsUrl ||
              stObj?.playbackUrl ||
              stObj?.liveUrl ||
              stObj?.streamUrl ||
              stObj?.m3u8Url ||
              stObj?.recordingUrl ||
              stObj?.vodUrl ||
              stObj?.video?.url ||
              stObj?.videoUrl ||
              stObj?.youtubeUrl ||
              stObj?.embedUrl ||
              (stYtId ? `https://www.youtube.com/watch?v=${stYtId}` : '') ||
              ''
          ).trim();
          if (stUrl && stUrl.startsWith('http')) hlsUrl = stUrl;
          break;
        }
      } catch {
        // continue to next candidate
      }
    }
  }

  // Step 0b: Recover unencrypted assetId/hlsUrl from active live cache, Direct Target Board course streams, cached trees, or StudyX tree
  if ((isStream || !assetId || assetId.startsWith('vid_') || !hlsUrl || hlsUrl.startsWith('/api/v1/secure/')) && (streamId || lectureTitle)) {
    const normT = lectureTitle.trim().toLowerCase();
    const cachedLiveHit = cachedLiveStreamsResult.find(
      (s) =>
        (streamId && (String(s._id || '') === streamId || String(s.id || '') === streamId)) ||
        (normT && String(s.title || '').trim().toLowerCase() === normT)
    );
    if (cachedLiveHit) {
      const ca = String(cachedLiveHit.tpAssetId || cachedLiveHit.assetId || '').trim();
      const ch = String(cachedLiveHit.hlsUrl || '').trim();
      if (ca && !ca.startsWith('vid_')) assetId = ca;
      if (ch && ch.startsWith('http')) hlsUrl = ch;
      if (!latestStreamStatus && cachedLiveHit.status) {
        latestStreamStatus = String(cachedLiveHit.status).toLowerCase();
      }
      if (!latestTpStatus && cachedLiveHit.tpStatus) {
        latestTpStatus = String(cachedLiveHit.tpStatus).toUpperCase();
      }
      if (!latestStartTime && cachedLiveHit.startTime) {
        latestStartTime = String(cachedLiveHit.startTime);
      }
      if (cachedLiveHit.status === 'LIVE') isLive = true;
    }

    if ((isStream || !assetId || assetId.startsWith('vid_') || !hlsUrl.startsWith('http')) && courseId && tokenCandidates.length > 0) {
      for (const candTok of tokenCandidates) {
        try {
          const scRes = await fetchWithTimeout(
            `${TB_DIRECT_API}/streams/course/${encodeURIComponent(courseId)}`,
            { headers: makeTbDirectHeaders({ Authorization: `Bearer ${candTok}` }) },
            4500
          );
          if (scRes.status === 401 || scRes.status === 403) {
            tbAccessDenied = true;
            continue;
          }
          if (scRes.ok) {
            const scJson: any = await scRes.json().catch(() => null);
            const list = Array.isArray(scJson?.streams)
              ? scJson.streams
              : Array.isArray(scJson?.data)
                ? scJson.data
                : [];
            const hit = list.find(
              (s: any) =>
                (streamId && (String(s?._id || '') === streamId || String(s?.id || '') === streamId)) ||
                (normT && String(s?.title || '').trim().toLowerCase() === normT)
            );
            if (hit) {
              const sa = String(hit.tpAssetId || hit.liveAssetId || hit.video?.assetId || hit.assetId || '').trim();
              const yt = String(hit.youtubeId || '').trim();
              const su = String(
                hit.hlsUrl || hit.playbackUrl || hit.liveUrl || hit.streamUrl || hit.m3u8Url || hit.recordingUrl || hit.youtubeUrl || hit.embedUrl || (yt ? `https://www.youtube.com/watch?v=${yt}` : '') || ''
              ).trim();
              if (sa && !sa.startsWith('vid_')) assetId = sa;
              if (su && su.startsWith('http')) hlsUrl = su;
              if (hit.status) latestStreamStatus = String(hit.status).toLowerCase();
              if (hit.tpStatus) latestTpStatus = String(hit.tpStatus).toUpperCase();
              if (hit.startTime || hit.scheduledAt || hit.scheduledStart) {
                latestStartTime = hit.startTime || hit.scheduledAt || hit.scheduledStart;
              }
              if (latestTpStatus === 'STREAMING' || latestStreamStatus === 'live' || hit.isLive === true) {
                isLive = true;
              }
            }
            break;
          }
        } catch {
          // continue to next candidate
        }
      }
    }

    if (!assetId || assetId.startsWith('vid_') || !hlsUrl.startsWith('http')) {
      const recovered = findStreamAssetInCachedTrees(streamId, courseId, lectureTitle);
      if (recovered) {
        if (recovered.assetId && !recovered.assetId.startsWith('vid_')) assetId = recovered.assetId;
        if (recovered.hlsUrl && recovered.hlsUrl.startsWith('http')) hlsUrl = recovered.hlsUrl;
      }
    }
    if ((!assetId || assetId.startsWith('vid_') || !hlsUrl.startsWith('http')) && courseId && effectiveToken) {
      for (const candTok of tokenCandidates) {
        const tbTree = await fetchDirectTbCourseTree(courseId, candTok);
        if (tbTree) {
          const hit = findStreamAssetInTreeArray(tbTree, streamId, lectureTitle);
          if (hit) {
            if (hit.assetId && !hit.assetId.startsWith('vid_')) assetId = hit.assetId;
            if (hit.hlsUrl && hit.hlsUrl.startsWith('http')) hlsUrl = hit.hlsUrl;
          }
          break;
        }
      }
    }
    if ((!assetId || assetId.startsWith('vid_')) && courseId) {
      const freshTree = await fetchStudyxCourseTree(courseId);
      if (freshTree) {
        const hit = findStreamAssetInTreeArray(freshTree, streamId, lectureTitle);
        if (hit) {
          if (hit.assetId && !hit.assetId.startsWith('vid_')) assetId = hit.assetId;
          if (hit.hlsUrl && hit.hlsUrl.startsWith('http')) hlsUrl = hit.hlsUrl;
        }
      }
    }
  }

  const isConfirmedNotStarted =
    latestTpStatus === 'NOT_STARTED' ||
    latestTpStatus === 'SCHEDULED' ||
    latestStreamStatus === 'scheduled' ||
    latestStreamStatus === 'upcoming' ||
    latestStreamStatus === 'created';

  // Priority 1: Direct Target Board -> TPStreams token (skip when confirmed NOT_STARTED unless no other info)
  if (assetId && !assetId.startsWith('vid_') && tokenCandidates.length > 0 && !isConfirmedNotStarted) {
    for (const candTok of tokenCandidates) {
      try {
        const tkRes = await fetchWithTimeout(
          `${TB_DIRECT_API}/tpstreams/token/${encodeURIComponent(assetId)}`,
          {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: `Bearer ${candTok}` }),
            body: JSON.stringify({}),
          },
          9000
        );
        if (tkRes.status === 401 || tkRes.status === 403) {
          tbAccessDenied = true;
          continue;
        }
        if (tkRes.ok) {
          const tkJson: any = await tkRes.json().catch(() => null);
          const accessToken = tkJson?.code || tkJson?.access_token || tkJson?.data?.code;
          const tkHls = String(
            tkJson?.hlsUrl || tkJson?.playbackUrl || tkJson?.playback_url || tkJson?.data?.hlsUrl || ''
          ).trim();
          if (typeof accessToken === 'string' && accessToken.length > 0) {
            const ticketId = createLocalTicket({
              kind: 'tpstreams',
              assetId,
              accessToken,
              isLive,
            });
            return sendAuthResponse(
              req,
              res,
              200,
              { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
              wasEncrypted
            );
          }
          if (tkHls && isSafeExternalUrl(tkHls)) {
            const ticketId = createLocalTicket({ kind: 'hls', hlsUrl: tkHls, isLive });
            return sendAuthResponse(
              req,
              res,
              200,
              { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
              wasEncrypted
            );
          }
        }
      } catch {
        // try next candidate or fall through
      }
    }
  }

  // Priority 2: Direct YouTube Live URL/ID when Target Board live uses YouTube
  const ytId = hlsUrl ? extractYoutubeVideoId(hlsUrl) : '';
  if (ytId) {
    const ticketId = createLocalTicket({ kind: 'youtube', youtubeUrl: hlsUrl, isLive });
    return sendAuthResponse(
      req,
      res,
      200,
      { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
      wasEncrypted
    );
  }

  // Probe direct .m3u8 URL before trusting it (old CloudFront /live/ URLs return 404 after live class ends)
  async function isAliveHlsManifest(url: string): Promise<boolean> {
    if (!url || !isSafeExternalUrl(url)) return false;
    try {
      const probeRes = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Referer: 'https://targetboard.co.in/',
          },
        },
        3500
      );
      if (url.includes('d3tphhabckqhz3.cloudfront.net/live/') && !probeRes.ok) {
        return false;
      }
      if (probeRes.status === 404 || probeRes.status === 410) {
        return false;
      }
      if (probeRes.ok) {
        const snippet = (await probeRes.text()).slice(0, 200);
        if (!snippet.includes('#EXT')) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  // Priority 3: Direct external HTTPS HLS URL for active live/recorded streams
  if (hlsUrl && isSafeExternalUrl(hlsUrl) && hlsUrl.includes('.m3u8')) {
    if (await isAliveHlsManifest(hlsUrl)) {
      const ticketId = createLocalTicket({
        kind: 'hls',
        hlsUrl,
        isLive,
      });
      return sendAuthResponse(
        req,
        res,
        200,
        { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
        wasEncrypted
      );
    }
    hlsUrl = '';
  }

  // Priority 4: StudyX video resolution endpoint (/api/tb/video/<assetId>)
  if (assetId && !assetId.startsWith('vid_')) {
    try {
      const sxRes = await fetchWithTimeout(
        `${STUDYX_BASE}/api/tb/video/${encodeURIComponent(assetId)}`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'application/json',
          },
        },
        8000
      );
      if (sxRes.ok) {
        const sxJson: any = await sxRes.json().catch(() => null);
        const sxHls = String(sxJson?.hlsUrl || '').trim();
        if (sxHls && isSafeExternalUrl(sxHls)) {
          const ticketId = createLocalTicket({ kind: 'hls', hlsUrl: sxHls, isLive });
          return sendAuthResponse(
            req,
            res,
            200,
            { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
            wasEncrypted
          );
        }
        const sxEmbed = String(sxJson?.embedUrl || '').trim();
        if (sxEmbed && isSafeExternalUrl(sxEmbed)) {
          const embUrl = sxEmbed.replace('autoplay=0', 'autoplay=1');
          const embRes = await fetchWithTimeout(
            embUrl,
            {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Origin: 'https://targetboard.co.in',
                Referer: 'https://targetboard.co.in/',
              },
            },
            7000
          );
          if (embRes.ok) {
            let html = await embRes.text();
            if (!html.includes('<title>Not Found</title>') && !html.includes('<h1>Not Found</h1>')) {
              html = stripLegacyPlayerOverlay(rebrandText(html));
              const addon = buildGbStudyAddonHtml();
              html = html.includes('</body>') ? html.replace('</body>', `${addon}</body>`) : `${html}${addon}`;
              const ticketId = createLocalTicket({ kind: 'html', html, isLive });
              return sendAuthResponse(
                req,
                res,
                200,
                { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
                wasEncrypted
              );
            }
          }
        }
      }
    } catch {
      // fall through
    }
  }

  // Priority 5: Any remaining direct external HTTPS HLS or Embed URL
  if (hlsUrl && isSafeExternalUrl(hlsUrl)) {
    const looksEmbed = hlsUrl.includes('/embed') || hlsUrl.includes('tpstreams.com/embed');
    if (looksEmbed || !hlsUrl.includes('.m3u8') || (await isAliveHlsManifest(hlsUrl))) {
      const ticketId = createLocalTicket(
        looksEmbed
          ? { kind: 'embed', embedUrl: hlsUrl, isLive }
          : { kind: 'hls', hlsUrl, isLive }
      );
      return sendAuthResponse(
        req,
        res,
        200,
        { success: true, watchUrl: `/api/v1/stream/watch/${ticketId}` },
        wasEncrypted
      );
    }
  }

  // Priority 5b: Clean Scheduled Waiting Room when a scheduled stream has not started broadcasting yet
  if (
    isConfirmedNotStarted ||
    (isStream &&
      !isLive &&
      latestTpStatus !== 'COMPLETED' &&
      latestStreamStatus !== 'ended' &&
      (!assetId || assetId.startsWith('vid_')) &&
      (!hlsUrl || hlsUrl.includes('/live/')))
  ) {
    return sendAuthResponse(
      req,
      res,
      200,
      {
        success: true,
        notStarted: true,
        status: 'UPCOMING',
        startTime: latestStartTime || rawStartTime,
        message: 'यह लाइव क्लास अभी शुरू नहीं हुई है। क्लास शुरू होते ही वीडियो अपने आप चलने लगेगा।',
      },
      wasEncrypted
    );
  }

  // Priority 6: Clean OTP activation trigger whenever Target Board token is missing or expired (401)
  return sendAuthResponse(
    req,
    res,
    200,
    {
      success: false,
      needsAuth: true,
      error: tbAccessDenied
        ? 'पिछला सेशन समाप्त हो गया है। लेक्चर चलाने के लिए कृपया 1 बार OTP से पुनः सक्रिय करें।'
        : 'वीडियो/लाइव क्लास चलाने के लिए एक बार मोबाइल OTP से सक्रिय करें।',
    },
    wasEncrypted
  );
});

// Watch endpoint: serves local TPStreams/HLS/YouTube/Embed/cached-HTML tickets directly
app.get('/api/v1/stream/watch/:ticket', async (req: Request, res: Response) => {
  const ticket = String(req.params.ticket || '');
  const localMeta = localStreamTickets.get(ticket);

  if (localMeta) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (localMeta.kind === 'html' && localMeta.html) {
      return res.send(localMeta.html);
    }

    if (localMeta.kind === 'youtube' && localMeta.youtubeUrl) {
      return res.send(renderLocalYoutubePlayerHtml(localMeta.youtubeUrl, localMeta.isLive));
    }

    if (localMeta.kind === 'embed' && localMeta.embedUrl) {
      return res.send(renderLocalEmbedPlayerHtml(localMeta.embedUrl));
    }

    if (localMeta.kind === 'hls' && localMeta.hlsUrl) {
      return res.send(renderLocalHlsPlayerHtml(localMeta.hlsUrl, localMeta.isLive));
    }

    if (localMeta.kind === 'tpstreams' && localMeta.assetId && localMeta.accessToken) {
      const embedUrl = `${TPSTREAMS_BASE}/embed/${TPSTREAMS_ORG}/${encodeURIComponent(
        localMeta.assetId
      )}/?access_token=${encodeURIComponent(localMeta.accessToken)}&autoplay=1`;
      try {
        const tpRes = await fetchWithTimeout(
          embedUrl,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              Referer: 'https://targetboard.co.in/',
              Origin: 'https://targetboard.co.in',
            },
          },
          10000
        );
        if (tpRes.ok) {
          let html = stripLegacyPlayerOverlay(await tpRes.text())
            .replace(/https:\/\/app\.tpstreams\.com\/api\/v1\/kuepke\//gi, '/api/v1/kuepke/');
          const liveFlagScript = `<script>window.__gbIsLive = ${localMeta.isLive ? 'true' : 'false'};</script>`;
          const addon = `${liveFlagScript}${buildGbStudyAddonHtml()}`;
          if (html.includes('</body>')) {
            html = html.replace('</body>', `${addon}</body>`);
          } else {
            html += addon;
          }
          return res.send(html);
        }
      } catch {
        // fall through to error
      }
      return res.status(502).send(
        '<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#000;color:#fff;font-family:sans-serif;">Unable to start TPStreams player. Please retry.</div>'
      );
    }
  }

  return res.status(410).send(
    '<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#000;color:#fff;font-family:sans-serif;">Session ticket expired. Please close and click Retry.</div>'
  );
});

// Unmatched API endpoints return clean JSON 404 (no external fallback website dependency)
app.all('/api/*', (_req: Request, res: Response) =>
  res.status(404).json({ success: false, error: 'Endpoint not found' })
);
app.all('/vg/*', (_req: Request, res: Response) =>
  res.status(404).json({ success: false, data: [], error: 'Endpoint not found' })
);

// Local batch thumbnails -> graceful fallback to GB STUDY banner
app.get('/batch_thumbs/:file', (req: Request, res: Response, next) => {
  const localPath = path.join(__dirname, 'public', 'batch_thumbs', req.params.file);
  if (fs.existsSync(localPath)) {
    return next();
  }
  const gbBanner = path.join(__dirname, 'public', 'gb-study-banner.png');
  if (fs.existsSync(gbBanner)) {
    return res.sendFile(gbBanner);
  }
  const fallbackThumb = path.join(__dirname, 'public', 'default-thumbnail.png');
  if (fs.existsSync(fallbackThumb)) {
    return res.sendFile(fallbackThumb);
  }
  return res.status(404).end();
});

// Serve verified Cloudflare Pages Direct Upload ZIP cleanly for download
app.get(['/gbstudytb-cloudflare.zip', '/gbstudykhangs-cloudflare.zip'], (req: Request, res: Response) => {
  const zipPath = path.join(SHARED_SESSION_DIR, 'gbstudytb-cloudflare.zip');
  if (!fs.existsSync(zipPath)) {
    return res.status(404).send('Deployment ZIP package not generated yet.');
  }
  const stat = fs.statSync(zipPath);
  const outName = req.path.includes('khangs') ? 'gbstudykhangs-cloudflare.zip' : 'gbstudytb-cloudflare.zip';
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'no-store');
  return fs.createReadStream(zipPath).pipe(res);
});


async function startServer() {
  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GB STUDY Server running on http://0.0.0.0:${PORT}`);
    // Continuous background mirror of Target Board newly uploaded lectures, PDFs, & live classes
    setInterval(() => {
      const hasToken = !!(sharedStudentSession?.token && sharedStudentSession.token.length > 20);
      if (hasToken || Date.now() - lastTreesFullSyncAt > 5 * 60 * 1000) {
        void syncAllTreesInBackground(false);
      }
    }, 90_000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
});
