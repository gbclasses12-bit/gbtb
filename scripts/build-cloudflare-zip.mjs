import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const CF_DIST = path.join(ROOT, '.cf_dist');
const STATIC_DATA_DIR = path.join(CF_DIST, 'static_data');
const OUTPUT_ZIP = path.join(ROOT, 'data', 'gbstudytb-cloudflare.zip');

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyRecursive(src, dest, excludeSubdirs = []) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      if (excludeSubdirs.includes(entry)) continue;
      copyRecursive(path.join(src, entry), path.join(dest, entry), []);
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

const STATIC_TREES_DIR = path.join(STATIC_DATA_DIR, 'trees');

function compactTreeNode(node) {
  if (!node || typeof node !== 'object') return null;
  const out = { _id: node._id, name: node.name || node.title || '' };
  const seen = new Set();
  const lessons = [];
  const contents = [];
  const buckets = [
    ...(Array.isArray(node.lessons) ? node.lessons : []),
    ...(Array.isArray(node.streams) ? node.streams : []),
    ...(Array.isArray(node.contents) ? node.contents : []),
  ];
  for (const rawItem of buckets) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const src =
      rawItem.refId && typeof rawItem.refId === 'object'
        ? rawItem.refId
        : rawItem.source && typeof rawItem.source === 'object'
          ? rawItem.source
          : rawItem;
    const id = String(src._id || src.id || rawItem._id || rawItem.id || '');
    const pdfUrl =
      src.pdf?.url ||
      src.pdfUrl ||
      src.notesUrl ||
      src.fileUrl ||
      src.attachmentUrl ||
      rawItem.pdf?.url ||
      rawItem.pdfUrl ||
      rawItem.notesUrl ||
      '';
    const tpAssetId =
      src.tpAssetId ||
      src.liveAssetId ||
      src.video?.assetId ||
      src.assetId ||
      rawItem.tpAssetId ||
      rawItem.liveAssetId ||
      rawItem.assetId ||
      '';
    const rawYtId = String(src.youtubeId || rawItem.youtubeId || '').trim();
    const hlsUrl =
      src.hlsUrl ||
      rawItem.hlsUrl ||
      src.playbackUrl ||
      rawItem.playbackUrl ||
      src.liveUrl ||
      rawItem.liveUrl ||
      src.streamUrl ||
      rawItem.streamUrl ||
      src.m3u8Url ||
      rawItem.m3u8Url ||
      src.video?.url ||
      src.youtubeUrl ||
      rawItem.youtubeUrl ||
      src.embedUrl ||
      rawItem.embedUrl ||
      (rawYtId ? `https://www.youtube.com/watch?v=${rawYtId}` : '') ||
      '';
    const isPdf = src.type === 'pdf' || rawItem.type === 'pdf' || (!!pdfUrl && !tpAssetId && !hlsUrl);
    const dedupeKey =
      (isPdf ? 'p:' : 'v:') + (id || pdfUrl || tpAssetId || hlsUrl || src.title || rawItem.title || '');
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const slim = { _id: id, title: String(src.title || rawItem.title || '').trim() };
    const desc = src.description || rawItem.description;
    if (desc) slim.description = desc;
    const cAt = src.startTime || src.scheduledAt || src.createdAt || rawItem.createdAt;
    if (cAt) slim.createdAt = cAt;
    if (isPdf && pdfUrl) {
      slim.type = 'pdf';
      slim.pdf = { url: pdfUrl };
      const fn = src.pdf?.fileName || rawItem.pdf?.fileName;
      if (fn && fn !== `${slim.title}.pdf`) slim.pdf.fileName = fn;
      contents.push(slim);
    } else if (tpAssetId || hlsUrl || src.type === 'video' || src.type === 'stream' || src.type === 'live' || rawItem.type === 'stream' || rawItem.type === 'live' || src.isLive === true) {
      slim.type = src.type === 'stream' || src.type === 'live' || rawItem.type === 'stream' || rawItem.type === 'live' || src.isLive === true ? 'stream' : 'video';
      if (tpAssetId) slim.tpAssetId = tpAssetId;
      if (hlsUrl) slim.hlsUrl = hlsUrl;
      const st = src.status || rawItem.status;
      if (st && st !== 'ended') slim.status = st;
      const tps = src.tpStatus || rawItem.tpStatus;
      if (tps && tps !== 'COMPLETED') slim.tpStatus = tps;
      if (src.isLive === true || rawItem.isLive === true) slim.isLive = true;
      const thumb = src.bannerUrl || src.thumbnail || rawItem.bannerUrl || rawItem.thumbnail;
      if (thumb && !thumb.startsWith('/api/v1/secure/img/')) slim.thumbnail = thumb;
      lessons.push(slim);
    }
  }
  if (lessons.length) out.lessons = lessons;
  if (contents.length) out.contents = contents;
  if (Array.isArray(node.children) && node.children.length) {
    out.children = node.children.map(compactTreeNode).filter(Boolean);
  }
  return out;
}

function buildLiveCandidatesIndex() {
  const treesDir = path.join(ROOT, 'catalog_cache', 'trees');
  const batchesFile = path.join(ROOT, 'catalog_cache', 'batches.json');
  const liveCandidates = [];
  const seenIds = new Set();
  const titleMap = new Map();
  const thumbMap = new Map();

  if (fs.existsSync(batchesFile)) {
    const bJson = JSON.parse(fs.readFileSync(batchesFile, 'utf8'));
    for (const b of bJson.new || []) {
      const id = String(b.id || b._id || '');
      if (!id) continue;
      titleMap.set(id, String(b.title || b.name || ''));
      const thumb = String(b.thumbnail || b.bannerUrl || '');
      thumbMap.set(id, !thumb || thumb === '/default-thumbnail.png' || thumb.startsWith('/api/v1/gb-poster') ? '/gb-study-banner.png' : thumb);
    }
  }

  fs.mkdirSync(STATIC_TREES_DIR, { recursive: true });

  if (fs.existsSync(treesDir)) {
    for (const file of fs.readdirSync(treesDir)) {
      if (!file.endsWith('.json')) continue;
      const courseId = file.replace('.json', '');
      const rawTree = JSON.parse(fs.readFileSync(path.join(treesDir, file), 'utf8'));
      const compacted = Array.isArray(rawTree) ? rawTree.map(compactTreeNode).filter(Boolean) : [];
      fs.writeFileSync(path.join(STATIC_TREES_DIR, file), JSON.stringify(compacted));

      const stack = Array.isArray(rawTree) ? [...rawTree] : [];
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
          const itemId = String(src?._id || src?.id || item?._id || item?.id || '');
          const assetId = String(
            src?.tpAssetId || src?.video?.assetId || src?.assetId || item?.tpAssetId || item?.assetId || ''
          ).trim();
          const hlsUrl = String(src?.hlsUrl || item?.hlsUrl || src?.video?.url || '').trim();

          const tpStatus = String(src?.tpStatus || item?.tpStatus || '').toUpperCase();
          const status = String(src?.status || item?.status || '').toLowerCase();
          if (
            itemId &&
            !seenIds.has(itemId) &&
            (tpStatus === 'STREAMING' || tpStatus === 'NOT_STARTED' || status === 'live' || status === 'scheduled')
          ) {
            seenIds.add(itemId);
            liveCandidates.push({
              _id: itemId,
              id: itemId,
              title: String(src?.title || item?.title || 'Live Class'),
              courseId,
              courseTitle: titleMap.get(courseId) || '',
              tpAssetId: assetId,
              assetId,
              hlsUrl,
              bannerUrl: src?.thumbnail || src?.bannerUrl || item?.thumbnail || thumbMap.get(courseId) || '/gb-study-banner.png',
              teacher: src?.teacherName || src?.teacher || '',
              startTime: src?.startTime || src?.scheduledAt || src?.scheduledTime || src?.scheduledStart || src?.createdAt || item?.createdAt,
              status: tpStatus === 'STREAMING' || status === 'live' ? 'LIVE' : 'UPCOMING',
            });
          }
        }

        if (Array.isArray(node.children)) {
          stack.push(...node.children);
        }
      }
    }
  }

  fs.writeFileSync(path.join(STATIC_DATA_DIR, 'live_candidates.json'), JSON.stringify(liveCandidates));
  return {
    liveCount: liveCandidates.length,
  };
}

function getWorkerSource() {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8');
  const addonMatch = serverSrc.match(/function buildGbStudyAddonHtml\(\): string \{\s*return `([\s\S]*?)`;\s*\}/);
  if (!addonMatch) {
    throw new Error('Could not extract buildGbStudyAddonHtml from server.ts');
  }
  const ntAddonHtmlLiteral = JSON.stringify(addonMatch[1]);

  const localThumbMap = {};
  const thumbDir = path.join(ROOT, 'public', 'batch_thumbs');
  if (fs.existsSync(thumbDir)) {
    for (const f of fs.readdirSync(thumbDir)) {
      const ext = path.extname(f).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
        localThumbMap[path.basename(f, ext)] = `/batch_thumbs/${f}`;
      }
    }
  }
  const localThumbMapLiteral = JSON.stringify(localThumbMap);

  return `// GB STUDY Cloudflare Pages Advanced Mode Worker (_worker.js)
const STUDYX_BASE = 'https://studyxpanda-tb.vercel.app';
const TB_DIRECT_API = 'https://seashell-app-3z5jp.ondigitalocean.app/api/v1';
const TPSTREAMS_BASE = 'https://app.tpstreams.com';
const TPSTREAMS_ORG = 'kuepke';
const NT_PLAYER_ADDON_HTML = ${ntAddonHtmlLiteral};
const LOCAL_THUMB_MAP = ${localThumbMapLiteral};

const zA = 'SPIDY_ULTRA_SHIELD_2026_E2EE_MASTER_KEY_V5_998877665544332211_TB_SECURE';
const cM = 'SPIDY_CLIENT_HANDSHAKE_V5_AUTH_2026';

const OFFICIAL_BRAND = 'GB STUDY';
const OFFICIAL_LOGO_SHA256 = 'c35ec411f81c79d4ee978faef351aaff10bd5c3d74305664aad770d31df8342a';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function toBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return base64ToBytes(b64);
}

let hmacKeyPromise = null;
function getHmacKey() {
  if (!hmacKeyPromise) {
    hmacKeyPromise = crypto.subtle
      .digest('SHA-256', textEncoder.encode(\`\${zA}:\${OFFICIAL_LOGO_SHA256}:pow_clearance_2026\`))
      .then((hash) =>
        crypto.subtle.importKey('raw', hash, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
      );
  }
  return hmacKeyPromise;
}

async function hmacHex(input) {
  const key = await getHmacKey();
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(input));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLen = 16) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function deriveServerShieldSecret() {
  return \`\${OFFICIAL_BRAND.replace(/\\s+/g, '_')}_\${OFFICIAL_LOGO_SHA256.slice(0, 16)}_SHIELD_2026_LOCK\`;
}

function signGbRequestServer(pathOnly, nonce) {
  const combined = \`\${pathOnly}|\${nonce}|\${deriveServerShieldSecret()}\`;
  let h1 = 2166136261;
  let h2 = 461845907;
  for (let i = 0; i < combined.length; i++) {
    const ch = combined.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch + (i & 255);
    h2 = Math.imul(h2, 2246822507);
  }
  return \`\${(h1 >>> 0).toString(16).padStart(8, '0')}\${(h2 >>> 0).toString(16).padStart(8, '0')}\`.toLowerCase();
}

function isAllowedClientHost(hostname) {
  const h = (hostname || '').toLowerCase();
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
  return false;
}

function parseCookies(cookieHeader) {
  const out = {};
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

async function issueClearanceToken() {
  const ts = Date.now();
  const nonce = randomHex(12);
  const payload = \`\${ts}.\${nonce}\`;
  const sig = (await hmacHex(\`CLR:\${payload}\`)).slice(0, 32);
  return \`\${payload}.\${sig}\`;
}

async function verifyClearanceToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;
  const [tsStr, nonce, sig] = parts;
  const ts = Number(tsStr);
  if (!ts || !nonce || !sig) return false;
  if (Date.now() - ts > 24 * 3600 * 1000) return false;
  const expected = (await hmacHex(\`CLR:\${tsStr}.\${nonce}\`)).slice(0, 32);
  return sig === expected;
}

function vm(t, e, n = '') {
  const s = \`\${zA}:\${n}:\${t}:\${e}\`;
  const a = textEncoder.encode(s);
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

function bv(t) {
  const e = \`\${t}:\${cM}:\${zA}\`;
  let n = 2166136261;
  let s = 3421674724;
  for (let a = 0; a < e.length; a++) {
    const l = e.charCodeAt(a);
    n ^= l;
    n = Math.imul(n, 16777619);
    s ^= l + (a & 255);
    s = Math.imul(s, 16777619);
  }
  return \`\${(n >>> 0).toString(16).padStart(8, '0')}\${(s >>> 0).toString(16).padStart(8, '0')}\`;
}

function encryptPayload(t) {
  const e = randomHex(16);
  const n = Date.now();
  const s = JSON.stringify(t === undefined ? null : t);
  const a = textEncoder.encode(s);
  const l = vm(e, n);
  const c = new Uint8Array(a.length);
  let d = 0, m = 0, g = 90;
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
  const E = bytesToBase64(c);
  return { _enc: 1, _v: 'spidy_e2ee_v5', _s: E, _n: e, _t: n, _h: bv(\`\${e}:\${n}:\${E.length}\`) };
}

function decryptPayload(t) {
  if (!t || typeof t !== 'object' || t._enc !== 1) return t;
  const c = base64ToBytes(t._s);
  const d = vm(t._n, t._t);
  const m = new Uint8Array(c.length);
  let g = 0, E = 0, prev = 90;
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
  return JSON.parse(textDecoder.decode(m));
}

function rebrandText(text) {
  return String(text || '')
    .replace(/target\\s*board/gi, 'GB STUDY')
    .replace(/spidy\\s*study/gi, 'GB STUDY')
    .replace(/@spidystudy/gi, '@gbstudy')
    .replace(/study\\s*x?\\s*panda/gi, 'GB STUDY');
}

function rebrandSafeStrings(obj) {
  if (typeof obj === 'string') return rebrandText(obj);
  if (Array.isArray(obj)) return obj.map(rebrandSafeStrings);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'thumbnail' || k === 'bannerUrl' || k === 'pdfUrl' || k === 'url' || k === 'hlsUrl' || k === 'videoUrl' || k === 'streamUrl' || k === 'studentToken') {
        out[k] = v;
      } else {
        out[k] = rebrandSafeStrings(v);
      }
    }
    return out;
  }
  return obj;
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

function sendAuthResponse(req, status, data, preferEncrypted, extraHeaders = {}) {
  const cleaned = rebrandSafeStrings(data);
  const shouldEncrypt = preferEncrypted || req.headers.get('x-spidy-e2ee-req') === '1';
  const bodyObj = shouldEncrypt ? encryptPayload(cleaned) : cleaned;
  if (extraHeaders instanceof Headers) {
    extraHeaders.set('Content-Type', 'application/json; charset=utf-8');
    extraHeaders.set('Cache-Control', 'no-store');
    return new Response(JSON.stringify(bodyObj), { status, headers: extraHeaders });
  }
  return jsonResponse(bodyObj, status, extraHeaders);
}

function makeTbDirectHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-IN,en-US;q=0.9,en;q=0.8,hi;q=0.7',
    Origin: 'https://targetboard.co.in',
    Referer: 'https://targetboard.co.in/',
    'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
    ...extra,
  };
}

function getMaskedMobileHint(mobile) {
  const clean = String(mobile || '').replace(/[^0-9]/g, '').slice(-10);
  return clean.length >= 4 ? \`******\${clean.slice(-4)}\` : '';
}

async function signStatelessToken(prefix, obj) {
  const b64 = toBase64Url(textEncoder.encode(JSON.stringify(obj)));
  const sig = (await hmacHex(\`\${prefix}:\${b64}\`)).slice(0, 28);
  return \`\${prefix}_\${b64}.\${sig}\`;
}

async function verifyStatelessToken(prefix, token) {
  if (!token || !token.startsWith(\`\${prefix}_\`) || !token.includes('.')) return null;
  const bodyPart = token.slice(prefix.length + 1);
  const dot = bodyPart.lastIndexOf('.');
  if (dot <= 0) return null;
  const b64 = bodyPart.slice(0, dot);
  const sig = bodyPart.slice(dot + 1);
  const expected = (await hmacHex(\`\${prefix}:\${b64}\`)).slice(0, 28);
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(textDecoder.decode(fromBase64Url(b64)));
    if (parsed?.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function getSessionDataFromCookie(req) {
  const cookies = parseCookies(req.headers.get('cookie'));
  const sessRaw = cookies['gb_tb_session'];
  const lockRaw = cookies['gb_locked_num'];
  const sessData = sessRaw ? await verifyStatelessToken('gbsess', sessRaw) : null;
  const lockData = lockRaw ? await verifyStatelessToken('gblock', lockRaw) : null;
  const lockedMobile = String(lockData?.mobile || sessData?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
  return {
    token: sessData?.token || '',
    lockedMobile: lockedMobile.length === 10 ? lockedMobile : '',
  };
}

const VALID_STUDENT_CLASSES = new Set(['all', 'class-9', 'class-10', 'class-11', 'class-12', 'other']);

async function resolveStudentSession(req) {
  const hdrTok = (req.headers.get('x-gb-student-token') || '').trim();
  const cookies = parseCookies(req.headers.get('cookie'));
  const ckTok = (cookies['gb_student_user'] || '').trim();
  for (const cand of [hdrTok, ckTok]) {
    if (!cand) continue;
    const data = await verifyStatelessToken('gbstu', cand);
    if (data && typeof data.id === 'string' && typeof data.name === 'string' && data.name.trim().length >= 2) {
      const tbToken = typeof data.tbToken === 'string' && data.tbToken.length > 20 && !data.tbToken.startsWith('tb_user_token_') ? data.tbToken.trim() : '';
      return {
        student: {
          id: data.id,
          name: String(data.name).trim().slice(0, 30),
          classKey: VALID_STUDENT_CLASSES.has(String(data.classKey)) ? String(data.classKey) : 'all',
          mobileHint: typeof data.mobileHint === 'string' ? data.mobileHint : '',
        },
        token: cand,
        tbToken,
      };
    }
  }
  return null;
}

function issueStudentCookieHeaders(isHttps, token) {
  const attrs = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  const hdrs = new Headers();
  hdrs.append('Set-Cookie', \`gb_student_user=\${encodeURIComponent(token)}; Path=/; Max-Age=31536000; HttpOnly; \${attrs}\`);
  return hdrs;
}

function clearStudentCookieHeaders(isHttps) {
  const attrs = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  const hdrs = new Headers();
  hdrs.append('Set-Cookie', \`gb_student_user=; Path=/; Max-Age=0; HttpOnly; \${attrs}\`);
  hdrs.append('Set-Cookie', \`gb_tb_session=; Path=/; Max-Age=0; HttpOnly; \${attrs}\`);
  hdrs.append('Set-Cookie', \`gb_locked_num=; Path=/; Max-Age=0; HttpOnly; \${attrs}\`);
  return hdrs;
}

async function getSessionTokenFromCookie(req) {
  const stuSess = await resolveStudentSession(req);
  if (stuSess?.tbToken) return stuSess.tbToken;
  const data = await getSessionDataFromCookie(req);
  return data.token || '';
}

async function getCandidateTbTokensWorker(req, explicitToken = '') {
  const stuSess = await resolveStudentSession(req);
  const ckTok = (await getSessionDataFromCookie(req)).token || '';
  const out = [];
  for (const cand of [explicitToken, stuSess?.tbToken, ckTok]) {
    if (typeof cand === 'string') {
      const t = cand.trim();
      if (t.length > 20 && !t.startsWith('tb_user_token_') && !out.includes(t)) {
        out.push(t);
      }
    }
  }
  return out;
}

async function issueAuthCookieHeaders(isHttps, token, cleanMobile) {
  const mob = cleanMobile && cleanMobile.length === 10 ? cleanMobile : '';
  const hdrs = new Headers();
  const sameSite = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  if (token) {
    const sessCookie = await signStatelessToken('gbsess', {
      token,
      mobile: mob,
      exp: Date.now() + 365 * 86400 * 1000,
    });
    hdrs.append('Set-Cookie', \`gb_tb_session=\${encodeURIComponent(sessCookie)}; Path=/; Max-Age=31536000; HttpOnly; \${sameSite}\`);
  }
  return hdrs;
}

async function buildStudentSessionFromTbOtpWorker(isHttps, { mobile, tbToken, userObj, fullName, classKey }) {
  const cleanMobile = String(mobile || '').replace(/[^0-9]/g, '').slice(-10);
  const rawName = rebrandText(String(fullName || userObj?.fullName || userObj?.name || '').trim()).replace(/\\s+/g, ' ').slice(0, 30);
  const safeName = rawName.length >= 2 ? rawName : 'GB Student';
  const rawClass = String(classKey || 'all').trim();
  const validClass = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : 'all';
  const stuIdHash = await hmacHex(\`STU:\${cleanMobile}\`);
  const student = {
    id: \`stu_\${stuIdHash.slice(0, 12)}\`,
    name: safeName,
    classKey: validClass,
    mobileHint: getMaskedMobileHint(cleanMobile),
  };
  const studentToken = await signStatelessToken('gbstu', {
    ...student,
    tbToken: tbToken || '',
    exp: Date.now() + 365 * 86400 * 1000,
  });
  const attrs = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  const cookieHdrs = new Headers();
  cookieHdrs.append('Set-Cookie', \`gb_student_user=\${encodeURIComponent(studentToken)}; Path=/; Max-Age=31536000; HttpOnly; \${attrs}\`);
  if (tbToken) {
    const sessCookie = await signStatelessToken('gbsess', {
      token: tbToken,
      mobile: cleanMobile,
      exp: Date.now() + 365 * 86400 * 1000,
    });
    cookieHdrs.append('Set-Cookie', \`gb_tb_session=\${encodeURIComponent(sessCookie)}; Path=/; Max-Age=31536000; HttpOnly; \${attrs}\`);
  }
  return { student, studentToken, cookieHdrs };
}

function stripLegacyPlayerOverlay(html) {
  return html
    .replace(/<style[^>]*id=["']gb-study-player-style["'][^>]*>[\\s\\S]*?<\\/style>/gi, '')
    .replace(/<div[^>]*class=["'][^"']*gb-wm[^"']*["'][^>]*>[\\s\\S]*?<\\/div>/gi, '');
}

function injectNtPlayerAddon(html, isLive = false) {
  let out = stripLegacyPlayerOverlay(html);
  const liveScript = \`<script>window.__gbIsLive = \${isLive ? 'true' : 'false'};</script>\`;
  if (!out.includes('id="nt-player-style"')) {
    out = out.includes('</body>')
      ? out.replace('</body>', liveScript + NT_PLAYER_ADDON_HTML + '</body>')
      : out + liveScript + NT_PLAYER_ADDON_HTML;
  }
  return out;
}

function extractYoutubeVideoId(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtu.be')) {
      return u.pathname.replace(/^\\/+/, '').split('/')[0] || '';
    }
    if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = u.pathname.match(/\\/(?:embed|live|shorts|v)\\/([a-zA-Z0-9_-]{6,})/);
      if (m) return m[1];
    }
  } catch {}
  return '';
}

function renderLocalYoutubePlayerHtml(ytUrlOrId, isLive) {
  const vid = extractYoutubeVideoId(ytUrlOrId);
  const embedSrc = vid
    ? \`https://www.youtube-nocookie.com/embed/\${encodeURIComponent(vid)}?autoplay=1&rel=0&modestbranding=1&playsinline=1\`
    : ytUrlOrId;
  const safeSrc = JSON.stringify(embedSrc);
  return \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>GB STUDY Live Player</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: sans-serif; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
    .live-pill { position: fixed; top: 14px; left: 68px; z-index: 20; background: #dc2626; color: #fff; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 999px; letter-spacing: 0.06em; pointer-events: none; }
  </style>
</head>
<body oncontextmenu="return false">
  \${isLive ? '<div class="live-pill">LIVE</div>' : ''}
  <iframe id="yt" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>
  <script>document.getElementById('yt').src = \${safeSrc};</script>
</body>
</html>\`;
}

function renderLocalEmbedPlayerHtml(embedUrl) {
  const safeSrc = JSON.stringify(embedUrl);
  return \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>GB STUDY Player</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: sans-serif; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #000; }
  </style>
</head>
<body oncontextmenu="return false">
  <iframe id="emb" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe>
  <script>document.getElementById('emb').src = \${safeSrc};</script>
</body>
</html>\`;
}

function renderLocalHlsPlayerHtml(hlsUrl, isLive) {
  const safeSrc = JSON.stringify(hlsUrl);
  return \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>GB STUDY Player</title>
  <script src="https://cdn.jsdelivr.net/npm/hls.js@latest"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #000; overflow: hidden; font-family: sans-serif; }
    video { width: 100%; height: 100%; max-height: 100dvh; object-fit: contain; background: #000; }
  </style>
</head>
<body oncontextmenu="return false">
  <video id="v" autoplay playsinline controlsList="nodownload"></video>
  <script>
    window.__gbIsLive = \${isLive ? 'true' : 'false'};
    (function(){
      var src = \${safeSrc};
      var video = document.getElementById('v');
      if (window.Hls && window.Hls.isSupported()) {
        var hls = new window.Hls({
          enableWorker: true,
          lowLatencyMode: \${isLive ? 'true' : 'false'},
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
        var maxRecover = \${isLive ? 6 : 4};
        hls.on(window.Hls.Events.ERROR, function(_ev, data) {
          if (data && data.fatal) {
            var code = (data.response && data.response.code) || 0;
            if (code === 403 || code === 410 || (code === 404 && !\${isLive ? 'true' : 'false'}) || recoverAttempts >= maxRecover) {
              try { hls.destroy(); } catch (e) {}
              if (window.__gbReportStreamError) window.__gbReportStreamError(code);
              else {
                try { window.parent.postMessage({ type: 'GB_PLAYER_STREAM_FAILED', code: code, needsAuth: true }, '*'); } catch (e) {}
              }
              return;
            }
            recoverAttempts += 1;
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
              setTimeout(function() { try { hls.startLoad(); } catch (e) {} }, \${isLive ? 1200 : 600});
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          }
        });
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, function(){ video.play().catch(function(){}); });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
        video.addEventListener('loadedmetadata', function(){ video.play().catch(function(){}); });
        video.addEventListener('error', function(){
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
  \${NT_PLAYER_ADDON_HTML}
</body>
</html>\`;
}

async function fetchStaticAsset(env, reqUrl, assetPath) {
  return env.ASSETS.fetch(new Request(new URL(assetPath, reqUrl)));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const reqPath = url.pathname;
    const method = request.method.toUpperCase();

    // Protect internal prebuilt JSON files from direct unverified scraping
    if (reqPath.startsWith('/static_data/')) {
      return new Response('Forbidden', { status: 403 });
    }

    // Enforce GB Shield & Cloud PoW Clearance on API and Catalog routes
    if (reqPath.startsWith('/api/v1') || reqPath === '/batches.json') {
      const originHeader = request.headers.get('origin') || '';
      if (originHeader) {
        try {
          if (!isAllowedClientHost(new URL(originHeader).hostname)) {
            return jsonResponse({ success: false, error: 'Unauthorized origin blocked' }, 403);
          }
        } catch {
          return jsonResponse({ success: false, error: 'Invalid origin blocked' }, 403);
        }
      }

      const refererHeader = request.headers.get('referer') || '';
      if (refererHeader) {
        try {
          if (!isAllowedClientHost(new URL(refererHeader).hostname)) {
            return jsonResponse({ success: false, error: 'Unauthorized referer blocked' }, 403);
          }
        } catch {
          return jsonResponse({ success: false, error: 'Invalid referer blocked' }, 403);
        }
      }

      const gbNonce = request.headers.get('x-gb-nonce') || '';
      const gbSig = request.headers.get('x-gb-sig') || '';
      const gbBrand = request.headers.get('x-gb-dom-brand') || '';
      const gbLogoSha = request.headers.get('x-gb-logo-sha') || '';
      const hasAnyShieldHeader = !!(gbNonce || gbSig || gbBrand || gbLogoSha);

      const isProtectedPost =
        method === 'POST' &&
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
          return jsonResponse({ success: false, error: 'Brand lock active: GB STUDY only.' }, 403);
        }
        if (!gbNonce || gbSig !== signGbRequestServer(reqPath, gbNonce)) {
          return jsonResponse({ success: false, error: 'Unauthorized cryptographic signature rejected.' }, 403);
        }
      }

      if (reqPath !== '/api/v1/security/challenge' && reqPath !== '/api/v1/security/verify-human' && isClearanceRequiredApi) {
        const cookies = parseCookies(request.headers.get('cookie'));
        const hdrClr = request.headers.get('x-gb-clearance') || '';
        const okHdr = await verifyClearanceToken(hdrClr);
        const okCookie = await verifyClearanceToken(cookies['gb_clearance']);
        if (!okHdr && !okCookie) {
          return jsonResponse({ success: false, needsSecurityCheck: true, error: 'Cloud security verification required.' }, 428);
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

      if (isStudentLoginRequiredApi) {
        const stuSess = await resolveStudentSession(request);
        if (!stuSess) {
          return jsonResponse({ success: false, needsStudentLogin: true, error: 'Please log in as a student to access free batches and classes.' }, 401);
        }
      }
    }

    if (reqPath === '/vg/get/folder_contentsv3') {
      const stuSess = await resolveStudentSession(request);
      if (!stuSess) {
        return jsonResponse({ success: false, needsStudentLogin: true, error: 'Please log in as a student to access batch contents.' }, 401);
      }
    }

    // 1. Security Verification Endpoints
    if (reqPath === '/api/v1/security/challenge' && method === 'GET') {
      const nonce = randomHex(16);
      const ts = Date.now();
      const difficulty = 2;
      const challengeSig = await hmacHex(\`CHAL:\${nonce}:\${ts}:\${difficulty}\`);
      return sendAuthResponse(request, 200, { success: true, nonce, ts, difficulty, challengeSig }, false);
    }

    if (reqPath === '/api/v1/security/verify-human' && method === 'POST') {
      const rawText = await request.text();
      let parsed = {};
      try { parsed = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsed?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsed) : parsed;
      const nonce = String(payload?.nonce || '');
      const ts = Number(payload?.ts || 0);
      const difficulty = Number(payload?.difficulty || 2);
      const challengeSig = String(payload?.challengeSig || '');
      const solution = String(payload?.solution || '');

      if (!nonce || !ts || !challengeSig || !solution || Date.now() - ts > 120000) {
        return sendAuthResponse(request, 403, { success: false, verified: false, error: 'Challenge expired.' }, wasEncrypted);
      }
      if (payload?.automatedFlag === 1) {
        return sendAuthResponse(request, 403, { success: false, verified: false, error: 'Bot environment blocked.' }, wasEncrypted);
      }
      if (challengeSig !== await hmacHex(\`CHAL:\${nonce}:\${ts}:\${difficulty}\`)) {
        return sendAuthResponse(request, 403, { success: false, verified: false, error: 'Invalid challenge.' }, wasEncrypted);
      }
      const digest = await sha256Hex(\`\${nonce}:\${solution}\`);
      if (!digest.startsWith('0'.repeat(Math.max(1, Math.min(4, difficulty))))) {
        return sendAuthResponse(request, 403, { success: false, verified: false, error: 'Invalid PoW proof.' }, wasEncrypted);
      }

      const clearanceToken = await issueClearanceToken();
      const isHttps = url.protocol === 'https:';
      const cookieHeader = \`gb_clearance=\${encodeURIComponent(clearanceToken)}; Path=/; Max-Age=86400; HttpOnly; \${isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax'}\`;
      return sendAuthResponse(request, 200, { success: true, verified: true, clearanceToken }, wasEncrypted, { 'Set-Cookie': cookieHeader });
    }

    if (reqPath === '/api/v1/system/config' && method === 'GET') {
      return sendAuthResponse(request, 200, {
        success: true,
        keyGeneratorEnabled: false,
        antiInspectEnabled: false,
        telegramModalEnabled: false,
        announcementText: '',
      }, false);
    }

    // StudyX-style Free Student Login & Profile Session endpoints
    if (reqPath === '/api/v1/student-auth/session' && method === 'GET') {
      const existing = await resolveStudentSession(request);
      if (!existing) {
        return sendAuthResponse(request, 200, { success: true, loggedIn: false, student: null }, false);
      }
      return sendAuthResponse(request, 200, { success: true, loggedIn: true, student: existing.student, studentToken: existing.token }, false);
    }

    if (reqPath === '/api/v1/student-auth/login' && method === 'POST') {
      const rawText = await request.text();
      let parsed = {};
      try { parsed = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsed?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsed) : parsed;
      const fullName = String(payload?.fullName || '').trim().replace(/\\s+/g, ' ').slice(0, 30);
      const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      const rawClass = String(payload?.classKey || 'all').trim();
      const classKey = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : 'all';

      if (fullName.length < 2) {
        return sendAuthResponse(request, 400, { success: false, message: 'कृपया अपना सही नाम दर्ज करें (कम से कम 2 अक्षर)' }, wasEncrypted);
      }
      if (cleanMobile.length !== 10 || /^(\\d)\\1{9}$/.test(cleanMobile)) {
        return sendAuthResponse(request, 400, { success: false, message: 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें' }, wasEncrypted);
      }
      const stuIdHash = await hmacHex(\`STU:\${cleanMobile}\`);
      const student = {
        id: \`stu_\${stuIdHash.slice(0, 12)}\`,
        name: fullName,
        classKey,
        mobileHint: \`******\${cleanMobile.slice(-4)}\`,
      };
      const studentToken = await signStatelessToken('gbstu', { ...student, exp: Date.now() + 365 * 86400 * 1000 });
      const cookieHdrs = issueStudentCookieHeaders(url.protocol === 'https:', studentToken);
      return sendAuthResponse(request, 200, { success: true, loggedIn: true, student, studentToken }, wasEncrypted, cookieHdrs);
    }

    if (reqPath === '/api/v1/student-auth/update-profile' && method === 'POST') {
      const existing = await resolveStudentSession(request);
      const rawText = await request.text();
      let parsed = {};
      try { parsed = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsed?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsed) : parsed;
      if (!existing) {
        return sendAuthResponse(request, 401, { success: false, needsStudentLogin: true, message: 'कृपया पहले छात्र लॉगिन करें' }, wasEncrypted);
      }
      const fullName = String(payload?.fullName || existing.student.name).trim().replace(/\\s+/g, ' ').slice(0, 30);
      const rawClass = String(payload?.classKey || existing.student.classKey || 'all').trim();
      const classKey = VALID_STUDENT_CLASSES.has(rawClass) ? rawClass : existing.student.classKey;
      if (fullName.length < 2) {
        return sendAuthResponse(request, 400, { success: false, message: 'कृपया कम से कम 2 अक्षर का नाम दर्ज करें' }, wasEncrypted);
      }
      const updated = { ...existing.student, name: fullName, classKey };
      const studentToken = await signStatelessToken('gbstu', {
        ...updated,
        ...(existing.tbToken ? { tbToken: existing.tbToken } : {}),
        exp: Date.now() + 365 * 86400 * 1000,
      });
      const cookieHdrs = issueStudentCookieHeaders(url.protocol === 'https:', studentToken);
      return sendAuthResponse(request, 200, { success: true, loggedIn: true, student: updated, studentToken }, wasEncrypted, cookieHdrs);
    }

    if (reqPath === '/api/v1/student-auth/logout' && method === 'POST') {
      const rawText = await request.text();
      let parsed = {};
      try { parsed = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsed?._enc === 1;
      const cookieHdrs = clearStudentCookieHeaders(url.protocol === 'https:');
      return sendAuthResponse(request, 200, { success: true, loggedIn: false }, wasEncrypted, cookieHdrs);
    }

    // 2. Shared Session Status & Save
    if (reqPath === '/api/v1/tb/shared-session' && method === 'GET') {
      const token = await getSessionTokenFromCookie(request);
      return sendAuthResponse(
        request,
        200,
        {
          success: true,
          hasSession: !!token,
          authenticated: !!token,
          isLocked: false,
          lockedMobileHint: '',
        },
        false
      );
    }

    if (reqPath === '/api/v1/tb/save-student-session' && method === 'POST') {
      const rawText = await request.text();
      let parsed = {};
      try { parsed = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsed?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsed) : parsed;
      const tok = String(payload?.token || '').trim();
      const candMob = String(payload?.mobile || payload?.user?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      if (!tok || tok.length < 20 || tok.startsWith('tb_user_token_')) {
        return sendAuthResponse(request, 400, { success: false, message: 'Invalid token' }, wasEncrypted);
      }
      const isHttps = url.protocol === 'https:';
      const cookieHdrs = await issueAuthCookieHeaders(isHttps, tok, candMob);
      return sendAuthResponse(
        request,
        200,
        { success: true, hasSession: true, authenticated: true, saved: true, isLocked: false, lockedMobileHint: '' },
        wasEncrypted,
        cookieHdrs
      );
    }

    // 3. Direct Target Board OTP Flow (every student logs in with own mobile + SMS OTP; 100% free access)
    if (reqPath === '/api/v1/tb-auth/send-otp' && method === 'POST') {
      const raw = JSON.parse((await request.text()) || '{}');
      const wasEncrypted = raw?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(raw) : raw;
      const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      if (cleanMobile.length !== 10 || /^(\\d)\\1{9}$/.test(cleanMobile)) {
        return sendAuthResponse(request, 400, { success: false, message: 'कृपया 10 अंकों का सही मोबाइल नंबर दर्ज करें' }, wasEncrypted);
      }
      try {
        const dr = await fetchWithTimeout(\`\${TB_DIRECT_API}/auth/send-otp\`, {
          method: 'POST',
          headers: makeTbDirectHeaders(),
          body: JSON.stringify({ mobile: cleanMobile }),
        }, 9000);
        const dt = await dr.text();
        let dj = {};
        try { dj = JSON.parse(dt); } catch {}
        if (dr.ok) return sendAuthResponse(request, 200, { success: true, smsSent: true, isLocked: false, lockedMobileHint: '', message: 'OTP आपके मोबाइल पर SMS द्वारा भेज दिया गया है!' }, wasEncrypted);
        if (dr.status === 429) return sendAuthResponse(request, 200, { success: true, alreadySent: true, message: 'OTP पहले ही भेजा जा चुका है!' }, wasEncrypted);
        return sendAuthResponse(request, dr.status === 403 ? 400 : dr.status, { success: false, message: dj?.message || dj?.error || 'OTP भेजने में त्रुटि हुई' }, wasEncrypted);
      } catch {
        return sendAuthResponse(request, 502, { success: false, message: 'OTP सर्वर से संपर्क नहीं हो पा रहा है।' }, wasEncrypted);
      }
    }

    if (reqPath === '/api/v1/tb-auth/verify-otp' && method === 'POST') {
      const raw = JSON.parse((await request.text()) || '{}');
      const wasEncrypted = raw?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(raw) : raw;
      const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      const code = String(payload?.code || '').replace(/[^0-9]/g, '').trim();
      if (cleanMobile.length !== 10 || /^(\\d)\\1{9}$/.test(cleanMobile) || code.length !== 6) {
        return sendAuthResponse(request, 400, { success: false, message: 'कृपया सही मोबाइल नंबर और 6 अंकों का OTP दर्ज करें' }, wasEncrypted);
      }
      try {
        const dr = await fetchWithTimeout(\`\${TB_DIRECT_API}/auth/verify-otp\`, {
          method: 'POST',
          headers: makeTbDirectHeaders(),
          body: JSON.stringify({ mobile: cleanMobile, code }),
        }, 9000);
        const dt = await dr.text();
        let dj = {};
        try { dj = JSON.parse(dt); } catch {}
        const token = dj?.token || dj?.accessToken || dj?.data?.token || dj?.data?.accessToken || '';
        const tempToken = dj?.tempToken || dj?.data?.tempToken || '';
        const userObj = dj?.user || dj?.data?.user;
        if (dr.ok && tempToken && !token) {
          return sendAuthResponse(request, 200, { success: true, isNewUser: true, tempToken }, wasEncrypted);
        }
        if (dr.ok && token) {
          const isHttps = url.protocol === 'https:';
          const { student, studentToken, cookieHdrs } = await buildStudentSessionFromTbOtpWorker(isHttps, {
            mobile: cleanMobile,
            tbToken: token,
            userObj,
          });
          return sendAuthResponse(
            request,
            200,
            { success: true, authenticated: true, loggedIn: true, student, studentToken, isLocked: false, lockedMobileHint: '' },
            wasEncrypted,
            cookieHdrs
          );
        }
        return sendAuthResponse(request, dr.status === 403 ? 400 : (dr.status || 400), { success: false, message: dj?.message || dj?.error || 'गलत OTP कोड।' }, wasEncrypted);
      } catch {
        return sendAuthResponse(request, 502, { success: false, message: 'OTP सत्यापन में त्रुटि हुई।' }, wasEncrypted);
      }
    }

    if (reqPath === '/api/v1/tb-auth/complete-registration' && method === 'POST') {
      const raw = JSON.parse((await request.text()) || '{}');
      const wasEncrypted = raw?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(raw) : raw;
      const cleanMobile = String(payload?.mobile || '').replace(/[^0-9]/g, '').slice(-10);
      const tempToken = String(payload?.tempToken || '').trim();
      const fullName = String(payload?.fullName || '').trim();
      const classId = String(payload?.classId || '6963936ceefd2beed5d5119b');
      const stateBoardId = String(payload?.stateBoardId || '6963925feefd2beed5d50f7b');
      const mediumId = String(payload?.mediumId || '696398c0eefd2beed5d51922');
      const city = String(payload?.city || 'Patna');
      if (tempToken && fullName) {
        try {
          const step1 = await fetchWithTimeout(\`\${TB_DIRECT_API}/auth/register-step-1\`, {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: \`Bearer \${tempToken}\` }),
            body: JSON.stringify({ fullName }),
          }, 9000);
          if (step1.ok) {
            const step2 = await fetchWithTimeout(\`\${TB_DIRECT_API}/auth/register-step-2\`, {
              method: 'POST',
              headers: makeTbDirectHeaders({ Authorization: \`Bearer \${tempToken}\` }),
              body: JSON.stringify({ classId, stateBoardId, mediumId, city }),
            }, 9000);
            const step2Data = await step2.json().catch(() => ({}));
            const step2Tok = step2Data?.token || step2Data?.accessToken || step2Data?.data?.token || '';
            const step2User = step2Data?.user || step2Data?.data?.user;
            if (step2.ok && (step2Tok || step2User)) {
              const isHttps = url.protocol === 'https:';
              const finalTok = step2Tok || tempToken;
              const { student, studentToken, cookieHdrs } = await buildStudentSessionFromTbOtpWorker(isHttps, {
                mobile: cleanMobile,
                tbToken: finalTok,
                userObj: step2User,
                fullName,
              });
              return sendAuthResponse(
                request,
                200,
                { success: true, authenticated: true, loggedIn: true, student, studentToken, isLocked: false, lockedMobileHint: '' },
                wasEncrypted,
                cookieHdrs
              );
            }
          }
        } catch {}
      }
      return sendAuthResponse(request, 400, { success: false, message: 'पंजीकरण पूरा नहीं हो सका। कृपया पुनः प्रयास करें।' }, wasEncrypted);
    }

    // 4. Batches Catalog (Direct Target Board student-courses when logged in + StudyX + Edge Cache + static fallback)
    if (reqPath === '/batches.json' && method === 'GET') {
      const isPlaceholderThumb = (val) => {
        const s = typeof val === 'string' ? val.trim() : '';
        return !s || s === '/default-thumbnail.png' || s === '/gb-study-banner.png' || s.startsWith('/api/v1/gb-poster') || s.startsWith('/api/poster');
      };
      const normalizeThumb = (rawThumb, rawId) => {
        if (rawId && LOCAL_THUMB_MAP[rawId]) return LOCAL_THUMB_MAP[rawId];
        const s = typeof rawThumb === 'string' ? rawThumb.trim() : '';
        if (s.startsWith('/api/tb/image')) {
          const q = s.indexOf('?');
          return q !== -1 ? \`/api/v1/tb-image\${s.slice(q)}&fallback=batch\` : '/gb-study-banner.png';
        }
        if (isPlaceholderThumb(s)) {
          return '/gb-study-banner.png';
        }
        if (s.startsWith('http://') || s.startsWith('https://')) {
          return \`/api/v1/tb-image?url=\${encodeURIComponent(s)}&fallback=batch\`;
        }
        return s || '/gb-study-banner.png';
      };

      const sessionTok = await getSessionTokenFromCookie(request);
      const forceRefresh = url.searchParams.get('force') === '1';
      const cacheTag = sessionTok ? 'auth' : 'anon';
      const cacheKey = new Request(\`\${url.origin}/__cache/batches_v2_\${cacheTag}.json\`);
      if (!forceRefresh) {
        try {
          const hit = await caches.default.match(cacheKey);
          if (hit) return hit;
        } catch {}
      }

      const fetchDirectTbCourses = async () => {
        if (!sessionTok) return [];
        try {
          const r = await fetchWithTimeout(\`\${TB_DIRECT_API}/student-courses\`, {
            headers: makeTbDirectHeaders({ Authorization: \`Bearer \${sessionTok}\` }),
          }, 8000);
          if (!r.ok) return [];
          const j = await r.json().catch(() => null);
          const list = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.courses) ? j.courses : Array.isArray(j?.batches) ? j.batches : [];
          return list.map((c) => {
            const id = String(c?._id || c?.id || '').replace(/^tb-/i, '').trim();
            if (!id) return null;
            const title = rebrandText(String(c?.title || c?.name || 'Course Batch').trim());
            const classLabel = rebrandText(String(c?.classLabel || c?.classId?.name || c?.class?.name || '').trim());
            const rawThumb = c?.thumbnail || c?.courseImage || c?.coverImage || c?.bannerUrl || c?.banner || c?.image;
            return {
              id,
              _id: id,
              sourceId: id,
              title,
              thumbnail: normalizeThumb(rawThumb, id, title, classLabel),
              category: c?.category?.name || c?.category || '',
              classLabel,
            };
          }).filter(Boolean);
        } catch {
          return [];
        }
      };

      const fetchSxCourses = async () => {
        try {
          const sxRes = await fetchWithTimeout(\`\${STUDYX_BASE}/api/courses\`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36', Accept: 'application/json' },
          }, 8000);
          if (!sxRes.ok) return [];
          const j = await sxRes.json().catch(() => null);
          const list = Array.isArray(j?.courses) ? j.courses : [];
          return list.map((c) => {
            const rawSlug = String(c.id || c.slug || '').trim();
            const id = rawSlug.replace(/^tb-/i, '');
            if (!id) return null;
            const title = rebrandText(String(c.title || c.name || 'Course Batch').trim());
            const classLabel = rebrandText(String(c.classLabel || '').trim());
            return {
              id,
              _id: id,
              sourceId: rawSlug,
              title,
              thumbnail: normalizeThumb(c.thumbnail, id, title, classLabel),
              category: c.category || '',
              classLabel,
            };
          }).filter(Boolean);
        } catch {
          return [];
        }
      };

      try {
        const [tbCourses, sxCourses] = await Promise.all([fetchDirectTbCourses(), fetchSxCourses()]);
        const mergedMap = new Map();
        for (const c of sxCourses) if (c?.id) mergedMap.set(c.id, c);
        for (const c of tbCourses) {
          if (c?.id) {
            const prev = mergedMap.get(c.id) || {};
            const betterThumb = prev.thumbnail && String(prev.thumbnail).startsWith('/batch_thumbs/')
              ? prev.thumbnail
              : (!isPlaceholderThumb(c.thumbnail) ? c.thumbnail : (prev.thumbnail && !isPlaceholderThumb(prev.thumbnail) ? prev.thumbnail : '/gb-study-banner.png'));
            mergedMap.set(c.id, { ...prev, ...c, thumbnail: betterThumb });
          }
        }
        const merged = Array.from(mergedMap.values());
        if (merged.length > 0) {
          const body = JSON.stringify({ new: rebrandSafeStrings(merged) });
          const cacheResp = new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=45' },
          });
          try { ctx.waitUntil(caches.default.put(cacheKey, cacheResp)); } catch {}
          return new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
      } catch {}

      const staticRes = await fetchStaticAsset(env, request.url, '/static_data/batches.json');
      if (staticRes.ok) {
        try {
          const sj = await staticRes.json();
          const list = Array.isArray(sj?.new) ? sj.new : [];
          return jsonResponse({ new: rebrandSafeStrings(list) });
        } catch {}
      }
      return jsonResponse({ new: [] });
    }

    // 5. Syllabus Tree (Live studyxpanda-tb.vercel.app recursive tree -> Edge Cache -> static_data fallback)
    async function fetchStudyxTreeWorker(rawCourseId) {
      const canonicalId = String(rawCourseId || '').replace(/^tb-/i, '').trim();
      if (!canonicalId) return null;
      const reqHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Accept: 'application/json',
      };
      try {
        const courseRes = await fetchWithTimeout(\`\${STUDYX_BASE}/api/courses/tb-\${encodeURIComponent(canonicalId)}\`, { headers: reqHeaders }, 8000);
        if (!courseRes.ok) return null;
        const courseJson = await courseRes.json().catch(() => null);
        const topSubjects = Array.isArray(courseJson?.subjects) ? courseJson.subjects : [];
        if (topSubjects.length === 0) return [];

        const subjectDataMap = new Map();
        const pendingIds = [];
        const seenIds = new Set();
        for (const s of [...topSubjects].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
          const sid = String(s?.id || '').trim();
          if (sid && !seenIds.has(sid)) {
            seenIds.add(sid);
            pendingIds.push(sid);
          }
        }

        let fetchedCount = 0;
        while (pendingIds.length > 0 && fetchedCount < 45) {
          const batch = pendingIds.splice(0, 6);
          const responses = await Promise.all(batch.map(async (sid) => {
            fetchedCount += 1;
            try {
              const sr = await fetchWithTimeout(\`\${STUDYX_BASE}/api/subjects/\${encodeURIComponent(sid)}\`, { headers: reqHeaders }, 8000);
              if (!sr.ok) return { sid, data: null };
              return { sid, data: await sr.json().catch(() => null) };
            } catch {
              return { sid, data: null };
            }
          }));
          for (const { sid, data } of responses) {
            if (!data) continue;
            subjectDataMap.set(sid, data);
            for (const sub of (Array.isArray(data.subfolders) ? data.subfolders : [])) {
              const subId = String(sub?.id || '').trim();
              if (subId && !seenIds.has(subId)) {
                seenIds.add(subId);
                pendingIds.push(subId);
              }
            }
          }
        }

        const buildFolder = (sid, fallbackName, ancestry) => {
          if (ancestry.has(sid)) return null;
          const data = subjectDataMap.get(sid);
          if (!data) return null;
          const nextAnc = new Set(ancestry);
          nextAnc.add(sid);
          const children = [];
          for (const sub of [...(Array.isArray(data.subfolders) ? data.subfolders : [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
            const subId = String(sub?.id || '').trim();
            if (!subId) continue;
            const node = buildFolder(subId, String(sub?.name || 'Subject'), nextAnc);
            if (node) children.push(node);
          }
          for (const ch of [...(Array.isArray(data.chapters) ? data.chapters : [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
            const videos = [...(Array.isArray(ch.videos) ? ch.videos : [])]
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
              .map((v, idx) => ({
                _id: String(v.id || \`\${ch.id}:v\${idx}\`),
                title: rebrandText(String(v.title || 'Lecture Video').trim()),
                type: 'video',
                tpAssetId: String(v.assetId || '').trim(),
                assetId: String(v.assetId || '').trim(),
                ...(typeof v.hlsUrl === 'string' && v.hlsUrl.startsWith('http') ? { hlsUrl: v.hlsUrl } : {}),
                sequence: v.order ?? idx,
              }));
            const pdfs = [...(Array.isArray(ch.pdfs) ? ch.pdfs : [])]
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
              .filter((p) => typeof p?.url === 'string' && p.url.trim().length > 0)
              .map((p, idx) => {
                const pTitle = rebrandText(String(p.title || 'Class Notes').trim());
                return {
                  _id: String(p.id || \`\${ch.id}:p\${idx}\`),
                  title: pTitle,
                  type: 'pdf',
                  pdf: { url: p.url.trim(), fileName: \`\${pTitle.replace(/[^\\w\\s-]/g, '_') || 'notes'}.pdf\` },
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

        const tree = [];
        for (const rootSubj of [...topSubjects].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))) {
          const sid = String(rootSubj?.id || '').trim();
          if (!sid) continue;
          const node = buildFolder(sid, String(rootSubj?.name || 'Subject'), new Set());
          if (node) tree.push(node);
        }
        return rebrandSafeStrings(tree);
      } catch {
        return null;
      }
    }

    function treeHasItemsWorker(nodes) {
      if (!Array.isArray(nodes)) return false;
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        if ((Array.isArray(n.contents) && n.contents.length > 0) || (Array.isArray(n.lessons) && n.lessons.length > 0) || (Array.isArray(n.streams) && n.streams.length > 0)) {
          return true;
        }
        if (Array.isArray(n.children) && treeHasItemsWorker(n.children)) return true;
      }
      return false;
    }

    function buildSeedMapWorker(nodes, map = new Map()) {
      if (!Array.isArray(nodes)) return map;
      for (const n of nodes) {
        if (!n || typeof n !== 'object') continue;
        const id = String(n._id || n.id || '').trim();
        if (id) map.set(id, n);
        if (Array.isArray(n.children)) buildSeedMapWorker(n.children, map);
      }
      return map;
    }

    async function fetchDirectTbTreeWorker(rawCourseId, sessionTok, staticSeedTree) {
      const canonicalId = String(rawCourseId || '').replace(/^tb-/i, '').trim();
      if (!canonicalId || !sessionTok) return null;
      const tbHdrs = makeTbDirectHeaders({ Authorization: \`Bearer \${sessionTok}\` });
      try {
        const trRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/category/tree-user/\${encodeURIComponent(canonicalId)}/v2\`, {
          headers: tbHdrs,
        }, 8000);
        if (trRes.ok) {
          const j = await trRes.json().catch(() => null);
          const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
          if (arr && arr.length > 0 && treeHasItemsWorker(arr)) {
            return rebrandSafeStrings(arr);
          }
        }
      } catch {}

      try {
        const v1Res = await fetchWithTimeout(\`\${TB_DIRECT_API}/category/tree-user/\${encodeURIComponent(canonicalId)}\`, {
          headers: tbHdrs,
        }, 8500);
        if (!v1Res.ok) return null;
        const v1j = await v1Res.json().catch(() => null);
        const v1Arr = Array.isArray(v1j) ? v1j : Array.isArray(v1j?.data) ? v1j.data : null;
        if (!v1Arr || v1Arr.length === 0) return null;

        const seedMap = buildSeedMapWorker(staticSeedTree || []);
        const emptyLeafTargets = [];
        const allLeafTargets = [];

        const walkAndSeed = (nodes) => {
          for (const n of nodes || []) {
            if (!n || typeof n !== 'object') continue;
            const fid = String(n._id || n.id || '').trim();
            const seeded = fid ? seedMap.get(fid) : null;
            if (seeded) {
              if (Array.isArray(seeded.contents) && seeded.contents.length > 0) n.contents = seeded.contents;
              if (Array.isArray(seeded.lessons) && seeded.lessons.length > 0) n.lessons = seeded.lessons;
              if (Array.isArray(seeded.streams) && seeded.streams.length > 0) n.streams = seeded.streams;
            }
            const hasChildren = Array.isArray(n.children) && n.children.length > 0;
            if (hasChildren) {
              walkAndSeed(n.children);
            } else if (fid) {
              allLeafTargets.push(n);
              const itemCnt = (n.contents?.length || 0) + (n.lessons?.length || 0) + (n.streams?.length || 0);
              if (itemCnt === 0) emptyLeafTargets.push(n);
            }
          }
        };
        walkAndSeed(v1Arr);

        // Stay strictly within Cloudflare Worker subrequest ceiling (max 30 live folder fetches + course streams check)
        const emptySet = new Set(emptyLeafTargets);
        const toHydrate = [
          ...emptyLeafTargets,
          ...allLeafTargets.filter((n) => !emptySet.has(n)),
        ].slice(0, 30);
        for (let i = 0; i < toHydrate.length; i += 8) {
          await Promise.all(toHydrate.slice(i, i + 8).map(async (folder) => {
            const fid = String(folder._id || folder.id || '').trim();
            if (!fid) return;
            try {
              const r = await fetchWithTimeout(\`\${TB_DIRECT_API}/category/\${encodeURIComponent(fid)}\`, { headers: tbHdrs }, 5000);
              if (!r.ok) return;
              const j = await r.json().catch(() => null);
              if (j && typeof j === 'object') {
                if (Array.isArray(j.contents) && j.contents.length > 0) folder.contents = j.contents;
                if (Array.isArray(j.lessons) && j.lessons.length > 0) folder.lessons = j.lessons;
                if (Array.isArray(j.streams) && j.streams.length > 0) folder.streams = j.streams;
              }
            } catch {}
          }));
        }

        // Merge course-level live & scheduled streams into matching folders (or fallback folder)
        try {
          const scRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/streams/course/\${encodeURIComponent(canonicalId)}\`, { headers: tbHdrs }, 4500);
          if (scRes.ok) {
            const scj = await scRes.json().catch(() => null);
            const cStreams = Array.isArray(scj?.streams) ? scj.streams : Array.isArray(scj?.data) ? scj.data : [];
            if (cStreams.length > 0) {
              const folderById = buildSeedMapWorker(v1Arr);
              const unmapped = [];
              for (const st of cStreams) {
                if (!st || typeof st !== 'object') continue;
                let attached = false;
                for (const sel of Array.isArray(st.courseSelections) ? st.courseSelections : []) {
                  const catId = String(sel?.category?._id || sel?.category || '').trim();
                  if (catId && folderById.has(catId)) {
                    const target = folderById.get(catId);
                    target.streams = Array.isArray(target.streams) ? [...target.streams, st] : [st];
                    attached = true;
                  }
                }
                if (!attached) unmapped.push(st);
              }
              if (unmapped.length > 0) {
                v1Arr.push({
                  _id: \`course-streams-\${canonicalId}\`,
                  name: 'Live & Recorded Classes',
                  children: [],
                  contents: [],
                  lessons: [],
                  streams: unmapped,
                });
              }
            }
          }
        } catch {}

        return rebrandSafeStrings(v1Arr);
      } catch {
        return null;
      }
    }

    const folderMatch = reqPath.match(/^\\/api\\/v1\\/category\\/folder\\/([a-zA-Z0-9_-]+)$/);
    if (folderMatch && method === 'GET') {
      const folderId = folderMatch[1];
      const sessionTok = await getSessionTokenFromCookie(request);
      const anonHdrs = { Accept: 'application/json', Referer: 'https://targetboard.co.in/', 'User-Agent': 'okhttp/4.12.0' };
      const reqHdrs = sessionTok ? makeTbDirectHeaders({ Authorization: \`Bearer \${sessionTok}\` }) : anonHdrs;
      try {
        let r = await fetchWithTimeout(\`\${TB_DIRECT_API}/category/\${encodeURIComponent(folderId)}\`, { headers: reqHdrs }, 7000);
        if (!r.ok && sessionTok) {
          r = await fetchWithTimeout(\`\${TB_DIRECT_API}/category/\${encodeURIComponent(folderId)}\`, { headers: anonHdrs }, 6000);
        }
        if (!r.ok) return jsonResponse({ count: 0, contents: [], streams: [], lessons: [] });
        const j = await r.json().catch(() => null);
        if (!j || typeof j !== 'object') return jsonResponse({ count: 0, contents: [], streams: [], lessons: [] });
        const payload = rebrandSafeStrings({
          count: j.count || 0,
          contents: Array.isArray(j.contents) ? j.contents : [],
          streams: Array.isArray(j.streams) ? j.streams : [],
          lessons: Array.isArray(j.lessons) ? j.lessons : [],
        });
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      } catch {
        return jsonResponse({ count: 0, contents: [], streams: [], lessons: [] });
      }
    }

    const treeMatch = reqPath.match(/^\\/api\\/v1\\/category\\/tree-user\\/([a-zA-Z0-9_-]+)\\/v2$/);
    if (treeMatch && method === 'GET') {
      const courseId = treeMatch[1].replace(/^tb-/i, '');
      const sessionTok = await getSessionTokenFromCookie(request);
      const forceRefresh = url.searchParams.get('force') === '1';
      const treeTag = sessionTok ? 'auth' : 'anon';
      const treeCacheKey = new Request(\`\${url.origin}/__cache/tree_v2_\${treeTag}_\${courseId}.json\`);
      if (!forceRefresh) {
        try {
          const hit = await caches.default.match(treeCacheKey);
          if (hit) {
            return new Response(hit.body, {
              status: hit.status,
              headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
            });
          }
        } catch {}
      }

      let staticSeedTree = null;
      try {
        const assetRes = await fetchStaticAsset(env, request.url, \`/static_data/trees/\${courseId}.json\`);
        if (assetRes.ok) {
          staticSeedTree = await assetRes.json().catch(() => null);
        }
      } catch {}

      if (sessionTok) {
        const tbTree = await fetchDirectTbTreeWorker(courseId, sessionTok, staticSeedTree);
        if (tbTree && tbTree.length > 0) {
          const body = JSON.stringify(tbTree);
          const cacheResp = new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=45' },
          });
          try { ctx.waitUntil(caches.default.put(treeCacheKey, cacheResp)); } catch {}
          return new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
      }

      if (Array.isArray(staticSeedTree) && staticSeedTree.length > 0 && treeHasItemsWorker(staticSeedTree)) {
        return new Response(JSON.stringify(rebrandSafeStrings(staticSeedTree)), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      const liveTree = await fetchStudyxTreeWorker(courseId);
      if (liveTree !== null && liveTree.length > 0) {
        const body = JSON.stringify(liveTree);
        const cacheResp = new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=120' },
        });
        try { ctx.waitUntil(caches.default.put(treeCacheKey, cacheResp)); } catch {}
        return new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      if (Array.isArray(staticSeedTree)) {
        return new Response(JSON.stringify(rebrandSafeStrings(staticSeedTree)), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return jsonResponse([]);
    }

    // 6. Active Live & Upcoming Streams (Direct Target Board multi-class + per-course live/upcoming + static_data candidates)
    if (reqPath === '/api/v1/tb/active-live-streams' && method === 'GET') {
      const merged = new Map();
      const titleMap = new Map();
      const thumbMap = new Map();
      const endedStreamIds = new Set();
      const now = Date.now();
      try {
        const bRes = await fetchStaticAsset(env, request.url, '/static_data/batches.json');
        if (bRes.ok) {
          const bj = await bRes.json().catch(() => null);
          for (const b of bj?.new || []) {
            const bid = String(b?.id || b?._id || '').trim();
            if (!bid) continue;
            if (b.title || b.name) titleMap.set(bid, String(b.title || b.name));
            if (b.thumbnail && b.thumbnail !== '/default-thumbnail.png') thumbMap.set(bid, String(b.thumbnail));
          }
        }
      } catch {}

      const extractCourseIds = (s) => {
        const ids = new Set();
        const addId = (v) => {
          const id = String(v?._id || v?.id || v || '').trim();
          if (id && id !== '[object Object]') ids.add(id);
        };
        addId(s?.courseId);
        addId(s?.course);
        for (const c of s?.courseIds || []) addId(c);
        for (const c of s?.courses || []) addId(c);
        for (const sel of s?.courseSelections || []) addId(sel?.courseId || sel?.course || sel);
        return Array.from(ids);
      };

      const addList = (arr, fallbackStatus, overrideCourseId = '') => {
        for (const s of arr || []) {
          if (!s || typeof s !== 'object') continue;
          const id = String(s._id || s.id || s.streamId || s.tpAssetId || s.assetId || '').trim();
          if (!id) continue;
          const stLower = String(s.status || '').toLowerCase();
          const tpUpper = String(s.tpStatus || '').toUpperCase();
          if (stLower === 'ended' || stLower === 'completed' || stLower === 'cancelled' || stLower === 'error' || tpUpper === 'COMPLETED' || tpUpper === 'ERROR') {
            endedStreamIds.add(id);
            continue;
          }
          if (endedStreamIds.has(id)) continue;

          const isLiveNow = tpUpper === 'STREAMING' || stLower === 'live' || s.isLive === true;
          const normalizedStatus = isLiveNow
            ? 'LIVE'
            : (stLower === 'upcoming' || stLower === 'scheduled' || stLower === 'created' || tpUpper === 'NOT_STARTED' || tpUpper === 'SCHEDULED' || fallbackStatus === 'UPCOMING')
              ? 'UPCOMING'
              : fallbackStatus;
          const startIso = s.startTime || s.scheduledAt || s.scheduledTime || s.scheduledStart || s.createdAt;
          const startMs = startIso ? new Date(startIso).getTime() : NaN;
          if (!isLiveNow && !Number.isNaN(startMs)) {
            if (startMs < now - 12 * 3600 * 1000 || startMs > now + 30 * 24 * 3600 * 1000) continue;
          }
          const cIds = extractCourseIds(s);
          if (overrideCourseId && !cIds.includes(overrideCourseId)) cIds.push(overrideCourseId);
          const cId = cIds[0] || '';
          const cTitle = s.courseTitle || s.courseId?.title || s.course?.title || s.subject || (cId ? titleMap.get(cId) : '') || '';
          const resolvedBanner =
            s.bannerUrl || s.banner || s.thumbnail || s.poster || s.image ||
            s.courseId?.thumbnail || s.courseId?.courseImage || s.course?.thumbnail ||
            s.teacher?.profileImage || (cId ? thumbMap.get(cId) : '') || '/default-thumbnail.png';
          const normalizedItem = {
            ...s,
            tpAssetId: s.tpAssetId || s.liveAssetId || s.assetId || s.video?.assetId,
            hlsUrl: s.hlsUrl || s.playbackUrl || s.liveUrl || s.streamUrl || s.m3u8Url || s.youtubeUrl || s.embedUrl || (s.youtubeId ? \`https://www.youtube.com/watch?v=\${s.youtubeId}\` : ''),
            courseId: cId || s.courseId,
            courseIds: cIds,
            courseTitle: cTitle || s.courseTitle,
            bannerUrl: resolvedBanner,
            status: normalizedStatus,
            startTime: startIso,
          };
          const prev = merged.get(id);
          if (!prev || normalizedStatus === 'LIVE') {
            merged.set(id, {
              ...(prev || {}),
              ...normalizedItem,
              courseId: prev?.courseId || normalizedItem.courseId,
              courseTitle: prev?.courseTitle || normalizedItem.courseTitle,
              courseIds: Array.from(new Set([...(prev?.courseIds || []), ...(normalizedItem.courseIds || [])].filter(Boolean))),
            });
          } else if (prev) {
            prev.courseIds = Array.from(new Set([...(prev.courseIds || []), ...(normalizedItem.courseIds || [])].filter(Boolean)));
          }
        }
      };

      let directFetchSucceeded = false;
      const candTokens = await getCandidateTbTokensWorker(request);
      let workingTok = '';
      for (const ct of candTokens) {
        try {
          const probe = await fetchWithTimeout(\`\${TB_DIRECT_API}/user/streams?limit=5\`, {
            headers: makeTbDirectHeaders({ Authorization: \`Bearer \${ct}\` }),
          }, 3500);
          if (probe.ok) {
            workingTok = ct;
            break;
          }
        } catch {}
      }

      if (workingTok) {
        try {
          const tbHdrs = makeTbDirectHeaders({ Authorization: \`Bearer \${workingTok}\` });
          let classTargets = [
            { id: '691dc39227195243f5235256', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
            { id: '69639890eefd2beed5d5190d', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
            { id: '6963989deefd2beed5d51914', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
            { id: '696398aceefd2beed5d5191b', boardIds: ['6963925feefd2beed5d50f7b', '696397e2eefd2beed5d5187d'] },
            { id: '696398ceeefd2beed5d5192d', boardIds: ['696398c8eefd2beed5d51925'] },
            { id: '696398e1eefd2beed5d51934', boardIds: ['69639838eefd2beed5d51887'] },
            { id: '696398efeefd2beed5d5193b', boardIds: ['69639858eefd2beed5d51904'] },
          ];
          try {
            const clsRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/classes?limit=100\`, {}, 3500);
            if (clsRes.ok) {
              const clsJson = await clsRes.json().catch(() => null);
              const clsArr = Array.isArray(clsJson) ? clsJson : Array.isArray(clsJson?.data) ? clsJson.data : [];
              if (clsArr.length > 0) {
                classTargets = clsArr.filter((c) => c?._id || c?.id).map((c) => ({
                  id: String(c._id || c.id),
                  boardIds: Array.isArray(c.stateBoards) ? c.stateBoards.map((b) => String(b._id || b.id)).filter(Boolean) : [],
                }));
              }
            }
          } catch {}

          const queries = [
            { url: \`\${TB_DIRECT_API}/user/streams?limit=200\`, kind: 'UPCOMING' },
            { url: \`\${TB_DIRECT_API}/user/streams?type=live&limit=200\`, kind: 'LIVE' },
            { url: \`\${TB_DIRECT_API}/user/streams?type=upcoming&limit=200\`, kind: 'UPCOMING' },
          ];
          for (const cls of classTargets) {
            queries.push({ url: \`\${TB_DIRECT_API}/user/streams?classId=\${encodeURIComponent(cls.id)}&type=live&limit=100\`, kind: 'LIVE' });
            queries.push({ url: \`\${TB_DIRECT_API}/user/streams?classId=\${encodeURIComponent(cls.id)}&type=upcoming&limit=100\`, kind: 'UPCOMING' });
            for (const bid of cls.boardIds) {
              const qb = \`classId=\${encodeURIComponent(cls.id)}&stateBoardId=\${encodeURIComponent(bid)}\`;
              queries.push({ url: \`\${TB_DIRECT_API}/user/streams?\${qb}&type=live&limit=100\`, kind: 'LIVE' });
              queries.push({ url: \`\${TB_DIRECT_API}/user/streams?\${qb}&type=upcoming&limit=100\`, kind: 'UPCOMING' });
            }
          }

          const extractArr = (j) => Array.isArray(j) ? j : Array.isArray(j?.streams) ? j.streams : Array.isArray(j?.data) ? j.data : Array.isArray(j?.activeStreams) ? j.activeStreams : [];
          const batchIds = Array.from(titleMap.keys());

          const [userResults, courseResults] = await Promise.all([
            Promise.all(
              queries.map(async (q) => {
                try {
                  const tr = await fetchWithTimeout(q.url, { headers: tbHdrs }, 4500);
                  if (!tr.ok) return { ok: false, list: [], kind: q.kind };
                  return { ok: true, list: extractArr(await tr.json().catch(() => null)), kind: q.kind };
                } catch {
                  return { ok: false, list: [], kind: q.kind };
                }
              })
            ),
            (async () => {
              const out = [];
              for (let i = 0; i < batchIds.length; i += 10) {
                const chunk = await Promise.all(
                  batchIds.slice(i, i + 10).map(async (cid) => {
                    try {
                      const cr = await fetchWithTimeout(\`\${TB_DIRECT_API}/streams/course/\${encodeURIComponent(cid)}\`, { headers: tbHdrs }, 3800);
                      if (!cr.ok) return { cid, list: [] };
                      return { cid, list: extractArr(await cr.json().catch(() => null)) };
                    } catch {
                      return { cid, list: [] };
                    }
                  })
                );
                out.push(...chunk);
              }
              return out;
            })(),
          ]);

          for (const r of userResults) {
            if (r.ok) directFetchSucceeded = true;
            addList(r.list, r.kind);
          }
          for (const cr of courseResults) {
            if (cr.list.length > 0) directFetchSucceeded = true;
            addList(cr.list, 'UPCOMING', cr.cid);
          }
        } catch {}
      }

      try {
        const candRes = await fetchStaticAsset(env, request.url, '/static_data/live_candidates.json');
        if (candRes.ok) {
          const cands = await candRes.json().catch(() => []);
          const filtered = (Array.isArray(cands) ? cands : []).filter((item) => {
            const sid = String(item._id || item.id || '');
            if (sid && endedStreamIds.has(sid)) return false;
            if (directFetchSucceeded && item.status !== 'LIVE') {
              const ms = item.startTime ? new Date(item.startTime).getTime() : NaN;
              if (!Number.isNaN(ms) && ms < now - 2 * 3600 * 1000) return false;
            }
            return true;
          });
          addList(filtered, 'UPCOMING');
        }
      } catch {}

      const sorted = Array.from(merged.values()).sort((a, b) => {
        const aLive = a.status === 'LIVE' ? 0 : 1;
        const bLive = b.status === 'LIVE' ? 0 : 1;
        if (aLive !== bLive) return aLive - bLive;
        const ta = a.startTime ? new Date(a.startTime).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.startTime ? new Date(b.startTime).getTime() : Number.MAX_SAFE_INTEGER;
        return aLive === 0 ? tb - ta : ta - tb;
      });

      return jsonResponse({ success: true, activeStreams: rebrandSafeStrings(sorted) });
    }

    // 6b. Batch Tests List, Start/Questions & Submit/Solutions
    if (reqPath === '/api/v1/tb/tests' && method === 'GET') {
      const rawCid = String(url.searchParams.get('courseId') || '').trim();
      const canonicalId = rawCid.replace(/^tb-/i, '');
      const batchTitle = String(url.searchParams.get('title') || '').trim();
      if (!canonicalId) {
        return jsonResponse({ success: false, error: 'courseId is required' }, 400);
      }

      const edgeKey = new Request(\`\${url.origin}/__cache/tests_\${canonicalId}.json\`);
      try {
        const hit = await caches.default.match(edgeKey);
        if (hit) return hit;
      } catch {}

      const fallbackMap = {
        '6ac238e10317e558761302ae': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
        '695f6a7164de4499a93dbc34': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
        '695f713464de4499a93dcbd4': { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' },
        '6ac23cd84669712489c3e046': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
        '695f75cc64de4499a93dd043': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
        '695f6ff064de4499a93dcab5': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
        '695f754164de4499a93dcfde': { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' },
        '6ac23d9bcf60313859e49efd': { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' },
        '695f7a0d64de4499a93dd2a9': { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' },
        '6ac23d480317e55876174d5b': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
        '695f708964de4499a93dcb83': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
        '695f776964de4499a93dd154': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
        '695f78b564de4499a93dd1ef': { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' },
        '695e8a9f64de4499a93ca2fc': { targetId: '697a073adf7e6d81153bd909', sourceTitle: 'उड़ान बैच - Class 9th Full Course 2026-27' },
        '69639cf8eefd2beed5d51b76': { targetId: '69b6a989050250fc29633466', sourceTitle: 'वरदान बैच - 12th Up Board Batch 2026-27' },
      };

      const inferSubject = (rawName) => {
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
      };

      const resolveFb = (cid, bt) => {
        if (fallbackMap[cid]) return fallbackMap[cid];
        const l = (bt || '').toLowerCase();
        if (!l) return null;
        if (l.includes('up board') && l.includes('12')) return { targetId: '69b6a989050250fc29633466', sourceTitle: 'वरदान बैच - 12th Up Board Batch 2026-27' };
        if (l.includes('up board') && l.includes('11')) return { targetId: '69e3af663bf8ae9d98041a55', sourceTitle: 'सफलता बैच - 11th Batch Up Board 2027' };
        if (l.includes('up board') && l.includes('10')) return { targetId: '69d886ee01265eed182f0a3f', sourceTitle: 'टॉपर बैच - Class 10th Up Board 2026-27' };
        if (l.includes('12') && l.includes('arts')) return { targetId: '696f7abc73cd1e3b3315f095', sourceTitle: 'वरदान बैच - 12th Arts Batch 2026-27' };
        if (l.includes('12') && l.includes('english medium')) return { targetId: '69948967257aa65f3cebce73', sourceTitle: 'Vardaan Batch- 12th Science English Medium Batch 2026-27' };
        if (l.includes('12')) return { targetId: '696f785373cd1e3b3306170c', sourceTitle: 'वरदान बैच - 12th Science Batch 2026-27' };
        if (l.includes('11') && l.includes('arts')) return { targetId: '69d2558bb197cb3b2106bdc8', sourceTitle: 'सफलता बैच - 11th Arts Batch 2026-27' };
        if (l.includes('11')) return { targetId: '69d254f9d39eaab65a925dc1', sourceTitle: 'सफलता बैच - 11th Science Batch 2026-27' };
        if (l.includes('10')) return { targetId: '697a0890f708feadceaf8e29', sourceTitle: 'टॉपर बैच - Class 10th Batch 2026-27' };
        if (l.includes('9')) return { targetId: '697a073adf7e6d81153bd909', sourceTitle: 'उड़ान बैच - Class 9th Full Course 2026-27' };
        if (l.includes('polytechnic')) return { targetId: '699ee30a545ca6af28270d88', sourceTitle: 'सार्थक बैच - Polytechnic Batch 2026' };
        if (l.includes('cuet')) return { targetId: '697cc0a6c7a835952ed60208', sourceTitle: 'लक्ष्य बैच - CUET BATCH 2026 FOR ALL BOARD' };
        return null;
      };

      const sessionTok = await getSessionTokenFromCookie(request);
      const reqHdrs = sessionTok ? makeTbDirectHeaders({ Authorization: \`Bearer \${sessionTok}\` }) : makeTbDirectHeaders();

      const fetchCourseTests = async (cid) => {
        const r = await fetchWithTimeout(\`\${TB_DIRECT_API}/tests?courseId=\${encodeURIComponent(cid)}&page=1&limit=200\`, { headers: reqHdrs }, 9000);
        if (!r.ok) return [];
        const j = await r.json().catch(() => null);
        return Array.isArray(j?.data) ? j.data : [];
      };

      let rows = await fetchCourseTests(canonicalId);
      let isInherited = false;
      let sourceBatchTitle = '';
      if (rows.length === 0) {
        const fb = resolveFb(canonicalId, batchTitle);
        if (fb && fb.targetId !== canonicalId) {
          rows = await fetchCourseTests(fb.targetId);
          if (rows.length > 0) {
            isInherited = true;
            sourceBatchTitle = rebrandText(fb.sourceTitle);
          }
        }
      }

      const tests = rows.map((t) => {
        const title = rebrandText(String(t?.name || t?.title || 'Mock Test').trim());
        return {
          id: String(t?._id || t?.id || ''),
          title,
          subject: inferSubject(title),
          totalQuestions: Number(t?.totalQuestions || 0),
          totalTime: Number(t?.totalTime || 15),
          type: String(t?.type || 'mock_test'),
          attempted: !!t?.attempted,
          isInherited,
          sourceBatchTitle: sourceBatchTitle || undefined,
        };
      }).filter((t) => t.id);

      const payloadObj = rebrandSafeStrings({ success: true, total: tests.length, tests });
      const bodyStr = JSON.stringify(payloadObj);
      if (tests.length > 0) {
        try {
          ctx.waitUntil(caches.default.put(edgeKey, new Response(bodyStr, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=180' },
          })));
        } catch {}
      }
      return new Response(bodyStr, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    const testStartMatch = reqPath.match(/^\\/api\\/v1\\/tb\\/tests\\/([a-f0-9]{16,32})\\/start$/i);
    if (testStartMatch && method === 'POST') {
      const testId = testStartMatch[1];
      const rawText = await request.text();
      let parsedReq = {};
      try { parsedReq = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsedReq?._enc === 1;
      const tokenCandidates = await getCandidateTbTokensWorker(request, '');

      try {
        const qUrl = \`\${TB_DIRECT_API}/tests/\${encodeURIComponent(testId)}/questions/user\`;
        let qJson = null;
        for (const tok of [...tokenCandidates, '']) {
          try {
            const hdrs = tok ? makeTbDirectHeaders({ Authorization: \`Bearer \${tok}\` }) : makeTbDirectHeaders();
            const qr = await fetchWithTimeout(qUrl, { headers: hdrs }, 9000);
            if (qr.ok) {
              qJson = await qr.json().catch(() => null);
              break;
            }
          } catch {}
        }
        const rawQuestions = Array.isArray(qJson) ? qJson : (Array.isArray(qJson?.data) ? qJson.data : []);
        if (rawQuestions.length === 0) {
          return sendAuthResponse(request, 404, { success: false, message: 'इस टेस्ट के प्रश्न अभी उपलब्ध नहीं हैं।' }, wasEncrypted);
        }

        let attemptId = null;
        for (const tok of tokenCandidates) {
          try {
            const sr = await fetchWithTimeout(\`\${TB_DIRECT_API}/tests/start\`, {
              method: 'POST',
              headers: makeTbDirectHeaders({ Authorization: \`Bearer \${tok}\` }),
              body: JSON.stringify({ testId }),
            }, 8000);
            if (sr.ok) {
              const sd = await sr.json().catch(() => null);
              if (sd?._id || sd?.id || sd?.attemptId) {
                attemptId = String(sd._id || sd.id || sd.attemptId);
                break;
              }
            }
          } catch {}
        }

        const questions = rawQuestions.map((q, idx) => ({
          id: String(q?._id || q?.id || \`q_\${idx}\`),
          questionHtml: String(q?.question || q?.questionText || q?.text || ''),
          questionImage: typeof q?.image === 'string' ? q.image : (typeof q?.questionImage === 'string' ? q.questionImage : undefined),
          options: Array.isArray(q?.options) ? q.options.map((opt) => ({
            text: String(opt?.text ?? opt?.label ?? opt ?? ''),
            image: typeof opt?.image === 'string' ? opt.image : undefined,
          })) : [],
          marks: Number(q?.marks || 1),
          negativeMarks: Number(q?.negativeMarks || 0),
        }));

        return sendAuthResponse(request, 200, { success: true, testId, attemptId, totalQuestions: questions.length, questions }, wasEncrypted);
      } catch {
        return sendAuthResponse(request, 502, { success: false, message: 'टेस्ट शुरू करने में समस्या आई। कृपया पुनः प्रयास करें।' }, wasEncrypted);
      }
    }

    const testSubmitMatch = reqPath.match(/^\\/api\\/v1\\/tb\\/tests\\/([a-f0-9]{16,32})\\/submit$/i);
    if (testSubmitMatch && method === 'POST') {
      const testId = testSubmitMatch[1];
      const rawText = await request.text();
      let parsedReq = {};
      try { parsedReq = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsedReq?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsedReq) : parsedReq;
      let attemptId = typeof payload?.attemptId === 'string' ? payload.attemptId.trim() : '';
      const answers = Array.isArray(payload?.answers)
        ? payload.answers.filter((a) => a && typeof a.questionId === 'string' && typeof a.selectedOption === 'number')
            .map((a) => ({ questionId: a.questionId, selectedOption: a.selectedOption }))
        : [];
      const tokenCandidates = await getCandidateTbTokensWorker(request, '');
      let activeToken = tokenCandidates[0] || '';

      if (!attemptId) {
        for (const tok of tokenCandidates) {
          try {
            const sr = await fetchWithTimeout(\`\${TB_DIRECT_API}/tests/start\`, {
              method: 'POST',
              headers: makeTbDirectHeaders({ Authorization: \`Bearer \${tok}\` }),
              body: JSON.stringify({ testId }),
            }, 8000);
            if (sr.ok) {
              const sd = await sr.json().catch(() => null);
              if (sd?._id || sd?.id) {
                attemptId = String(sd._id || sd.id);
                activeToken = tok;
                break;
              }
            }
          } catch {}
        }
      }

      if (!attemptId || !activeToken) {
        return sendAuthResponse(request, 400, { success: false, message: 'टेस्ट सबमिट करने के लिए कृपया 1 बार OTP से सत्र सक्रिय करें।' }, wasEncrypted);
      }

      let submitData = null;
      for (const tok of [activeToken, ...tokenCandidates.filter((t) => t !== activeToken)]) {
        try {
          const subRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/tests/submit\`, {
            method: 'POST',
            headers: makeTbDirectHeaders({ Authorization: \`Bearer \${tok}\` }),
            body: JSON.stringify({ attemptId, answers }),
          }, 10000);
          if (subRes.ok) {
            submitData = await subRes.json().catch(() => null);
            activeToken = tok;
            break;
          }
        } catch {}
      }

      if (!submitData) {
        return sendAuthResponse(request, 502, { success: false, message: 'टेस्ट सबमिट नहीं हो सका। कृपया पुनः प्रयास करें।' }, wasEncrypted);
      }

      let solutions = [];
      try {
        const solRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/tests/solution/\${encodeURIComponent(attemptId)}\`, {
          headers: makeTbDirectHeaders({ Authorization: \`Bearer \${activeToken}\` }),
        }, 10000);
        if (solRes.ok) {
          const solJson = await solRes.json().catch(() => null);
          const rawList = Array.isArray(solJson?.data) ? solJson.data : (Array.isArray(solJson) ? solJson : []);
          solutions = rawList.map((item, idx) => ({
            questionId: String(item?.questionId || item?._id || \`q_\${idx}\`),
            questionHtml: String(item?.question || item?.questionText || ''),
            options: Array.isArray(item?.options) ? item.options.map((opt) => ({
              text: String(opt?.text ?? opt ?? ''),
              image: typeof opt?.image === 'string' ? opt.image : undefined,
              isCorrect: !!opt?.isCorrect,
            })) : [],
            selectedOption: typeof item?.selectedOption === 'number' ? item.selectedOption : null,
            correctOption: typeof item?.correctOption === 'number'
              ? item.correctOption
              : (Array.isArray(item?.options) ? Math.max(0, item.options.findIndex((o) => o?.isCorrect)) : 0),
            isCorrect: !!item?.isCorrect,
            status: item?.status === 'correct' || item?.isCorrect
              ? 'correct'
              : (item?.selectedOption === null || item?.selectedOption === undefined || item?.status === 'skipped' ? 'skipped' : 'wrong'),
            explanation: typeof item?.explanation === 'string' ? item.explanation : '',
          }));
        }
      } catch {}

      const correctParts = typeof submitData.correct === 'string' ? submitData.correct.split('/') : [];
      const correctCount = Number(correctParts[0] || solutions.filter((s) => s.isCorrect).length || 0);
      const totalQuestions = Number(correctParts[1] || solutions.length || submitData.totalQuestions || answers.length || 0);
      const wrongCount = Number(submitData.wrong ?? solutions.filter((s) => s.status === 'wrong').length ?? 0);
      const skippedCount = Number(submitData.skipped ?? Math.max(0, totalQuestions - correctCount - wrongCount));
      const pctNum = parseFloat(String(submitData.percentage || '0').replace('%', '')) || 0;
      const accNum = parseFloat(String(submitData.accuracy || '0').replace('%', '')) || 0;

      return sendAuthResponse(request, 200, {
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
      }, wasEncrypted);
    }

    // 7. Create Stream Ticket (Direct TPStreams -> Direct HLS -> Upstream PLAIN JSON -> Helpful OTP prompt)
    if (reqPath === '/api/v1/tb/create-stream-ticket' && method === 'POST') {
      const rawText = await request.text();
      let parsedReq = {};
      try { parsedReq = JSON.parse(rawText || '{}'); } catch {}
      const wasEncrypted = parsedReq?._enc === 1;
      const payload = wasEncrypted ? decryptPayload(parsedReq) : parsedReq;

      let assetId = String(payload?.assetId || '').trim();
      const streamId = String(payload?.streamId || '').trim();
      const courseId = String(payload?.courseId || '').trim();
      const lectureTitle = String(payload?.title || '').trim();
      let hlsUrl = String(payload?.hlsUrl || '').trim();
      let isLive = !!payload?.isLive;
      const isStream = !!payload?.isStream || isLive;
      const rawStartTime = String(payload?.startTime || '').trim();
      const rawTok = typeof payload?.token === 'string' ? payload.token.trim() : '';
      const tokenCandidates = await getCandidateTbTokensWorker(request, rawTok);

      const findInTree = (rawTree) => {
        if (!Array.isArray(rawTree)) return null;
        const stack = [...rawTree];
        const normTitle = lectureTitle.toLowerCase();
        let titleHit = null;
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          const buckets = [
            ...(Array.isArray(node.lessons) ? node.lessons : []),
            ...(Array.isArray(node.streams) ? node.streams : []),
            ...(Array.isArray(node.contents) ? node.contents : []),
          ];
          for (const item of buckets) {
            const src = item?.refId && typeof item.refId === 'object' ? item.refId : (item?.source && typeof item.source === 'object' ? item.source : item);
            const itemIds = [item?._id, item?.id, src?._id, src?.id].filter(Boolean).map(String);
            const fa = String(src?.tpAssetId || src?.liveAssetId || src?.video?.assetId || src?.assetId || item?.tpAssetId || item?.liveAssetId || item?.assetId || '').trim();
            const rawYtId = String(src?.youtubeId || item?.youtubeId || '').trim();
            const fh = String(src?.hlsUrl || item?.hlsUrl || src?.playbackUrl || item?.playbackUrl || src?.liveUrl || item?.liveUrl || src?.streamUrl || item?.streamUrl || src?.m3u8Url || item?.m3u8Url || src?.video?.url || src?.youtubeUrl || item?.youtubeUrl || src?.embedUrl || item?.embedUrl || (rawYtId ? \`https://www.youtube.com/watch?v=\${rawYtId}\` : '') || '').trim();
            const hasRaw = (fa && !fa.startsWith('vid_')) || fh.startsWith('http');
            if (streamId && itemIds.includes(streamId) && (hasRaw || fa || fh)) return { a: fa, h: fh };
            if (!titleHit && normTitle && hasRaw && String(src?.title || item?.title || '').trim().toLowerCase() === normTitle) {
              titleHit = { a: fa, h: fh };
            }
          }
          if (Array.isArray(node.children)) stack.push(...node.children);
        }
        return titleHit;
      };

      let tbAccessDenied = false;
      let latestStreamStatus = '';
      let latestTpStatus = '';
      let latestStartTime = rawStartTime;

      if (streamId && tokenCandidates.length > 0 && (isStream || isLive || !assetId || assetId.startsWith('vid_') || !hlsUrl || hlsUrl.startsWith('/api/v1/secure/'))) {
        for (const candTok of tokenCandidates) {
          try {
            const stRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/streams/\${encodeURIComponent(streamId)}\`, {
              headers: makeTbDirectHeaders({ Authorization: \`Bearer \${candTok}\` }),
            }, 5500);
            if (stRes.status === 401 || stRes.status === 403) {
              tbAccessDenied = true;
              continue;
            }
            if (stRes.ok) {
              const stJson = await stRes.json().catch(() => null);
              const stObj = stJson?.stream || stJson?.data || stJson;
              latestStreamStatus = String(stObj?.status || '').toLowerCase();
              latestTpStatus = String(stObj?.tpStatus || '').toUpperCase();
              latestStartTime = stObj?.startTime || stObj?.scheduledAt || stObj?.scheduledTime || stObj?.scheduledStart || latestStartTime;
              if (latestTpStatus === 'STREAMING' || latestStreamStatus === 'live' || stObj?.isLive === true) isLive = true;
              const stAsset = String(stObj?.tpAssetId || stObj?.liveAssetId || stObj?.video?.assetId || stObj?.assetId || '').trim();
              if (stAsset && !stAsset.startsWith('vid_')) assetId = stAsset;
              const stYtId = String(stObj?.youtubeId || '').trim();
              const stUrl = String(stObj?.hlsUrl || stObj?.playbackUrl || stObj?.liveUrl || stObj?.streamUrl || stObj?.m3u8Url || stObj?.recordingUrl || stObj?.vodUrl || stObj?.video?.url || stObj?.videoUrl || stObj?.youtubeUrl || stObj?.embedUrl || (stYtId ? \`https://www.youtube.com/watch?v=\${stYtId}\` : '') || '').trim();
              if (stUrl && stUrl.startsWith('http')) hlsUrl = stUrl;
              break;
            }
          } catch {}
        }
      }

      if ((isStream || !assetId || assetId.startsWith('vid_') || !hlsUrl.startsWith('http')) && courseId && tokenCandidates.length > 0) {
        for (const candTok of tokenCandidates) {
          try {
            const [trRes, scRes] = await Promise.all([
              fetchWithTimeout(\`\${TB_DIRECT_API}/category/tree-user/\${encodeURIComponent(courseId)}/v2\`, {
                headers: makeTbDirectHeaders({ Authorization: \`Bearer \${candTok}\` }),
              }, 6500).catch(() => null),
              fetchWithTimeout(\`\${TB_DIRECT_API}/streams/course/\${encodeURIComponent(courseId)}\`, {
                headers: makeTbDirectHeaders({ Authorization: \`Bearer \${candTok}\` }),
              }, 5000).catch(() => null),
            ]);
            if (scRes && scRes.ok) {
              const scJson = await scRes.json().catch(() => null);
              const scList = Array.isArray(scJson?.streams) ? scJson.streams : Array.isArray(scJson?.data) ? scJson.data : [];
              const normT = lectureTitle.toLowerCase();
              const scHit = scList.find((s) =>
                (streamId && (String(s?._id || '') === streamId || String(s?.id || '') === streamId)) ||
                (normT && String(s?.title || '').trim().toLowerCase() === normT)
              );
              if (scHit) {
                const sa = String(scHit.tpAssetId || scHit.liveAssetId || scHit.video?.assetId || scHit.assetId || '').trim();
                const yt = String(scHit.youtubeId || '').trim();
                const su = String(scHit.hlsUrl || scHit.playbackUrl || scHit.liveUrl || scHit.streamUrl || scHit.m3u8Url || scHit.recordingUrl || scHit.youtubeUrl || scHit.embedUrl || (yt ? \`https://www.youtube.com/watch?v=\${yt}\` : '') || '').trim();
                if (sa && !sa.startsWith('vid_')) assetId = sa;
                if (su && su.startsWith('http')) hlsUrl = su;
                if (scHit.status) latestStreamStatus = String(scHit.status).toLowerCase();
                if (scHit.tpStatus) latestTpStatus = String(scHit.tpStatus).toUpperCase();
                if (scHit.startTime || scHit.scheduledAt || scHit.scheduledStart) {
                  latestStartTime = scHit.startTime || scHit.scheduledAt || scHit.scheduledStart;
                }
                if (latestTpStatus === 'STREAMING' || latestStreamStatus === 'live' || scHit.isLive === true) isLive = true;
              }
            }
            if ((!assetId || assetId.startsWith('vid_') || !hlsUrl.startsWith('http')) && trRes && trRes.ok) {
              const j = await trRes.json().catch(() => null);
              const arr = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : null;
              if (arr && arr.length > 0) {
                const hit = findInTree(arr);
                if (hit) {
                  if (hit.a && !hit.a.startsWith('vid_')) assetId = hit.a;
                  if (hit.h && hit.h.startsWith('http')) hlsUrl = hit.h;
                }
              }
            }
            const gotAuth = (scRes && scRes.ok) || (trRes && trRes.ok);
            if (gotAuth) break;
            if ((scRes && (scRes.status === 401 || scRes.status === 403)) || (trRes && (trRes.status === 401 || trRes.status === 403))) {
              tbAccessDenied = true;
            }
          } catch {}
        }
      }

      const isConfirmedNotStarted =
        latestTpStatus === 'NOT_STARTED' ||
        latestTpStatus === 'SCHEDULED' ||
        latestStreamStatus === 'scheduled' ||
        latestStreamStatus === 'upcoming' ||
        latestStreamStatus === 'created';

      // Priority 1: Direct TPStreams token when unencrypted assetId & candidate tokens exist
      if (assetId && !assetId.startsWith('vid_') && tokenCandidates.length > 0 && !isConfirmedNotStarted) {
        for (const candTok of tokenCandidates) {
          try {
            const tkRes = await fetchWithTimeout(\`\${TB_DIRECT_API}/tpstreams/token/\${encodeURIComponent(assetId)}\`, {
              method: 'POST',
              headers: makeTbDirectHeaders({ Authorization: \`Bearer \${candTok}\` }),
              body: '{}',
            }, 7000);
            if (tkRes.status === 401 || tkRes.status === 403) {
              tbAccessDenied = true;
              continue;
            }
            if (tkRes.ok) {
              const tkJson = await tkRes.json().catch(() => null);
              const accessToken = tkJson?.code || tkJson?.access_token || tkJson?.data?.code;
              const tkHls = String(tkJson?.hlsUrl || tkJson?.playbackUrl || tkJson?.playback_url || tkJson?.data?.hlsUrl || '').trim();
              if (typeof accessToken === 'string' && accessToken.length > 0) {
                const ticket = await signStatelessToken('cfstk', {
                  kind: 'tpstreams',
                  assetId,
                  accessToken,
                  isLive,
                  exp: Date.now() + 2 * 3600 * 1000,
                });
                return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
              }
              if (tkHls && isSafeExternalUrl(tkHls)) {
                const ticket = await signStatelessToken('cfstk', { kind: 'hls', hlsUrl: tkHls, isLive, exp: Date.now() + 2 * 3600 * 1000 });
                return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
              }
            }
          } catch {}
        }
      }

      // Priority 2: Direct YouTube Live URL/ID
      const ytId = hlsUrl ? extractYoutubeVideoId(hlsUrl) : '';
      if (ytId) {
        const ticket = await signStatelessToken('cfstk', { kind: 'youtube', youtubeUrl: hlsUrl, isLive, exp: Date.now() + 2 * 3600 * 1000 });
        return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
      }

      if ((!assetId || assetId.startsWith('vid_') || !hlsUrl || hlsUrl.startsWith('/api/v1/secure/')) && courseId) {
        try {
          const staticTreeRes = await fetchStaticAsset(env, request.url, \`/static_data/trees/\${courseId.replace(/^tb-/i, '')}.json\`);
          if (staticTreeRes.ok) {
            const hit = findInTree(await staticTreeRes.json().catch(() => null));
            if (hit) {
              if (hit.a && !hit.a.startsWith('vid_')) assetId = hit.a;
              if (hit.h && hit.h.startsWith('http')) hlsUrl = hit.h;
            }
          }
        } catch {}
        if (!assetId || assetId.startsWith('vid_')) {
          const liveTree = await fetchStudyxTreeWorker(courseId);
          const hit = findInTree(liveTree);
          if (hit) {
            if (hit.a && !hit.a.startsWith('vid_')) assetId = hit.a;
            if (hit.h && hit.h.startsWith('http')) hlsUrl = hit.h;
          }
        }
      }

      async function isAliveHlsManifestWorker(u) {
        if (!u || !isSafeExternalUrl(u)) return false;
        try {
          const probe = await fetchWithTimeout(u, {
            method: 'GET',
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
              Referer: 'https://targetboard.co.in/',
            },
          }, 3500);
          if (u.includes('d3tphhabckqhz3.cloudfront.net/live/') && !probe.ok) return false;
          if (probe.status === 404 || probe.status === 410) return false;
          if (probe.ok) {
            const snip = (await probe.text()).slice(0, 200);
            if (!snip.includes('#EXT')) return false;
          }
          return true;
        } catch {
          return false;
        }
      }

      // Priority 3: Direct .m3u8 HLS URL (verified alive so dead CloudFront /live/ 404s never stall at 0:00)
      if (hlsUrl && isSafeExternalUrl(hlsUrl) && hlsUrl.includes('.m3u8')) {
        if (await isAliveHlsManifestWorker(hlsUrl)) {
          const ticket = await signStatelessToken('cfstk', { kind: 'hls', hlsUrl, isLive, exp: Date.now() + 2 * 3600 * 1000 });
          return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
        }
        hlsUrl = '';
      }

      // Priority 4: StudyX video resolution endpoint (/api/tb/video/<assetId>)
      if (assetId && !assetId.startsWith('vid_')) {
        try {
          const sxRes = await fetchWithTimeout(\`\${STUDYX_BASE}/api/tb/video/\${encodeURIComponent(assetId)}\`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36', Accept: 'application/json' },
          }, 7000);
          if (sxRes.ok) {
            const sxJson = await sxRes.json().catch(() => null);
            const sxHls = String(sxJson?.hlsUrl || '').trim();
            if (sxHls && isSafeExternalUrl(sxHls)) {
              const ticket = await signStatelessToken('cfstk', { kind: 'hls', hlsUrl: sxHls, isLive, exp: Date.now() + 2 * 3600 * 1000 });
              return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
            }
            const sxEmbed = String(sxJson?.embedUrl || '').trim();
            if (sxEmbed && isSafeExternalUrl(sxEmbed)) {
              const embUrl = sxEmbed.replace('autoplay=0', 'autoplay=1');
              const embRes = await fetchWithTimeout(embUrl, {
                headers: { Origin: 'https://targetboard.co.in', Referer: 'https://targetboard.co.in/' },
              }, 6000);
              if (embRes.ok) {
                const htmlCheck = await embRes.text();
                if (!htmlCheck.includes('<title>Not Found</title>') && !htmlCheck.includes('<h1>Not Found</h1>')) {
                  const ticket = await signStatelessToken('cfstk', { kind: 'embed', embedUrl: embUrl, isLive, exp: Date.now() + 2 * 3600 * 1000 });
                  return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
                }
              }
            }
          }
        } catch {}
      }

      // Priority 5: Direct external HTTPS HLS or Embed URL
      if (hlsUrl && isSafeExternalUrl(hlsUrl)) {
        const looksEmbed = hlsUrl.includes('/embed') || hlsUrl.includes('tpstreams.com/embed');
        if (looksEmbed || !hlsUrl.includes('.m3u8') || (await isAliveHlsManifestWorker(hlsUrl))) {
          const ticket = await signStatelessToken('cfstk', looksEmbed
            ? { kind: 'iframe_embed', embedUrl: hlsUrl, isLive, exp: Date.now() + 2 * 3600 * 1000 }
            : { kind: 'hls', hlsUrl, isLive, exp: Date.now() + 2 * 3600 * 1000 }
          );
          return sendAuthResponse(request, 200, { success: true, watchUrl: \`/api/v1/stream/watch/\${ticket}\` }, wasEncrypted);
        }
      }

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
          request,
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

      return sendAuthResponse(
        request,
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
    }
    // end of create-stream-ticket

    // 8. Watch Player Endpoint
    const watchMatch = reqPath.match(/^\\/api\\/v1\\/stream\\/watch\\/([^/]+)$/);
    if (watchMatch && method === 'GET') {
      const ticket = watchMatch[1];
      const meta = await verifyStatelessToken('cfstk', ticket);
      if (meta) {
        if (meta.kind === 'youtube' && meta.youtubeUrl) {
          return new Response(renderLocalYoutubePlayerHtml(meta.youtubeUrl, !!meta.isLive), {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
        if (meta.kind === 'iframe_embed' && meta.embedUrl) {
          return new Response(renderLocalEmbedPlayerHtml(meta.embedUrl), {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
        if (meta.kind === 'hls' && meta.hlsUrl) {
          return new Response(renderLocalHlsPlayerHtml(meta.hlsUrl, !!meta.isLive), {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
        if (meta.kind === 'embed' && meta.embedUrl) {
          const embRes = await fetchWithTimeout(meta.embedUrl, {
            headers: { Origin: 'https://targetboard.co.in', Referer: 'https://targetboard.co.in/' },
          }, 10000);
          if (embRes.ok) {
            const html = injectNtPlayerAddon(rebrandText(await embRes.text()), !!meta.isLive);
            return new Response(html, {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            });
          }
        }
        if (meta.kind === 'tpstreams' && meta.assetId && meta.accessToken) {
          const embedUrl = \`\${TPSTREAMS_BASE}/embed/\${TPSTREAMS_ORG}/\${encodeURIComponent(meta.assetId)}/?access_token=\${encodeURIComponent(meta.accessToken)}&autoplay=1\`;
          try {
            const tpRes = await fetchWithTimeout(embedUrl, {
              headers: { Origin: 'https://targetboard.co.in', Referer: 'https://targetboard.co.in/' },
            }, 10000);
            if (tpRes.ok) {
              const rawHtml = (await tpRes.text())
                .replace(/https:\\/\\/app\\.tpstreams\\.com\\/api\\/v1\\/kuepke\\//gi, '/api/v1/kuepke/');
              const html = injectNtPlayerAddon(rawHtml, !!meta.isLive);
              return new Response(html, {
                status: 200,
                headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
              });
            }
          } catch {}
          return new Response('<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#000;color:#fff;font-family:sans-serif;">Unable to start TPStreams player. Please retry.</div>', {
            status: 502,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
      }
      return new Response('<div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#000;color:#fff;font-family:sans-serif;">Session ticket expired. Please close and click Retry.</div>', {
        status: 410,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    // 9. Branded GB STUDY Banner fallback for batches without posters
    if (reqPath === '/api/v1/gb-poster' && method === 'GET') {
      return fetchStaticAsset(env, request.url, '/gb-study-banner.png');
    }

    // 10. StudyX / Target Board / DigitalOcean Image Proxy
    if (reqPath === '/api/v1/tb-image' && method === 'GET') {
      const rawParam = String(url.searchParams.get('url') || '').trim();
      const isBatchFallback = url.searchParams.get('fallback') === 'batch';
      const targetUrl = rawParam.startsWith('/') ? \`\${STUDYX_BASE}\${rawParam}\` : rawParam;
      if (targetUrl && isSafeExternalUrl(targetUrl)) {
        try {
          const imgHdrs = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
            Referer: 'https://targetboard.co.in/',
          };
          try {
            if (new URL(targetUrl).hostname === 'seashell-app-3z5jp.ondigitalocean.app') {
              const sTok = await getSessionTokenFromCookie(request);
              if (sTok) imgHdrs['Authorization'] = \`Bearer \${sTok}\`;
            }
          } catch {}
          const imgRes = await fetchWithTimeout(targetUrl, { headers: imgHdrs }, 9000);
          const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
          if (imgRes.ok && ct.startsWith('image/')) {
            return new Response(imgRes.body, {
              status: 200,
              headers: { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400' },
            });
          }
        } catch {}
      }
      return fetchStaticAsset(env, request.url, isBatchFallback ? '/gb-study-banner.png' : '/default-thumbnail.png');
    }

    // 11. PDF Proxy (supports DigitalOcean Spaces, Target Board & StudyX paths)
    if (reqPath === '/api/v1/pdf-proxy' && method === 'GET') {
      const rawParam = (url.searchParams.get('url') || '').trim();
      const targetUrl = rawParam.startsWith('/') ? \`\${STUDYX_BASE}\${rawParam}\` : rawParam;
      if (!targetUrl || !isSafeExternalUrl(targetUrl)) {
        return jsonResponse({ success: false, error: 'Invalid PDF URL' }, 400);
      }
      try {
        const pdfHdrs = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/pdf,*/*',
          Referer: 'https://targetboard.co.in/',
        };
        try {
          if (new URL(targetUrl).hostname === 'seashell-app-3z5jp.ondigitalocean.app') {
            const sTok = await getSessionTokenFromCookie(request);
            if (sTok) pdfHdrs['Authorization'] = \`Bearer \${sTok}\`;
          }
        } catch {}
        const pdfRes = await fetchWithTimeout(targetUrl, { headers: pdfHdrs }, 20000);
        return new Response(pdfRes.body, {
          status: pdfRes.status,
          headers: {
            'Content-Type': pdfRes.headers.get('content-type') || 'application/pdf',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      } catch {
        return jsonResponse({ success: false, error: 'Failed to load PDF' }, 502);
      }
    }

    // 10. TPStreams DRM/API calls (/api/v1/kuepke/*)
    if (reqPath.startsWith('/api/v1/kuepke/')) {
      const tpHeaders = {
        Origin: TPSTREAMS_BASE,
        Referer: \`\${TPSTREAMS_BASE}/\`,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
      };
      for (const k of ['content-type', 'accept', 'authorization', 'x-csrftoken', 'x-requested-with']) {
        const v = request.headers.get(k);
        if (v) tpHeaders[k] = v;
      }
      const init = { method, headers: tpHeaders };
      if (method !== 'GET' && method !== 'HEAD') init.body = await request.arrayBuffer();
      const tpRes = await fetchWithTimeout(\`\${TPSTREAMS_BASE}\${reqPath}\${url.search}\`, init, 10000);
      const resHdrs = new Headers();
      for (const h of ['content-type', 'cache-control', 'content-length']) {
        const val = tpRes.headers.get(h);
        if (val) resHdrs.set(h, val);
      }
      resHdrs.set('Access-Control-Allow-Origin', '*');
      return new Response(tpRes.body, { status: tpRes.status, headers: resHdrs });
    }

    // 11. Images with local fallback
    if (reqPath.startsWith('/api/v1/secure/img/') || reqPath.startsWith('/batch_thumbs/')) {
      if (reqPath.startsWith('/batch_thumbs/')) {
        const localAsset = await env.ASSETS.fetch(request);
        if (localAsset.ok) return localAsset;
        return fetchStaticAsset(env, request.url, '/gb-study-banner.png');
      }
      return fetchStaticAsset(env, request.url, '/default-thumbnail.png');
    }

    // 12. Remaining unmatched /api/* and /vg/* routes (no legacy external fallback website)
    if (reqPath.startsWith('/api/') || reqPath.startsWith('/vg/')) {
      return jsonResponse({ success: false, error: 'Endpoint not found.' }, 404);
    }

    // 13. Static Frontend Assets + SPA index.html fallback
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status === 404 && !reqPath.includes('.')) {
      return fetchStaticAsset(env, request.url, '/index.html');
    }
    return assetRes;
  },
};
`;
}

function main() {
  console.log('1. Building clean production frontend via vite build...');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

  console.log('2. Preparing lean .cf_dist directory...');
  ensureCleanDir(CF_DIST);
  fs.mkdirSync(STATIC_DATA_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUTPUT_ZIP), { recursive: true });

  copyRecursive(path.join(ROOT, 'dist'), CF_DIST);

  // Copy compact batches.json + live_candidates.json only (~26 KB total)
  // Full syllabus trees & stream tickets fetch live directly from TB_DIRECT_API & TPStreams
  // keeping Cloudflare Pages Direct Upload payload compact so uploads never hit asset batch limits.
  const batchesSrc = path.join(ROOT, 'catalog_cache', 'batches.json');
  if (fs.existsSync(batchesSrc)) {
    fs.copyFileSync(batchesSrc, path.join(STATIC_DATA_DIR, 'batches.json'));
  }
  const idxStats = buildLiveCandidatesIndex();

  // Write _worker.js & _headers
  const workerPath = path.join(CF_DIST, '_worker.js');
  fs.writeFileSync(workerPath, getWorkerSource(), 'utf8');
  execSync(`node --check "${workerPath}"`, { stdio: 'inherit' });

  fs.writeFileSync(
    path.join(CF_DIST, '_headers'),
    `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer-when-downgrade\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
    'utf8'
  );

  // Create clean standard ZIP (root contains index.html, _worker.js, assets/, etc.)
  console.log('3. Compressing lean .cf_dist into data/gbstudytb-cloudflare.zip...');
  if (fs.existsSync(OUTPUT_ZIP)) fs.rmSync(OUTPUT_ZIP, { force: true });

  execSync(
    `python3 -c '
import os, time, zipfile
root_dir = "${CF_DIST}"
out_zip = "${OUTPUT_ZIP}"
file_count = 0
total_raw = 0
max_size = 0
max_name = ""
now = time.localtime()[:6]
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for cur, dirs, files in os.walk(root_dir):
        dirs[:] = sorted([d for d in dirs if not d.startswith(".")])
        for f in sorted(files):
            if f.startswith("."):
                continue
            full = os.path.join(cur, f)
            rel = os.path.relpath(full, root_dir).replace(os.sep, "/")
            sz = os.path.getsize(full)
            total_raw += sz
            if sz > max_size:
                max_size = sz
                max_name = rel
            zi = zipfile.ZipInfo(rel, date_time=now)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = 0o100644 << 16
            with open(full, "rb") as fp:
                zf.writestr(zi, fp.read())
            file_count += 1
print(f"ZIP created: {out_zip} | files={file_count} | raw_bytes={total_raw} | zip_bytes={os.path.getsize(out_zip)} | largest_file={max_name} ({max_size} bytes)")
'`,
    { stdio: 'inherit' }
  );

  fs.rmSync(CF_DIST, { recursive: true, force: true });
  console.log('Indexes built:', idxStats);
}

main();
