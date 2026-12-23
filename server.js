const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { RAW_COLUMNS_16_11 } = require('./seedData');
const {
  parseAndValidateRow,
  parseFreeTextMessage,
  isRestrictionRuleExpired,
  evaluateNumberRestriction,
  aggregateSlips,
  checkDrawWinners,
  getUpcomingGloDraws
} = require('./lotteryEngine');
const {
  analyzeSlipImage,
  detectPaperMeshWithGemini,
  extractRestrictedNumbersWithGemini,
  applyLearnedCorrectionsToRow
} = require('./geminiOcr');

function normalizeColumnSubtotals(raw) {
  if (!Array.isArray(raw)) return [];
  const byCol = new Map();
  for (const entry of raw) {
    const col = Math.max(1, Number(entry?.col) || 1);
    const writtenTotal = Number(entry?.writtenTotal);
    if (Number.isFinite(writtenTotal) && writtenTotal > 0) {
      byCol.set(col, Math.round(writtenTotal));
    }
  }
  return Array.from(byCol.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([col, writtenTotal]) => ({ col, writtenTotal }));
}

function computeColumnSubtotalChecks(slip) {
  const calcByCol = new Map();
  for (const it of slip?.items || []) {
    if (it.excluded) continue;
    const col = Math.max(1, Number(it.col) || 1);
    calcByCol.set(col, (calcByCol.get(col) || 0) + (Number(it.rowTotalMoney) || 0));
  }
  const checks = [];
  for (const entry of normalizeColumnSubtotals(slip?.columnSubtotals || [])) {
    const calculatedTotal = calcByCol.get(entry.col) || 0;
    const diff = calculatedTotal - entry.writtenTotal;
    checks.push({
      col: entry.col,
      writtenTotal: entry.writtenTotal,
      calculatedTotal,
      diff,
      isMatch: diff === 0
    });
  }
  return {
    checks,
    mismatches: checks.filter(c => !c.isMatch)
  };
}

const PORT = process.env.PORT || 3088;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const RULES_QUIZ_FILE = path.join(DATA_DIR, 'rules-quiz-answers.json');
const RULES_QUIZ_2_FILE = path.join(DATA_DIR, 'rules-quiz-2-answers.json');
const SESSION_SECRET_FILE = path.join(DATA_DIR, '.session_secret');
const ANTIGRAVITY_KEY_FILE = path.join(DATA_DIR, '.antigravity_key');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');

const rulesQuizSubmitAttempts = new Map();
const QUIZ_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const QUIZ_MAX_PER_HOUR = 20;

const aiCostActionTimestamps = new Map();
function isAiCostActionRateLimited(key, windowMs, maxHits) {
  const now = Date.now();
  const prev = aiCostActionTimestamps.get(key) || [];
  const active = prev.filter(ts => now - ts < windowMs);
  if (active.length >= maxHits) {
    aiCostActionTimestamps.set(key, active);
    return true;
  }
  active.push(now);
  aiCostActionTimestamps.set(key, active);
  if (aiCostActionTimestamps.size > 200) {
    for (const [k, list] of aiCostActionTimestamps.entries()) {
      if (!list.some(ts => now - ts < 60000)) aiCostActionTimestamps.delete(k);
    }
  }
  return false;
}

function safeDecodeUriParam(raw) {
  try {
    return decodeURIComponent(String(raw || ''));
  } catch {
    const err = new Error('Invalid URL encoding');
    err.statusCode = 400;
    throw err;
  }
}

function isQuizRateLimited(ip) {
  const now = Date.now();
  const entry = rulesQuizSubmitAttempts.get(ip);
  if (!entry || now >= entry.resetAt) return false;
  return entry.count >= QUIZ_MAX_PER_HOUR;
}

function recordQuizSubmit(ip) {
  const now = Date.now();
  for (const [k, v] of rulesQuizSubmitAttempts.entries()) {
    if (now >= v.resetAt) rulesQuizSubmitAttempts.delete(k);
  }
  const existing = rulesQuizSubmitAttempts.get(ip);
  if (!existing || now >= existing.resetAt) {
    rulesQuizSubmitAttempts.set(ip, { count: 1, resetAt: now + QUIZ_LIMIT_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

function loadJsonList(filePath) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveJsonList(filePath, list) {
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(list.slice(0, 50), null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function sanitizeQuizValue(v, depth = 0) {
  if (depth > 3) return null;
  if (typeof v === 'string') return v.trim().slice(0, 500);
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.slice(0, 20).map(item => sanitizeQuizValue(item, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v).slice(0, 40)) {
      out[String(k).slice(0, 80)] = sanitizeQuizValue(val, depth + 1);
    }
    return out;
  }
  return null;
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function safeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb) return false;
  const ha = crypto.createHash('sha256').update(sa, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(sb, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readOrCreateSecretFile(filePath, envVarName) {
  if (process.env[envVarName] && process.env[envVarName].length >= 16) {
    return process.env[envVarName];
  }
  try {
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(filePath, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = readOrCreateSecretFile(SESSION_SECRET_FILE, 'SESSION_SECRET');
const ANTIGRAVITY_KEY = readOrCreateSecretFile(ANTIGRAVITY_KEY_FILE, 'ANTIGRAVITY_KEY');

function validateImageMagicBytes(buf, declaredMime = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  const isGif = buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a';
  const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if (isJpeg) return 'jpg';
  if (isPng) return 'png';
  if (isWebp) return 'webp';
  if (isGif) return 'gif';
  void declaredMime;
  return null;
}

function hashPassword(plain) {
  const pw = String(plain || '');
  if (pw.startsWith('scrypt:')) return pw;
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pw, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(plain, stored) {
  if (!stored) return false;
  const pw = String(plain || '');
  if (String(stored).startsWith('scrypt:')) {
    const parts = String(stored).split(':');
    if (parts.length !== 3) return false;
    const [, salt, hexHash] = parts;
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(pw, salt, 32);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }
  const a = Buffer.from(pw, 'utf8');
  const b = Buffer.from(String(stored), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const ALL_MENU_TABS = [
  'tab-dashboard',
  'tab-line',
  'tab-reports',
  'tab-inspector',
  'tab-layoff',
  'tab-winners',
  'tab-payments',
  'tab-restricted',
  'tab-template'
];
const STAFF_ASSIGNABLE_TABS = ALL_MENU_TABS.filter(t => t !== 'tab-template');
const DEFAULT_STAFF_TABS = ['tab-line', 'tab-inspector'];

function normalizeUserAllowedTabs(role, rawTabs) {
  if (role === 'admin') return [...ALL_MENU_TABS];
  if (Array.isArray(rawTabs)) {
    const clean = [...new Set(rawTabs.map(t => String(t || '').trim()))].filter(t =>
      STAFF_ASSIGNABLE_TABS.includes(t)
    );
    return clean.length > 0 ? clean : ['tab-inspector'];
  }
  return [...DEFAULT_STAFF_TABS];
}

function resolvePublicUser(u) {
  if (!u) return null;
  const role = u.role === 'admin' ? 'admin' : 'staff';
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role,
    allowedTabs: normalizeUserAllowedTabs(role, u.allowedTabs),
    avatarUrl: u.avatarUrl || '',
    phone: u.phone || '',
    note: u.note || ''
  };
}

function sanitizeUsers(users = []) {
  return (users || []).map(resolvePublicUser);
}

function saveAvatarDataUrl(userId, dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) {
    throw new Error('ไฟล์รูปโปรไฟล์ไม่ถูกต้อง (รองรับ JPG, PNG, WebP, GIF)');
  }
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > 2 * 1024 * 1024) {
    throw new Error('รูปโปรไฟล์ต้องมีขนาดไม่เกิน 2 MB');
  }
  const verifiedExt = validateImageMagicBytes(buf, m[1]);
  if (!verifiedExt) {
    throw new Error('เนื้อหาไฟล์รูปโปรไฟล์ไม่ถูกต้อง (ไม่ใช่ไฟล์รูปภาพจริง)');
  }
  const safeId = String(userId || 'usr').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'usr';
  const fileName = `avatar-${safeId}-${Date.now()}.${verifiedExt}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buf);
  return `/uploads/${fileName}`;
}

function deleteAvatarFileIfLocal(avatarUrl) {
  if (typeof avatarUrl !== 'string' || !avatarUrl.startsWith('/uploads/avatar-')) return;
  try {
    const resolved = path.resolve(PUBLIC_DIR, avatarUrl.replace(/^\/+/, ''));
    if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {}
}

function getFreshSessionUser(req, db = null) {
  const parsed = getSessionUser(req);
  if (!parsed) return null;
  try {
    const data = db || loadDb();
    const found = (data.users || []).find(
      u => u.id === parsed.id || u.username.toLowerCase() === String(parsed.username || '').toLowerCase()
    );
    if (!found) return null;
    const curTv = Number(found.tokenVersion) || 1;
    if ((parsed.tv !== undefined && Number(parsed.tv) !== curTv) || (parsed.tv === undefined && curTv > 1)) {
      return null;
    }
    return { ...resolvePublicUser(found), tv: curTv, exp: parsed.exp };
  } catch {
    return null;
  }
}

function sanitizeSettings(s = {}) {
  const geminiKey = String(s.geminiApiKey || '').trim();
  const envGeminiKey = String(process.env.GEMINI_API_KEY || '').trim();
  const effectiveGeminiKey = geminiKey || envGeminiKey;
  const deepseekKey = String(s.deepseekApiKey || '').trim();
  const envDeepseekKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
  const effectiveDeepseekKey = deepseekKey || envDeepseekKey;
  const lineToken = String(s.lineChannelAccessToken || '').trim();
  const lineSecret = String(s.lineChannelSecret || '').trim();

  return {
    ocrPriorityMode: s.ocrPriorityMode || 'api_primary',
    ocrPipelineMode: ['flash_only', 'fast_two_stage', 'pro_only'].includes(s.ocrPipelineMode)
      ? s.ocrPipelineMode
      : 'fast_two_stage',
    aiProviderMode: ['gemini_primary', 'deepseek_to_gemini', 'deepseek_primary', 'balanced'].includes(s.aiProviderMode)
      ? s.aiProviderMode
      : 'gemini_primary',
    deepseekBaseUrl: String(s.deepseekBaseUrl || 'https://api.deepseek.com/v1').trim() || 'https://api.deepseek.com/v1',
    deepseekModel: String(s.deepseekModel || 'deepseek-flash').trim() || 'deepseek-flash',
    geminiModel:
      s.geminiModel === 'gemini-2.5-pro'
        ? 'gemini-3.1-pro-preview'
        : s.geminiModel === 'gemini-2.5-flash'
          ? 'gemini-3-flash-preview'
          : (s.geminiModel || 'gemini-3.1-pro-preview'),
    permutationMode: s.permutationMode || 'keep_raw',
    useColumnSlicing: Boolean(s.useColumnSlicing),
    checkMultiplesOf11: s.checkMultiplesOf11 !== false,
    drawCutoffTime: s.drawCutoffTime || '14:30',
    nextDrawOpenTime: s.nextDrawOpenTime || '17:00',
    afterCutoffAction: s.afterCutoffAction || 'reject_until_open',
    autoOpenNextDraw: s.autoOpenNextDraw !== false,
    autoOpenDrawDaysAfter: Number.isFinite(Number(s.autoOpenDrawDaysAfter))
      ? Math.max(0, Math.min(7, Math.round(Number(s.autoOpenDrawDaysAfter))))
      : 2,
    expectedBankReceiverName: String(s.expectedBankReceiverName || '').trim(),
    payoutRates: s.payoutRates || { threeStraight: 550, threeToad: 110, threeFourTimes: 125, twoTop: 65, twoBottom: 65 },
    riskLimits: s.riskLimits || { threeStraight: 100, threeToad: 100, threePerm: 132, twoTop: 30, twoBottom: 100 },
    hasGeminiApiKey: Boolean(effectiveGeminiKey),
    geminiApiKeyMasked: effectiveGeminiKey
      ? `${effectiveGeminiKey.slice(0, 6)}••••••${effectiveGeminiKey.slice(-4)}`
      : '',
    hasDeepseekApiKey: Boolean(effectiveDeepseekKey),
    deepseekApiKeyMasked: effectiveDeepseekKey
      ? `${effectiveDeepseekKey.slice(0, 6)}••••••${effectiveDeepseekKey.slice(-4)}`
      : '',
    geminiCreditBaselineThb: Number.isFinite(Number(s.geminiCreditBaselineThb)) ? Number(s.geminiCreditBaselineThb) : 0,
    geminiCreditRefThb: Number.isFinite(Number(s.geminiCreditRefThb)) && Number(s.geminiCreditRefThb) > 0 ? Number(s.geminiCreditRefThb) : 1000,
    hasLineToken: Boolean(lineToken),
    hasLineSecret: Boolean(lineSecret)
  };
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    map[k] = v;
  }
  return map;
}

function createSessionToken(user) {
  const payloadObj = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role === 'admin' ? 'admin' : 'staff',
    tv: Number(user.tokenVersion) || 1,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function getSessionUser(req) {
  try {
    const cookies = parseCookies(req);
    const token = cookies.lotto_session;
    if (!token || !token.includes('.')) return null;
    const [payloadB64, sig] = token.split('.');
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
    const a = Buffer.from(sig || '', 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

const MAX_LOGIN_ATTEMPTS = 5;
const MAX_ACCOUNT_LOGIN_ATTEMPTS = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map();
const accountLoginAttempts = new Map();

function isTrustedProxySocket(req) {
  const addr = String(req.socket?.remoteAddress || '');
  const ipv4 = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  if (addr === '::1' || ipv4 === '127.0.0.1') return true;
  if (/^10\.\d+\.\d+\.\d+$/.test(ipv4)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(ipv4)) return true;
  const m172 = ipv4.match(/^172\.(\d+)\.\d+\.\d+$/);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function getClientIp(req) {
  if (isTrustedProxySocket(req)) {
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim().slice(0, 64);
    }
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim().slice(0, 64);
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isMapRateLimited(map, key, maxAttempts) {
  if (!key) return false;
  const now = Date.now();
  const entry = map.get(key);
  if (!entry) return false;
  if (now >= entry.resetAt) {
    map.delete(key);
    return false;
  }
  return entry.count >= maxAttempts;
}

function recordMapAttempt(map, key) {
  if (!key) return;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (now >= v.resetAt) map.delete(k);
  }
  const existing = map.get(key);
  if (!existing || now >= existing.resetAt) {
    map.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

function isLoginRateLimited(ip, username = '') {
  if (isMapRateLimited(loginAttempts, ip, MAX_LOGIN_ATTEMPTS)) return true;
  const uname = String(username || '').trim().toLowerCase();
  return isMapRateLimited(accountLoginAttempts, uname, MAX_ACCOUNT_LOGIN_ATTEMPTS);
}

function recordFailedLogin(ip, username = '') {
  recordMapAttempt(loginAttempts, ip);
  const uname = String(username || '').trim().toLowerCase();
  if (uname) recordMapAttempt(accountLoginAttempts, uname);
}

function isDirectLoopback(req) {
  if (req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || req.headers['forwarded']) return false;
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAuthorizedAntigravityReq(req) {
  const sessionUser = getFreshSessionUser(req);
  if (sessionUser && sessionUser.role === 'admin') return true;
  if (req.headers['x-antigravity-key'] && safeEqualStr(req.headers['x-antigravity-key'], ANTIGRAVITY_KEY)) return true;
  if (sessionUser && sessionUser.role !== 'admin') return false;
  if (isDirectLoopback(req)) return true;
  return false;
}

const LINE_TARGET_ID_RE = /^[UCR][0-9a-fA-F]{32}$/;

function isValidLineTargetId(id) {
  return LINE_TARGET_ID_RE.test(String(id || '').trim());
}

function splitLineTextMessages(text, maxLen = 4500, maxBubbles = 5) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  if (raw.length <= maxLen) return [{ type: 'text', text: raw }];

  const lines = raw.split(/\r?\n/);
  const chunks = [];
  let buf = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sep = buf ? '\n' : '';
    if (buf.length + sep.length + line.length <= maxLen) {
      buf += sep + line;
      continue;
    }

    if (buf) chunks.push(buf);
    if (chunks.length >= maxBubbles - 1) {
      const restText = lines.slice(i).join('\n');
      const suffix = '\n... (ข้อความยาวเกินกำหนด กรุณาขอดูรายละเอียดเพิ่ม)';
      const trimmed =
        restText.length <= maxLen
          ? restText
          : restText.slice(0, Math.max(0, maxLen - suffix.length)) + suffix;
      if (trimmed) chunks.push(trimmed);
      return chunks.slice(0, maxBubbles).map(t => ({ type: 'text', text: t }));
    }

    buf = line.length <= maxLen ? line : line.slice(0, maxLen);
  }

  if (buf && chunks.length < maxBubbles) chunks.push(buf);
  return chunks.slice(0, maxBubbles).map(t => ({ type: 'text', text: t }));
}

function formatEchoCategoryTag(item) {
  const hint = String(item?.categoryHint || '').trim();
  if (hint === '2_bottom_top' || hint === '2_top_bottom' || hint === '2_bottom_top_split' || hint === '2_top_bottom_split') return 'ล.บ.';
  if (hint === '2_top') return '2บน';
  if (hint === '2_bottom') return '2ล่าง';
  if (hint === '3_head') return 'หัว1';
  if (hint === '3_tail') return 'ท้าย1';
  if (hint === '3_four_times') return '4ครั้ง';
  if (hint === '3_toad_head') return 'โต๊ดหัว';
  if (hint === '3_toad_tail') return 'โต๊ดท้าย';
  if (hint === '3_toad') return 'โต๊ด';
  return 'ห.ท.';
}

function buildSlipEchoReplyText({ roundNumber, drawTitle, items, totalMoney, cumTotal, submittedAt, restrictedNumbers }) {
  const activeItems = (items || []).filter(it => !it.isEmpty && !it.excluded && it.baseNumber);
  const restrictedHits = [];
  const itemLines = activeItems.map((it, idx) => {
    const tag = formatEchoCategoryTag(it);
    const numDisp = String(it.numText || it.baseNumber || '').trim();
    const cleanAmt = String(it.amtText || '').trim();
    const moneyNum = Number(it.rowTotalMoney) || 0;
    const pricePart = cleanAmt && cleanAmt !== String(moneyNum)
      ? `${cleanAmt} = ${moneyNum.toLocaleString()} ฿`
      : `= ${moneyNum.toLocaleString()} ฿`;

    const ev = evaluateNumberRestriction(it.baseNumber, submittedAt, restrictedNumbers || []);
    let restTag = '';
    if (ev.isWithinRestrictionWindow) {
      restTag = ` 🔒อั้น ${ev.payoutPercentForThisSlip}%`;
      restrictedHits.push(`${it.baseNumber} (${ev.payoutPercentForThisSlip}%)`);
    }
    return `${idx + 1}. ${numDisp} [${tag}] ${pricePart}${restTag}`;
  });

  const uniqueHits = Array.from(new Set(restrictedHits));
  const roundAmt = Number(totalMoney) || 0;
  const cumAmt = Number(cumTotal) || 0;

  return [
    `✅ บันทึกรอบที่ ${roundNumber} (${drawTitle || '-'})`,
    `📋 ทวนเลขและราคา (${activeItems.length} รายการ):`,
    ...itemLines,
    '-------------------',
    `💰 รวมรอบนี้: ${roundAmt.toLocaleString()} บาท`,
    uniqueHits.length > 0
      ? `🔒 เลขอั้นในรอบนี้: ${uniqueHits.join(', ')}`
      : `🟢 เรทจ่าย: จ่ายเต็ม 100%`,
    `📊 ยอดสะสมรวม ${roundNumber} รอบ = ${cumAmt.toLocaleString()} บาท`,
    '(ตรวจสอบเลขและยอด หากไม่ครบแจ้งทักกลับได้เลยครับ)'
  ].join('\n');
}

function resolveLineTargetIdForCustomer(db, customerName) {
  const name = String(customerName || '').trim();
  if (!name || !db) return '';
  const contact = db.lineContacts?.[name];
  if (contact && isValidLineTargetId(contact.targetId)) {
    return String(contact.targetId).trim();
  }
  const chats = db.lineChats || [];
  for (let i = chats.length - 1; i >= 0; i--) {
    const c = chats[i];
    if (String(c.customerName || '').trim() === name && isValidLineTargetId(c.lineTargetId)) {
      return String(c.lineTargetId).trim();
    }
  }
  const slips = db.slips || [];
  for (let i = slips.length - 1; i >= 0; i--) {
    const s = slips[i];
    if (String(s.customerName || '').trim() === name && isValidLineTargetId(s.customerLineId)) {
      return String(s.customerLineId).trim();
    }
  }
  return '';
}

const LINE_QUOTA_CACHE_TTL_MS = 60 * 1000;
let lineQuotaCache = { tokenPrefix: '', fetchedAt: 0, data: null };
let lineQuotaInFlight = null;

async function refreshLineQuotaInBackground(token, tokenPrefix) {
  if (lineQuotaInFlight) return lineQuotaInFlight;
  lineQuotaInFlight = (async () => {
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [quotaRes, consumptionRes] = await Promise.all([
        fetch('https://api.line.me/v2/bot/message/quota', {
          headers,
          signal: AbortSignal.timeout(4500)
        }),
        fetch('https://api.line.me/v2/bot/message/quota/consumption', {
          headers,
          signal: AbortSignal.timeout(4500)
        })
      ]);
      if (!quotaRes.ok || !consumptionRes.ok) {
        return lineQuotaCache.tokenPrefix === tokenPrefix && lineQuotaCache.data
          ? lineQuotaCache.data
          : { available: false, reason: 'fetch_error' };
      }
      const quotaJson = await quotaRes.json().catch(() => ({}));
      const consumptionJson = await consumptionRes.json().catch(() => ({}));
      const type = String(quotaJson?.type || 'limited');
      const limit = type === 'limited' ? Number(quotaJson?.value || 0) : null;
      const used = Number(consumptionJson?.totalUsage || 0);
      const remaining = limit !== null ? Math.max(0, limit - used) : null;
      const remainingRatio =
        limit !== null && limit > 0
          ? Math.max(0, Math.min(1, remaining / limit))
          : type === 'none'
            ? 1
            : 0;
      const now = Date.now();
      const result = {
        available: true,
        type,
        limit,
        used,
        remaining,
        remainingRatio,
        fetchedAt: now
      };
      lineQuotaCache = { tokenPrefix, fetchedAt: now, data: result };
      return result;
    } catch {
      return lineQuotaCache.tokenPrefix === tokenPrefix && lineQuotaCache.data
        ? lineQuotaCache.data
        : { available: false, reason: 'fetch_error' };
    } finally {
      lineQuotaInFlight = null;
    }
  })();
  return lineQuotaInFlight;
}

async function getLineQuotaStatus(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) {
    return { available: false, reason: 'no_token' };
  }
  const tokenPrefix = token.slice(0, 16);
  const now = Date.now();
  const hasCached = lineQuotaCache.tokenPrefix === tokenPrefix && Boolean(lineQuotaCache.data);
  const isFresh = hasCached && now - lineQuotaCache.fetchedAt < LINE_QUOTA_CACHE_TTL_MS;

  if (isFresh) {
    return lineQuotaCache.data;
  }
  if (hasCached) {
    refreshLineQuotaInBackground(token, tokenPrefix);
    return lineQuotaCache.data;
  }
  // Cold cache: wait up to 1.2s on very first fetch so /api/state stays fast
  const p = refreshLineQuotaInBackground(token, tokenPrefix);
  const race = await Promise.race([
    p,
    new Promise(resolve => setTimeout(() => resolve({ available: false, reason: 'pending' }), 1200))
  ]);
  return race;
}

function detectNonLotteryOcrResult({
  isLotterySlip,
  isNotLotterySlip,
  imageCategory,
  nonLotteryReason,
  items
} = {}) {
  if (isLotterySlip === false || isNotLotterySlip === true) {
    return {
      isNotLottery: true,
      reason: String(nonLotteryReason || imageCategory || 'ภาพนี้ไม่ใช่โพยหวย').trim()
    };
  }
  const cat = String(imageCategory || '').trim();
  if (cat && cat !== 'lottery_slip') {
    return {
      isNotLottery: true,
      reason: String(nonLotteryReason || cat).trim()
    };
  }
  const list = Array.isArray(items) ? items : [];
  if (list.length > 0 && list.every(i => (Number(i.rowTotalMoney) || 0) === 0)) {
    const markerRe = /ไม่ใช่โพยหวย|สลิปโอนเงิน|ไม่พบตัวเลขโพยหวย|กล่องขนม|รูปอาหาร|ไม่เกี่ยวกับหวย/;
    const matched = list.find(
      i => markerRe.test(String(i.colHeader || '')) || markerRe.test(String(i.note || ''))
    );
    if (matched) {
      return {
        isNotLottery: true,
        reason: String(
          nonLotteryReason || matched.colHeader || matched.note || 'ภาพนี้ไม่ใช่โพยหวย'
        ).trim()
      };
    }
  }
  return { isNotLottery: false, reason: '' };
}

function parseTransferSlipData(ocrResult = {}, fallbackReason = '') {
  const raw = ocrResult.transferSlip && typeof ocrResult.transferSlip === 'object' ? ocrResult.transferSlip : {};
  let amount = Number(raw.amount);
  const reasonText = String(fallbackReason || ocrResult.nonLotteryReason || '').trim();

  if (!Number.isFinite(amount) || amount <= 0) {
    const mAmt = reasonText.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:บาท|฿)/i) || reasonText.match(/([\d,]{3,}(?:\.\d{1,2})?)/);
    if (mAmt) {
      const parsed = Number(mAmt[1].replace(/,/g, ''));
      if (Number.isFinite(parsed) && parsed > 0) amount = parsed;
    }
  }
  amount = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;

  let bankName = String(raw.bankName || '').trim();
  if (!bankName && reasonText) {
    const mBank = reasonText.match(/\b(SCB|KBank|KTB|BBL|BAY|TTB|GSB|BAAC|UOB|CIMB|KKP|PromptPay|ไทยพาณิชย์|กสิกร|กรุงไทย|กรุงเทพ|กรุงศรี|ออมสิน)\b/i);
    if (mBank) bankName = mBank[1];
  }

  return {
    amount,
    bankName,
    transferDate: String(raw.transferDate || '').trim(),
    transferTime: String(raw.transferTime || '').trim(),
    refNo: String(raw.refNo || '').trim(),
    senderName: String(raw.senderName || '').trim(),
    receiverName: String(raw.receiverName || '').trim(),
    note: String(raw.note || '').trim()
  };
}

function isBankTransferOcrResult(ocrResult = {}, reason = '') {
  const cat = String(ocrResult.imageCategory || '').trim().toLowerCase();
  if (cat === 'bank_transfer_slip' || cat === 'transfer_slip' || cat === 'payment_slip') return true;
  if (ocrResult.transferSlip && Number(ocrResult.transferSlip.amount) > 0) return true;
  return /สลิปโอนเงิน|โอนเงินสำเร็จ|bank.?transfer/i.test(String(reason || ocrResult.nonLotteryReason || ''));
}

function findBestDrawIdForPayment(db, customerName, fallbackDrawId = '') {
  const cname = String(customerName || '').trim();
  const drawsDesc = (db.draws || [])
    .slice()
    .sort((a, b) => String(b.drawDate || '').localeCompare(String(a.drawDate || '')));

  if (!cname || drawsDesc.length === 0) {
    return fallbackDrawId || db.currentDrawId || db.draws?.[0]?.id || '';
  }

  let newestWithSlips = '';
  for (const d of drawsDesc) {
    const custSlips = (db.slips || []).filter(s => s.drawId === d.id && s.customerName === cname);
    if (custSlips.length === 0) continue;
    if (!newestWithSlips) newestWithSlips = d.id;

    const approved = custSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
    const calcSlips = approved.length > 0 ? approved : custSlips;
    const totalBet = calcSlips.reduce((sum, s) => sum + (Number(s.totalMoney) || 0), 0);

    let totalWin = 0;
    if (d.winningResult?.firstPrize) {
      const wc = checkDrawWinners(approved.length > 0 ? approved : custSlips, d, db.settings, []);
      const rw = (wc.winnersByRunner || []).find(r => r.customerName === cname);
      totalWin = rw ? Number(rw.totalPrize) || 0 : 0;
    }

    const confirmedPaid = (db.payments || [])
      .filter(p => p.drawId === d.id && p.customerName === cname && p.status === 'confirmed')
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

    const remainingDue = Math.round((totalBet - totalWin - confirmedPaid) * 100) / 100;
    if (remainingDue > 0) {
      return d.id;
    }
  }

  return newestWithSlips || fallbackDrawId || db.currentDrawId || db.draws?.[0]?.id || '';
}

function recordIncomingTransferSlip(db, {
  customerName,
  fallbackDrawId = '',
  explicitDrawId = '',
  imageUrl = '',
  transferSlip = {},
  reason = '',
  source = 'line_slip',
  createdAt = ''
}) {
  db.payments = Array.isArray(db.payments) ? db.payments : [];
  const targetDrawId = explicitDrawId || findBestDrawIdForPayment(db, customerName, fallbackDrawId);
  const ts = transferSlip || {};
  const cleanRef = String(ts.refNo || '').trim().toLowerCase();

  let dupOf = null;
  if (cleanRef.length >= 6) {
    dupOf = db.payments.find(
      p => p.status !== 'rejected' && String(p.refNo || '').trim().toLowerCase() === cleanRef
    ) || null;
  }

  const expectedReceiver = String(db.settings?.expectedBankReceiverName || '').trim().replace(/\s+/g, '');
  const actualReceiver = String(ts.receiverName || '').trim().replace(/\s+/g, '');
  const receiverMismatch = Boolean(
    expectedReceiver &&
    actualReceiver &&
    !actualReceiver.toLowerCase().includes(expectedReceiver.toLowerCase()) &&
    !expectedReceiver.toLowerCase().includes(actualReceiver.toLowerCase())
  );

  const payment = {
    id: `PAY-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    drawId: targetDrawId,
    customerName: String(customerName || ts.senderName || 'ไม่ระบุชื่อ').trim(),
    amount: Math.round((Number(ts.amount) || 0) * 100) / 100,
    bankName: String(ts.bankName || '').trim(),
    transferDate: String(ts.transferDate || '').trim(),
    transferTime: String(ts.transferTime || '').trim(),
    refNo: String(ts.refNo || '').trim(),
    senderName: String(ts.senderName || '').trim(),
    receiverName: String(ts.receiverName || '').trim(),
    note: String(ts.note || reason || '').trim(),
    imageUrl: imageUrl || '',
    source: source || 'line_slip',
    status: 'pending',
    isDuplicateRef: Boolean(dupOf),
    duplicateOfId: dupOf ? dupOf.id : null,
    receiverMismatch,
    createdAt: createdAt || new Date().toISOString(),
    confirmedBy: null,
    confirmedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    rejectReason: ''
  };

  db.payments.unshift(payment);
  return payment;
}

function requireAdmin(req, res) {
  const u = getFreshSessionUser(req);
  if (!u || u.role !== 'admin') {
    sendJson(res, 403, {
      ok: false,
      error: 'เฉพาะบัญชีเจ้าของระบบ (Admin) เท่านั้นที่ทำรายการนี้ได้'
    });
    return false;
  }
  return true;
}

function hasTabPermission(user, tabId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return normalizeUserAllowedTabs('staff', user.allowedTabs).includes(tabId);
}

function requireTabPermission(req, res, tabId) {
  const u = getFreshSessionUser(req);
  if (!u) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return false;
  }
  if (hasTabPermission(u, tabId)) return true;
  sendJson(res, 403, {
    ok: false,
    error: 'บัญชีของคุณไม่ได้รับสิทธิ์เข้าถึงเมนูหรือทำรายการในส่วนนี้'
  });
  return false;
}

function requireAnyTabPermission(req, res, tabIds = []) {
  const u = getFreshSessionUser(req);
  if (!u) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return false;
  }
  if (u.role === 'admin' || tabIds.some(tid => hasTabPermission(u, tid))) return true;
  sendJson(res, 403, {
    ok: false,
    error: 'บัญชีของคุณไม่ได้รับสิทธิ์เข้าถึงเมนูหรือทำรายการในส่วนนี้'
  });
  return false;
}

function sanitizeErrorText(msg) {
  return String(msg || '')
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 180);
}

function sanitizeNumericMap(raw, allowedKeys, { min = 0, max = 1000000 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const key of allowedKeys) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const val = Number(raw[key]);
    if (Number.isFinite(val)) {
      out[key] = Math.max(min, Math.min(max, Math.round(val * 100) / 100));
    }
  }
  return out;
}

function collectReferencedUploadBasenames(db) {
  const refs = new Set();
  const addUrl = rawUrl => {
    const s = String(rawUrl || '').trim();
    if (s.startsWith('/uploads/')) {
      const base = path.basename(s.split('?')[0]);
      if (base) refs.add(base);
    }
  };
  for (const sl of db?.slips || []) addUrl(sl?.imageUrl);
  for (const pay of db?.payments || []) addUrl(pay?.imageUrl);
  for (const msg of db?.lineChats || []) addUrl(msg?.imageUrl);
  for (const dr of db?.draws || []) {
    for (const att of dr?.restrictedAttachments || []) addUrl(att?.imageUrl);
  }
  for (const u of db?.users || []) addUrl(u?.avatarUrl);
  return refs;
}

function countActiveRateLimitEntries(map, maxAttempts) {
  const now = Date.now();
  let count = 0;
  for (const v of map.values()) {
    if (v && now < v.resetAt && v.count >= maxAttempts) count += 1;
  }
  return count;
}

function safeIsoDate(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

async function resolveLineDisplayName(ev, token) {
  const userId = ev?.source?.userId || '';
  const sourceType = ev?.source?.type || 'user';
  const groupId = ev?.source?.groupId || '';
  const roomId = ev?.source?.roomId || '';
  const fallback = `เด็กโพย LINE (${(userId || 'USER').slice(-6)})`;
  if (!token || !userId) return fallback;

  let profileUrl = `https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`;
  if (sourceType === 'group' && groupId) {
    profileUrl = `https://api.line.me/v2/bot/group/${encodeURIComponent(groupId)}/member/${encodeURIComponent(userId)}`;
  } else if (sourceType === 'room' && roomId) {
    profileUrl = `https://api.line.me/v2/bot/room/${encodeURIComponent(roomId)}/member/${encodeURIComponent(userId)}`;
  }

  try {
    const res = await fetch(profileUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(4000)
    });
    if (res.ok) {
      const profile = await res.json();
      if (profile && typeof profile.displayName === 'string' && profile.displayName.trim()) {
        return profile.displayName.trim();
      }
    }
  } catch {}
  return fallback;
}

// Dual-Mode Hybrid OCR Priority State (Gemini API Primary + Antigravity Agent Backup / Hybrid)
let antigravityLastSeenAt = 0;
let antigravityPendingJobs = new Map();
let geminiApiExhaustedUntil = 0;
let lastGeminiError = '';

function isAntigravityOnline() {
  return Boolean(antigravityLastSeenAt && Date.now() - antigravityLastSeenAt < 420_000);
}

function isGeminiApiQuotaCoolingDown() {
  return Boolean(geminiApiExhaustedUntil && Date.now() < geminiApiExhaustedUntil);
}

function isPendingOcrStatus(status) {
  return status === 'pending_antigravity' || status === 'pending_gemini';
}

function resolveActiveAiEngine(db) {
  const mode = db?.settings?.ocrPriorityMode || 'api_primary';
  const hasGeminiKey = Boolean((db?.settings?.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
  const hasDeepseekKey = Boolean((db?.settings?.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '').trim());
  const agOnline = isAntigravityOnline();
  const apiCooling = isGeminiApiQuotaCoolingDown();
  const hasCloudApi = (hasGeminiKey && !apiCooling) || hasDeepseekKey;

  if (mode === 'antigravity_only') {
    return agOnline ? 'antigravity_primary' : 'offline';
  }
  if (mode === 'api_only') {
    return hasCloudApi ? 'gemini_api' : 'offline';
  }
  if (mode === 'api_primary') {
    if (hasCloudApi) return 'gemini_api';
    if (agOnline) return 'antigravity_backup';
    return 'offline';
  }
  // auto_hybrid
  if (agOnline) return 'antigravity_primary';
  if (hasCloudApi) return 'gemini_api';
  return 'offline';
}

let deepseekBalanceCache = { fetchedAt: 0, data: null };

async function fetchDeepSeekBalanceCached(db, forceRefresh = false) {
  const dsKey = String(db?.settings?.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '').trim();
  if (!dsKey) {
    return { configured: false, isAvailable: false, totalUsd: 0, toppedUpUsd: 0, refUsd: 20, pct: 0, level: 'unconfigured', estimatedThb: 0 };
  }
  const now = Date.now();
  if (!forceRefresh && deepseekBalanceCache.data && now - deepseekBalanceCache.fetchedAt < 120000) {
    return deepseekBalanceCache.data;
  }
  try {
    const r = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Accept: 'application/json', Authorization: `Bearer ${dsKey}` },
      signal: AbortSignal.timeout(6000)
    });
    if (!r.ok) {
      throw new Error(`HTTP ${r.status}`);
    }
    const j = await r.json();
    const info = (Array.isArray(j?.balance_infos) ? j.balance_infos : []).find(b => b.currency === 'USD') || j?.balance_infos?.[0] || {};
    const totalUsd = Math.max(0, Number(info.total_balance) || 0);
    const toppedUpUsd = Math.max(0, Number(info.topped_up_balance) || 0);
    const isAvailable = Boolean(j?.is_available) && totalUsd > 0;

    let refUsd = Number(db?.settings?.deepseekBalanceRefUsd) || 0;
    if (totalUsd > refUsd) {
      refUsd = Math.max(5, Math.ceil(totalUsd / 5) * 5);
      if (db?.settings) {
        db.settings.deepseekBalanceRefUsd = refUsd;
        saveDb(db);
      }
    }
    if (refUsd <= 0) refUsd = Math.max(20, Math.ceil(totalUsd / 5) * 5 || 20);

    const pct = isAvailable ? Math.min(100, Math.max(1, Math.round((totalUsd / refUsd) * 100))) : 0;
    const level = !isAvailable ? 'empty' : (pct <= 15 || totalUsd < 2 ? 'low' : pct <= 45 ? 'mid' : 'high');
    const out = {
      configured: true,
      isAvailable,
      currency: info.currency || 'USD',
      totalUsd: Math.round(totalUsd * 100) / 100,
      toppedUpUsd: Math.round(toppedUpUsd * 100) / 100,
      refUsd,
      pct,
      level,
      estimatedThb: Math.round(totalUsd * 34.5),
      fetchedAt: new Date().toISOString()
    };
    deepseekBalanceCache = { fetchedAt: now, data: out };
    return out;
  } catch (err) {
    if (deepseekBalanceCache.data) {
      return { ...deepseekBalanceCache.data, stale: true };
    }
    return { configured: true, isAvailable: false, totalUsd: 0, toppedUpUsd: 0, refUsd: 20, pct: 0, level: 'error', error: err.message, estimatedThb: 0 };
  }
}

function computeGeminiCreditGauge(db) {
  const s = db?.settings || {};
  const hasKey = Boolean((s.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
  const baseline = Number(s.geminiCreditBaselineThb);
  const configured = hasKey && Number.isFinite(baseline) && baseline >= 0 && s.geminiCreditBaselineAt;
  if (!configured) {
    return { configured: false, isAvailable: hasKey, pct: 0, level: 'unconfigured' };
  }
  const refThb = Math.max(1, Number(s.geminiCreditRefThb) || 1000, baseline);
  const spent = Math.max(0, Number(s.geminiSpentSinceBaselineThb) || 0);
  const remaining = Math.max(0, Math.round((baseline - spent) * 100) / 100);
  const isAvailable = remaining > 0.01 && !isGeminiApiQuotaCoolingDown();
  const pct = isAvailable ? Math.min(100, Math.max(1, Math.round((remaining / refThb) * 100))) : 0;
  const level = !isAvailable ? 'empty' : (pct <= 15 ? 'low' : pct <= 45 ? 'mid' : 'high');
  return { configured: true, isAvailable, pct, level };
}

function recordGeminiUsageDeduction(db, ocrResult) {
  if (!db?.settings || !ocrResult) return;
  const m = String(ocrResult.modelUsed || '').toLowerCase();
  if (!/gemini/.test(m)) return;
  const cost = Number(ocrResult.usage?.estimatedCostTHB) || 0;
  if (cost <= 0) return;
  db.settings.geminiSpentSinceBaselineThb = Math.round(((Number(db.settings.geminiSpentSinceBaselineThb) || 0) + cost) * 10000) / 10000;
}

// API: Live AI Credit Battery & Usage Stats (Admin only)
// Real-Time Server-Sent Events (SSE) Clients + 25s Nginx Keepalive Heartbeat
const sseClients = new Set();

function isSseClientAuthorizedForEvent(client, eventType) {
  if (!client) return false;
  if (client.role === 'admin') return true;
  const userObj = { role: client.role, allowedTabs: client.allowedTabs };
  if (eventType === 'line_message' || eventType === 'line_read_updated') {
    return hasTabPermission(userObj, 'tab-line');
  }
  if (eventType === 'payment_received') {
    return hasTabPermission(userObj, 'tab-payments');
  }
  if (eventType === 'ocr_completed') {
    return hasTabPermission(userObj, 'tab-inspector') || hasTabPermission(userObj, 'tab-dashboard') || hasTabPermission(userObj, 'tab-line');
  }
  return true;
}

function broadcastSseEvent(eventType, payload = {}) {
  if (sseClients.size === 0) return;
  const safePayload =
    eventType === 'state_updated'
      ? { source: payload.source || '', drawId: payload.drawId || '' }
      : payload;
  const frame = `event: ${eventType}\ndata: ${JSON.stringify({ type: eventType, ts: Date.now(), ...safePayload })}\n\n`;
  for (const client of Array.from(sseClients)) {
    if (dbCache && Array.isArray(dbCache.users)) {
      const u = dbCache.users.find(x => x.id === client.userId);
      if (!u || (Number(u.tokenVersion) || 1) !== client.tokenVersion) {
        sseClients.delete(client);
        try { client.res.end(); } catch {}
        continue;
      }
      client.role = u.role === 'admin' ? 'admin' : 'staff';
      client.allowedTabs = normalizeUserAllowedTabs(client.role, u.allowedTabs);
    }
    if (!isSseClientAuthorizedForEvent(client, eventType)) continue;
    try {
      client.res.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

setInterval(() => {
  if (sseClients.size === 0) return;
  for (const client of Array.from(sseClients)) {
    try {
      client.res.write(': keepalive\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25_000).unref();

function appendAuditLog(db, actorName, actionType, detail) {
  db.auditLogs = db.auditLogs || [];
  db.auditLogs.unshift({
    id: `LOG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actorName: actorName || 'เฮียเจ้าของระบบ (Admin)',
    actionType,
    detail,
    timestamp: new Date().toISOString()
  });
  if (db.auditLogs.length > 300) {
    db.auditLogs = db.auditLogs.slice(0, 300);
  }
}

function getActorFromReq(req, body = {}) {
  const sessionUser = getFreshSessionUser(req);
  if (sessionUser) return sessionUser.displayName || sessionUser.username || 'ผู้ใช้งาน';
  let headerActor = '';
  if (req.headers['x-actor-name']) {
    try {
      headerActor = decodeURIComponent(req.headers['x-actor-name']);
    } catch {
      headerActor = String(req.headers['x-actor-name']);
    }
  }
  return String(body.actorName || headerActor || 'เฮียเจ้าของระบบ (Admin)').slice(0, 80);
}

function getNextRoundForCustomer(slips, drawId, customerName) {
  const existing = (slips || []).filter(
    s => (s.drawId || 'DRAW-2026-11-16') === drawId && s.customerName === customerName
  );
  return existing.length + 1;
}

function getBangkokDateIso(dateObj = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(dateObj);
}

function addDaysIsoDate(isoDate, days) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (Number(days) || 0));
  return new Date(utc).toISOString().slice(0, 10);
}

/**
 * Checks whether the latest (or active) draw is >= N days past its drawDate (default 2 days, Asia/Bangkok),
 * and automatically creates the next Official GLO draw (respecting holiday shifts like Jan 1 -> Dec 30,
 * Jan 16 -> Jan 17, May 1 -> May 2) and switches `currentDrawId` to it once.
 */
function checkAndAutoOpenNextDraw(db, nowDate = new Date()) {
  if (!db || !Array.isArray(db.draws) || db.draws.length === 0) {
    return { changed: false };
  }
  if (db.settings?.autoOpenNextDraw === false) {
    return { changed: false };
  }

  const rawDays = Number(db.settings?.autoOpenDrawDaysAfter);
  const daysAfter = Number.isFinite(rawDays) ? Math.max(0, Math.min(7, Math.round(rawDays))) : 2;
  const todayIso = getBangkokDateIso(nowDate);
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;

  const datedDrawsAsc = db.draws
    .filter(d => d && isoDateRe.test(String(d.drawDate || '')))
    .slice()
    .sort((a, b) => a.drawDate.localeCompare(b.drawDate));

  if (datedDrawsAsc.length === 0) {
    return { changed: false };
  }

  const latestDraw = datedDrawsAsc[datedDrawsAsc.length - 1];
  const currentDraw = db.draws.find(d => d.id === db.currentDrawId) || db.draws[0];

  // Case A: Latest draw has passed its drawDate + daysAfter and hasn't auto-created the next draw yet
  const latestTriggerDate = addDaysIsoDate(latestDraw.drawDate, daysAfter);
  if (!latestDraw.autoRolledOver && latestTriggerDate && todayIso >= latestTriggerDate) {
    const upcomingList = getUpcomingGloDraws(db.draws, 12)
      .filter(u => u && isoDateRe.test(String(u.drawDate || '')) && u.drawDate > latestDraw.drawDate)
      .sort((a, b) => a.drawDate.localeCompare(b.drawDate));

    const nextCandidate =
      upcomingList.find(u => u.drawDate >= todayIso) || upcomingList[0] || null;

    if (nextCandidate) {
      let existingNext = db.draws.find(d => d.drawDate === nextCandidate.drawDate);
      let created = false;
      if (!existingNext) {
        existingNext = {
          id: `DRAW-${nextCandidate.drawDate}`,
          title: nextCandidate.title,
          drawDate: nextCandidate.drawDate,
          status: 'open',
          restrictedNumbers: [],
          autoCreated: true,
          createdAt: nowDate.toISOString()
        };
        db.draws.unshift(existingNext);
        normalizeDrawsList(db.draws);
        created = true;
      }

      for (const d of db.draws) {
        if (d.drawDate && d.drawDate < existingNext.drawDate) {
          d.autoRolledOver = true;
        }
      }
      db.currentDrawId = existingNext.id;

      const shiftNote = nextCandidate.isShifted && nextCandidate.shiftReason ? ` (${nextCandidate.shiftReason})` : '';
      appendAuditLog(
        db,
        'ระบบอัตโนมัติ',
        'เปิดงวดหวยใหม่อัตโนมัติ',
        `เปิดและสลับไป ${existingNext.title} (${existingNext.drawDate}) อัตโนมัติ หลังงวด ${latestDraw.drawDate} ครบ ${daysAfter} วัน${shiftNote}`
      );
      return { changed: true, created, draw: existingNext, fromDraw: latestDraw };
    }
  }

  // Case B: A future draw already exists in db.draws while currentDrawId is still sitting on a past draw >= daysAfter ago
  if (
    currentDraw &&
    isoDateRe.test(String(currentDraw.drawDate || '')) &&
    !currentDraw.autoRolledOver
  ) {
    const currentTriggerDate = addDaysIsoDate(currentDraw.drawDate, daysAfter);
    if (currentTriggerDate && todayIso >= currentTriggerDate) {
      const nextExisting = datedDrawsAsc.find(
        d => d.drawDate > currentDraw.drawDate && d.drawDate >= todayIso
      );
      if (nextExisting) {
        for (const d of db.draws) {
          if (d.drawDate && d.drawDate < nextExisting.drawDate) {
            d.autoRolledOver = true;
          }
        }
        db.currentDrawId = nextExisting.id;
        appendAuditLog(
          db,
          'ระบบอัตโนมัติ',
          'สลับงวดหวยใหม่อัตโนมัติ',
          `สลับงวดปัจจุบันไป ${nextExisting.title} (${nextExisting.drawDate}) อัตโนมัติ หลังงวด ${currentDraw.drawDate} ครบ ${daysAfter} วัน`
        );
        return { changed: true, created: false, draw: nextExisting, fromDraw: currentDraw };
      }
    }
  }

  return { changed: false };
}

/**
 * Evaluates submission timestamp against the admin's configured Draw Cutoff Time (`settings.drawCutoffTime`, e.g. "14:30")
 * and Next Draw Open Time (`settings.nextDrawOpenTime`, e.g. "17:00") in Thai Time (UTC+7).
 */
function resolveTargetDrawForSubmission(db, submittedAtIso, explicitDrawId = '', allowAutoRollover = false) {
  let targetDraw =
    db.draws.find(d => d.id === (explicitDrawId || db.currentDrawId)) || db.draws[0];

  if (!allowAutoRollover || !targetDraw?.drawDate) {
    return { draw: targetDraw, rolledOver: false, rejectedClosed: false };
  }

  const cutoffTimeStr = db.settings?.drawCutoffTime || '14:30';
  const nextOpenTimeStr = db.settings?.nextDrawOpenTime || '17:00';
  const afterCutoffAction = db.settings?.afterCutoffAction || 'reject_until_open';

  // Parse ICT (+07:00) timestamps on the draw day
  const drawCutoffMs = new Date(`${targetDraw.drawDate}T${cutoffTimeStr}:00+07:00`).getTime();
  const nextOpenMs = new Date(`${targetDraw.drawDate}T${nextOpenTimeStr}:00+07:00`).getTime();
  const submitMs = new Date(submittedAtIso || Date.now()).getTime();

  // If submitted between Cutoff Time (e.g. 14:30) and Next Draw Open Time (e.g. 17:00) on draw day:
  if (afterCutoffAction === 'reject_until_open' && submitMs > drawCutoffMs && submitMs < nextOpenMs) {
    return {
      draw: targetDraw,
      rolledOver: false,
      rejectedClosed: true,
      rejectMessage: `⛔ ปิดรับโพย ${targetDraw.title} แล้วครับ (ปิดรับเวลา ${cutoffTimeStr} น. และจะเปิดรับงวดถัดไปเวลา ${nextOpenTimeStr} น.)`
    };
  }

  if (submitMs > drawCutoffMs) {
    const upcomingList = getUpcomingGloDraws(db.draws, 6);
    const nextCandidate = upcomingList.find(
      u => new Date(`${u.drawDate}T${cutoffTimeStr}:00+07:00`).getTime() > submitMs
    ) || upcomingList[0];

    if (nextCandidate) {
      let existingNext = db.draws.find(d => d.drawDate === nextCandidate.drawDate);
      if (!existingNext) {
        existingNext = {
          id: `DRAW-${nextCandidate.drawDate}`,
          title: nextCandidate.title,
          drawDate: nextCandidate.drawDate,
          status: 'open',
          restrictedNumbers: []
        };
        db.draws.unshift(existingNext);
        normalizeDrawsList(db.draws);
      }
      db.currentDrawId = existingNext.id;
      return {
        draw: existingNext,
        rolledOver: true,
        rejectedClosed: false,
        previousDrawTitle: targetDraw.title
      };
    }
  }

  return { draw: targetDraw, rolledOver: false, rejectedClosed: false };
}

const DEFAULT_LEARNED_RULES = [
  {
    id: 'LEARN-1',
    customerName: 'เจ๊หมวย (สาย A)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: 'n×n',
    correctText: '11×11',
    reason: 'เขียนเลข 1 สองตัวติดกันเร็วๆ จนเส้นเชื่อมคล้ายตัว n (คอลัมน์ 2 แถว 25-30)',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-2',
    customerName: 'เจ๊หมวย (สาย A)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: 'no×no',
    correctText: '110×110',
    reason: 'เขียนเลข 110 เร็วๆ จนดูคล้ายคำว่า no (คอลัมน์ 4 แถว 19-26)',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-3',
    customerName: 'เจ๊หมวย (สาย A)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: '22×n',
    correctText: '22×11',
    reason: 'โต๊ด 11 บาทเขียนเหมือนตัว n (คอลัมน์ 3 แถว 23-25)',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-4',
    customerName: 'เจ๊หมวย (สาย A)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: '55×no',
    correctText: '55×110',
    reason: 'ตรง 55 โต๊ด 110 เขียนตัวหลังคล้าย no (คอลัมน์ 3 แถว 28-30)',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-5',
    customerName: 'เจ๊หมวย (สาย A)',
    roundNumber: 1,
    field: 'numText',
    wrongText: 'n3×3',
    correctText: '113×3',
    reason: 'เลขเบิ้ล 113 เขียน 11 ติดกันคล้าย n3 (คอลัมน์ 4 แถว 14)',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-GLOBAL-1',
    customerName: 'ทุกสาย (Global)',
    roundNumber: 1,
    field: 'numText',
    wrongText: 'A9 / 9A / 2A×2A / A8×2A',
    correctText: '49 / 94 / 24×24 / 48×24',
    reason: 'เลข 4 เขียนหัวแหลมปิดคล้ายตัว A หรือสามเหลี่ยม Δ เช่น 2A=24, A8=48, 2AA×3=244×3',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-GLOBAL-2',
    customerName: 'ทุกสาย (Global)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: '33+30 / 55+50 / 22+20',
    correctText: '33×30 / 55×50 / 22×20',
    reason: 'เครื่องหมาย × เขียนลากเร็วคล้ายเครื่องหมาย + ในโพยสมุดเส้น เช่น 33×30, 55×50',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-GLOBAL-3',
    customerName: 'ทุกสาย (Global)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: '×3=264 / ×3=99 / ×6=132',
    correctText: 'ชุดกลับ ×3 หรือ ×6 พร้อมยอดรวมหลังเครื่องหมาย =',
    reason: 'เขียน ×3=ยอดรวม หรือ ×6=ยอดรวม คั่นกลางเส้นแบ่งช่อง เช่น 144×3 = 264',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-GLOBAL-4',
    customerName: 'ทุกสาย (Global)',
    roundNumber: 1,
    field: 'amtText',
    wrongText: 'ปีกกา } หรือเส้นลากยาว |',
    correctText: 'คัดลอกยอดเงินให้ทุกแถวในปีกกา',
    reason: 'ลากเส้นแนวตั้ง | หรือวงเล็บปีกกา } คลุมหลายเลขเพื่อใช้ยอดเงินเดียวกัน',
    learnedAt: '2026-11-14T10:15:00.000Z'
  },
  {
    id: 'LEARN-GLOBAL-5',
    customerName: 'ทุกสาย (Global)',
    roundNumber: 1,
    field: 'numText',
    wrongText: 'คอลัมน์ "โต๊ด ห.ท.1" / "ล.บ" / "2 ล่าง"',
    correctText: 'แยกประเภทตามหัวตารางอัตโนมัติ',
    reason: 'รองรับกระดาษโพย 2, 4, 5 และ 8 คอลัมน์ พร้อมจำแนกหัวตาราง ห.ท., โต๊ด, ล.บ, 2 ล่าง',
    learnedAt: '2026-11-14T10:15:00.000Z'
  }
];

function buildInitialDb() {
  const defaultSettings = {
    ocrPriorityMode: 'api_primary', // 'api_primary' | 'auto_hybrid' | 'antigravity_only' | 'api_only'
    ocrPipelineMode: 'fast_two_stage', // 'flash_only' | 'fast_two_stage' | 'pro_only'
    geminiModel: 'gemini-3.1-pro-preview',
    geminiApiKey: '',
    permutationMode: 'keep_raw',
    useColumnSlicing: false,
    checkMultiplesOf11: true,
    drawCutoffTime: '14:30',        // เวลาปิดรับโพยในวันหวยออก (เช่น 14:30 น.)
    nextDrawOpenTime: '17:00',      // เวลาเริ่มตัดเข้าเป็นงวดถัดไปอัตโนมัติ (เช่น หลัง 17:00 น. ของวันหวยออก)
    afterCutoffAction: 'reject_until_open', // 'reject_until_open' = ปิดรับช่วงหวยออก แล้วเปิดรับงวดใหม่ตามเวลา, 'auto_next_draw' = ปัดเข้างวดหน้าทันที
    autoOpenNextDraw: true,         // เปิดงวดหวยถัดไปตามปฏิทินกองสลากอัตโนมัติ
    autoOpenDrawDaysAfter: 2,       // จำนวนวันหลังวันหวยออกที่ให้เปิดงวดใหม่และสลับงวดให้อัตโนมัติ
    expectedBankReceiverName: '',   // ชื่อบัญชีผู้รับเงินของเราไว้ช่วยตรวจเช็คสลิป (ไม่บังคับ)
    payoutRates: {
      threeStraight: 550,
      threeToad: 110,
      threeFourTimes: 125,
      twoTop: 65,
      twoBottom: 65
    },
    riskLimits: {
      threeStraight: 100,
      threeToad: 100,
      threePerm: 132,
      twoTop: 30,
      twoBottom: 100
    },
    lineChannelAccessToken: '',
    lineChannelSecret: ''
  };

  // เวลาอ้างอิงเพื่อแสดงตัวอย่างเด็กโพย 1 คนส่งหลายรอบ (ทั้งรอบที่ส่งก่อนอั้น ได้ 100% และรอบที่ส่งหลังอั้น ได้ 50%)
  const tMuayRound1 = '2026-11-14T10:15:00.000Z'; // 14 พ.ย. 17:15 น. (ก่อนอั้น)
  const tMuayRound2 = '2026-11-15T03:30:00.000Z'; // 15 พ.ย. 10:30 น. (ก่อนอั้น)
  const tPongRound1 = '2026-11-14T15:30:00.000Z'; // 14 พ.ย. 22:30 น. (ก่อนอั้น)
  const tDealerCutoff = '2026-11-15T07:00:00.000Z'; // เจ้ามือประกาศอั้น 15 พ.ย. 14:00 น. (ก่อนหวยออก 1 วัน)
  const tPongRound2 = '2026-11-15T08:10:00.000Z'; // 15 พ.ย. 15:10 น. (หลังอั้น)
  const tMuayRound3 = '2026-11-15T09:20:00.000Z'; // 15 พ.ย. 16:20 น. (หลังอั้น)
  const tNidRound1  = '2026-11-15T09:45:00.000Z'; // 15 พ.ย. 16:45 น. (หลังอั้น)

  const draws = [
    {
      id: 'DRAW-2026-11-16',
      title: 'งวดวันที่ 16 พ.ย. 2569',
      drawDate: '2026-11-16',
      status: 'open',
      restrictedNumbers: [
        { number: '21', payoutPercent: 50, announcedAt: tDealerCutoff, note: 'เจ้ามือแจ้งอั้นจ่ายครึ่ง 50%' },
        { number: '583', payoutPercent: 50, announcedAt: tDealerCutoff, note: 'เจ้ามือแจ้งอั้นจ่ายครึ่ง 50%' },
        { number: '154', payoutPercent: 50, announcedAt: tDealerCutoff, note: 'เจ้ามือแจ้งอั้นจ่ายครึ่ง 50%' },
        { number: '072', payoutPercent: 50, announcedAt: tDealerCutoff, note: 'เจ้ามือแจ้งอั้นจ่ายครึ่ง 50%' },
        { number: '860', payoutPercent: 50, announcedAt: tDealerCutoff, note: 'เจ้ามือแจ้งอั้นจ่ายครึ่ง 50%' }
      ]
    },
    {
      id: 'DRAW-2026-12-01',
      title: 'งวดวันที่ 1 ธ.ค. 2569',
      drawDate: '2026-12-01',
      status: 'open',
      restrictedNumbers: []
    }
  ];

  // เจ๊หมวย รอบที่ 1: โพยกระดาษ 16/11 แผ่นที่ 1 (120 รายการ) ส่งก่อนอั้น
  const muayR1Items = [];
  for (const colNum of [1, 2, 3, 4]) {
    for (const r of RAW_COLUMNS_16_11[colNum]) {
      muayR1Items.push(
        parseAndValidateRow(
          {
            col: colNum,
            row: r.row,
            numText: r.numText,
            amtText: r.amtText,
            note: r.note || '',
            needsReview: Boolean(r.needsReview),
            confidence: r.needsReview ? 0.86 : 0.99
          },
          defaultSettings
        )
      );
    }
  }
  const muayR1Total = muayR1Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);

  // เจ๊หมวย รอบที่ 2: ส่งเพิ่มช่วงเช้า 15 พ.ย. 10:30 น. (ก่อนอั้น -> ได้ 100%)
  const muayR2Items = [
    parseAndValidateRow({ col: 1, row: 1, numText: '583', amtText: '22×22', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 2, numText: '317', amtText: '22', confidence: 0.99 }, defaultSettings)
  ];
  const muayR2Total = muayR2Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);

  // เจ๊หมวย รอบที่ 3: ส่งเพิ่มช่วงบ่าย 15 พ.ย. 16:20 น. (หลังเจ้ามือประกาศอั้น -> เลข 154 ได้ 50%, เลข 426 ได้ 100%)
  const muayR3Items = [
    parseAndValidateRow({ col: 1, row: 1, numText: '154', amtText: '22×22', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 2, numText: '426', amtText: '22', confidence: 0.99 }, defaultSettings)
  ];
  const muayR3Total = muayR3Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);

  // เฮียพงษ์ รอบที่ 1: ส่งวันที่ 14 พ.ย. (ก่อนอั้น -> เลข 21 = 22 บาท ได้ 100%)
  const pongR1Items = [
    parseAndValidateRow({ col: 1, row: 1, numText: '21', amtText: '22', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 2, numText: '583', amtText: '55×55', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 3, numText: '072', amtText: '33', confidence: 0.99 }, defaultSettings)
  ];
  const pongR1Total = pongR1Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);

  // เฮียพงษ์ รอบที่ 2: ส่งวันที่ 15 พ.ย. 15:10 น. (หลังอั้น -> เลข 154 = 22×22 ติดอั้นได้ 50%)
  const pongR2Items = [
    parseAndValidateRow({ col: 1, row: 1, numText: '154', amtText: '22×22', confidence: 0.99 }, defaultSettings)
  ];
  const pongR2Total = pongR2Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);

  // ป้านิด รอบที่ 1: ส่งวันที่ 15 พ.ย. 16:45 น. (หลังอั้น -> เลข 21 = 20 บาท ได้ 50%, เลข 860 ได้ 50%)
  const nidR1Items = [
    parseAndValidateRow({ col: 1, row: 1, numText: '21', amtText: '20', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 2, numText: '860', amtText: '22×22', confidence: 0.99 }, defaultSettings),
    parseAndValidateRow({ col: 1, row: 3, numText: '289', amtText: '22×11', confidence: 0.99 }, defaultSettings)
  ];
  const nidR1Total = nidR1Items.reduce((sum, i) => sum + (i.rowTotalMoney || 0), 0);
  const initialAdminPw =
    (process.env.ADMIN_INITIAL_PASSWORD && process.env.ADMIN_INITIAL_PASSWORD.trim()) ||
    crypto.randomBytes(9).toString('base64url');
  if (!process.env.ADMIN_INITIAL_PASSWORD) {
    console.warn(`[bootstrap] Initialized fresh admin credentials (@admin password: ${initialAdminPw})`);
  }

  return {
    currentDrawId: 'DRAW-2026-11-16',
    draws,
    settings: defaultSettings,
    users: [
      {
        id: 'USR-1',
        username: 'admin',
        password: hashPassword(initialAdminPw),
        displayName: 'เฮียเจ้าของระบบ (Admin)',
        role: 'admin',
        tokenVersion: 1
      },
      {
        id: 'USR-2',
        username: 'staff1',
        password: hashPassword(initialAdminPw),
        displayName: 'แอดมินเมย์ (ฝ่ายตรวจโพย)',
        role: 'staff',
        tokenVersion: 1
      },
      {
        id: 'USR-3',
        username: 'staff2',
        password: hashPassword(initialAdminPw),
        displayName: 'แอดมินบอย (ฝ่ายตัดยอด)',
        role: 'staff',
        tokenVersion: 1
      }
    ],
    auditLogs: [
      {
        id: 'LOG-INIT-1',
        actorName: 'เฮียเจ้าของระบบ (Admin)',
        actionType: 'เปิดงวดหวย',
        detail: 'เปิดรับโพย งวดวันที่ 16 พ.ย. 2569',
        timestamp: tMuayRound1
      },
      {
        id: 'LOG-INIT-2',
        actorName: 'แอดมินเมย์ (ฝ่ายตรวจโพย)',
        actionType: 'นำเข้าโพยกระดาษ OCR',
        detail: 'รับโพย เจ๊หมวย (สาย A) รอบที่ 1 จำนวน 120 รายการ (ยอด 9,394 บาท)',
        timestamp: tMuayRound1
      },
      {
        id: 'LOG-INIT-3',
        actorName: 'เฮียเจ้าของระบบ (Admin)',
        actionType: 'ตั้งค่าเลขอั้น 50%',
        detail: 'ประกาศเลขอั้น 5 ชุด (21, 583, 154, 072, 860) จ่าย 50% สำหรับบิลหลังเวลา 14:00 น.',
        timestamp: tDealerCutoff
      },
      {
        id: 'LOG-INIT-4',
        actorName: 'แอดมินบอย (ฝ่ายตัดยอด)',
        actionType: 'ตัดยอดส่งเจ้ามือ',
        detail: 'ยืนยันส่งเจ้ามือสายใหญ่ #1 (รอบที่ 1) ยอดส่ง 494 บาท | เก็บไว้ที่เรา 320 บาท',
        timestamp: '2026-11-14T16:00:00.000Z'
      }
    ],
    learnedRules: DEFAULT_LEARNED_RULES.map(r => ({ ...r })),
    slips: [
      {
        id: 'SLIP-1611-001',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 1,
        title: 'รอบที่ 1 — โพยกระดาษ แผ่นที่ 1 (120 แถว)',
        sheetDate: '16/11',
        sheetPage: '1',
        customerName: 'เจ๊หมวย (สาย A)',
        customerLineId: 'U_muay_line_01',
        source: 'LINE รูปโพยกระดาษ',
        imageUrl: '/uploads/slip-16-11-page1.jpg',
        isGrid4x30: true,
        status: 'needs_review',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: muayR1Items.filter(i => !i.isEmpty).length,
        totalMoney: muayR1Total,
        reviewCount: muayR1Items.filter(i => i.needsReview).length,
        createdAt: tMuayRound1,
        items: muayR1Items
      },
      {
        id: 'SLIP-1611-002',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 2,
        title: 'รอบที่ 2 — ส่งเพิ่มช่วงเช้า (ก่อนอั้น)',
        sheetDate: '16/11',
        sheetPage: '2',
        customerName: 'เจ๊หมวย (สาย A)',
        customerLineId: 'U_muay_line_01',
        source: 'LINE ข้อความ',
        imageUrl: '',
        isGrid4x30: false,
        status: 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: muayR2Items.length,
        totalMoney: muayR2Total,
        reviewCount: 0,
        createdAt: tMuayRound2,
        items: muayR2Items
      },
      {
        id: 'SLIP-1611-003',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 3,
        title: 'รอบที่ 3 — ส่งโค้งสุดท้าย (หลังประกาศอั้น)',
        sheetDate: '16/11',
        sheetPage: '3',
        customerName: 'เจ๊หมวย (สาย A)',
        customerLineId: 'U_muay_line_01',
        source: 'LINE ข้อความ',
        imageUrl: '',
        isGrid4x30: false,
        status: 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: muayR3Items.length,
        totalMoney: muayR3Total,
        reviewCount: 0,
        createdAt: tMuayRound3,
        items: muayR3Items
      },
      {
        id: 'SLIP-1611-004',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 1,
        title: 'รอบที่ 1 — ส่งก่อนอั้น (21=22฿, 583, 072)',
        sheetDate: '16/11',
        sheetPage: '1',
        customerName: 'เฮียพงษ์ (ลูกค้า LINE)',
        customerLineId: 'U_pong_line_02',
        source: 'LINE ข้อความ',
        imageUrl: '',
        isGrid4x30: false,
        status: 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: pongR1Items.length,
        totalMoney: pongR1Total,
        reviewCount: 0,
        createdAt: tPongRound1,
        items: pongR1Items
      },
      {
        id: 'SLIP-1611-005',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 2,
        title: 'รอบที่ 2 — ส่งเพิ่มหลังประกาศอั้น (154=22×22)',
        sheetDate: '16/11',
        sheetPage: '2',
        customerName: 'เฮียพงษ์ (ลูกค้า LINE)',
        customerLineId: 'U_pong_line_02',
        source: 'LINE ข้อความ',
        imageUrl: '',
        isGrid4x30: false,
        status: 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: pongR2Items.length,
        totalMoney: pongR2Total,
        reviewCount: 0,
        createdAt: tPongRound2,
        items: pongR2Items
      },
      {
        id: 'SLIP-1611-006',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 1,
        title: 'รอบที่ 1 — ส่งหลังประกาศอั้น (21=20฿, 860, 289)',
        sheetDate: '16/11',
        sheetPage: '1',
        customerName: 'ป้านิด (ลูกค้า LINE)',
        customerLineId: 'U_nid_line_03',
        source: 'LINE ข้อความ',
        imageUrl: '',
        isGrid4x30: false,
        status: 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: 'gemini-2.5-pro',
        totalItems: nidR1Items.length,
        totalMoney: nidR1Total,
        reviewCount: 0,
        createdAt: tNidRound1,
        items: nidR1Items
      }
    ],
    payments: [],
    layoffs: [
      {
        id: 'LAYOFF-ROUND-1',
        drawId: 'DRAW-2026-11-16',
        roundNumber: 1,
        dealerName: 'เจ้ามือสายใหญ่ #1',
        itemCount: 3,
        sentItemCount: 3,
        keptItemCount: 1,
        totalLayoffMoney: 494,
        totalKeptMoney: 100,
        formattedText:
          '📋 ใบตัดยอดส่ง: เจ้ามือสายใหญ่ #1 (รอบที่ 1)\n' +
          '📅 งวดวันที่ 16 พ.ย. 2569\n' +
          '-------------------------\n' +
          '583 = 252 บ. (3 ตัวบน+โต๊ด)\n' +
          '287 = 220 บ. (110×110)\n' +
          '21 = 22 บ. (2 ตัวบน)\n' +
          '-------------------------\n' +
          'รวมส่งเจ้ามือรอบที่ 1 = 494 บาท',
        items: [
          { number: '583', sendTotal: 252, keepTotal: 100, typeDesc: '3 ตัวบน+โต๊ด' },
          { number: '287', sendTotal: 220, keepTotal: 0, typeDesc: '110×110' },
          { number: '21', sendTotal: 22, keepTotal: 0, typeDesc: '2 ตัวบน' }
        ],
        createdAt: '2026-11-14T16:00:00.000Z'
      }
    ],
    lineChats: [
      {
        id: 'MSG-1',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'customer',
        type: 'image',
        imageUrl: '/uploads/slip-16-11-page1.jpg',
        text: 'ส่งโพยกระดาษงวด 16/11 รอบที่ 1 (แผ่นที่ 1) ค่ะ',
        timestamp: tMuayRound1
      },
      {
        id: 'MSG-2',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'bot',
        type: 'text',
        text: `✅ รับโพย เจ๊หมวย (สาย A) — รอบที่ 1\n🟢 ส่งก่อนเวลาประกาศอั้น: ได้เต็ม 100% ทุกเลข\n📋 จำนวน: 120 รายการ | ยอดรอบนี้: ${muayR1Total.toLocaleString()} บาท\n📊 ยอดสะสมรวมของเจ๊หมวย (1 รอบ): ${muayR1Total.toLocaleString()} บาท`,
        timestamp: tMuayRound1
      },
      {
        id: 'MSG-3',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'customer',
        type: 'text',
        text: 'ส่งเพิ่มรอบ 2 ค่ะ\n583 = 22x22\n317 = 22',
        timestamp: tMuayRound2
      },
      {
        id: 'MSG-4',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'bot',
        type: 'text',
        text: `✅ รับโพย เจ๊หมวย (สาย A) — รอบที่ 2\n🟢 ส่งก่อนเวลาประกาศอั้น: ได้เต็ม 100% ทุกเลข\n💰 ยอดรอบนี้: ${muayR2Total.toLocaleString()} บาท\n📊 ยอดสะสมรวมของเจ๊หมวย (รวม 2 รอบ): ${(muayR1Total + muayR2Total).toLocaleString()} บาท`,
        timestamp: tMuayRound2
      },
      {
        id: 'MSG-5',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'customer',
        type: 'text',
        text: 'ส่งเพิ่มรอบ 3 โค้งสุดท้ายค่ะ\n154 = 22x22\n426 = 22',
        timestamp: tMuayRound3
      },
      {
        id: 'MSG-6',
        drawId: 'DRAW-2026-11-16',
        customerName: 'เจ๊หมวย (สาย A)',
        sender: 'bot',
        type: 'text',
        text: `✅ รับโพย เจ๊หมวย (สาย A) — รอบที่ 3\n• 154 = 22×22 (44฿) 🔒 [เลขอั้น จ่าย 50%]\n• 426 = 22 บาท 🟢 [จ่ายเต็ม 100%]\n💰 ยอดรอบนี้: ${muayR3Total.toLocaleString()} บาท\n📊 ยอดสะสมรวมของเจ๊หมวย (รวม 3 รอบ): ${(muayR1Total + muayR2Total + muayR3Total).toLocaleString()} บาท`,
        timestamp: tMuayRound3
      }
    ]
  };
}

function normalizeSlipVerificationStatus(slip) {
  if (isPendingOcrStatus(slip.status)) {
    slip.humanApproved = false;
    return slip;
  }
  const revCount = Number(slip.reviewCount) || 0;
  if (revCount > 0) {
    slip.status = 'needs_review';
    slip.humanApproved = false;
  } else if (slip.humanApproved === true) {
    slip.status = 'human_verified';
    slip.humanApproved = true;
    slip.approvedBy = slip.approvedBy || 'แอดมิน';
    slip.approvedAt = slip.approvedAt || slip.createdAt;
  } else {
    slip.status = 'ai_passed';
    slip.humanApproved = false;
    slip.approvedBy = null;
    slip.approvedAt = null;
  }
  return slip;
}

let dbCache = null;
let lastHeartbeatPersistAt = 0;

function normalizeDrawsList(draws) {
  if (!Array.isArray(draws) || draws.length === 0) return false;
  let changed = false;
  for (const d of draws) {
    if (d && typeof d.title === 'string') {
      const cleaned = d.title.replace(/\s*\(งวดหน้า\)\s*/g, ' ').trim();
      if (cleaned !== d.title) {
        d.title = cleaned;
        changed = true;
      }
    }
  }
  const sorted = draws.slice().sort((a, b) =>
    String(b?.drawDate || '').localeCompare(String(a?.drawDate || ''))
  );
  for (let i = 0; i < sorted.length; i += 1) {
    if (sorted[i] !== draws[i]) {
      changed = true;
      break;
    }
  }
  if (changed) {
    draws.splice(0, draws.length, ...sorted);
  }
  return changed;
}

function loadDb() {
  if (dbCache) {
    return dbCache;
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = buildInitialDb();
    saveDb(initial);
    return dbCache;
  }

  let db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {
    console.error('CRITICAL: Failed to parse db.json:', e.message);
    try {
      fs.copyFileSync(DB_FILE, `${DB_FILE}.corrupt.${Date.now()}.bak`);
    } catch {}
    const err = new Error('Database read error (refusing to overwrite db.json)');
    err.statusCode = 500;
    throw err;
  }

  if (!db || !Array.isArray(db.draws) || db.draws.length === 0) {
    const err = new Error('Database integrity check failed (empty draws)');
    err.statusCode = 500;
    throw err;
  }

  db.settings = db.settings || {};
  let needsSave = false;
  if (!db.settings.ocrPriorityMode) {
    db.settings.ocrPriorityMode = 'api_primary';
    needsSave = true;
  }
  if (!db.settings.ocrPipelineMode) {
    db.settings.ocrPipelineMode = 'fast_two_stage';
    needsSave = true;
  }
  if (!db.settings.geminiModel || db.settings.geminiModel === 'gemini-2.5-pro') {
    db.settings.geminiModel = 'gemini-3.1-pro-preview';
    needsSave = true;
  } else if (db.settings.geminiModel === 'gemini-2.5-flash') {
    db.settings.geminiModel = 'gemini-3-flash-preview';
    needsSave = true;
  }
  if (!antigravityLastSeenAt && db.antigravityLastSeenAt) {
    antigravityLastSeenAt = Number(db.antigravityLastSeenAt) || 0;
  }
  if (Array.isArray(db.slips)) {
    db.slips.forEach(normalizeSlipVerificationStatus);
  }
  if (normalizeDrawsList(db.draws)) {
    needsSave = true;
  }

  if (Array.isArray(db.users)) {
    for (const u of db.users) {
      if (u.password && !String(u.password).startsWith('scrypt:')) {
        u.password = hashPassword(u.password);
        needsSave = true;
      }
      if (!Number.isFinite(Number(u.tokenVersion)) || Number(u.tokenVersion) < 1) {
        u.tokenVersion = 1;
        needsSave = true;
      }
    }
  }
  // Clean up any leftover actorName accidentally saved inside settings previously
  if (db.settings && 'actorName' in db.settings) {
    delete db.settings.actorName;
    needsSave = true;
  }
  db.payments = Array.isArray(db.payments) ? db.payments : [];
  // Merge seeded global handwriting rules without invoking buildInitialDb()
  db.learnedRules = Array.isArray(db.learnedRules) ? db.learnedRules : [];
  for (const defRule of DEFAULT_LEARNED_RULES) {
    const exists = db.learnedRules.some(
      r => r.id === defRule.id || (r.wrongText === defRule.wrongText && r.customerName === defRule.customerName)
    );
    if (!exists) {
      db.learnedRules.push({ ...defRule });
      needsSave = true;
    }
  }

  dbCache = db;
  if (needsSave) {
    saveDb(db);
  }
  return dbCache;
}

function saveDb(db) {
  if (antigravityLastSeenAt) {
    db.antigravityLastSeenAt = antigravityLastSeenAt;
  }
  dbCache = db;
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

function recalculateSlipItems(slip, settings) {
  if (isPendingOcrStatus(slip.status)) return slip;
  const newItems = (slip.items || []).map(it => {
    const isExcluded = Boolean(it.excluded);
    const hadExplicitReview =
      !isExcluded &&
      Boolean(it.needsReview) &&
      (!Array.isArray(it.warnings) || it.warnings.length === 0 || Boolean(it.note));
    const parsed = parseAndValidateRow(
      {
        col: it.col || 1,
        row: it.row || 1,
        colHeader: it.colHeader || '',
        numText: it.numText || '',
        amtText: it.amtText || '',
        categoryHint: it.categoryHint || '3_top',
        note: it.note || '',
        needsReview: hadExplicitReview,
        confidence: it.confidence ?? 0.99
      },
      settings
    );
    return {
      ...parsed,
      excluded: isExcluded,
      needsReview: isExcluded ? false : parsed.needsReview,
      colHeader: it.colHeader || parsed.colHeader || '',
      categoryHint: parsed.categoryHint || it.categoryHint || '3_top',
      box2d: it.box2d || null,
      ocrOriginalNumText: it.ocrOriginalNumText || it.numText || parsed.numText,
      ocrOriginalAmtText: it.ocrOriginalAmtText || it.amtText || parsed.amtText
    };
  });
  slip.items = newItems;
  slip.totalItems = newItems.filter(i => !i.isEmpty && !i.excluded).length;
  slip.excludedCount = newItems.filter(i => !i.isEmpty && i.excluded).length;
  slip.totalMoney = Math.round(newItems.reduce((s, i) => s + (i.excluded ? 0 : (i.rowTotalMoney || 0)), 0) * 100) / 100;
  slip.reviewCount = newItems.filter(i => i.needsReview && !i.excluded).length;
  normalizeSlipVerificationStatus(slip);
  return slip;
}

const MAX_BODY_BYTES = 25 * 1024 * 1024;
const SMALL_JSON_LIMIT = 256 * 1024;
const MEDIUM_JSON_LIMIT = 1024 * 1024;

function safeJsonReviver(key, value) {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    return undefined;
  }
  return value;
}

function readRawBodyBuffer(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      const err = new Error('Payload Too Large');
      err.statusCode = 413;
      req.resume();
      return reject(err);
    }
    const chunks = [];
    let totalBytes = 0;
    let rejected = false;
    req.on('data', chunk => {
      if (rejected) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        rejected = true;
        const err = new Error('Payload Too Large');
        err.statusCode = 413;
        req.pause();
        return reject(err);
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    req.on('error', err => {
      if (!rejected) reject(err);
    });
  });
}

async function parseJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const buf = await readRawBodyBuffer(req, maxBytes);
  try {
    const raw = buf.toString('utf8');
    if (!raw) return {};
    const parsed = JSON.parse(raw, safeJsonReviver);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const err = new Error('Invalid JSON payload');
    err.statusCode = 400;
    throw err;
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

const GEMINI_OCR_CONCURRENCY = 6;
const geminiOcrQueue = [];
const geminiOcrActive = new Map();
let geminiOcrRunning = 0;

function resolveSlipImageAbsPath(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string' || !imageUrl.startsWith('/uploads/')) return null;
  const resolved = path.resolve(PUBLIC_DIR, imageUrl.replace(/^\/+/, ''));
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) return null;
  return resolved;
}

function buildAiQueueSnapshot(db) {
  const drawTitleMap = new Map((db.draws || []).map(d => [d.id, d.title || d.id]));
  const queuedOrderMap = new Map(geminiOcrQueue.map((q, idx) => [q.slipId, idx]));
  const pendingSlips = (db.slips || []).filter(s => isPendingOcrStatus(s.status));

  let runningCount = 0;
  let queuedGeminiCount = 0;
  let backupWaitingCount = 0;
  let stalledCount = 0;

  const rankOf = { running: 0, queued: 1, backup_waiting: 2, stalled: 3 };
  const items = pendingSlips.map(s => {
    const activeInfo = geminiOcrActive.get(s.id);
    let queueState = 'stalled';
    if (activeInfo) {
      queueState = 'running';
      runningCount += 1;
    } else if (queuedOrderMap.has(s.id)) {
      queueState = 'queued';
      queuedGeminiCount += 1;
    } else if (s.status === 'pending_antigravity') {
      queueState = 'backup_waiting';
      backupWaitingCount += 1;
    } else {
      queueState = 'stalled';
      stalledCount += 1;
    }

    return {
      slipId: s.id,
      drawId: s.drawId || '',
      drawTitle: drawTitleMap.get(s.drawId) || s.drawId || '',
      customerName: s.customerName || 'ไม่ระบุชื่อ',
      title: s.title || '',
      roundNumber: s.roundNumber || 1,
      createdAt: s.createdAt || null,
      imageUrl: s.imageUrl || '',
      status: s.status,
      modelUsed: s.modelUsed || '',
      queueState,
      startedAt: activeInfo ? activeInfo.startedAt : null,
      stageLabel: activeInfo ? (activeInfo.stageLabel || '') : '',
      queueOrder: queuedOrderMap.has(s.id) ? queuedOrderMap.get(s.id) : 999999
    };
  });

  items.sort((a, b) => {
    const ra = rankOf[a.queueState] ?? 9;
    const rb = rankOf[b.queueState] ?? 9;
    if (ra !== rb) return ra - rb;
    if (a.queueOrder !== b.queueOrder) return a.queueOrder - b.queueOrder;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });

  items.forEach((item, idx) => {
    item.queuePosition = idx + 1;
    delete item.queueOrder;
  });

  return {
    runningCount,
    queuedGeminiCount,
    backupWaitingCount,
    stalledCount,
    concurrency: GEMINI_OCR_CONCURRENCY,
    items
  };
}

async function processBackgroundGeminiOcrTask({ slipId, imageAbsPath }) {
  try {
    const db = loadDb();
    const slip = (db.slips || []).find(s => s.id === slipId);
    if (!slip || !isPendingOcrStatus(slip.status)) return;
    if (!imageAbsPath || !fs.existsSync(imageAbsPath)) return;

    const imgBuf = fs.readFileSync(imageAbsPath);
    const ocrResult = await analyzeSlipImage({
      base64Image: imgBuf.toString('base64'),
      settings: db.settings,
      learnedRules: db.learnedRules || [],
      customerName: slip.customerName,
      runnerLayout: db.runnerLayouts?.[slip.customerName] || null,
      allowDemoFallback: false,
      onStageChange: ({ stage, label }) => {
        const active = geminiOcrActive.get(slipId);
        if (active) {
          active.stage = stage;
          active.stageLabel = label;
          broadcastSseEvent('state_updated', { source: 'ocr_stage', slipId, stage });
        }
      }
    });

    const latestDb = loadDb();
    const targetSlip = (latestDb.slips || []).find(s => s.id === slipId);
    if (!targetSlip || !isPendingOcrStatus(targetSlip.status)) return;

    if (ocrResult && ocrResult.mode === 'live_gemini') {
      geminiApiExhaustedUntil = 0;
      lastGeminiError = '';

      const nonLotWebhook = detectNonLotteryOcrResult(ocrResult);
      if (nonLotWebhook.isNotLottery) {
        latestDb.slips = (latestDb.slips || []).filter(s => s.id !== slipId);
        if (isBankTransferOcrResult(ocrResult, nonLotWebhook.reason)) {
          const tsData = parseTransferSlipData(ocrResult, nonLotWebhook.reason);
          const payment = recordIncomingTransferSlip(latestDb, {
            customerName: targetSlip.customerName,
            fallbackDrawId: targetSlip.drawId,
            imageUrl: targetSlip.imageUrl,
            transferSlip: tsData,
            reason: nonLotWebhook.reason,
            source: 'line_slip',
            createdAt: targetSlip.createdAt
          });
          if (targetSlip.imageUrl) {
            const matchedDrawTitle =
              (latestDb.draws || []).find(d => d.id === payment.drawId)?.title || payment.drawId;
            for (const msg of latestDb.lineChats || []) {
              if (msg.imageUrl === targetSlip.imageUrl && msg.type === 'image') {
                msg.text = `💸 สลิปโอนเงิน ${payment.bankName || 'ธนาคาร'} ${payment.amount.toLocaleString()} ฿ → จับคู่เข้า ${matchedDrawTitle} (รอแอดมินยืนยัน)`;
                msg.paymentId = payment.id;
                msg.paymentDrawId = payment.drawId;
              }
            }
          }
          appendAuditLog(
            latestDb,
            targetSlip.customerName,
            'รับสลิปโอนเงินจาก LINE (รอตรวจ)',
            `พบสลิปโอนเงิน ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท จาก "${payment.customerName}"${payment.refNo ? ` (Ref: ${payment.refNo})` : ''}`
          );
          saveDb(latestDb);
          broadcastSseEvent('payment_received', {
            drawId: payment.drawId,
            paymentId: payment.id,
            customerName: payment.customerName,
            amount: payment.amount,
            bankName: payment.bankName
          });
          broadcastSseEvent('state_updated', {
            source: 'payment_received',
            drawId: payment.drawId,
            paymentId: payment.id
          });
          return;
        }
        if (targetSlip.imageUrl) {
          for (const msg of latestDb.lineChats || []) {
            if (msg.imageUrl === targetSlip.imageUrl && msg.type === 'image') {
              msg.text = `ส่งรูปภาพ (ไม่ใช่โพยหวย: ${nonLotWebhook.reason})`;
            }
          }
        }
        appendAuditLog(
          latestDb,
          targetSlip.customerName,
          'กรองรูปที่ไม่ใช่โพยหวยออกอัตโนมัติ',
          `ข้ามรูปจาก LINE ของ "${targetSlip.customerName}" เนื่องจากไม่ใช่โพยหวย (${nonLotWebhook.reason})`
        );
        saveDb(latestDb);
        broadcastSseEvent('state_updated', {
          source: 'non_lottery_skipped',
          drawId: targetSlip.drawId,
          slipId
        });
        return;
      }

      const items = (ocrResult.items || []).map(it => ({
        ...it,
        ocrOriginalNumText: it.ocrOriginalNumText || it.numText || '',
        ocrOriginalAmtText: it.ocrOriginalAmtText || it.amtText || '',
        box2d: it.box2d || null
      }));
      const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
      const maxColInSlip = items.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);
      const totalMoney = Math.round(items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0) * 100) / 100;
      const reviewCount = items.filter(i => i.needsReview).length;

      targetSlip.items = items;
      if (ocrResult.sheetDate) targetSlip.sheetDate = ocrResult.sheetDate;
      targetSlip.rotationDeg = Number(ocrResult.rotationNeededDeg) || targetSlip.rotationDeg || 0;
      targetSlip.tableBox = ocrResult.tableBox || targetSlip.tableBox || null;
      targetSlip.tableQuad = ocrResult.tableQuad || targetSlip.tableQuad || null;
      targetSlip.tableMids = ocrResult.tableMids || targetSlip.tableMids || null;
      targetSlip.colSplits = ocrResult.colSplits || targetSlip.colSplits || null;
      targetSlip.columnSubtotals = normalizeColumnSubtotals(ocrResult.columnSubtotals);
      targetSlip.rowsPerCol = Number(ocrResult.rowsPerCol) || maxRowInSlip;
      targetSlip.isGrid4x30 = maxColInSlip <= 4 && Math.max(maxRowInSlip, Number(ocrResult.rowsPerCol) || 0) >= 25;
      targetSlip.status = reviewCount > 0 ? 'needs_review' : 'ai_passed';
      targetSlip.humanApproved = false;
      targetSlip.approvedBy = null;
      targetSlip.approvedAt = null;
      targetSlip.modelUsed = ocrResult.modelUsed;
      targetSlip.ocrMode = ocrResult.mode;
      targetSlip.usage = ocrResult.usage;
      targetSlip.totalItems = items.filter(i => !i.isEmpty).length;
      targetSlip.totalMoney = totalMoney;
      targetSlip.reviewCount = reviewCount;
      recordGeminiUsageDeduction(latestDb, ocrResult);

      appendAuditLog(
        latestDb,
        targetSlip.customerName,
        'รับโพยรูปจาก LINE (Gemini API)',
        `อ่านโพยรูปของ "${targetSlip.customerName}" (รอบที่ ${targetSlip.roundNumber || 1}) ด้วย ${ocrResult.modelUsed} จำนวน ${targetSlip.totalItems} รายการ ยอด ${totalMoney.toLocaleString()} บาท`
      );
      saveDb(latestDb);
      broadcastSseEvent('ocr_completed', {
        drawId: targetSlip.drawId,
        slipId: targetSlip.id,
        customerName: targetSlip.customerName,
        totalItems: targetSlip.totalItems,
        totalMoney: targetSlip.totalMoney
      });
    }
  } catch (err) {
    const errMsg = sanitizeErrorText(err?.message || 'API Error').slice(0, 140);
    lastGeminiError = errMsg;
    if (/429|quota|RESOURCE_EXHAUSTED|rate.?limit|billing|exceeded/i.test(errMsg)) {
      geminiApiExhaustedUntil = Date.now() + 30 * 60 * 1000;
    }
    console.error('Background Gemini OCR error:', errMsg);
    try {
      const dbErr = loadDb();
      const targetSlip = (dbErr.slips || []).find(s => s.id === slipId);
      const priorityMode = dbErr.settings?.ocrPriorityMode || 'api_primary';
      if (targetSlip && isPendingOcrStatus(targetSlip.status)) {
        if (priorityMode === 'api_primary' || priorityMode === 'auto_hybrid') {
          targetSlip.status = 'pending_antigravity';
          targetSlip.ocrMode = 'antigravity_backup';
          targetSlip.modelUsed = 'antigravity-agent (Backup หลัง API เต็ม/ขัดข้อง)';
          appendAuditLog(
            dbErr,
            'ระบบสลับ AI อัตโนมัติ',
            'สลับใช้ Antigravity Backup',
            `ส่งบิล ${targetSlip.id} ("${targetSlip.customerName}") ให้ Antigravity อ่านแทนเนื่องจาก Gemini API ขัดข้อง/โควต้าเต็ม (${errMsg.slice(0, 80)})`
          );
        } else {
          targetSlip.status = 'needs_review';
          targetSlip.ocrMode = 'gemini_error';
          targetSlip.modelUsed = `Gemini API ขัดข้อง (${errMsg.slice(0, 60)})`;
        }
        saveDb(dbErr);
        broadcastSseEvent('state_updated', { source: 'ocr_fallback', drawId: targetSlip.drawId, slipId });
      }
    } catch {}
  }
}

function drainGeminiOcrQueue() {
  while (geminiOcrRunning < GEMINI_OCR_CONCURRENCY && geminiOcrQueue.length > 0) {
    const task = geminiOcrQueue.shift();
    geminiOcrRunning += 1;
    geminiOcrActive.set(task.slipId, { slipId: task.slipId, startedAt: new Date().toISOString() });
    broadcastSseEvent('state_updated', { source: 'ocr_started', slipId: task.slipId });
    processBackgroundGeminiOcrTask(task)
      .catch(() => {})
      .finally(() => {
        geminiOcrActive.delete(task.slipId);
        geminiOcrRunning -= 1;
        drainGeminiOcrQueue();
      });
  }
}

function enqueueBackgroundGeminiOcr(slipId, imageAbsPath) {
  if (!slipId || !imageAbsPath) return false;
  if (geminiOcrActive.has(slipId) || geminiOcrQueue.some(q => q.slipId === slipId)) {
    return false;
  }
  geminiOcrQueue.push({ slipId, imageAbsPath, enqueuedAt: new Date().toISOString() });
  setImmediate(drainGeminiOcrQueue);
  return true;
}

function removeSlipFromGeminiQueue(slipId) {
  if (!slipId) return;
  for (let i = geminiOcrQueue.length - 1; i >= 0; i--) {
    if (geminiOcrQueue[i].slipId === slipId) {
      geminiOcrQueue.splice(i, 1);
    }
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    if (pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (/\/\.(?!well-known)/.test(pathname) || /\.(php|asp|aspx|jsp|cgi)$/i.test(pathname)) {
      res.writeHead(404);
      return res.end('Not Found');
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        status: 'ok',
        uptime: Math.round(process.uptime())
      });
    }

    // Strict Auth Gate + CSRF Origin Verification for all private /api/* endpoints
    const isPublicApi =
      (req.method === 'GET' && pathname === '/api/auth/me') ||
      (req.method === 'POST' && pathname === '/api/auth/login') ||
      (req.method === 'POST' && pathname === '/api/auth/logout') ||
      (req.method === 'POST' && pathname === '/api/public/rules-quiz') ||
      (req.method === 'POST' && pathname === '/api/public/rules-quiz-2') ||
      (req.method === 'POST' && pathname === '/api/line/webhook');

    if (pathname.startsWith('/api/') && !isPublicApi) {
      if (pathname.startsWith('/api/antigravity/') || pathname === '/api/slips/recalculate-all') {
        if (!isAuthorizedAntigravityReq(req)) {
          return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
        }
      } else if (!getFreshSessionUser(req)) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
    }

    if (
      pathname.startsWith('/api/') &&
      ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) &&
      !pathname.startsWith('/api/line/webhook') &&
      !pathname.startsWith('/api/antigravity/')
    ) {
      const originHeader = req.headers.origin;
      if (originHeader && req.headers.host) {
        try {
          if (new URL(originHeader).host !== req.headers.host) {
            return sendJson(res, 403, { ok: false, error: 'Forbidden cross-origin request' });
          }
        } catch {
          return sendJson(res, 403, { ok: false, error: 'Invalid Origin header' });
        }
      }
    }

    const servePublicQuizHtml = htmlFile => {
      const quizHtmlPath = path.join(PUBLIC_DIR, htmlFile);
      if (!fs.existsSync(quizHtmlPath)) return false;
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex'
      });
      fs.createReadStream(quizHtmlPath).pipe(res);
      return true;
    };

    if (req.method === 'GET' && (pathname === '/q/rules-check' || pathname === '/q/rules-check/')) {
      if (servePublicQuizHtml('rules-quiz.html')) return;
    }

    if (req.method === 'GET' && (pathname === '/q/rules-check-2' || pathname === '/q/rules-check-2/')) {
      if (servePublicQuizHtml('rules-quiz-2.html')) return;
    }

    const handlePublicQuizSubmit = async (targetFile, auditTitle) => {
      const clientIp = getClientIp(req);
      if (isQuizRateLimited(clientIp)) {
        return sendJson(res, 429, { ok: false, error: 'ส่งแบบสอบถามถี่เกินไป กรุณารอสักครู่แล้วลองใหม่' });
      }
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      if (!body || typeof body !== 'object' || !body.answers || typeof body.answers !== 'object') {
        return sendJson(res, 400, { ok: false, error: 'ข้อมูลคำตอบไม่ถูกต้อง' });
      }
      recordQuizSubmit(clientIp);
      const respondentName = String(body.respondentName || '').trim().slice(0, 80);
      const extraNote = String(body.extraNote || '').trim().slice(0, 500);
      const summaryText = String(body.summaryText || '').trim().slice(0, 3000);
      const answers = sanitizeQuizValue(body.answers);

      const entry = {
        id: `QUIZ-${Date.now()}`,
        submittedAt: new Date().toISOString(),
        respondentName: respondentName || 'เจ้าของร้าน',
        answers,
        extraNote,
        summaryText
      };
      const list = loadJsonList(targetFile);
      list.unshift(entry);
      if (list.length > 100) list.length = 100;
      saveJsonList(targetFile, list);

      try {
        const db = loadDb();
        appendAuditLog(
          db,
          entry.respondentName,
          auditTitle,
          `บันทึกคำตอบเรียบร้อย (${entry.id})`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'rules_quiz' });
      } catch {}

      return sendJson(res, 200, {
        ok: true,
        id: entry.id,
        submittedAt: entry.submittedAt,
        summaryText: entry.summaryText
      });
    };

    if (req.method === 'POST' && pathname === '/api/public/rules-quiz') {
      return handlePublicQuizSubmit(RULES_QUIZ_FILE, 'ตอบแบบสอบถามกติกาหวย');
    }

    if (req.method === 'POST' && pathname === '/api/public/rules-quiz-2') {
      return handlePublicQuizSubmit(RULES_QUIZ_2_FILE, 'ตอบแบบสอบถามกติกาหวย (รอบ 2)');
    }

    if (req.method === 'GET' && pathname === '/api/antigravity/rules-quiz') {
      const list = loadJsonList(RULES_QUIZ_FILE);
      return sendJson(res, 200, {
        ok: true,
        count: list.length,
        latest: list[0] || null,
        submissions: list
      });
    }

    if (req.method === 'GET' && pathname === '/api/antigravity/rules-quiz-2') {
      const list = loadJsonList(RULES_QUIZ_2_FILE);
      return sendJson(res, 200, {
        ok: true,
        count: list.length,
        latest: list[0] || null,
        submissions: list
      });
    }

    // API: Real-Time Server-Sent Events Stream (SSE)
    if (req.method === 'GET' && pathname === '/api/events') {
      const sseUser = getFreshSessionUser(req);
      if (!sseUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      if (sseClients.size >= 100) {
        const oldest = sseClients.values().next().value;
        if (oldest) {
          sseClients.delete(oldest);
          try { oldest.res.end(); } catch {}
        }
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex'
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
      const clientEntry = {
        res,
        userId: sseUser.id,
        role: sseUser.role,
        allowedTabs: sseUser.allowedTabs,
        tokenVersion: Number(sseUser.tv) || 1
      };
      sseClients.add(clientEntry);
      const cleanupSse = () => sseClients.delete(clientEntry);
      req.on('close', cleanupSse);
      res.on('error', cleanupSse);
      return;
    }

    // API: Get State for the selected Draw Period
    if (req.method === 'GET' && pathname === '/api/state') {
      const db = loadDb();
      const sessionUser = getFreshSessionUser(req, db);
      if (!sessionUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const isAdminUser = sessionUser.role === 'admin';
      const canDashboard = hasTabPermission(sessionUser, 'tab-dashboard');
      const canLine = hasTabPermission(sessionUser, 'tab-line');
      const canInspector = hasTabPermission(sessionUser, 'tab-inspector');
      const canLayoff = hasTabPermission(sessionUser, 'tab-layoff');
      const canWinners = hasTabPermission(sessionUser, 'tab-winners');
      const canPayments = hasTabPermission(sessionUser, 'tab-payments');
      const canRestricted = hasTabPermission(sessionUser, 'tab-restricted');
      const canSeeSlips = canDashboard || canInspector || canLine;
      const canSeeAgg = canDashboard || canLayoff;
      const canSeeWin = canWinners || canPayments;
      const requestedDrawId = parsedUrl.searchParams.get('drawId') || db.currentDrawId || db.draws[0].id;
      const currentDraw = db.draws.find(d => d.id === requestedDrawId) || db.draws[0];

      // Sort slips chronologically to ensure roundNumber is sequential per customer
      const rawDrawSlips = db.slips
        .filter(s => (s.drawId || 'DRAW-2026-11-16') === currentDraw.id)
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

      // Collect customer text messages in this draw to backfill rawText for existing LINE text slips
      const customerTextChats = (db.lineChats || []).filter(
        c => c.sender === 'customer' && c.type === 'text' && (!c.drawId || c.drawId === currentDraw.id)
      );

      function resolveSlipRawText(s) {
        if (typeof s.rawText === 'string' && s.rawText.trim()) return s.rawText;
        if (s.imageUrl) return '';
        const name = String(s.customerName || '');
        const exact = customerTextChats.find(
          c => c.customerName === name && c.timestamp === s.createdAt
        );
        if (exact && exact.text) return String(exact.text);
        const tsSlip = new Date(s.createdAt).getTime();
        if (!Number.isFinite(tsSlip)) return '';
        let best = null;
        let bestDiff = 60001;
        for (const c of customerTextChats) {
          if (c.customerName !== name || !c.text) continue;
          const tsChat = new Date(c.timestamp).getTime();
          if (!Number.isFinite(tsChat)) continue;
          const diff = Math.abs(tsChat - tsSlip);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = c;
          }
        }
        return best ? String(best.text) : '';
      }

      const roundCounter = {};
      const drawSlips = rawDrawSlips.map(s => {
        roundCounter[s.customerName] = (roundCounter[s.customerName] || 0) + 1;
        const roundNumber = s.roundNumber || roundCounter[s.customerName];

        let full100Money = 0;
        let half50Money = 0;
        const restrictedHits = [];

        for (const it of s.items || []) {
          if (it.isEmpty || it.excluded || !it.baseNumber) continue;
          const ev = evaluateNumberRestriction(it.baseNumber, s.createdAt, currentDraw.restrictedNumbers);
          if (ev.payoutPercentForThisSlip === 100) {
            full100Money += it.rowTotalMoney || 0;
          } else {
            half50Money += it.rowTotalMoney || 0;
            restrictedHits.push(it.baseNumber);
          }
        }

        const subCheck = computeColumnSubtotalChecks(s);

        return {
          ...s,
          rawText: resolveSlipRawText(s),
          roundNumber,
          full100Money,
          half50Money,
          restrictedHits: Array.from(new Set(restrictedHits)),
          columnSubtotalChecks: subCheck.checks,
          subtotalMismatchCount: subCheck.mismatches.length,
          excludedCount: (s.items || []).filter(i => !i.isEmpty && i.excluded).length,
          humanApproved: Boolean(s.humanApproved),
          approvedBy: s.approvedBy || null,
          approvedAt: s.approvedAt || null,
          status:
            isPendingOcrStatus(s.status)
              ? s.status
              : (s.reviewCount || 0) > 0
                ? 'needs_review'
                : s.humanApproved
                  ? 'human_verified'
                  : 'ai_passed'
        };
      });

      const round2 = v => Math.round((Number(v) || 0) * 100) / 100;
      const drawLayoffs = (db.layoffs || []).filter(l => (l.drawId || currentDraw.id) === currentDraw.id);
      const approvedDrawSlips = drawSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
      const unapprovedDrawSlips = drawSlips.filter(s => !s.humanApproved || isPendingOcrStatus(s.status));
      const unapprovedMoney = round2(unapprovedDrawSlips.reduce((sum, s) => sum + (s.totalMoney || 0), 0));
      const totalAllSlipsMoney = round2(drawSlips.reduce((sum, s) => sum + (s.totalMoney || 0), 0));

      // Condition: บิลต้องได้รับการยืนยันการตรวจ OCR (humanApproved) ก่อนจึงจะนำตัวเลขเข้า Pool
      const aggregated = aggregateSlips(approvedDrawSlips, db.settings, currentDraw.restrictedNumbers, drawLayoffs);
      const winnerCheck = checkDrawWinners(approvedDrawSlips, currentDraw, db.settings, drawLayoffs);
      const totalGrandMoney = round2(approvedDrawSlips.reduce((sum, s) => sum + (s.totalMoney || 0), 0));
      const totalFull100Money = round2(aggregated.reduce((sum, a) => sum + (a.fullPayout100Amt || 0), 0));
      const totalHalf50Money = round2(aggregated.reduce((sum, a) => sum + (a.halfPayout50Amt || 0), 0));
      const totalSentToDealerMoney = round2(aggregated.reduce((sum, a) => sum + (a.alreadySentAmt || 0), 0));
      const totalKeptByUsMoney = round2(aggregated.reduce((sum, a) => sum + Math.max(0, (a.totalAmt || 0) - (a.alreadySentAmt || 0)), 0));
      const totalNewPendingMoney = totalKeptByUsMoney;
      const pendingNumbersCount = aggregated.filter(a => (a.totalAmt || 0) - (a.alreadySentAmt || 0) > 0).length;

      // Group customer summary for "เด็กโพย 1 คน ส่งหลายรอบ"
      const customerMap = new Map();
      for (const s of drawSlips) {
        if (!customerMap.has(s.customerName)) {
          customerMap.set(s.customerName, {
            customerName: s.customerName,
            slipCount: 0,
            beforeCutoffRounds: 0,
            afterCutoffRounds: 0,
            totalItems: 0,
            totalMoney: 0,
            full100Money: 0,
            half50Money: 0,
            latestAt: s.createdAt,
            slips: []
          });
        }
        const c = customerMap.get(s.customerName);
        c.slipCount += 1;
        if (s.half50Money > 0) c.afterCutoffRounds += 1;
        else c.beforeCutoffRounds += 1;
        c.totalItems += s.totalItems || 0;
        c.totalMoney += s.totalMoney || 0;
        c.full100Money += s.full100Money || 0;
        c.half50Money += s.half50Money || 0;
        c.latestAt = s.createdAt;
        c.slips.push({
          id: s.id,
          roundNumber: s.roundNumber,
          title: s.title,
          createdAt: s.createdAt,
          totalItems: s.totalItems,
          totalMoney: s.totalMoney,
          full100Money: s.full100Money,
          half50Money: s.half50Money,
          restrictedHits: s.restrictedHits,
          reviewCount: s.reviewCount || 0,
          status: s.status,
          humanApproved: Boolean(s.humanApproved),
          approvedBy: s.approvedBy || null,
          approvedAt: s.approvedAt || null,
          source: s.source
        });
      }

      const drawLineChats = (db.lineChats || []).filter(m => (m.drawId || currentDraw.id) === currentDraw.id);
      const lineReadAt = db.lineReadAt || {};
      const unreadSendersSet = new Set();
      let unreadLineMessagesCount = 0;
      const lineCustomerNames = new Set();
      for (const s of drawSlips) {
        const cname = String(s.customerName || '').trim();
        if (cname) lineCustomerNames.add(cname);
      }
      for (const m of drawLineChats) {
        const cname = String(m.customerName || '').trim();
        if (!cname) continue;
        lineCustomerNames.add(cname);
        if (m.sender !== 'customer') continue;
        const readTs = lineReadAt[cname] ? new Date(lineReadAt[cname]).getTime() : 0;
        const msgTs = m.timestamp ? new Date(m.timestamp).getTime() : 0;
        if (msgTs > readTs) {
          unreadLineMessagesCount += 1;
          unreadSendersSet.add(cname);
        }
      }
      const lineReplyTargets = {};
      for (const cname of lineCustomerNames) {
        lineReplyTargets[cname] = Boolean(resolveLineTargetIdForCustomer(db, cname));
      }
      const lineAccessToken = (db.settings.lineChannelAccessToken || process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      const hasLineAccessToken = Boolean(lineAccessToken);
      const lineQuota = await getLineQuotaStatus(lineAccessToken);

      // Compute Payment Settlements, Pending Verification Queue, Known Customers, & Cross-Draw Unpaid Summary
      const allPayments = Array.isArray(db.payments) ? db.payments : [];
      const drawPayments = allPayments
        .filter(p => p.drawId === currentDraw.id)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

      const knownCustomersSet = new Set();
      for (const s of db.slips || []) {
        const cn = String(s.customerName || '').trim();
        if (cn && !s.isTrainingOnly) knownCustomersSet.add(cn);
      }
      for (const p of allPayments) {
        const cn = String(p.customerName || '').trim();
        if (cn) knownCustomersSet.add(cn);
      }
      for (const m of db.lineChats || []) {
        const cn = String(m.customerName || '').trim();
        if (cn) knownCustomersSet.add(cn);
      }
      for (const cn of Object.keys(db.lineContacts || {})) {
        if (cn.trim()) knownCustomersSet.add(cn.trim());
      }
      const knownCustomers = Array.from(knownCustomersSet).sort((a, b) => a.localeCompare(b, 'th'));

      const winPrizeMap = new Map();
      for (const rw of winnerCheck?.winnersByRunner || []) {
        winPrizeMap.set(rw.customerName, round2((winPrizeMap.get(rw.customerName) || 0) + (Number(rw.totalPrize) || 0)));
      }

      const settlementRunnerNames = new Set();
      for (const c of customerMap.values()) settlementRunnerNames.add(c.customerName);
      for (const p of drawPayments) {
        if (p.customerName) settlementRunnerNames.add(p.customerName);
      }

      const runnerSettlements = [];
      for (const cname of settlementRunnerNames) {
        const cInfo = customerMap.get(cname);
        const approvedBet = round2(
          (cInfo?.slips || [])
            .filter(sl => Boolean(sl.humanApproved) && !isPendingOcrStatus(sl.status))
            .reduce((sum, sl) => sum + (Number(sl.totalMoney) || 0), 0)
        );
        const unapprovedBet = round2(
          (cInfo?.slips || [])
            .filter(sl => !sl.humanApproved || isPendingOcrStatus(sl.status))
            .reduce((sum, sl) => sum + (Number(sl.totalMoney) || 0), 0)
        );
        const totalWinPrize = round2(winPrizeMap.get(cname) || 0);
        const netBalanceDue = round2(approvedBet - totalWinPrize);

        const custPay = drawPayments.filter(p => p.customerName === cname);
        const confirmedList = custPay.filter(p => p.status === 'confirmed');
        const pendingList = custPay.filter(p => p.status === 'pending');
        const confirmedPaid = round2(confirmedList.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
        const pendingPaid = round2(pendingList.reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
        const remainingDue = round2(netBalanceDue - confirmedPaid);

        let payStatus = 'unpaid';
        if (remainingDue < -0.01) {
          payStatus = 'payout_due';
        } else if (Math.abs(remainingDue) <= 0.01) {
          payStatus = confirmedPaid > 0 || approvedBet > 0 || totalWinPrize > 0 ? 'settled' : 'pending_verify';
          if (approvedBet === 0 && totalWinPrize === 0 && pendingList.length > 0) payStatus = 'pending_verify';
        } else if (pendingList.length > 0 && confirmedPaid === 0) {
          payStatus = 'pending_verify';
        } else if (confirmedPaid > 0) {
          payStatus = 'partial';
        }

        runnerSettlements.push({
          customerName: cname,
          slipCount: cInfo?.slipCount || 0,
          approvedBet,
          unapprovedBet,
          totalWinPrize,
          netBalanceDue,
          confirmedPaid,
          pendingPaid,
          confirmedCount: confirmedList.length,
          pendingCount: pendingList.length,
          remainingDue,
          status: payStatus
        });
      }
      runnerSettlements.sort((a, b) => b.remainingDue - a.remainingDue || b.pendingPaid - a.pendingPaid || a.customerName.localeCompare(b.customerName, 'th'));

      const pendingInDrawList = drawPayments.filter(p => p.status === 'pending');
      const confirmedInDrawList = drawPayments.filter(p => p.status === 'confirmed');
      const pendingByDrawMap = new Map();
      let pendingCountAllDraws = 0;
      for (const p of allPayments) {
        if (p.status !== 'pending') continue;
        pendingCountAllDraws += 1;
        const dObj = db.draws.find(d => d.id === p.drawId);
        if (!pendingByDrawMap.has(p.drawId)) {
          pendingByDrawMap.set(p.drawId, {
            drawId: p.drawId,
            drawTitle: dObj?.title || p.drawId,
            count: 0,
            totalAmount: 0
          });
        }
        const entry = pendingByDrawMap.get(p.drawId);
        entry.count += 1;
        entry.totalAmount = round2(entry.totalAmount + (Number(p.amount) || 0));
      }

      const otherDrawsUnpaidSummary = [];
      const customerUnpaidAcrossDraws = {};
      const sortedOtherDraws = (db.draws || [])
        .filter(d => d.id !== currentDraw.id)
        .slice()
        .sort((a, b) => String(b.drawDate || '').localeCompare(String(a.drawDate || '')))
        .slice(0, 6);
      for (const d of sortedOtherDraws) {
        const dSlips = (db.slips || []).filter(s => (s.drawId || 'DRAW-2026-11-16') === d.id && !s.isTrainingOnly);
        const dApproved = dSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
        const dPendingPay = allPayments.filter(p => p.drawId === d.id && p.status === 'pending');
        const dConfirmedPay = allPayments.filter(p => p.drawId === d.id && p.status === 'confirmed');
        if (dSlips.length === 0 && dPendingPay.length === 0) continue;

        let dWin = 0;
        const dWinByRunner = new Map();
        if (d.winningResult?.firstPrize) {
          const dLayoffs = (db.layoffs || []).filter(l => (l.drawId || d.id) === d.id);
          const dWc = checkDrawWinners(dApproved, d, db.settings, dLayoffs);
          dWin = round2(dWc.financialSummary?.totalCustomerPayout || 0);
          for (const rw of dWc?.winnersByRunner || []) {
            dWinByRunner.set(
              rw.customerName,
              round2((dWinByRunner.get(rw.customerName) || 0) + (Number(rw.totalPrize) || 0))
            );
          }
        }
        const dBet = round2(dApproved.reduce((s, x) => s + (Number(x.totalMoney) || 0), 0));
        const dPaid = round2(dConfirmedPay.reduce((s, p) => s + (Number(p.amount) || 0), 0));
        const dRemaining = round2(Math.max(0, dBet - dWin - dPaid));
        const runnersInD = new Set([
          ...dSlips.map(s => String(s.customerName || '').trim()).filter(Boolean),
          ...dPendingPay.map(p => String(p.customerName || '').trim()).filter(Boolean),
          ...dConfirmedPay.map(p => String(p.customerName || '').trim()).filter(Boolean)
        ]);
        for (const cname of runnersInD) {
          const cAllSlips = dSlips.filter(s => String(s.customerName || '').trim() === cname);
          const cAppSlips = cAllSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
          const cUnappSlips = cAllSlips.filter(s => !s.humanApproved || isPendingOcrStatus(s.status));
          const cApprovedBet = round2(cAppSlips.reduce((s, x) => s + (Number(x.totalMoney) || 0), 0));
          const cUnapprovedBet = round2(cUnappSlips.reduce((s, x) => s + (Number(x.totalMoney) || 0), 0));
          const cWin = round2(dWinByRunner.get(cname) || 0);
          const cConfirmedPaid = round2(
            dConfirmedPay.filter(p => p.customerName === cname).reduce((s, p) => s + (Number(p.amount) || 0), 0)
          );
          const cPendingList = dPendingPay.filter(p => p.customerName === cname);
          const cPendingAmt = round2(cPendingList.reduce((s, p) => s + (Number(p.amount) || 0), 0));
          const cRemaining = round2(cApprovedBet - cWin - cConfirmedPaid);
          if (cRemaining > 0.01 || cPendingList.length > 0 || cUnappSlips.length > 0) {
            if (!customerUnpaidAcrossDraws[cname]) customerUnpaidAcrossDraws[cname] = [];
            customerUnpaidAcrossDraws[cname].push({
              drawId: d.id,
              drawTitle: d.title,
              drawDate: d.drawDate,
              approvedBet: cApprovedBet,
              unapprovedBet: cUnapprovedBet,
              unapprovedCount: cUnappSlips.length,
              confirmedPaid: cConfirmedPaid,
              pendingCount: cPendingList.length,
              pendingAmount: cPendingAmt,
              remainingDue: cRemaining
            });
          }
        }
        if (dRemaining > 0 || dPendingPay.length > 0 || dSlips.some(s => !s.humanApproved)) {
          otherDrawsUnpaidSummary.push({
            drawId: d.id,
            drawTitle: d.title,
            drawDate: d.drawDate,
            runnersCount: runnersInD.size,
            slipsCount: dSlips.length,
            unapprovedCount: dSlips.filter(s => !s.humanApproved || isPendingOcrStatus(s.status)).length,
            pendingPaymentsCount: dPendingPay.length,
            pendingPaymentsAmount: round2(dPendingPay.reduce((s, p) => s + (Number(p.amount) || 0), 0)),
            totalRemainingDue: dRemaining
          });
        }
      }

      const paymentImageMap = {};
      for (const p of allPayments) {
        if (!p.imageUrl || p.status === 'rejected') continue;
        if (!paymentImageMap[p.imageUrl]) {
          paymentImageMap[p.imageUrl] = {
            paymentId: p.id,
            drawId: p.drawId,
            status: p.status,
            amount: p.amount,
            bankName: p.bankName || ''
          };
        }
      }

      const paymentSummary = {
        totalNetDue: round2(runnerSettlements.reduce((s, r) => s + Math.max(0, r.netBalanceDue), 0)),
        totalConfirmedPaid: round2(confirmedInDrawList.reduce((s, p) => s + (Number(p.amount) || 0), 0)),
        totalPendingAmount: round2(pendingInDrawList.reduce((s, p) => s + (Number(p.amount) || 0), 0)),
        pendingCountInDraw: pendingInDrawList.length,
        pendingCountAllDraws,
        totalRemainingDue: round2(runnerSettlements.filter(r => r.remainingDue > 0).reduce((s, r) => s + r.remainingDue, 0)),
        totalPayoutRefundDue: round2(runnerSettlements.filter(r => r.remainingDue < 0).reduce((s, r) => s + Math.abs(r.remainingDue), 0)),
        settledRunnersCount: runnerSettlements.filter(r => r.status === 'settled').length,
        totalRunnersCount: runnerSettlements.length
      };

      const sanitizeDrawForUser = d => {
        if (!d) return d;
        const out = {
          id: d.id,
          title: d.title,
          drawDate: d.drawDate,
          status: d.status
        };
        if (canRestricted || canDashboard || canLayoff || canWinners || canInspector || canLine) {
          out.restrictedNumbers = d.restrictedNumbers || [];
        }
        if (canRestricted) {
          out.restrictedAttachments = d.restrictedAttachments || [];
        }
        if (canSeeWin && d.winningResult) {
          out.winningResult = d.winningResult;
        }
        return out;
      };

      const sanitizedCurrentDraw = sanitizeDrawForUser(currentDraw);
      const sanitizedDraws = (db.draws || []).map(sanitizeDrawForUser);
      const aiQueueSnap = canSeeSlips ? buildAiQueueSnapshot(db) : null;

      return sendJson(res, 200, {
        currentDrawId: currentDraw.id,
        currentDraw: sanitizedCurrentDraw,
        draws: sanitizedDraws,
        upcomingGloDraws: isAdminUser ? getUpcomingGloDraws(db.draws, 16) : [],
        settings: sanitizeSettings(db.settings),
        antigravityStatus: {
          online: isAntigravityOnline(),
          lastSeenAt: antigravityLastSeenAt ? new Date(antigravityLastSeenAt).toISOString() : null,
          priorityMode: db.settings.ocrPriorityMode || 'api_primary',
          pipelineMode: ['flash_only', 'fast_two_stage', 'pro_only'].includes(db.settings.ocrPipelineMode)
            ? db.settings.ocrPipelineMode
            : 'fast_two_stage',
          activeEngine: resolveActiveAiEngine(db),
          geminiApiExhausted: isGeminiApiQuotaCoolingDown(),
          geminiExhaustedUntil: isGeminiApiQuotaCoolingDown() ? new Date(geminiApiExhaustedUntil).toISOString() : null,
          lastGeminiError: isAdminUser || canInspector ? lastGeminiError : '',
          hasApiKey: Boolean((db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim()),
          pendingQueueCount: canSeeSlips ? (db.slips || []).filter(s => isPendingOcrStatus(s.status)).length : 0,
          pendingGeminiCount: canSeeSlips ? (db.slips || []).filter(s => s.status === 'pending_gemini').length : 0,
          pendingAntigravityCount: canSeeSlips ? (db.slips || []).filter(s => s.status === 'pending_antigravity').length : 0,
          runningCount: aiQueueSnap ? aiQueueSnap.runningCount : 0,
          queuedGeminiCount: aiQueueSnap ? aiQueueSnap.queuedGeminiCount : 0,
          backupWaitingCount: aiQueueSnap ? aiQueueSnap.backupWaitingCount : 0,
          stalledCount: aiQueueSnap ? aiQueueSnap.stalledCount : 0,
          concurrency: GEMINI_OCR_CONCURRENCY,
          pendingQueueItems: aiQueueSnap ? aiQueueSnap.items : []
        },
        sessionUser,
        users: isAdminUser ? sanitizeUsers(db.users) : (sessionUser ? [resolvePublicUser(sessionUser)] : []),
        auditLogs: isAdminUser ? (db.auditLogs || []).slice(0, 150) : [],
        learnedRules: isAdminUser || canInspector ? (db.learnedRules || []) : [],
        runnerLayouts: isAdminUser || canInspector ? (db.runnerLayouts || {}) : {},
        slips: canSeeSlips ? drawSlips : [],
        trainingSlips: isAdminUser || canInspector ? db.slips.filter(s => s.isTrainingOnly) : [],
        customersInDraw: canDashboard ? Array.from(customerMap.values()) : [],
        aggregated: canSeeAgg ? aggregated : [],
        winnerCheck: canWinners ? winnerCheck : null,
        layoffs: canLayoff || canDashboard ? drawLayoffs : [],
        payments: canPayments ? drawPayments : [],
        knownCustomers: canPayments || canLine || canInspector || canDashboard ? knownCustomers : [],
        pendingPaymentsByDraw: canPayments ? Array.from(pendingByDrawMap.values()) : [],
        otherDrawsUnpaidSummary: canPayments ? otherDrawsUnpaidSummary : [],
        customerUnpaidAcrossDraws: canPayments ? customerUnpaidAcrossDraws : {},
        paymentImageMap: canPayments ? paymentImageMap : {},
        runnerSettlements: canPayments ? runnerSettlements : [],
        paymentSummary: canPayments
          ? paymentSummary
          : {
              totalNetDue: 0,
              totalConfirmedPaid: 0,
              totalPendingAmount: 0,
              pendingCountInDraw: 0,
              pendingCountAllDraws: 0,
              totalRemainingDue: 0,
              totalPayoutRefundDue: 0,
              settledRunnersCount: 0,
              totalRunnersCount: 0
            },
        lineChats: canLine ? drawLineChats : [],
        lineReadAt: canLine ? lineReadAt : {},
        lineReplyTargets: canLine ? lineReplyTargets : {},
        hasLineAccessToken: canLine ? hasLineAccessToken : false,
        lineQuota: canLine ? lineQuota : null,
        summary: {
          totalSlips: canSeeSlips ? drawSlips.length : 0,
          approvedSlipsCount: canSeeSlips || canSeeAgg ? approvedDrawSlips.length : 0,
          unapprovedSlipsCount: canSeeSlips || canSeeAgg ? unapprovedDrawSlips.length : 0,
          unapprovedMoney: canSeeAgg ? unapprovedMoney : 0,
          totalAllSlipsMoney: canDashboard ? totalAllSlipsMoney : 0,
          totalCustomers: canDashboard ? customerMap.size : 0,
          totalGrandMoney: canSeeAgg ? totalGrandMoney : 0,
          totalFull100Money: canSeeAgg ? totalFull100Money : 0,
          totalHalf50Money: canSeeAgg ? totalHalf50Money : 0,
          totalSentToDealerMoney: canSeeAgg ? totalSentToDealerMoney : 0,
          totalKeptByUsMoney: canSeeAgg ? totalKeptByUsMoney : 0,
          totalNewPendingMoney: canSeeAgg ? totalNewPendingMoney : 0,
          pendingNumbersCount: canSeeAgg ? pendingNumbersCount : 0,
          nextLayoffRound: canLayoff ? drawLayoffs.length + 1 : 1,
          totalUniqueNumbers: canSeeAgg ? aggregated.length : 0,
          restrictedCount: canRestricted || canSeeAgg || canInspector ? (currentDraw.restrictedNumbers || []).filter(r => !isRestrictionRuleExpired(r)).length : 0,
          learnedRulesCount: isAdminUser || canInspector ? (db.learnedRules || []).length : 0,
          overLimitCount: canSeeAgg ? aggregated.filter(a => a.isOverLimit).length : 0,
          pendingReviewSlips: canSeeSlips ? drawSlips.filter(s => (s.reviewCount || 0) > 0 && !s.humanApproved).length : 0,
          aiPassedSlips: canSeeSlips ? drawSlips.filter(s => (s.reviewCount || 0) === 0 && !s.humanApproved && !isPendingOcrStatus(s.status)).length : 0,
          humanVerifiedSlips: canSeeSlips ? drawSlips.filter(s => (s.reviewCount || 0) === 0 && s.humanApproved).length : 0,
          pendingAntigravitySlips: canSeeSlips ? drawSlips.filter(s => isPendingOcrStatus(s.status)).length : 0,
          unreadLineMessagesCount: canLine ? unreadLineMessagesCount : 0,
          unreadLineSendersCount: canLine ? unreadSendersSet.size : 0
        }
      });
    }

    // API: Antigravity Agent Queue & Heartbeat (Dual-Mode Hybrid OCR Priority)
    if (
      (req.method === 'GET' && pathname === '/api/antigravity/queue') ||
      (req.method === 'POST' && pathname === '/api/antigravity/heartbeat')
    ) {
      const db = loadDb();
      const isPassive = parsedUrl.searchParams.get('passive') === '1';
      if (!isPassive) {
        antigravityLastSeenAt = Date.now();
        if (antigravityLastSeenAt - lastHeartbeatPersistAt >= 5 * 60 * 1000) {
          lastHeartbeatPersistAt = antigravityLastSeenAt;
          saveDb(db);
        }
      }

      const pendingSlips = (db.slips || [])
        .filter(s => s.status === 'pending_antigravity')
        .map(s => ({
          id: s.id,
          slipId: s.id,
          customerName: s.customerName,
          title: s.title,
          imageUrl: s.imageUrl,
          drawId: s.drawId,
          roundNumber: s.roundNumber,
          createdAt: s.createdAt
        }));

      return sendJson(res, 200, {
        ok: true,
        online: isAntigravityOnline(),
        lastSeenAt: antigravityLastSeenAt ? new Date(antigravityLastSeenAt).toISOString() : null,
        priorityMode: db.settings.ocrPriorityMode || 'api_primary',
        activeEngine: resolveActiveAiEngine(db),
        pendingCount: pendingSlips.length,
        pendingSlips,
        queue: pendingSlips,
        learnedRules: db.learnedRules || [],
        runnerLayouts: db.runnerLayouts || {}
      });
    }

    // API: Antigravity Agent Complete OCR Job
    if (req.method === 'POST' && pathname === '/api/antigravity/complete') {
      const body = await parseJsonBody(req);
      const db = loadDb();
      antigravityLastSeenAt = Date.now();

      const slipId = String(body.slipId || body.id || '').trim();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลที่ระบุในระบบ' });
      }

      const rawItems = Array.isArray(body.items) ? body.items : [];
      const validatedItems = rawItems.map(rawIt => {
        const item = applyLearnedCorrectionsToRow(rawIt, db.learnedRules || [], slip.customerName);
        const header = String(item.colHeader || '').trim();
        let categoryHint = String(item.categoryHint || '').trim();
        if (!categoryHint) {
          if (/โต๊ด/.test(header)) categoryHint = '3_toad';
          else if (/บ[\.\-\s]?ล|บน[\.\-\s]?ล่าง/.test(header)) categoryHint = '2_top_bottom';
          else if (/ล[\.\-\s]?บ|ล่าง[\.\-\s]?บน|ลบ/.test(header)) categoryHint = '2_bottom_top';
          else if (/^(?:2\s*(?:ตัว)?)?\s*ล่าง$/.test(header)) categoryHint = '2_bottom';
          else if (/^(?:2\s*(?:ตัว)?)?\s*บน$/.test(header)) categoryHint = '2_top';
          else categoryHint = '3_top';
        }
        const parsedRow = parseAndValidateRow(
          {
            col: item.col || 1,
            row: item.row || 1,
            colHeader: item.colHeader || '',
            categoryHint,
            numText: item.numText || '',
            amtText: item.amtText || '',
            confidence: item.confidence ?? 0.99,
            needsReview: Boolean(item.needsReview),
            note: item.note || ''
          },
          db.settings
        );
        return {
          ...parsedRow,
          colHeader: item.colHeader || parsedRow.colHeader || '',
          categoryHint: parsedRow.categoryHint || categoryHint,
          box2d: Array.isArray(rawIt.box2d) && rawIt.box2d.length === 4 ? rawIt.box2d : null,
          ocrOriginalNumText: parsedRow.numText,
          ocrOriginalAmtText: parsedRow.amtText
        };
      });

      const nonLotCheck = detectNonLotteryOcrResult({
        isLotterySlip: body.isLotterySlip,
        isNotLotterySlip: body.isNotLotterySlip,
        imageCategory: body.imageCategory,
        nonLotteryReason: body.nonLotteryReason,
        items: validatedItems
      });

      if (nonLotCheck.isNotLottery) {
        const reason = nonLotCheck.reason || 'ภาพนี้ไม่ใช่โพยหวย';
        db.slips = (db.slips || []).filter(s => s.id !== slip.id);
        if (isBankTransferOcrResult(body, reason)) {
          const tsData = parseTransferSlipData(body, reason);
          const payment = recordIncomingTransferSlip(db, {
            customerName: slip.customerName,
            fallbackDrawId: slip.drawId,
            imageUrl: slip.imageUrl,
            transferSlip: tsData,
            reason,
            source: slip.imageUrl ? 'line_slip' : 'upload_slip',
            createdAt: slip.createdAt
          });
          if (slip.imageUrl) {
            const matchedDrawTitle =
              (db.draws || []).find(d => d.id === payment.drawId)?.title || payment.drawId;
            for (const msg of db.lineChats || []) {
              if (msg.imageUrl === slip.imageUrl && msg.type === 'image') {
                msg.text = `💸 สลิปโอนเงิน ${payment.bankName || 'ธนาคาร'} ${payment.amount.toLocaleString()} ฿ → จับคู่เข้า ${matchedDrawTitle} (รอแอดมินยืนยัน)`;
                msg.paymentId = payment.id;
                msg.paymentDrawId = payment.drawId;
              }
            }
          }
          if (antigravityPendingJobs.has(slip.id)) {
            const pendingJob = antigravityPendingJobs.get(slip.id);
            pendingJob.status = 'payment_slip';
            if (typeof pendingJob.resolve === 'function') {
              pendingJob.resolve({ isPaymentSlip: true, payment, status: 'payment_slip' });
            }
            antigravityPendingJobs.delete(slip.id);
          }
          appendAuditLog(
            db,
            'Antigravity AI Agent',
            'รับสลิปโอนเงิน (รอตรวจ)',
            `พบสลิปโอนเงิน ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท จาก "${payment.customerName}"${payment.refNo ? ` (Ref: ${payment.refNo})` : ''}`
          );
          saveDb(db);
          broadcastSseEvent('payment_received', {
            drawId: payment.drawId,
            paymentId: payment.id,
            customerName: payment.customerName,
            amount: payment.amount,
            bankName: payment.bankName
          });
          broadcastSseEvent('state_updated', {
            source: 'payment_received',
            drawId: payment.drawId,
            paymentId: payment.id
          });
          return sendJson(res, 200, { ok: true, isPaymentSlip: true, payment });
        }
        if (slip.imageUrl) {
          for (const msg of db.lineChats || []) {
            if (msg.imageUrl === slip.imageUrl && msg.type === 'image') {
              msg.text = `ส่งรูปภาพ (กรองออกอัตโนมัติ: ${reason})`;
            }
          }
        }
        if (antigravityPendingJobs.has(slip.id)) {
          const pendingJob = antigravityPendingJobs.get(slip.id);
          pendingJob.status = 'skipped_non_lottery';
          if (typeof pendingJob.resolve === 'function') {
            pendingJob.resolve({ skippedNonLottery: true, reason, status: 'skipped_non_lottery' });
          }
          antigravityPendingJobs.delete(slip.id);
        }
        appendAuditLog(
          db,
          'Antigravity AI Agent',
          'กรองรูปที่ไม่ใช่โพยหวยออกอัตโนมัติ',
          `ข้ามรูป "${slip.title}" ของ ${slip.customerName} เนื่องจากไม่ใช่โพยหวย (${reason})`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', {
          source: 'non_lottery_skipped',
          drawId: slip.drawId,
          slipId: slip.id
        });
        return sendJson(res, 200, { ok: true, skippedNonLottery: true, reason });
      }

      if (body.sheetDate) slip.sheetDate = body.sheetDate;
      if (body.sheetPage) slip.sheetPage = String(body.sheetPage);
      if (body.rotationDeg !== undefined) {
        slip.rotationDeg = ((Number(body.rotationDeg) || 0) % 360 + 360) % 360;
      } else if (slip.rotationDeg === undefined && db.runnerLayouts?.[slip.customerName]?.preferredRotationDeg !== undefined) {
        slip.rotationDeg = ((Number(db.runnerLayouts[slip.customerName].preferredRotationDeg) || 0) % 360 + 360) % 360;
      }
      if (Array.isArray(body.tableBox) && body.tableBox.length === 4) {
        slip.tableBox = body.tableBox;
      } else if (!slip.tableBox && Array.isArray(db.runnerLayouts?.[slip.customerName]?.tableBox)) {
        slip.tableBox = db.runnerLayouts[slip.customerName].tableBox;
      }
      if (Array.isArray(body.tableQuad) && body.tableQuad.length === 4) {
        slip.tableQuad = body.tableQuad;
      } else if (!slip.tableQuad && Array.isArray(db.runnerLayouts?.[slip.customerName]?.tableQuad)) {
        slip.tableQuad = db.runnerLayouts[slip.customerName].tableQuad;
      }
      if (Array.isArray(body.colSplits) && body.colSplits.length >= 2) {
        slip.colSplits = body.colSplits;
      } else if (!slip.colSplits && Array.isArray(db.runnerLayouts?.[slip.customerName]?.colSplits)) {
        slip.colSplits = db.runnerLayouts[slip.customerName].colSplits;
      }
      if (Array.isArray(body.tableMids) && body.tableMids.length === 4) {
        slip.tableMids = body.tableMids;
      } else if (!slip.tableMids && Array.isArray(db.runnerLayouts?.[slip.customerName]?.tableMids)) {
        slip.tableMids = db.runnerLayouts[slip.customerName].tableMids;
      }

      if (typeof body.flattenedImageBase64 === 'string') {
        const mFlat = body.flattenedImageBase64.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
        if (mFlat) {
          const flatBuf = Buffer.from(mFlat[2], 'base64');
          const verifiedFlatExt = validateImageMagicBytes(flatBuf, mFlat[1]);
          if (verifiedFlatExt) {
            const fileName = `flattened-${Date.now()}.${verifiedFlatExt}`;
            fs.writeFileSync(path.join(UPLOADS_DIR, fileName), flatBuf);
            if (!slip.isFlattened) {
              slip.originalImageUrl = slip.originalImageUrl || slip.imageUrl;
              slip.originalRotationDeg = slip.originalRotationDeg ?? (slip.rotationDeg || 0);
            }
            slip.imageUrl = `/uploads/${fileName}`;
            slip.isFlattened = true;
            slip.rotationDeg = 0;
          }
        }
      }

      if (Array.isArray(body.columnSubtotals)) {
        slip.columnSubtotals = normalizeColumnSubtotals(body.columnSubtotals);
      }

      const parsedRowsPerCol = Math.max(0, Number(body.rowsPerCol) || 0);
      const maxRowInSlip = validatedItems.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
      const maxColInSlip = validatedItems.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);

      slip.items = validatedItems;
      slip.rowsPerCol = parsedRowsPerCol || maxRowInSlip;
      slip.isGrid4x30 = maxColInSlip <= 4 && Math.max(maxRowInSlip, parsedRowsPerCol) >= 25;
      slip.totalItems = validatedItems.filter(i => !i.isEmpty).length;
      slip.totalMoney = validatedItems.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
      slip.reviewCount = validatedItems.filter(i => i.needsReview).length;
      slip.humanApproved = false;
      slip.approvedBy = null;
      slip.approvedAt = null;
      slip.modelUsed = 'antigravity-agent (Priority)';
      slip.ocrMode = 'antigravity_direct';
      slip.status = slip.reviewCount > 0 ? 'needs_review' : 'ai_passed';

      if (antigravityPendingJobs.has(slip.id)) {
        const pendingJob = antigravityPendingJobs.get(slip.id);
        pendingJob.status = 'completed';
        if (typeof pendingJob.resolve === 'function') {
          pendingJob.resolve(slip);
        }
        antigravityPendingJobs.delete(slip.id);
      }

      appendAuditLog(
        db,
        'Antigravity AI Agent',
        'อ่านโพยอัตโนมัติ (Antigravity Priority)',
        `อ่านโพย "${slip.title}" ของ ${slip.customerName} สำเร็จ (${slip.totalItems} รายการ รวม ${slip.totalMoney.toLocaleString()} บาท)`
      );
      saveDb(db);
      broadcastSseEvent('ocr_completed', {
        drawId: slip.drawId,
        slipId: slip.id,
        customerName: slip.customerName,
        totalItems: slip.totalItems,
        totalMoney: slip.totalMoney
      });
      return sendJson(res, 200, { ok: true, slip });
    }

    // API: Manage Self-Learning OCR Rules (เพิ่ม/ลบกฎความจำลายมือ)
    if (req.method === 'POST' && pathname === '/api/learning') {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      db.learnedRules = db.learnedRules || [];

      if (body.action === 'add') {
        const wrongText = String(body.wrongText || '').trim().slice(0, 60);
        const correctText = String(body.correctText || '').trim().slice(0, 60);
        const field = body.field === 'amtText' ? 'amtText' : 'numText';
        const custName = String(body.customerName || 'ทุกสาย (Global)').trim().slice(0, 80) || 'ทุกสาย (Global)';
        const reason = String(body.reason || 'แอดมินสอนเพิ่มด้วยตัวเอง').trim().slice(0, 160);
        if (wrongText && correctText && wrongText !== correctText) {
          db.learnedRules.unshift({
            id: `LEARN-${Date.now().toString().slice(-6)}`,
            customerName: custName,
            field,
            wrongText,
            correctText,
            reason,
            learnedAt: new Date().toISOString()
          });
        }
      } else if (body.action === 'remove' && body.id) {
        db.learnedRules = db.learnedRules.filter(r => r.id !== String(body.id));
      }

      saveDb(db);
      return sendJson(res, 200, { ok: true, learnedRules: db.learnedRules });
    }

    // API: Save Self-Learning Runner Paper Layout (จำกรอบตารางอิสระ 4 มุม & เส้นแบ่งคอลัมน์ประจำตัวเด็กโพย)
    if (req.method === 'POST' && pathname === '/api/runner-layouts') {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const customerName = String(body.customerName || '').trim();
      const rawQuad =
        Array.isArray(body.tableQuad) &&
        body.tableQuad.length === 4 &&
        body.tableQuad.every(p => Array.isArray(p) && p.length === 2)
          ? body.tableQuad.map(p => [
              Math.max(0, Math.min(1000, Math.round(Number(p[0]) || 0))),
              Math.max(0, Math.min(1000, Math.round(Number(p[1]) || 0)))
            ])
          : null;
      let rawBox = Array.isArray(body.tableBox)
        ? body.tableBox.map(n => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))))
        : null;
      if ((!rawBox || rawBox.length !== 4) && rawQuad) {
        const xs = rawQuad.map(p => p[0]);
        const ys = rawQuad.map(p => p[1]);
        rawBox = [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
      }
      if (!customerName || !rawBox || rawBox.length !== 4 || rawBox[0] >= rawBox[2] || rawBox[1] >= rawBox[3]) {
        return sendJson(res, 400, { ok: false, error: 'ข้อมูลกรอบตาราง (customerName / tableBox / tableQuad) ไม่ถูกต้อง' });
      }

      const rawSplits = Array.isArray(body.colSplits) && body.colSplits.length >= 2
        ? body.colSplits.map(v => Math.max(0, Math.min(1, Number(v) || 0)))
        : null;
      const validSplits =
        rawSplits &&
        rawSplits[0] === 0 &&
        rawSplits[rawSplits.length - 1] === 1 &&
        rawSplits.every((v, idx) => idx === 0 || v > rawSplits[idx - 1])
          ? rawSplits.map(v => Number(v.toFixed(4)))
          : null;
      const rawMids =
        Array.isArray(body.tableMids) &&
        body.tableMids.length === 4 &&
        body.tableMids.every(p => Array.isArray(p) && p.length === 2)
          ? body.tableMids.map(p => [
              Math.max(0, Math.min(1000, Math.round(Number(p[0]) || 0))),
              Math.max(0, Math.min(1000, Math.round(Number(p[1]) || 0)))
            ])
          : null;

      db.runnerLayouts = db.runnerLayouts || {};
      const preferredRotationDeg =
        body.preferredRotationDeg !== undefined
          ? ((Number(body.preferredRotationDeg) || 0) % 360 + 360) % 360
          : db.runnerLayouts[customerName]?.preferredRotationDeg ?? 0;

      const layout = {
        tableBox: rawBox,
        tableQuad: rawQuad || db.runnerLayouts[customerName]?.tableQuad || null,
        tableMids: rawMids || db.runnerLayouts[customerName]?.tableMids || null,
        colSplits: validSplits || db.runnerLayouts[customerName]?.colSplits || null,
        totalCols: Math.max(1, Number(body.totalCols) || 4),
        rowsPerCol: Math.max(1, Number(body.rowsPerCol) || 30),
        colHeaders: Array.isArray(body.colHeaders) ? body.colHeaders.slice(0, 20) : [],
        preferredRotationDeg,
        learnedCount: (db.runnerLayouts[customerName]?.learnedCount || 0) + 1,
        updatedAt: new Date().toISOString()
      };
      db.runnerLayouts[customerName] = layout;

      if (body.slipId) {
        const slip = (db.slips || []).find(s => s.id === String(body.slipId));
        if (slip) {
          slip.tableBox = rawBox;
          slip.rowsPerCol = layout.rowsPerCol;
          if (layout.tableQuad) slip.tableQuad = layout.tableQuad;
          if (layout.tableMids) slip.tableMids = layout.tableMids;
          if (layout.colSplits) slip.colSplits = layout.colSplits;
          if (body.preferredRotationDeg !== undefined) {
            slip.rotationDeg = preferredRotationDeg;
          }
        }
      }

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'บันทึกกรอบตารางประจำเด็กโพย',
        `จำแบบฟอร์มกระดาษของ "${customerName}" (${layout.totalCols} คอลัมน์ × ${layout.rowsPerCol} แถว, หมุน ${preferredRotationDeg}°)`
      );
      saveDb(db);
      return sendJson(res, 200, { ok: true, layout, runnerLayouts: db.runnerLayouts });
    }

    // API: Get Current Session User
    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const parsedSession = getSessionUser(req);
      const sessionUser = parsedSession ? getFreshSessionUser(req, loadDb()) : null;
      return sendJson(res, 200, {
        ok: true,
        authenticated: Boolean(sessionUser),
        user: sessionUser
      });
    }

    // API: Logout
    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': `lotto_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isHttps ? '; Secure' : ''}`
      });
    }

    // API: User Authentication (Login with Signed HttpOnly Cookie + IP & Account Brute-Force Protection)
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const clientIp = getClientIp(req);
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const username = String(body.username || '').trim();
      const password = String(body.password || '').trim();

      if (isLoginRateLimited(clientIp, username)) {
        return sendJson(res, 429, {
          ok: false,
          error: 'พยายามเข้าสู่ระบบผิดพลาดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่อีกครั้ง'
        });
      }

      const db = loadDb();
      const users = Array.isArray(db.users) ? db.users : [];
      const found = users.find(
        u => u.username.toLowerCase() === username.toLowerCase() && verifyPassword(password, u.password)
      );

      if (!found) {
        recordFailedLogin(clientIp, username);
        return sendJson(res, 401, { ok: false, error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      }

      loginAttempts.delete(clientIp);
      accountLoginAttempts.delete(username.toLowerCase());
      const publicUser = resolvePublicUser(found);
      const token = createSessionToken(found);
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      const cookieVal = `lotto_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? '; Secure' : ''}`;

      appendAuditLog(db, found.displayName, 'เข้าสู่ระบบ', `ล็อกอินเข้าใช้งานด้วยบัญชี @${found.username}`);
      saveDb(db);

      return sendJson(res, 200, { ok: true, user: publicUser }, { 'Set-Cookie': cookieVal });
    }

    // API: Change Own Password (Authenticated)
    if (req.method === 'POST' && pathname === '/api/auth/change-password') {
      const sessionUser = getFreshSessionUser(req);
      if (!sessionUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const currentPassword = String(body.currentPassword || '').trim();
      const newPassword = String(body.newPassword || '').trim();

      if (newPassword.length < 6) {
        return sendJson(res, 400, { ok: false, error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
      }

      const db = loadDb();
      const user = (db.users || []).find(u => u.id === sessionUser.id || u.username === sessionUser.username);
      if (!user) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบบัญชีผู้ใช้งาน' });
      }
      if (!verifyPassword(currentPassword, user.password)) {
        return sendJson(res, 400, { ok: false, error: 'รหัสผ่านปัจจุบันไม่ถูกต้อง' });
      }

      user.password = hashPassword(newPassword);
      user.tokenVersion = (Number(user.tokenVersion) || 1) + 1;
      appendAuditLog(db, user.displayName, 'เปลี่ยนรหัสผ่าน', `เปลี่ยนรหัสผ่านบัญชี @${user.username} เรียบร้อย`);
      saveDb(db);
      const refreshedToken = createSessionToken(user);
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      return sendJson(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': `lotto_session=${refreshedToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? '; Secure' : ''}`
        }
      );
    }

    // API: Manage User Accounts (Add / Edit / Remove Staff or Admin accounts + Avatar)
    if (req.method === 'POST' && pathname === '/api/users') {
      const sessionUser = getFreshSessionUser(req);
      if (!sessionUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const body = await parseJsonBody(req, 4 * 1024 * 1024);
      const db = loadDb();
      const actor = getActorFromReq(req, body);
      db.users = db.users || [];

      if (body.action === 'add') {
        if (!requireAdmin(req, res)) return;
        const username = String(body.username || '').trim();
        const password = String(body.password || '').trim();
        const displayName = String(body.displayName || username).trim();
        const role = body.role === 'admin' ? 'admin' : 'staff';
        const phone = String(body.phone || '').trim().slice(0, 60);
        const note = String(body.note || '').trim().slice(0, 160);

        if (!username) return sendJson(res, 400, { error: 'กรุณาระบุชื่อผู้ใช้ (Username)' });
        if (password.length < 6) {
          return sendJson(res, 400, { error: 'กรุณาตั้งรหัสผ่านอย่างน้อย 6 ตัวอักษร' });
        }
        if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
          return sendJson(res, 400, { error: 'ชื่อผู้ใช้นี้มีในระบบแล้ว' });
        }

        const newId = `USR-${Date.now().toString().slice(-5)}`;
        let avatarUrl = '';
        if (body.avatarBase64) {
          try {
            avatarUrl = saveAvatarDataUrl(newId, body.avatarBase64);
          } catch (err) {
            return sendJson(res, 400, { error: err.message });
          }
        }

        const allowedTabs = normalizeUserAllowedTabs(role, body.allowedTabs);
        db.users.push({
          id: newId,
          username,
          password: hashPassword(password),
          displayName,
          role,
          allowedTabs,
          phone,
          note,
          avatarUrl,
          tokenVersion: 1
        });
        appendAuditLog(
          db,
          actor,
          'จัดการบัญชีผู้ใช้',
          `สร้างบัญชีผู้ใช้ใหม่: ${displayName} (@${username}, ${role}, เมนู ${allowedTabs.length} รายการ)`
        );
        saveDb(db);
        return sendJson(res, 200, { ok: true, users: sanitizeUsers(db.users) });
      }

      if (body.action === 'edit' && body.id) {
        const target = db.users.find(u => u.id === body.id);
        if (!target) {
          return sendJson(res, 404, { error: 'ไม่พบบัญชีผู้ใช้งานนี้ในระบบ' });
        }
        const isAdmin = sessionUser.role === 'admin';
        const isSelf =
          target.id === sessionUser.id ||
          target.username.toLowerCase() === String(sessionUser.username || '').toLowerCase();
        if (!isAdmin && !isSelf) {
          return sendJson(res, 403, { error: 'เฉพาะบัญชีเจ้าของระบบ (Admin) เท่านั้นที่แก้ไขบัญชีผู้อื่นได้' });
        }

        const changes = [];
        if (body.displayName !== undefined) {
          const nextDisplay = String(body.displayName || '').trim();
          if (!nextDisplay) {
            return sendJson(res, 400, { error: 'กรุณาระบุชื่อที่แสดงในระบบ' });
          }
          if (nextDisplay !== target.displayName) changes.push(`ชื่อแสดง: ${nextDisplay}`);
          target.displayName = nextDisplay;
        }

        if (isAdmin && body.username !== undefined) {
          const nextUsername = String(body.username || '').trim();
          if (!nextUsername) {
            return sendJson(res, 400, { error: 'กรุณาระบุชื่อผู้ใช้ (Username)' });
          }
          if (target.username === 'admin' && nextUsername.toLowerCase() !== 'admin') {
            return sendJson(res, 400, { error: 'ไม่สามารถเปลี่ยนชื่อผู้ใช้หลัก @admin ได้' });
          }
          if (
            nextUsername.toLowerCase() !== target.username.toLowerCase() &&
            db.users.some(u => u.id !== target.id && u.username.toLowerCase() === nextUsername.toLowerCase())
          ) {
            return sendJson(res, 400, { error: 'ชื่อผู้ใช้นี้มีในระบบแล้ว' });
          }
          if (nextUsername !== target.username) changes.push(`@${nextUsername}`);
          target.username = nextUsername;
        }

        let shouldRevokeTarget = false;
        if (isAdmin && body.role !== undefined) {
          const nextRole = body.role === 'admin' ? 'admin' : 'staff';
          if (target.role === 'admin' && nextRole !== 'admin') {
            const otherAdmins = db.users.filter(u => u.id !== target.id && u.role === 'admin');
            if (otherAdmins.length === 0) {
              return sendJson(res, 400, { error: 'ต้องมีบัญชีเจ้าของระบบ (Admin) อย่างน้อย 1 บัญชี' });
            }
          }
          if (nextRole !== target.role) {
            changes.push(`สิทธิ์: ${nextRole}`);
            shouldRevokeTarget = true;
          }
          target.role = nextRole;
        }

        if (isAdmin) {
          const prevTabs = normalizeUserAllowedTabs(target.role, target.allowedTabs).join(',');
          const nextTabs = normalizeUserAllowedTabs(
            target.role,
            body.allowedTabs !== undefined ? body.allowedTabs : target.allowedTabs
          );
          target.allowedTabs = nextTabs;
          if (nextTabs.join(',') !== prevTabs) {
            changes.push('ปรับสิทธิ์เมนู');
          }
        }

        if (body.phone !== undefined) {
          target.phone = String(body.phone || '').trim().slice(0, 60);
        }
        if (body.note !== undefined) {
          target.note = String(body.note || '').trim().slice(0, 160);
        }

        const nextPassword = String(body.password || '').trim();
        if (isAdmin && nextPassword) {
          if (nextPassword.length < 6) {
            return sendJson(res, 400, { error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
          }
          target.password = hashPassword(nextPassword);
          changes.push('รีเซ็ตรหัสผ่าน');
          shouldRevokeTarget = true;
        }
        if (shouldRevokeTarget) {
          target.tokenVersion = (Number(target.tokenVersion) || 1) + 1;
        }

        if (body.avatarBase64) {
          let newAvatarUrl = '';
          try {
            newAvatarUrl = saveAvatarDataUrl(target.id, body.avatarBase64);
          } catch (err) {
            return sendJson(res, 400, { error: err.message });
          }
          deleteAvatarFileIfLocal(target.avatarUrl);
          target.avatarUrl = newAvatarUrl;
          changes.push('อัปเดตรูปโปรไฟล์');
        } else if (body.removeAvatar === true) {
          deleteAvatarFileIfLocal(target.avatarUrl);
          target.avatarUrl = '';
          changes.push('ลบรูปโปรไฟล์');
        }

        const publicTarget = resolvePublicUser(target);
        appendAuditLog(
          db,
          actor,
          'แก้ไขข้อมูลบัญชีผู้ใช้',
          `อัปเดตบัญชี ${target.displayName} (@${target.username})${changes.length ? ` (${changes.join(', ')})` : ''}`
        );
        saveDb(db);

        const extraHeaders = {};
        if (isSelf) {
          const refreshedToken = createSessionToken(target);
          const isHttps = req.headers['x-forwarded-proto'] === 'https';
          extraHeaders['Set-Cookie'] =
            `lotto_session=${refreshedToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? '; Secure' : ''}`;
        }

        return sendJson(
          res,
          200,
          {
            ok: true,
            user: publicTarget,
            sessionUser: isSelf ? publicTarget : undefined,
            users: sanitizeUsers(db.users)
          },
          extraHeaders
        );
      }

      if (body.action === 'remove' && body.id) {
        if (!requireAdmin(req, res)) return;
        const target = db.users.find(u => u.id === body.id);
        if (target && target.username !== 'admin') {
          deleteAvatarFileIfLocal(target.avatarUrl);
          db.users = db.users.filter(u => u.id !== body.id);
          appendAuditLog(db, actor, 'จัดการบัญชีผู้ใช้', `ลบบัญชีผู้ใช้: ${target.displayName} (@${target.username})`);
        }
        saveDb(db);
        return sendJson(res, 200, { ok: true, users: sanitizeUsers(db.users) });
      }

      return sendJson(res, 400, { error: 'คำสั่งจัดการบัญชีไม่ถูกต้อง' });
    }

    // API: Force Logout All Devices (bump tokenVersion for target user)
    if (req.method === 'POST' && pathname === '/api/users/revoke-sessions') {
      const sessionUser = getFreshSessionUser(req);
      if (!sessionUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const targetId = String(body.userId || sessionUser.id || '').trim();
      const target = (db.users || []).find(u => u.id === targetId) ||
        (db.users || []).find(u => u.username === sessionUser.username);
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบบัญชีผู้ใช้งานนี้ในระบบ' });
      }

      const isSelf =
        target.id === sessionUser.id ||
        String(target.username || '').toLowerCase() === String(sessionUser.username || '').toLowerCase();
      if (!isSelf && !requireAdmin(req, res)) return;

      target.tokenVersion = (Number(target.tokenVersion) || 1) + 1;
      const keepCurrent = Boolean(body.keepCurrent !== false && !body.logoutCurrent);
      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'บังคับออกจากระบบทุกเครื่อง',
        `รีเซ็ต Session ทั้งหมดของบัญชี ${target.displayName} (@${target.username})`
      );
      saveDb(db);

      const extraHeaders = {};
      if (isSelf) {
        const isHttps = req.headers['x-forwarded-proto'] === 'https';
        if (keepCurrent) {
          const freshToken = createSessionToken(target);
          extraHeaders['Set-Cookie'] =
            `lotto_session=${freshToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? '; Secure' : ''}`;
        } else {
          extraHeaders['Set-Cookie'] =
            `lotto_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isHttps ? '; Secure' : ''}`;
        }
      }

      return sendJson(
        res,
        200,
        {
          ok: true,
          targetUsername: target.username,
          targetDisplayName: target.displayName,
          loggedOutSelf: Boolean(isSelf && !keepCurrent)
        },
        extraHeaders
      );
    }

    // API: Log Custom Frontend Audit Event (e.g. Export Excel, Print, Logout)
    if (req.method === 'POST' && pathname === '/api/audit-event') {
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const actor = getActorFromReq(req);
      const actionType = String(body.actionType || 'ทำรายการ').trim().slice(0, 80) || 'ทำรายการ';
      const detail = String(body.detail || '').trim().slice(0, 400);
      appendAuditLog(db, actor, actionType, detail);
      saveDb(db);
      return sendJson(res, 200, { ok: true });
    }

    // API: AI Credit Battery & Usage Stats (Admin only)
    if (req.method === 'GET' && pathname === '/api/ai/usage') {
      if (!requireAdmin(req, res)) return;
      const db = loadDb();
      const forceRefresh = parsedUrl.searchParams.get('refresh') === '1';
      const drawId = String(parsedUrl.searchParams.get('drawId') || db.currentDrawId || '').trim();
      const deepseekBalance = await fetchDeepSeekBalanceCached(db, forceRefresh);

      const summarizeSlips = list => {
        const out = {
          deepseek: { slips: 0, tokens: 0, costThb: 0 },
          gemini: { slips: 0, tokens: 0, costThb: 0 },
          totalSlips: 0,
          totalTokens: 0,
          totalCostThb: 0
        };
        for (const s of list) {
          if (s.isTrainingOnly || s.status === 'cancelled') continue;
          const m = String(s.modelUsed || '').toLowerCase();
          const u = s.usage || {};
          const tok = (Number(u.inputTokens) || 0) + (Number(u.outputTokens) || 0);
          const cost = Number(u.estimatedCostTHB) || 0;
          if (/deepseek/.test(m)) {
            out.deepseek.slips += 1;
            out.deepseek.tokens += tok;
            out.deepseek.costThb = Math.round((out.deepseek.costThb + cost) * 10000) / 10000;
          } else if (/gemini/.test(m)) {
            out.gemini.slips += 1;
            out.gemini.tokens += tok;
            out.gemini.costThb = Math.round((out.gemini.costThb + cost) * 10000) / 10000;
          } else {
            continue;
          }
          out.totalSlips += 1;
          out.totalTokens += tok;
          out.totalCostThb = Math.round((out.totalCostThb + cost) * 10000) / 10000;
        }
        return out;
      };

      const allSlips = Array.isArray(db.slips) ? db.slips : [];
      const drawSlips = drawId ? allSlips.filter(s => (s.drawId || db.currentDrawId) === drawId) : allSlips;

      return sendJson(res, 200, {
        ok: true,
        deepseek: deepseekBalance,
        gemini: computeGeminiCreditGauge(db),
        currentDrawUsage: summarizeSlips(drawSlips),
        allTimeUsage: summarizeSlips(allSlips)
      });
    }

    // API: Reports & Analytics Summary (4 modules: Submissions, P&L Multi-Draw, Dealer & Category Mix, Cross-Draw Aging)
    if (req.method === 'GET' && pathname === '/api/reports/summary') {
      if (!requireTabPermission(req, res, 'tab-reports')) return;
      const db = loadDb();
      const draws = Array.isArray(db.draws) ? db.draws : [];
      const reqDrawId = String(parsedUrl.searchParams.get('drawId') || '').trim();
      const isAllDraws = reqDrawId === 'all';
      const activeDraw =
        (!isAllDraws && draws.find(d => d.id === reqDrawId)) ||
        draws.find(d => d.id === db.currentDrawId) ||
        draws[0] ||
        null;
      const targetDrawId = isAllDraws ? 'all' : (activeDraw?.id || '');
      const drawMap = new Map(draws.map(d => [d.id, d]));

      const allSlips = (db.slips || []).filter(s => !s.isTrainingOnly && s.status !== 'cancelled');
      const allLayoffs = Array.isArray(db.layoffs) ? db.layoffs : [];
      const allPayments = Array.isArray(db.payments) ? db.payments : [];
      const round2 = v => Math.round((Number(v) || 0) * 100) / 100;

      const scopedSlips = isAllDraws
        ? allSlips
        : allSlips.filter(s => (s.drawId || activeDraw?.id) === targetDrawId);
      const scopedLayoffs = isAllDraws
        ? allLayoffs
        : allLayoffs.filter(l => (l.drawId || activeDraw?.id) === targetDrawId);

      // Module 1: Submissions & Peak Time (Bangkok UTC+7)
      const byCustMap = new Map();
      const hourMap = new Map();
      const slipRows = scopedSlips
        .slice()
        .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
        .map(s => {
          const dObj = drawMap.get(s.drawId) || activeDraw || {};
          const cname = String(s.customerName || 'ไม่ระบุชื่อ').trim();
          const amt = round2(s.totalMoney || 0);
          const isPending = isPendingOcrStatus(s.status);
          const isVerified = Boolean(s.humanApproved) && !isPending;
          const activeItemCount = (s.items || []).filter(it => !it.isEmpty && !it.excluded && it.baseNumber).length;
          const tsMs = new Date(s.createdAt || 0).getTime();

          if (!byCustMap.has(cname)) {
            byCustMap.set(cname, {
              customerName: cname,
              slipCount: 0,
              verifiedCount: 0,
              pendingCount: 0,
              totalMoney: 0,
              firstSentAt: s.createdAt || null,
              lastSentAt: s.createdAt || null,
              firstMs: Number.isFinite(tsMs) ? tsMs : Infinity,
              lastMs: Number.isFinite(tsMs) ? tsMs : 0
            });
          }
          const cRec = byCustMap.get(cname);
          cRec.slipCount += 1;
          if (isVerified) cRec.verifiedCount += 1;
          else cRec.pendingCount += 1;
          cRec.totalMoney = round2(cRec.totalMoney + amt);
          if (Number.isFinite(tsMs) && tsMs > 0) {
            if (tsMs < cRec.firstMs) { cRec.firstMs = tsMs; cRec.firstSentAt = s.createdAt; }
            if (tsMs > cRec.lastMs) { cRec.lastMs = tsMs; cRec.lastSentAt = s.createdAt; }
            const bkkHour = new Date(tsMs + 7 * 3600 * 1000).getUTCHours();
            const hKey = String(bkkHour).padStart(2, '0');
            if (!hourMap.has(hKey)) hourMap.set(hKey, { hour: `${hKey}:00`, hourNum: bkkHour, count: 0, totalMoney: 0 });
            const hRec = hourMap.get(hKey);
            hRec.count += 1;
            hRec.totalMoney = round2(hRec.totalMoney + amt);
          }

          return {
            id: s.id,
            drawId: s.drawId || dObj.id || '',
            drawTitle: dObj.title || s.drawId || '',
            drawDate: dObj.drawDate || '',
            customerName: cname,
            roundNumber: Number(s.roundNumber) || 1,
            createdAt: s.createdAt || '',
            status: isPending ? 'pending_ocr' : (isVerified ? 'verified' : 'needs_review'),
            humanApproved: Boolean(s.humanApproved),
            itemCount: activeItemCount,
            totalMoney: amt,
            source: s.lineUserId ? 'LINE' : 'อัปโหลด/คีย์เอง'
          };
        });

      const byCustomer = Array.from(byCustMap.values())
        .map(({ firstMs, lastMs, ...rest }) => rest)
        .sort((a, b) => b.totalMoney - a.totalMoney);
      const hourlyBuckets = Array.from(hourMap.values()).sort((a, b) => a.hourNum - b.hourNum);

      // Module 2: P&L Multi-Draw + Module 4: Cross-Draw Aging
      const pnlByDraw = [];
      const pnlTotals = {
        slipCount: 0,
        totalSales: 0,
        totalLayoffCost: 0,
        totalCustomerPayout: 0,
        totalDealerRecovery: 0,
        totalSavedBy50Cutoff: 0,
        netProfitOrLoss: 0
      };
      const agingMap = new Map();
      const dealerClaimByDrawAndName = new Map();

      for (const d of draws) {
        const dSlips = allSlips.filter(s => (s.drawId || d.id) === d.id);
        const dApproved = dSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
        const dLayoffs = allLayoffs.filter(l => (l.drawId || d.id) === d.id);
        const dPayments = allPayments.filter(p => p.drawId === d.id && p.status === 'confirmed');
        const wc = checkDrawWinners(dApproved.length > 0 ? dApproved : dSlips, d, db.settings, dLayoffs);
        const fin = wc.financialSummary || {};
        const hasWin = Boolean(wc.winningResult?.hasWinningResult);

        const rowPnl = {
          drawId: d.id,
          title: d.title,
          drawDate: d.drawDate || '',
          slipCount: dSlips.length,
          totalSales: round2(fin.totalSalesInDraw || 0),
          totalLayoffCost: round2(fin.totalSentToDealerCost || 0),
          totalCustomerPayout: round2(fin.totalCustomerPayout || 0),
          totalDealerRecovery: round2(fin.totalDealerRecovery || 0),
          totalSavedBy50Cutoff: round2(fin.totalSavedBy50Cutoff || 0),
          netProfitOrLoss: round2(fin.netProfitOrLoss || 0),
          hasWinningResult: hasWin
        };
        pnlByDraw.push(rowPnl);
        pnlTotals.slipCount += rowPnl.slipCount;
        pnlTotals.totalSales = round2(pnlTotals.totalSales + rowPnl.totalSales);
        pnlTotals.totalLayoffCost = round2(pnlTotals.totalLayoffCost + rowPnl.totalLayoffCost);
        pnlTotals.totalCustomerPayout = round2(pnlTotals.totalCustomerPayout + rowPnl.totalCustomerPayout);
        pnlTotals.totalDealerRecovery = round2(pnlTotals.totalDealerRecovery + rowPnl.totalDealerRecovery);
        pnlTotals.totalSavedBy50Cutoff = round2(pnlTotals.totalSavedBy50Cutoff + rowPnl.totalSavedBy50Cutoff);
        pnlTotals.netProfitOrLoss = round2(pnlTotals.netProfitOrLoss + rowPnl.netProfitOrLoss);

        for (const cl of wc.dealerClaims || []) {
          const dk = `${d.id}::${String(cl.dealerName || 'เจ้ามือ').trim()}`;
          dealerClaimByDrawAndName.set(dk, round2((dealerClaimByDrawAndName.get(dk) || 0) + (Number(cl.claimPrize) || 0)));
        }

        const custNamesInDraw = new Set();
        for (const s of dSlips) custNamesInDraw.add(String(s.customerName || '').trim());
        for (const p of dPayments) custNamesInDraw.add(String(p.customerName || '').trim());
        const winByCust = new Map();
        for (const rw of wc.winnersByRunner || []) {
          winByCust.set(rw.customerName, round2((winByCust.get(rw.customerName) || 0) + (Number(rw.totalPrize) || 0)));
        }
        for (const cname of custNamesInDraw) {
          if (!cname) continue;
          const cSlips = dSlips.filter(s => s.customerName === cname);
          const cApproved = cSlips.filter(s => Boolean(s.humanApproved) && !isPendingOcrStatus(s.status));
          const cCalc = cApproved.length > 0 ? cApproved : cSlips;
          const bet = round2(cCalc.reduce((sum, s) => sum + (Number(s.totalMoney) || 0), 0));
          const win = hasWin ? (winByCust.get(cname) || 0) : 0;
          const paid = round2(dPayments.filter(p => p.customerName === cname).reduce((sum, p) => sum + (Number(p.amount) || 0), 0));
          const rem = round2(bet - win - paid);
          if (bet === 0 && win === 0 && paid === 0) continue;

          if (!agingMap.has(cname)) {
            agingMap.set(cname, {
              customerName: cname,
              totalBetAll: 0,
              totalWinAll: 0,
              totalPaidAll: 0,
              remainingDueAll: 0,
              drawDetails: []
            });
          }
          const ag = agingMap.get(cname);
          ag.totalBetAll = round2(ag.totalBetAll + bet);
          ag.totalWinAll = round2(ag.totalWinAll + win);
          ag.totalPaidAll = round2(ag.totalPaidAll + paid);
          ag.remainingDueAll = round2(ag.remainingDueAll + rem);
          ag.drawDetails.push({
            drawId: d.id,
            drawTitle: d.title,
            drawDate: d.drawDate || '',
            bet,
            win,
            paid,
            remainingDue: rem
          });
        }
      }

      // Module 3: Dealer Performance & Category Mix
      const dealerMap = new Map();
      for (const lf of scopedLayoffs) {
        const dName = String(lf.dealerName || 'เจ้ามือ').trim();
        if (!dealerMap.has(dName)) {
          dealerMap.set(dName, { dealerName: dName, roundCount: 0, itemCount: 0, totalSent: 0, totalClaimRecovery: 0, netWithDealer: 0, seenDrawIds: new Set() });
        }
        const dr = dealerMap.get(dName);
        dr.roundCount += 1;
        dr.itemCount += Array.isArray(lf.items) ? lf.items.length : 0;
        dr.totalSent = round2(dr.totalSent + (Number(lf.totalLayoffMoney) || 0));
        const lfDrawId = lf.drawId || activeDraw?.id || '';
        if (lfDrawId && !dr.seenDrawIds.has(lfDrawId)) {
          dr.seenDrawIds.add(lfDrawId);
          dr.totalClaimRecovery = round2(dr.totalClaimRecovery + (dealerClaimByDrawAndName.get(`${lfDrawId}::${dName}`) || 0));
        }
      }
      const dealers = Array.from(dealerMap.values())
        .map(({ seenDrawIds, ...rest }) => ({
          ...rest,
          netWithDealer: round2(rest.totalClaimRecovery - rest.totalSent)
        }))
        .sort((a, b) => b.totalSent - a.totalSent);

      const catTotals = {
        two_top: { key: 'two_top', label: '2 ตัวบน', amount: 0 },
        two_bottom: { key: 'two_bottom', label: '2 ตัวล่าง', amount: 0 },
        two_perm: { key: 'two_perm', label: '2 ตัวกลับ', amount: 0 },
        three_straight: { key: 'three_straight', label: '3 ตัวเต็ง (หท)', amount: 0 },
        three_toad: { key: 'three_toad', label: '3 ตัวโต๊ด', amount: 0 },
        three_head: { key: 'three_head', label: '3 ตัวหัวที่ 1', amount: 0 },
        three_tail: { key: 'three_tail', label: '3 ตัวท้ายที่ 1', amount: 0 },
        three_perm: { key: 'three_perm', label: '3 ตัวชุดกลับ', amount: 0 },
        three_four_times: { key: 'three_four_times', label: '4 ครั้ง', amount: 0 }
      };
      const aggForCat = aggregateSlips(scopedSlips, db.settings || {}, activeDraw?.restrictedNumbers || [], []);
      for (const a of aggForCat) {
        catTotals.two_top.amount = round2(catTotals.two_top.amount + (a.twoTopAmt || 0));
        catTotals.two_bottom.amount = round2(catTotals.two_bottom.amount + (a.twoBottomAmt || 0));
        if (a.digitCount === 2) {
          catTotals.two_perm.amount = round2(catTotals.two_perm.amount + (a.threePermRawAmt || 0));
        } else {
          catTotals.three_straight.amount = round2(catTotals.three_straight.amount + (a.threeStraightAmt || 0));
          catTotals.three_toad.amount = round2(catTotals.three_toad.amount + (a.threeToadAmt || 0) + (a.threeToadHeadAmt || 0) + (a.threeToadTailAmt || 0));
          catTotals.three_head.amount = round2(catTotals.three_head.amount + (a.threeHeadAmt || 0));
          catTotals.three_tail.amount = round2(catTotals.three_tail.amount + (a.threeTailAmt || 0));
          catTotals.three_perm.amount = round2(catTotals.three_perm.amount + (a.threePermRawAmt || 0) + (a.threeHeadPermAmt || 0) + (a.threeTailPermAmt || 0));
          catTotals.three_four_times.amount = round2(catTotals.three_four_times.amount + (a.threeFourTimesAmt || 0));
        }
      }
      const catSum = Object.values(catTotals).reduce((s, c) => s + c.amount, 0);
      const categories = Object.values(catTotals)
        .filter(c => c.amount > 0)
        .map(c => ({ ...c, pct: catSum > 0 ? Math.round((c.amount / catSum) * 1000) / 10 : 0 }))
        .sort((a, b) => b.amount - a.amount);

      const agingList = Array.from(agingMap.values()).sort((a, b) => b.remainingDueAll - a.remainingDueAll);
      const totalNetCollectible = round2(agingList.reduce((s, a) => s + Math.max(0, a.totalBetAll - a.totalWinAll), 0));
      const totalConfirmedPaid = round2(agingList.reduce((s, a) => s + a.totalPaidAll, 0));
      const totalRemainingDue = round2(agingList.reduce((s, a) => s + Math.max(0, a.remainingDueAll), 0));
      const collectionRatePct = totalNetCollectible > 0
        ? Math.min(100, Math.round((totalConfirmedPaid / totalNetCollectible) * 1000) / 10)
        : 0;

      return sendJson(res, 200, {
        ok: true,
        selectedDrawId: targetDrawId,
        selectedDrawTitle: isAllDraws ? 'รวมทุกงวด' : (activeDraw?.title || ''),
        draws: draws.map(d => ({ id: d.id, title: d.title, drawDate: d.drawDate || '' })),
        submissions: {
          slipCount: slipRows.length,
          totalMoney: round2(slipRows.reduce((s, r) => s + r.totalMoney, 0)),
          customerCount: byCustomer.length,
          slips: slipRows,
          byCustomer,
          hourlyBuckets
        },
        pnl: {
          draws: pnlByDraw,
          totals: pnlTotals
        },
        dealerAndCategory: {
          dealers,
          categories,
          categoryTotal: round2(catSum)
        },
        aging: {
          customers: agingList,
          summary: {
            totalNetCollectible,
            totalConfirmedPaid,
            totalRemainingDue,
            collectionRatePct
          }
        }
      });
    }

    // API: Create or Switch Draw Period (Admin only)
    if (req.method === 'POST' && pathname === '/api/draws') {
      if (!requireAdmin(req, res)) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();

      if (body.action === 'switch' && body.drawId) {
        const targetDraw = (db.draws || []).find(d => d.id === String(body.drawId).trim());
        if (!targetDraw) {
          return sendJson(res, 404, { ok: false, error: 'ไม่พบงวดหวยที่ระบุ' });
        }
        db.currentDrawId = targetDraw.id;
        saveDb(db);
        return sendJson(res, 200, { ok: true, currentDrawId: targetDraw.id });
      }

      if (body.action === 'reschedule') {
        const targetId = String(body.drawId || db.currentDrawId || '').trim();
        const targetDraw = (db.draws || []).find(d => d.id === targetId);
        if (!targetDraw) {
          return sendJson(res, 404, { ok: false, error: 'ไม่พบงวดหวยที่ต้องการเลื่อนวัน' });
        }
        const newDrawDate = String(body.drawDate || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(newDrawDate)) {
          return sendJson(res, 400, { ok: false, error: 'กรุณาระบุวันที่ออกรางวัลใหม่ให้ถูกต้อง (YYYY-MM-DD)' });
        }
        const conflictDraw = (db.draws || []).find(d => d.id !== targetDraw.id && d.drawDate === newDrawDate);
        if (conflictDraw) {
          return sendJson(res, 400, { ok: false, error: `มีงวด "${conflictDraw.title}" (${newDrawDate}) อยู่ในระบบแล้ว` });
        }

        const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
        const [yy, mm, dd] = newDrawDate.split('-').map(Number);
        const autoTitle = `งวดวันที่ ${dd} ${thaiMonths[(mm - 1) % 12]} ${yy + 543}`;
        const newTitle = String(body.title || '').trim().slice(0, 120) || autoTitle;

        const oldTitle = targetDraw.title;
        const oldDate = targetDraw.drawDate;
        targetDraw.drawDate = newDrawDate;
        targetDraw.title = newTitle;
        if (targetDraw.winningResult && targetDraw.winningResult.drawDate === oldDate) {
          targetDraw.winningResult.drawDate = newDrawDate;
        }
        normalizeDrawsList(db.draws);
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'เลื่อนวันหวยออก',
          `เลื่อนงวด "${oldTitle}" (${oldDate}) ➔ "${newTitle}" (${newDrawDate})`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'draw_reschedule', drawId: targetDraw.id });
        return sendJson(res, 200, { ok: true, draw: targetDraw });
      }

      const title = String(body.title || 'งวดใหม่').trim().slice(0, 120) || 'งวดใหม่';
      const rawDrawDate = String(body.drawDate || '').trim();
      const drawDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDrawDate)
        ? rawDrawDate
        : new Date().toISOString().slice(0, 10);
      const existingDraw = db.draws.find(d => d.drawDate === drawDate);
      if (existingDraw) {
        db.currentDrawId = existingDraw.id;
        saveDb(db);
        return sendJson(res, 200, { ok: true, draw: existingDraw, alreadyExisted: true });
      }
      const newDraw = {
        id: `DRAW-${Date.now()}`,
        title,
        drawDate,
        status: 'open',
        restrictedNumbers: []
      };
      db.draws.unshift(newDraw);
      normalizeDrawsList(db.draws);
      db.currentDrawId = newDraw.id;
      appendAuditLog(db, getActorFromReq(req, body), 'เปิดงวดหวยใหม่', `สร้างและเปิดรับโพย ${title} (${drawDate})`);
      saveDb(db);
      return sendJson(res, 200, { ok: true, draw: newDraw });
    }

    // API: Record Manual Cash / Bank Transfer Payment
    if (req.method === 'POST' && pathname === '/api/payments/manual') {
      if (!requireTabPermission(req, res, 'tab-payments')) return;
      const body = await parseJsonBody(req, 20 * 1024 * 1024);
      const db = loadDb();
      db.payments = Array.isArray(db.payments) ? db.payments : [];

      const customerName = String(body.customerName || '').trim();
      const amount = Math.round((Number(body.amount) || 0) * 100) / 100;
      if (!customerName) {
        return sendJson(res, 400, { ok: false, error: 'กรุณาระบุชื่อลูกค้า/เด็กโพย' });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return sendJson(res, 400, { ok: false, error: 'กรุณาระบุจำนวนเงินที่รับมากกว่า 0 บาท' });
      }

      const drawId = String(body.drawId || db.currentDrawId || db.draws[0]?.id || '').trim();
      let savedImageUrl = '';
      if (typeof body.base64Image === 'string' && body.base64Image.startsWith('data:image/')) {
        const matches = body.base64Image.match(/^data:(image\/(png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
        if (matches) {
          const imgBuf = Buffer.from(matches[3], 'base64');
          const ext = validateImageMagicBytes(imgBuf, matches[2]);
          if (ext && imgBuf.length <= 12 * 1024 * 1024) {
            const fname = `pay-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
            fs.writeFileSync(path.join(UPLOADS_DIR, fname), imgBuf);
            savedImageUrl = `/uploads/${fname}`;
          }
        }
      }

      const nowIso = new Date().toISOString();
      const actor = getActorFromReq(req, body);
      const refNo = String(body.refNo || '').trim();
      const cleanRef = refNo.toLowerCase();
      const dupOf = cleanRef.length >= 6
        ? db.payments.find(p => p.status !== 'rejected' && String(p.refNo || '').trim().toLowerCase() === cleanRef)
        : null;

      const status = body.status === 'pending' ? 'pending' : 'confirmed';
      const payment = {
        id: `PAY-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        drawId,
        customerName,
        amount,
        bankName: String(body.bankName || 'เงินสด').trim(),
        transferDate: String(body.transferDate || getBangkokDateIso()).trim(),
        transferTime: String(body.transferTime || '').trim(),
        refNo,
        senderName: String(body.senderName || customerName).trim(),
        receiverName: String(body.receiverName || db.settings?.expectedBankReceiverName || '').trim(),
        note: String(body.note || '').trim(),
        imageUrl: savedImageUrl,
        source: savedImageUrl ? 'manual_slip' : 'manual_cash',
        status,
        isDuplicateRef: Boolean(dupOf),
        duplicateOfId: dupOf ? dupOf.id : null,
        receiverMismatch: false,
        createdAt: nowIso,
        confirmedBy: status === 'confirmed' ? actor : null,
        confirmedAt: status === 'confirmed' ? nowIso : null,
        rejectedBy: null,
        rejectedAt: null,
        rejectReason: ''
      };

      db.payments.unshift(payment);
      appendAuditLog(
        db,
        actor,
        'บันทึกรับเงิน / เคลียร์ยอด',
        `บันทึกรับเงินจาก "${customerName}" ยอด ${amount.toLocaleString()} บาท (${payment.bankName}${refNo ? ` • Ref: ${refNo}` : ''})`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'payment_manual', drawId, paymentId: payment.id });
      return sendJson(res, 200, { ok: true, payment });
    }

    // API: Convert an existing image from LINE chat into a Bank Transfer Payment Slip (auto OCR + draw matching)
    if (req.method === 'POST' && pathname === '/api/payments/from-chat-image') {
      if (!requireTabPermission(req, res, 'tab-payments')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      db.payments = Array.isArray(db.payments) ? db.payments : [];

      const imageUrl = String(body.imageUrl || '').trim();
      const customerName = String(body.customerName || '').trim().slice(0, 100) || 'ลูกค้า LINE';
      const explicitDrawId = String(body.drawId || '').trim();

      if (!imageUrl.startsWith('/uploads/') || imageUrl.includes('..') || imageUrl.includes('\\')) {
        return sendJson(res, 400, { ok: false, error: 'URL รูปภาพไม่ถูกต้อง' });
      }
      const safeName = path.basename(imageUrl);
      if (!safeName || safeName.startsWith('.')) {
        return sendJson(res, 400, { ok: false, error: 'URL รูปภาพไม่ถูกต้อง' });
      }
      const fileAbsPath = path.resolve(UPLOADS_DIR, safeName);
      if (!fileAbsPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(fileAbsPath)) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบไฟล์รูปภาพในระบบ' });
      }

      const existingPay = db.payments.find(p => p.imageUrl === imageUrl && p.status !== 'rejected');
      if (existingPay) {
        const matchedDrawTitle =
          (db.draws || []).find(d => d.id === existingPay.drawId)?.title || existingPay.drawId;
        for (const msg of db.lineChats || []) {
          if (msg.imageUrl === imageUrl && msg.type === 'image') {
            msg.paymentId = existingPay.id;
            msg.paymentDrawId = existingPay.drawId;
          }
        }
        saveDb(db);
        return sendJson(res, 200, {
          ok: true,
          alreadyRecorded: true,
          payment: existingPay,
          matchedDrawTitle
        });
      }

      const ext = path.extname(safeName).toLowerCase();
      const mimeType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : 'image/jpeg';
      const dataUrl = `data:${mimeType};base64,${fs.readFileSync(fileAbsPath).toString('base64')}`;

      let tsData = null;
      let ocrNote = '';
      try {
        const ocrResult = await analyzeSlipImage({
          base64Image: dataUrl,
          mimeType,
          settings: db.settings
        });
        if (ocrResult && (isBankTransferOcrResult(ocrResult, ocrResult.nonLotteryReason) || Number(ocrResult?.transferSlip?.amount) > 0)) {
          tsData = parseTransferSlipData(ocrResult, ocrResult.nonLotteryReason || '');
          ocrNote = ocrResult.nonLotteryReason || '';
        } else if (ocrResult?.transferSlip) {
          tsData = parseTransferSlipData(ocrResult, '');
        }
      } catch {}

      if (!tsData) {
        tsData = {
          amount: 0,
          bankName: 'โอนธนาคาร',
          transferDate: '',
          transferTime: '',
          refNo: '',
          senderName: customerName,
          receiverName: '',
          note: 'บันทึกจากรูปในแชท LINE (กรุณาตรวจสอบ/กรอกยอดเงิน)'
        };
      }

      const payment = recordIncomingTransferSlip(db, {
        customerName,
        explicitDrawId,
        fallbackDrawId: db.currentDrawId,
        imageUrl,
        transferSlip: tsData,
        reason: ocrNote,
        source: 'line_slip',
        createdAt: new Date().toISOString()
      });

      const matchedDrawTitle =
        (db.draws || []).find(d => d.id === payment.drawId)?.title || payment.drawId;

      db.slips = (db.slips || []).filter(s => !(s.imageUrl === imageUrl && !s.humanApproved));
      for (const msg of db.lineChats || []) {
        if (msg.imageUrl === imageUrl && msg.type === 'image') {
          msg.text = `💸 สลิปโอนเงิน ${payment.bankName || 'ธนาคาร'} ${payment.amount.toLocaleString()} ฿ → จับคู่เข้า ${matchedDrawTitle} (รอแอดมินยืนยัน)`;
          msg.paymentId = payment.id;
          msg.paymentDrawId = payment.drawId;
        }
      }

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'แปลงรูปแชทเป็นสลิปโอนเงิน',
        `ดึงสลิปโอน ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท ของ "${payment.customerName}" เข้า ${matchedDrawTitle}`
      );
      saveDb(db);
      broadcastSseEvent('payment_received', {
        drawId: payment.drawId,
        paymentId: payment.id,
        customerName: payment.customerName,
        amount: payment.amount,
        bankName: payment.bankName
      });
      broadcastSseEvent('state_updated', {
        source: 'payment_from_chat',
        drawId: payment.drawId,
        paymentId: payment.id
      });
      return sendJson(res, 200, { ok: true, payment, matchedDrawTitle });
    }

    // API: Confirm / Reject / Delete Payment Slip
    const payConfirmMatch = pathname.match(/^\/api\/payments\/([^/]+)\/confirm$/);
    if (req.method === 'POST' && payConfirmMatch) {
      if (!requireTabPermission(req, res, 'tab-payments')) return;
      const paymentId = safeDecodeUriParam(payConfirmMatch[1]);
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const payment = (db.payments || []).find(p => p.id === paymentId);
      if (!payment) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการสลิปโอนเงินนี้' });
      }

      if (body.amount !== undefined) {
        const nextAmt = Math.round((Number(body.amount) || 0) * 100) / 100;
        if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
          return sendJson(res, 400, { ok: false, error: 'จำนวนเงินต้องมากกว่า 0 บาท' });
        }
        payment.amount = nextAmt;
      }
      if (typeof body.drawId === 'string' && body.drawId.trim()) {
        payment.drawId = body.drawId.trim();
      }
      if (typeof body.customerName === 'string' && body.customerName.trim()) {
        payment.customerName = body.customerName.trim();
      }
      if (typeof body.note === 'string') {
        payment.note = body.note.trim();
      }

      const actor = getActorFromReq(req, body);
      payment.status = 'confirmed';
      payment.confirmedBy = actor;
      payment.confirmedAt = new Date().toISOString();
      payment.rejectedBy = null;
      payment.rejectedAt = null;
      payment.rejectReason = '';

      appendAuditLog(
        db,
        actor,
        'ยืนยันรับเงินจากสลิป',
        `ยืนยันสลิป ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท จาก "${payment.customerName}"`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'payment_confirmed', drawId: payment.drawId, paymentId: payment.id });
      return sendJson(res, 200, { ok: true, payment });
    }

    const payRejectMatch = pathname.match(/^\/api\/payments\/([^/]+)\/reject$/);
    if (req.method === 'POST' && payRejectMatch) {
      if (!requireTabPermission(req, res, 'tab-payments')) return;
      const paymentId = safeDecodeUriParam(payRejectMatch[1]);
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const payment = (db.payments || []).find(p => p.id === paymentId);
      if (!payment) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการสลิปโอนเงินนี้' });
      }

      const actor = getActorFromReq(req, body);
      payment.status = 'rejected';
      payment.rejectedBy = actor;
      payment.rejectedAt = new Date().toISOString();
      payment.rejectReason = String(body.reason || 'แอดมินปฏิเสธรายการ').trim();

      appendAuditLog(
        db,
        actor,
        'ปฏิเสธสลิปโอนเงิน',
        `ปฏิเสธสลิป ${payment.amount.toLocaleString()} บาท ของ "${payment.customerName}" (${payment.rejectReason})`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'payment_rejected', drawId: payment.drawId, paymentId: payment.id });
      return sendJson(res, 200, { ok: true, payment });
    }

    const payDeleteMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (req.method === 'DELETE' && payDeleteMatch) {
      if (!requireTabPermission(req, res, 'tab-payments')) return;
      const paymentId = safeDecodeUriParam(payDeleteMatch[1]);
      const db = loadDb();
      const target = (db.payments || []).find(p => p.id === paymentId);
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบรายการสลิปโอนเงินนี้' });
      }
      db.payments = (db.payments || []).filter(p => p.id !== paymentId);
      appendAuditLog(
        db,
        getActorFromReq(req, {}),
        'ลบรายการรับเงิน',
        `ลบรายการ ${target.amount.toLocaleString()} บาท ของ "${target.customerName}"`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'payment_deleted', drawId: target.drawId, paymentId });
      return sendJson(res, 200, { ok: true });
    }

    // API: Fetch GLO Lottery Results or Save/Clear Winning Numbers
    if (req.method === 'POST' && pathname === '/api/draws/winning-result') {
      if (!requireTabPermission(req, res, 'tab-winners')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const draw = db.draws.find(d => d.id === (body.drawId || db.currentDrawId)) || db.draws[0];
      if (!draw) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบงวดหวยที่ระบุ' });
      }

      const todayBangkok = (() => {
        try {
          return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
        } catch {
          return new Date().toISOString().slice(0, 10);
        }
      })();
      const drawDate = String(draw.drawDate || '').trim();
      const isFutureDraw = Boolean(drawDate && drawDate > todayBangkok);

      if (body.action === 'clear') {
        draw.winningResult = null;
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'ล้างผลรางวัลงวด',
          `ล้างผลรางวัลของ "${draw.title}" เพื่อรอผลจริง`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'winning_result', drawId: draw.id });
        return sendJson(res, 200, { ok: true, winningResult: null });
      }

      const sanitizeThreePair = (arr) =>
        Array.isArray(arr)
          ? arr
              .map((v) => String(v || '').replace(/[^\d]/g, '').slice(0, 3))
              .filter((v) => v.length === 3)
              .slice(0, 2)
          : [];
      const extractGloThree = (groupObj) => {
        const list = Array.isArray(groupObj?.number) ? [...groupObj.number] : [];
        list.sort((a, b) => (Number(a?.round) || 0) - (Number(b?.round) || 0));
        return sanitizeThreePair(list.map((item) => item?.value));
      };

      if (body.action === 'fetch_glo') {
        if (isFutureDraw) {
          return sendJson(res, 400, {
            ok: false,
            error: `งวด "${draw.title}" ยังไม่ถึงวันออกรางวัล ไม่สามารถดึงผลกองสลากได้`
          });
        }

        const dateMatch = drawDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!dateMatch) {
          return sendJson(res, 400, {
            ok: false,
            error: 'ไม่พบวันที่ออกรางวัล (drawDate) ของงวดนี้'
          });
        }

        let gloData = null;
        try {
          const gloRes = await fetch('https://www.glo.or.th/api/lottery/getLotteryAward', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
            body: JSON.stringify({ date: dateMatch[3], month: dateMatch[2], year: dateMatch[1] }),
            signal: AbortSignal.timeout(8000)
          });
          if (gloRes.ok) {
            const json = await gloRes.json();
            const resDate = String(json?.response?.date || '').trim();
            const dataObj = json?.response?.data || {};
            const firstPrize = String(dataObj?.first?.number?.[0]?.value || '').replace(/[^\d]/g, '').slice(0, 6);
            const threeFront = extractGloThree(dataObj?.last3f);
            const threeBack = extractGloThree(dataObj?.last3b);
            const twoBottom = String(dataObj?.last2?.number?.[0]?.value || '').replace(/[^\d]/g, '').slice(0, 2);

            if (json?.status === true && resDate === drawDate && firstPrize.length === 6 && twoBottom.length === 2) {
              gloData = {
                firstPrize,
                threeFront,
                threeBack,
                threeHead: firstPrize.slice(0, 3),
                threeTop: firstPrize.slice(-3),
                twoTop: firstPrize.slice(-2),
                twoBottom,
                drawDate: resDate,
                source: `ผลสลากจริงจากกองสลาก (glo.or.th • งวด ${draw.title})`,
                updatedAt: new Date().toISOString()
              };
            }
          }
        } catch (err) {
          console.error('GLO fetch error:', err.message);
        }

        if (!gloData) {
          return sendJson(res, 400, {
            ok: false,
            error: `สำนักงานสลากฯ ยังไม่ประกาศผลรางวัลสำหรับ "${draw.title}" (หรือเชื่อมต่อ glo.or.th ไม่สำเร็จ)`
          });
        }

        draw.winningResult = gloData;
        const gloFrontTxt = gloData.threeFront?.length ? ` • 3 ตัวหน้า ${gloData.threeFront.join('/')}` : '';
        const gloBackTxt = gloData.threeBack?.length ? ` • 3 ตัวหลัง ${gloData.threeBack.join('/')}` : '';
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'ดึงผลกองสลากจริง',
          `ดึงผลรางวัล "${draw.title}": รางวัลที่ 1 ${gloData.firstPrize}${gloFrontTxt}${gloBackTxt} • 2 ตัวล่าง ${gloData.twoBottom}`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'winning_result', drawId: draw.id });
        return sendJson(res, 200, { ok: true, winningResult: draw.winningResult });
      } else {
        if (isFutureDraw) {
          return sendJson(res, 400, {
            ok: false,
            error: `งวด "${draw.title}" ยังไม่ถึงวันออกรางวัล ไม่สามารถบันทึกผลรางวัลล่วงหน้าได้`
          });
        }
        const firstPrize = String(body.firstPrize || '').replace(/[^\d]/g, '').slice(0, 6);
        const threeFront = sanitizeThreePair(body.threeFront);
        const threeBack = sanitizeThreePair(body.threeBack);
        let threeHead = String(body.threeHead || '').replace(/[^\d]/g, '').slice(0, 3);
        if (!threeHead && firstPrize.length === 6) threeHead = firstPrize.slice(0, 3);
        let threeTop = String(body.threeTop || '').replace(/[^\d]/g, '').slice(0, 3);
        if (!threeTop && firstPrize.length === 6) threeTop = firstPrize.slice(-3);
        let twoTop = String(body.twoTop || '').replace(/[^\d]/g, '').slice(0, 2);
        if (!twoTop && threeTop.length >= 2) twoTop = threeTop.slice(-2);
        const twoBottom = String(body.twoBottom || '').replace(/[^\d]/g, '').slice(0, 2);

        if (firstPrize.length !== 6 && threeHead.length !== 3 && threeTop.length !== 3 && twoTop.length !== 2 && twoBottom.length !== 2) {
          return sendJson(res, 400, {
            ok: false,
            error: 'กรุณากรอกเลขรางวัลให้ถูกต้องก่อนกดคำนวณ'
          });
        }

        draw.winningResult = {
          firstPrize,
          threeFront,
          threeBack,
          threeHead,
          threeTop,
          twoTop,
          twoBottom,
          drawDate,
          source: `บันทึกผลรางวัลงวด "${draw.title}"`,
          updatedAt: new Date().toISOString()
        };

        if (body.payoutRates && typeof body.payoutRates === 'object') {
          const safeRates = sanitizeNumericMap(body.payoutRates, ['threeStraight', 'threeToad', 'threeFourTimes', 'twoTop', 'twoBottom'], { min: 1, max: 100000 });
          if (Object.keys(safeRates).length > 0) {
            db.settings.payoutRates = {
              ...(db.settings.payoutRates || {}),
              ...safeRates
            };
          }
        }

        const manFrontTxt = threeFront.length ? ` • 3 ตัวหน้า ${threeFront.join('/')}` : '';
        const manBackTxt = threeBack.length ? ` • 3 ตัวหลัง ${threeBack.join('/')}` : '';
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'บันทึกผลรางวัลงวด',
          `บันทึกผล "${draw.title}": ${firstPrize || threeTop || '-'}${manFrontTxt}${manBackTxt} • 2 ตัวล่าง ${twoBottom || '-'}`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'winning_result', drawId: draw.id });
        return sendJson(res, 200, { ok: true, winningResult: draw.winningResult });
      }
    }

    // API: OCR Restricted Number Notice Image
    if (req.method === 'POST' && pathname === '/api/draws/restrictions/ocr') {
      if (!requireTabPermission(req, res, 'tab-restricted')) return;
      const rlKey = `ai_ocr_${getFreshSessionUser(req)?.username || getClientIp(req)}`;
      if (isAiCostActionRateLimited(rlKey, 60000, 15)) {
        return sendJson(res, 429, { ok: false, error: 'เรียกสแกน AI ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่' });
      }
      const body = await parseJsonBody(req);
      const db = loadDb();
      const base64Image = String(body.base64Image || '');
      const matches = base64Image.match(/^data:(image\/(png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
      if (!matches) {
        return sendJson(res, 400, { ok: false, error: 'กรุณาแนบไฟล์รูปภาพ (JPG, PNG, WebP หรือ GIF)' });
      }
      const imgBuf = Buffer.from(matches[3], 'base64');
      if (!imgBuf.length || imgBuf.length > 10 * 1024 * 1024) {
        return sendJson(res, 400, { ok: false, error: 'รูปภาพต้องมีขนาดไม่เกิน 10 MB' });
      }
      const verifiedExt = validateImageMagicBytes(imgBuf, matches[2]);
      if (!verifiedExt) {
        return sendJson(res, 400, { ok: false, error: 'เนื้อหาไฟล์ไม่ใช่รูปภาพจริง' });
      }

      const fileName = `restrict-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${verifiedExt}`;
      const filePath = path.join(UPLOADS_DIR, fileName);
      fs.writeFileSync(filePath, imgBuf);
      const imageUrl = `/uploads/${fileName}`;

      try {
        const ocrResult = await extractRestrictedNumbersWithGemini({
          base64Image,
          mimeType: matches[1],
          settings: db.settings
        });
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'OCR ใบประกาศเลขอั้น',
          `AI อ่านใบประกาศเลขอั้นพบ ${(ocrResult.allNumbers || []).length} ชุด (${ocrResult.summary || '-'})`
        );
        saveDb(db);
        return sendJson(res, 200, {
          ok: true,
          imageUrl,
          ...ocrResult
        });
      } catch (err) {
        try {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {}
        return sendJson(res, 400, {
          ok: false,
          error: String(err?.message || 'AI ไม่สามารถอ่านรูปภาพนี้ได้ กรุณาลองใหม่')
        });
      }
    }

    // API: Manage Restricted Numbers & Attached Notice Images
    if (req.method === 'POST' && pathname === '/api/draws/restrictions') {
      if (!requireTabPermission(req, res, 'tab-restricted')) return;
      const body = await parseJsonBody(req, MEDIUM_JSON_LIMIT);
      const db = loadDb();
      const draw = db.draws.find(d => d.id === (body.drawId || db.currentDrawId)) || db.draws[0];
      const actor = getActorFromReq(req, body);

      const parsePct = v =>
        v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v))
          ? Math.max(0, Math.min(100, Math.round(Number(v))))
          : 50;

      const unlinkRestrictFileIfUnused = relUrl => {
        if (typeof relUrl !== 'string' || !relUrl.startsWith('/uploads/restrict-')) return;
        const stillUsed = (db.draws || []).some(d =>
          (d.restrictedAttachments || []).some(a => a.imageUrl === relUrl)
        );
        if (stillUsed) return;
        const resolved = path.resolve(PUBLIC_DIR, relUrl.replace(/^\/+/, ''));
        if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
          try {
            fs.unlinkSync(resolved);
          } catch {}
        }
      };

      const parseOptionalExpiresAt = raw => {
        if (!raw || !String(raw).trim()) return null;
        return safeIsoDate(raw);
      };

      if (body.action === 'add_batch') {
        const announcedAt = body.announcedAt
          ? safeIsoDate(body.announcedAt)
          : new Date().toISOString();
        const defaultExpiresAt = parseOptionalExpiresAt(body.expiresAt);
        const defaultPct = parsePct(body.payoutPercent);

        const entriesToAdd = [];
        if (Array.isArray(body.items) && body.items.length > 0) {
          for (const it of body.items) {
            const num = String(it?.number || '').replace(/[^\d]/g, '').trim();
            if (num.length !== 2 && num.length !== 3) continue;
            const pct = parsePct(it?.payoutPercent ?? defaultPct);
            const itemNote = String(it?.note || `เจ้ามือแจ้งอั้นจ่าย ${pct}%`).trim();
            const itemExpiresAt = it?.expiresAt !== undefined ? parseOptionalExpiresAt(it.expiresAt) : defaultExpiresAt;
            if (itemExpiresAt && new Date(itemExpiresAt).getTime() <= new Date(announcedAt).getTime()) {
              return sendJson(res, 400, { ok: false, error: 'เวลาหมดอั้นต้องอยู่หลังเวลาเริ่มประกาศอั้นครับ' });
            }
            entriesToAdd.push({ number: num, payoutPercent: pct, note: itemNote, expiresAt: itemExpiresAt });
          }
        } else {
          if (defaultExpiresAt && new Date(defaultExpiresAt).getTime() <= new Date(announcedAt).getTime()) {
            return sendJson(res, 400, { ok: false, error: 'เวลาหมดอั้นต้องอยู่หลังเวลาเริ่มประกาศอั้นครับ' });
          }
          const rawNums = String(body.numbersText || '')
            .split(/[\s,،\r\n]+/)
            .map(s => s.replace(/[^\d]/g, '').trim())
            .filter(s => s.length === 2 || s.length === 3);
          const defaultNote = String(body.note || `เจ้ามือแจ้งอั้นจ่าย ${defaultPct}%`).trim();
          for (const num of rawNums) {
            entriesToAdd.push({ number: num, payoutPercent: defaultPct, note: defaultNote, expiresAt: defaultExpiresAt });
          }
        }

        let validAttachUrl = '';
        let attachSummary = '';
        if (body.attachment && typeof body.attachment.imageUrl === 'string') {
          const candUrl = body.attachment.imageUrl.trim();
          if (candUrl.startsWith('/uploads/restrict-') && !candUrl.includes('..') && !candUrl.includes('\\')) {
            const resolvedAtt = path.resolve(PUBLIC_DIR, candUrl.replace(/^\/+/, ''));
            if (resolvedAtt.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedAtt)) {
              validAttachUrl = candUrl;
              attachSummary = String(body.attachment.summary || '').trim().slice(0, 300);
            }
          }
        }

        draw.restrictedNumbers = draw.restrictedNumbers || [];
        const uniqueAddedNums = [];
        for (const item of entriesToAdd) {
          const existingIdx = draw.restrictedNumbers.findIndex(r => r.number === item.number);
          const entry = {
            number: item.number,
            payoutPercent: item.payoutPercent,
            announcedAt,
            expiresAt: item.expiresAt || null,
            note: item.note,
            ...(validAttachUrl ? { sourceImageUrl: validAttachUrl } : {})
          };
          if (existingIdx >= 0) {
            draw.restrictedNumbers[existingIdx] = entry;
          } else {
            draw.restrictedNumbers.push(entry);
          }
          if (!uniqueAddedNums.includes(item.number)) uniqueAddedNums.push(item.number);
        }

        if (validAttachUrl) {
          draw.restrictedAttachments = draw.restrictedAttachments || [];
          const existingAtt = draw.restrictedAttachments.find(a => a.imageUrl === validAttachUrl);
          if (!existingAtt) {
            draw.restrictedAttachments.unshift({
              id: `RATT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
              imageUrl: validAttachUrl,
              summary: attachSummary || `แนบใบประกาศอั้น (${uniqueAddedNums.length} ชุด)`,
              numbersCount: uniqueAddedNums.length,
              uploadedAt: announcedAt,
              uploadedBy: actor
            });
          } else {
            existingAtt.numbersCount = uniqueAddedNums.length;
            if (attachSummary) existingAtt.summary = attachSummary;
          }
        }

        const pctSummary = Array.from(new Set(entriesToAdd.map(e => `${e.payoutPercent}%`))).join(', ') || `${defaultPct}%`;
        const expirySuffix = defaultExpiresAt ? ` (หมดอั้น ${defaultExpiresAt})` : '';
        appendAuditLog(
          db,
          actor,
          'ตั้งค่าเลขอั้น',
          `ประกาศเลขอั้น (${uniqueAddedNums.join(', ')}) จ่าย ${pctSummary} ใน ${draw.title}${expirySuffix}${validAttachUrl ? ' [แนบรูปใบประกาศ]' : ''}`
        );
      } else if (body.action === 'update_expiry' && body.number) {
        const cleanNum = String(body.number || '').trim();
        const target = (draw.restrictedNumbers || []).find(r => r.number === cleanNum);
        if (!target) {
          return sendJson(res, 404, { ok: false, error: `ไม่พบเลขอั้น ${cleanNum} ในงวดนี้` });
        }
        const nextExpiresAt = parseOptionalExpiresAt(body.expiresAt);
        if (nextExpiresAt && new Date(nextExpiresAt).getTime() < new Date(target.announcedAt).getTime()) {
          return sendJson(res, 400, { ok: false, error: 'เวลาหมดอั้นต้องอยู่หลังเวลาเริ่มประกาศอั้นครับ' });
        }
        target.expiresAt = nextExpiresAt;
        appendAuditLog(
          db,
          actor,
          'ปรับเวลาหมดอั้น',
          nextExpiresAt
            ? `ตั้งเวลาหมดอั้นเลข ${target.number} เป็น ${nextExpiresAt} ใน ${draw.title}`
            : `ล้างเวลาหมดอั้นเลข ${target.number} (อั้นตลอดงวด) ใน ${draw.title}`
        );
      } else if (body.action === 'remove' && body.number) {
        draw.restrictedNumbers = (draw.restrictedNumbers || []).filter(r => r.number !== body.number);
        appendAuditLog(db, actor, 'ลบเลขอั้น', `ลบเลข ${body.number} ออกจากรายการอั้น`);
      } else if (body.action === 'remove_attachment' && body.attachmentId) {
        const targetAtt = (draw.restrictedAttachments || []).find(a => a.id === body.attachmentId);
        draw.restrictedAttachments = (draw.restrictedAttachments || []).filter(a => a.id !== body.attachmentId);
        if (targetAtt?.imageUrl) {
          unlinkRestrictFileIfUnused(targetAtt.imageUrl);
        }
        appendAuditLog(db, actor, 'ลบรูปใบประกาศเลขอั้น', `ลบรูปแนบใบประกาศเลขอั้นออกจาก ${draw.title}`);
      } else if (body.action === 'clear_all') {
        const oldAtts = draw.restrictedAttachments || [];
        draw.restrictedNumbers = [];
        draw.restrictedAttachments = [];
        for (const att of oldAtts) {
          if (att?.imageUrl) unlinkRestrictFileIfUnused(att.imageUrl);
        }
        appendAuditLog(db, actor, 'ล้างเลขอั้น', `ล้างรายการเลขอั้นและรูปแนบทั้งหมดของ ${draw.title}`);
      }

      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'restrictions', drawId: draw.id });
      return sendJson(res, 200, { ok: true, draw });
    }

    // API: Storage Stats, Orphan Cleanup, Archive Old Draws, Backup & Security Lockouts (Admin only)
    if (req.method === 'POST' && pathname === '/api/admin/security/clear-lockouts') {
      if (!requireAdmin(req, res)) return;
      const db = loadDb();
      loginAttempts.clear();
      accountLoginAttempts.clear();
      appendAuditLog(db, getActorFromReq(req, {}), 'ปลดล็อกความปลอดภัย', 'ล้างรายการ IP/บัญชีที่ถูกล็อกชั่วคราวจากการใส่รหัสผิด');
      saveDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/admin/storage-stats') {
      if (!requireAdmin(req, res)) return;
      const db = loadDb();
      let dbSizeBytes = 0;
      try {
        if (fs.existsSync(DB_FILE)) dbSizeBytes = fs.statSync(DB_FILE).size;
      } catch {}

      const refs = collectReferencedUploadBasenames(db);
      let uploadsCount = 0;
      let uploadsBytes = 0;
      let orphanCount = 0;
      let orphanBytes = 0;
      try {
        if (fs.existsSync(UPLOADS_DIR)) {
          const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
          for (const ent of entries) {
            if (!ent.isFile() || ent.name.startsWith('.')) continue;
            const fullPath = path.join(UPLOADS_DIR, ent.name);
            let fsize = 0;
            try {
              fsize = fs.statSync(fullPath).size;
            } catch {}
            uploadsCount += 1;
            uploadsBytes += fsize;
            if (!refs.has(ent.name)) {
              orphanCount += 1;
              orphanBytes += fsize;
            }
          }
        }
      } catch {}

      const cutoffDate = addDaysIsoDate(getBangkokDateIso(), -60);
      const drawStorageList = (db.draws || [])
        .filter(Boolean)
        .map(d => {
          const drawSlips = (db.slips || []).filter(s => s.drawId === d.id);
          const imageSlips = drawSlips.filter(
            s => typeof s.imageUrl === 'string' && s.imageUrl.startsWith('/uploads/')
          );
          const seenFiles = new Set();
          let imageBytes = 0;
          for (const sl of imageSlips) {
            const base = path.basename(sl.imageUrl.split('?')[0]);
            if (!base || seenFiles.has(base)) continue;
            seenFiles.add(base);
            try {
              const fp = path.join(UPLOADS_DIR, base);
              if (fp.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(fp)) {
                imageBytes += fs.statSync(fp).size;
              }
            } catch {}
          }
          return {
            id: d.id,
            title: d.title || d.drawDate || d.id,
            drawDate: d.drawDate || '',
            isCurrent: d.id === db.currentDrawId,
            slipsCount: drawSlips.length,
            imageSlipsCount: imageSlips.length,
            imageBytes
          };
        })
        .sort((a, b) => String(b.drawDate || '').localeCompare(String(a.drawDate || '')));

      const archivableDraws = drawStorageList
        .filter(d => !d.isCurrent && /^\d{4}-\d{2}-\d{2}$/.test(String(d.drawDate || '')) && d.drawDate < cutoffDate && d.imageSlipsCount > 0)
        .map(d => ({
          id: d.id,
          title: d.title,
          drawDate: d.drawDate,
          imageSlipsCount: d.imageSlipsCount
        }));

      return sendJson(res, 200, {
        ok: true,
        dbSizeBytes,
        totalDraws: (db.draws || []).length,
        totalSlips: (db.slips || []).length,
        totalPayments: (db.payments || []).length,
        uploadsCount,
        uploadsBytes,
        orphanCount,
        orphanBytes,
        archivableDraws,
        drawStorageList,
        security: {
          maxIpAttempts: MAX_LOGIN_ATTEMPTS,
          maxAccountAttempts: MAX_ACCOUNT_LOGIN_ATTEMPTS,
          windowMinutes: Math.round(LOGIN_WINDOW_MS / 60000),
          activeIpLockouts: countActiveRateLimitEntries(loginAttempts, MAX_LOGIN_ATTEMPTS),
          activeAccountLockouts: countActiveRateLimitEntries(accountLoginAttempts, MAX_ACCOUNT_LOGIN_ATTEMPTS)
        }
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/storage/cleanup-orphans') {
      if (!requireAdmin(req, res)) return;
      const db = loadDb();
      const refs = collectReferencedUploadBasenames(db);
      let deletedCount = 0;
      let freedBytes = 0;
      try {
        if (fs.existsSync(UPLOADS_DIR)) {
          const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
          for (const ent of entries) {
            if (!ent.isFile() || ent.name.startsWith('.')) continue;
            if (refs.has(ent.name)) continue;
            const fullPath = path.join(UPLOADS_DIR, ent.name);
            try {
              const fsize = fs.statSync(fullPath).size;
              fs.unlinkSync(fullPath);
              deletedCount += 1;
              freedBytes += fsize;
            } catch {}
          }
        }
      } catch {}
      appendAuditLog(
        db,
        getActorFromReq(req, {}),
        'ล้างไฟล์รูปตกค้าง',
        `ลบไฟล์รูปที่ไม่ได้ใช้งาน ${deletedCount} ไฟล์ (ประหยัดพื้นที่ ${(freedBytes / 1024).toFixed(1)} KB)`
      );
      saveDb(db);
      return sendJson(res, 200, { ok: true, deletedCount, freedBytes });
    }

    if (req.method === 'POST' && pathname === '/api/admin/storage/archive-old-draws') {
      if (!requireAdmin(req, res)) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const rawDays = Number(body.daysOld);
      const daysOld = Number.isFinite(rawDays) ? Math.max(30, Math.min(365, Math.round(rawDays))) : 60;
      const cutoffDate = addDaysIsoDate(getBangkokDateIso(), -daysOld);

      const backupsDir = path.join(DATA_DIR, 'backups');
      if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
      const backupFile = `db-pre-archive-${Date.now()}.json`;
      if (fs.existsSync(DB_FILE)) {
        fs.copyFileSync(DB_FILE, path.join(backupsDir, backupFile));
      }

      const oldDrawIds = new Set(
        (db.draws || [])
          .filter(d => d && d.id !== db.currentDrawId && /^\d{4}-\d{2}-\d{2}$/.test(String(d.drawDate || '')) && d.drawDate < cutoffDate)
          .map(d => d.id)
      );

      const keepRefs = new Set();
      const keepUrl = u => {
        const s = String(u || '').trim();
        if (s.startsWith('/uploads/')) keepRefs.add(path.basename(s.split('?')[0]));
      };
      for (const pay of db.payments || []) keepUrl(pay?.imageUrl);
      for (const u of db.users || []) keepUrl(u?.avatarUrl);
      for (const dr of db.draws || []) {
        for (const att of dr?.restrictedAttachments || []) keepUrl(att?.imageUrl);
      }
      for (const sl of db.slips || []) {
        if (!oldDrawIds.has(sl.drawId)) keepUrl(sl?.imageUrl);
      }

      let archivedSlipsCount = 0;
      let freedFiles = 0;
      let freedBytes = 0;
      const touchedDraws = new Set();

      for (const sl of db.slips || []) {
        if (!oldDrawIds.has(sl.drawId)) continue;
        if (typeof sl.imageUrl === 'string' && sl.imageUrl.startsWith('/uploads/')) {
          const base = path.basename(sl.imageUrl.split('?')[0]);
          if (base && !keepRefs.has(base)) {
            const fullPath = path.join(UPLOADS_DIR, base);
            if (fullPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(fullPath)) {
              try {
                const sz = fs.statSync(fullPath).size;
                fs.unlinkSync(fullPath);
                freedFiles += 1;
                freedBytes += sz;
              } catch {}
            }
          }
          sl.imageUrl = '';
          sl.imageArchived = true;
          archivedSlipsCount += 1;
          touchedDraws.add(sl.drawId);
        }
      }

      for (const msg of db.lineChats || []) {
        if (oldDrawIds.has(msg.drawId) && typeof msg.imageUrl === 'string' && msg.imageUrl.startsWith('/uploads/')) {
          const base = path.basename(msg.imageUrl.split('?')[0]);
          if (base && !keepRefs.has(base)) {
            msg.imageUrl = '';
          }
        }
      }

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'จัดเก็บรูปงวดเก่า',
        `จัดเก็บรูปโพยงวดเก่ากว่า ${daysOld} วัน จำนวน ${touchedDraws.size} งวด (${archivedSlipsCount} บิล, ลบ ${freedFiles} ไฟล์, เก็บยอดตัวเลขทั้งหมดไว้ครบ)`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'archive_old_draws' });
      return sendJson(res, 200, {
        ok: true,
        archivedDrawsCount: touchedDraws.size,
        archivedSlipsCount,
        freedFiles,
        freedBytes,
        backupFile
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/storage/archive-draw') {
      if (!requireAdmin(req, res)) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const targetDrawId = String(body.drawId || '').trim();
      if (!targetDrawId) {
        return sendJson(res, 400, { error: 'กรุณาระบุงวดที่ต้องการล้างไฟล์รูปโพย' });
      }
      const db = loadDb();
      const targetDraw = (db.draws || []).find(d => d && d.id === targetDrawId);
      if (!targetDraw) {
        return sendJson(res, 404, { error: 'ไม่พบงวดที่ระบุ' });
      }
      if (targetDraw.id === db.currentDrawId) {
        return sendJson(res, 400, { error: 'ไม่สามารถล้างรูปโพยของงวดปัจจุบันที่กำลังใช้งานอยู่ได้' });
      }

      const backupsDir = path.join(DATA_DIR, 'backups');
      if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
      const backupFile = `db-pre-archive-draw-${Date.now()}.json`;
      if (fs.existsSync(DB_FILE)) {
        fs.copyFileSync(DB_FILE, path.join(backupsDir, backupFile));
      }

      const keepRefs = new Set();
      const keepUrl = u => {
        const s = String(u || '').trim();
        if (s.startsWith('/uploads/')) keepRefs.add(path.basename(s.split('?')[0]));
      };
      for (const pay of db.payments || []) keepUrl(pay?.imageUrl);
      for (const u of db.users || []) keepUrl(u?.avatarUrl);
      for (const dr of db.draws || []) {
        for (const att of dr?.restrictedAttachments || []) keepUrl(att?.imageUrl);
      }
      for (const sl of db.slips || []) {
        if (sl.drawId !== targetDrawId) keepUrl(sl?.imageUrl);
      }

      let archivedSlipsCount = 0;
      let freedFiles = 0;
      let freedBytes = 0;

      for (const sl of db.slips || []) {
        if (sl.drawId !== targetDrawId) continue;
        if (typeof sl.imageUrl === 'string' && sl.imageUrl.startsWith('/uploads/')) {
          const base = path.basename(sl.imageUrl.split('?')[0]);
          if (base && !keepRefs.has(base)) {
            const fullPath = path.join(UPLOADS_DIR, base);
            if (fullPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(fullPath)) {
              try {
                const sz = fs.statSync(fullPath).size;
                fs.unlinkSync(fullPath);
                freedFiles += 1;
                freedBytes += sz;
              } catch {}
            }
          }
          sl.imageUrl = '';
          sl.imageArchived = true;
          archivedSlipsCount += 1;
        }
      }

      for (const msg of db.lineChats || []) {
        if (msg.drawId === targetDrawId && typeof msg.imageUrl === 'string' && msg.imageUrl.startsWith('/uploads/')) {
          const base = path.basename(msg.imageUrl.split('?')[0]);
          if (base && !keepRefs.has(base)) {
            msg.imageUrl = '';
          }
        }
      }

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'ล้างรูปโพยรายงวด',
        `ล้างไฟล์รูปโพยงวด "${targetDraw.title || targetDraw.drawDate}" (${archivedSlipsCount} บิล, ลบ ${freedFiles} ไฟล์, คืนพื้นที่ ${(freedBytes / (1024 * 1024)).toFixed(2)} MB — ข้อมูลตัวเลขและยอดเงินอยู่ครบ)`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'archive_single_draw', drawId: targetDrawId });
      return sendJson(res, 200, {
        ok: true,
        drawId: targetDrawId,
        drawTitle: targetDraw.title || targetDraw.drawDate,
        archivedSlipsCount,
        freedFiles,
        freedBytes,
        backupFile
      });
    }

    if (req.method === 'GET' && pathname === '/api/admin/backup-db') {
      if (!requireAdmin(req, res)) return;
      loadDb();
      const rawJson = fs.existsSync(DB_FILE) ? fs.readFileSync(DB_FILE) : Buffer.from('{}');
      const fname = `lotto-backup-${getBangkokDateIso()}.json`;
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Cache-Control': 'no-store'
      });
      res.end(rawJson);
      return;
    }

    // API: Reset Demo Database
    if (req.method === 'POST' && pathname === '/api/reset') {
      if (!requireAdmin(req, res)) return;
      const initial = buildInitialDb();
      saveDb(initial);
      return sendJson(res, 200, { ok: true, message: 'รีเซ็ตข้อมูลตัวอย่างเริ่มต้นเรียบร้อยแล้ว' });
    }

    // API: Update Settings (Whitelisted Fields + Secret Protection)
    if (req.method === 'POST' && pathname === '/api/settings') {
      if (!requireAdmin(req, res)) return;
      const body = await parseJsonBody(req, MEDIUM_JSON_LIMIT);
      const db = loadDb();
      const s = db.settings || {};

      if (typeof body.ocrPriorityMode === 'string' && ['api_primary', 'auto_hybrid', 'antigravity_only', 'api_only'].includes(body.ocrPriorityMode)) {
        s.ocrPriorityMode = body.ocrPriorityMode;
      }
      if (typeof body.ocrPipelineMode === 'string' && ['flash_only', 'fast_two_stage', 'pro_only'].includes(body.ocrPipelineMode)) {
        s.ocrPipelineMode = body.ocrPipelineMode;
      }
      if (typeof body.aiProviderMode === 'string' && ['gemini_primary', 'deepseek_to_gemini', 'deepseek_primary', 'balanced'].includes(body.aiProviderMode)) {
        s.aiProviderMode = body.aiProviderMode;
      }
      if (typeof body.deepseekBaseUrl === 'string') {
        const u = body.deepseekBaseUrl.trim().replace(/\/+$/, '');
        if (/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[^\s]*)?$/.test(u)) s.deepseekBaseUrl = u;
      }
      if (typeof body.deepseekModel === 'string' && /^[a-zA-Z0-9._\/-]{2,80}$/.test(body.deepseekModel.trim())) {
        s.deepseekModel = body.deepseekModel.trim();
      }
      if (body.geminiCreditRefThb !== undefined) {
        const refV = Number(body.geminiCreditRefThb);
        if (Number.isFinite(refV) && refV >= 1 && refV <= 1000000) {
          s.geminiCreditRefThb = Math.round(refV * 100) / 100;
        }
      }
      if (body.geminiCreditBaselineThb !== undefined && body.geminiCreditBaselineThb !== '' && body.geminiCreditBaselineThb !== null) {
        const baseV = Number(body.geminiCreditBaselineThb);
        if (Number.isFinite(baseV) && baseV >= 0 && baseV <= 1000000) {
          const roundedBase = Math.round(baseV * 100) / 100;
          if (roundedBase !== Number(s.geminiCreditBaselineThb) || !s.geminiCreditBaselineAt) {
            s.geminiCreditBaselineThb = roundedBase;
            s.geminiCreditBaselineAt = new Date().toISOString();
            s.geminiSpentSinceBaselineThb = 0;
          }
        }
      }
      if (typeof body.geminiModel === 'string' && /^[a-zA-Z0-9._-]{2,80}$/.test(body.geminiModel.trim())) {
        s.geminiModel = body.geminiModel.trim();
      }
      if (typeof body.permutationMode === 'string' && ['keep_raw', 'expand'].includes(body.permutationMode)) {
        s.permutationMode = body.permutationMode;
      }
      if (typeof body.useColumnSlicing === 'boolean') s.useColumnSlicing = body.useColumnSlicing;
      if (typeof body.checkMultiplesOf11 === 'boolean') s.checkMultiplesOf11 = body.checkMultiplesOf11;
      if (typeof body.drawCutoffTime === 'string' && /^\d{2}:\d{2}$/.test(body.drawCutoffTime.trim())) {
        s.drawCutoffTime = body.drawCutoffTime.trim();
      }
      if (typeof body.nextDrawOpenTime === 'string' && /^\d{2}:\d{2}$/.test(body.nextDrawOpenTime.trim())) {
        s.nextDrawOpenTime = body.nextDrawOpenTime.trim();
      }
      if (typeof body.afterCutoffAction === 'string' && ['reject_until_open', 'auto_next_draw'].includes(body.afterCutoffAction)) {
        s.afterCutoffAction = body.afterCutoffAction;
      }
      if (typeof body.autoOpenNextDraw === 'boolean') s.autoOpenNextDraw = body.autoOpenNextDraw;
      if (body.autoOpenDrawDaysAfter !== undefined) {
        const daysVal = Math.round(Number(body.autoOpenDrawDaysAfter));
        if (Number.isFinite(daysVal)) {
          s.autoOpenDrawDaysAfter = Math.max(0, Math.min(7, daysVal));
        }
      }
      if (typeof body.expectedBankReceiverName === 'string') {
        s.expectedBankReceiverName = body.expectedBankReceiverName.trim().slice(0, 120);
      }
      if (body.payoutRates && typeof body.payoutRates === 'object') {
        const safeRates = sanitizeNumericMap(body.payoutRates, ['threeStraight', 'threeToad', 'threeFourTimes', 'twoTop', 'twoBottom'], { min: 1, max: 100000 });
        if (Object.keys(safeRates).length > 0) {
          s.payoutRates = { ...(s.payoutRates || {}), ...safeRates };
        }
      }
      if (body.riskLimits && typeof body.riskLimits === 'object') {
        const safeLimits = sanitizeNumericMap(body.riskLimits, ['threeStraight', 'threeToad', 'threePerm', 'twoTop', 'twoBottom'], { min: 0, max: 10000000 });
        if (Object.keys(safeLimits).length > 0) {
          s.riskLimits = { ...(s.riskLimits || {}), ...safeLimits };
        }
      }

      // Only overwrite secret fields when a real non-masked non-empty string is explicitly submitted
      if (typeof body.geminiApiKey === 'string') {
        const k = body.geminiApiKey.trim();
        if (k && !k.includes('••') && !/^\*+$/.test(k)) s.geminiApiKey = k;
      }
      if (typeof body.deepseekApiKey === 'string') {
        const dk = body.deepseekApiKey.trim();
        if (dk && !dk.includes('••') && !/^\*+$/.test(dk)) s.deepseekApiKey = dk;
      }
      if (typeof body.lineChannelAccessToken === 'string') {
        const t = body.lineChannelAccessToken.trim();
        if (t && !t.includes('••') && !/^\*+$/.test(t)) s.lineChannelAccessToken = t;
      }
      if (typeof body.lineChannelSecret === 'string') {
        const sec = body.lineChannelSecret.trim();
        if (sec && !sec.includes('••') && !/^\*+$/.test(sec)) s.lineChannelSecret = sec;
      }

      db.settings = s;
      db.slips.forEach(sl => recalculateSlipItems(sl, db.settings));
      checkAndAutoOpenNextDraw(db);
      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'แก้ไขการตั้งค่าระบบ',
        `บันทึกการตั้งค่า (โหมดชุดกลับ: ${s.permutationMode || 'keep_raw'}, โหมด OCR: ${s.ocrPriorityMode || 'auto_hybrid'})`
      );
      saveDb(db);
      return sendJson(res, 200, { ok: true, settings: sanitizeSettings(db.settings) });
    }

    // API: Upload & Run OCR on Paper Slip Image
    if (req.method === 'POST' && pathname === '/api/slips/ocr') {
      const preUser = getFreshSessionUser(req);
      if (!preUser) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }
      const body = await parseJsonBody(req);
      if (body.isTrainingOnly) {
        if (!requireTabPermission(req, res, 'tab-inspector')) return;
      } else {
        if (!requireAnyTabPermission(req, res, ['tab-line', 'tab-inspector', 'tab-dashboard'])) return;
      }
      const db = loadDb();
      const drawId = body.drawId || db.currentDrawId || db.draws[0].id;
      const currentDraw = db.draws.find(d => d.id === drawId) || db.draws[0];

      const customerName = String(body.customerName || 'ลูกค้าทั่วไป (LINE)').trim().slice(0, 100) || 'ลูกค้าทั่วไป (LINE)';
      const nextRound = getNextRoundForCustomer(db.slips, currentDraw.id, customerName);
      const title = String(body.title || `รอบที่ ${nextRound} — โพยกระดาษ (${customerName})`).trim().slice(0, 150);
      const base64Image = body.base64Image || '';
      const columnSlices = body.columnSlices || null;
      const submittedAt = body.submittedAt ? safeIsoDate(body.submittedAt) : new Date().toISOString();

      let savedImageUrl = '/uploads/slip-16-11-page1.jpg';
      if (base64Image && base64Image.startsWith('data:image/')) {
        const matches = base64Image.match(/^data:(image\/(\w+));base64,(.+)$/);
        if (!matches) {
          return sendJson(res, 400, { ok: false, error: 'รูปแบบไฟล์รูปภาพไม่ถูกต้อง' });
        }
        const imgBuf = Buffer.from(matches[3], 'base64');
        const verifiedExt = validateImageMagicBytes(imgBuf, matches[2]);
        if (!verifiedExt) {
          return sendJson(res, 400, { ok: false, error: 'ไฟล์ที่อัปโหลดไม่ใช่รูปภาพจริง (รองรับ JPG, PNG, WebP, GIF)' });
        }
        const fileName = `slip-${Date.now()}.${verifiedExt}`;
        const filePath = path.join(UPLOADS_DIR, fileName);
        fs.writeFileSync(filePath, imgBuf);
        savedImageUrl = `/uploads/${fileName}`;
      }

      const isTrainingOnly = Boolean(body.isTrainingOnly);
      const priorityMode = db.settings.ocrPriorityMode || 'api_primary';
      const agOnline = isAntigravityOnline();
      const hasApiKey = Boolean((db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
      const apiAvailable = hasApiKey && !isGeminiApiQuotaCoolingDown();
      const shouldQueueAntigravityDirect =
        priorityMode === 'antigravity_only' ||
        (priorityMode === 'auto_hybrid' && agOnline) ||
        (priorityMode === 'api_primary' && !apiAvailable) ||
        (Boolean(base64Image) && !hasApiKey && priorityMode !== 'api_only');

      if (shouldQueueAntigravityDirect) {
        const newSlip = {
          id: `${isTrainingOnly ? 'TRAIN' : 'SLIP'}-${Date.now().toString().slice(-6)}`,
          drawId: isTrainingOnly ? 'TRAINING_ARCHIVE' : currentDraw.id,
          isTrainingOnly,
          roundNumber: isTrainingOnly ? 0 : nextRound,
          title: isTrainingOnly ? `[โพยเก่าฝึกสอน AI] ${title}` : title,
          sheetDate: '16/11',
          sheetPage: String(nextRound),
          customerName,
          customerLineId: body.customerLineId || `U_${Date.now().toString().slice(-5)}`,
          source: isTrainingOnly ? 'โหมดฝึกสอนจากโพยเก่า' : (body.source || 'อัปโหลดรูปโพย (Antigravity Priority)'),
          imageUrl: savedImageUrl,
          rotationDeg: 0,
          isGrid4x30: true,
          status: 'pending_antigravity',
          humanApproved: false,
          approvedBy: null,
          approvedAt: null,
          modelUsed: !hasApiKey && !agOnline
            ? 'รอตั้งค่า Gemini API Key / รอ Antigravity อ่าน'
            : 'antigravity-agent (รอคิวอ่าน...)',
          ocrMode: 'antigravity_queue',
          usage: { inputTokens: 0, outputTokens: 0, estimatedCostTHB: 0 },
          totalItems: 0,
          totalMoney: 0,
          reviewCount: 0,
          createdAt: submittedAt,
          items: []
        };

        db.slips.push(newSlip);
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'ส่งโพยเข้าคิว Antigravity (Priority #1)',
          `อัปโหลดโพยของ "${customerName}" (${newSlip.title}) เข้าคิวให้ Antigravity Agent อ่านลายมืออัตโนมัติ`
        );
        saveDb(db);

        // Wait up to 8000ms (polling every 500ms) in case Antigravity completes it while the HTTP request is open
        let completedSlip = null;
        const jobPromise = new Promise(resolve => {
          antigravityPendingJobs.set(newSlip.id, {
            jobId: newSlip.id,
            slipId: newSlip.id,
            imageUrl: savedImageUrl,
            customerName,
            title: newSlip.title,
            createdAt: submittedAt,
            status: 'pending',
            resolve
          });
        });

        const pollWaitPromise = (async () => {
          for (let tick = 0; tick < 16; tick++) {
            await new Promise(r => setTimeout(r, 500));
            const latestDb = loadDb();
            const found = (latestDb.slips || []).find(s => s.id === newSlip.id);
            if (found && found.status !== 'pending_antigravity') {
              return found;
            }
          }
          return null;
        })();

        completedSlip = await Promise.race([jobPromise, pollWaitPromise]);
        antigravityPendingJobs.delete(newSlip.id);

        if (completedSlip && completedSlip.isPaymentSlip) {
          return sendJson(res, 200, {
            ok: true,
            isPaymentSlip: true,
            payment: completedSlip.payment,
            message: `💳 ตรวจพบสลิปโอนเงิน ${completedSlip.payment?.amount?.toLocaleString() || 0} บาท — บันทึกเข้าคิวรอตรวจในแท็บ 7 แล้ว`
          });
        }

        if (completedSlip && completedSlip.skippedNonLottery) {
          return sendJson(res, 200, {
            ok: false,
            skippedNonLottery: true,
            error: `ภาพนี้ไม่ใช่โพยหวย (${completedSlip.reason || 'รูปทั่วไป'}) — ระบบข้ามไม่นำเข้าคิวบิลครับ`
          });
        }

        if (completedSlip && completedSlip.status !== 'pending_antigravity') {
          return sendJson(res, 200, {
            ok: true,
            slip: completedSlip,
            ocrResult: {
              mode: 'antigravity_direct',
              modelUsed: completedSlip.modelUsed,
              items: completedSlip.items
            }
          });
        }

        // If not completed within 8s and Antigravity went offline in auto_hybrid mode with an API key available, fallback to Gemini API Key
        if (priorityMode === 'auto_hybrid' && !isAntigravityOnline() && hasApiKey) {
          const ocrResult = await analyzeSlipImage({
            base64Image: base64Image || fs.readFileSync(path.join(UPLOADS_DIR, 'slip-16-11-page1.jpg')).toString('base64'),
            columnSlices,
            settings: db.settings,
            learnedRules: db.learnedRules || [],
            customerName,
            runnerLayout: db.runnerLayouts?.[customerName] || null
          });
          const latestDb = loadDb();
          const nonLotFb = detectNonLotteryOcrResult(ocrResult);
          if (nonLotFb.isNotLottery) {
            latestDb.slips = (latestDb.slips || []).filter(s => s.id !== newSlip.id);
            if (isBankTransferOcrResult(ocrResult, nonLotFb.reason)) {
              const tsData = parseTransferSlipData(ocrResult, nonLotFb.reason);
              const payment = recordIncomingTransferSlip(latestDb, {
                customerName,
                fallbackDrawId: currentDraw.id,
                imageUrl: savedImageUrl,
                transferSlip: tsData,
                reason: nonLotFb.reason,
                source: 'upload_slip',
                createdAt: submittedAt
              });
              appendAuditLog(
                latestDb,
                getActorFromReq(req, body),
                'รับสลิปโอนเงิน (รอตรวจ)',
                `พบสลิปโอนเงิน ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท จาก "${payment.customerName}"`
              );
              saveDb(latestDb);
              broadcastSseEvent('payment_received', {
                drawId: payment.drawId,
                paymentId: payment.id,
                customerName: payment.customerName,
                amount: payment.amount,
                bankName: payment.bankName
              });
              broadcastSseEvent('state_updated', { source: 'payment_received', drawId: payment.drawId, paymentId: payment.id });
              return sendJson(res, 200, {
                ok: true,
                isPaymentSlip: true,
                payment,
                message: `💳 ตรวจพบสลิปโอนเงิน ${payment.amount.toLocaleString()} บาท — บันทึกเข้าคิวรอตรวจในแท็บ 7 แล้ว`
              });
            }
            appendAuditLog(
              latestDb,
              getActorFromReq(req, body),
              'กรองรูปที่ไม่ใช่โพยหวยออกอัตโนมัติ',
              `ข้ามรูปของ "${customerName}" เนื่องจากไม่ใช่โพยหวย (${nonLotFb.reason})`
            );
            saveDb(latestDb);
            return sendJson(res, 200, {
              ok: false,
              skippedNonLottery: true,
              error: `ภาพนี้ไม่ใช่โพยหวย (${nonLotFb.reason}) — ระบบข้ามไม่นำเข้าคิวบิลครับ`
            });
          }
          const targetSlip = (latestDb.slips || []).find(s => s.id === newSlip.id);
          if (targetSlip) {
            const items = ocrResult.items || [];
            const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
            const maxColInSlip = items.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);
            targetSlip.items = items;
            targetSlip.rowsPerCol = Number(ocrResult.rowsPerCol) || maxRowInSlip;
            targetSlip.isGrid4x30 = maxColInSlip <= 4 && Math.max(maxRowInSlip, targetSlip.rowsPerCol) >= 25;
            targetSlip.totalItems = items.filter(i => !i.isEmpty).length;
            targetSlip.totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
            targetSlip.reviewCount = items.filter(i => i.needsReview).length;
            targetSlip.status = targetSlip.reviewCount > 0 ? 'needs_review' : 'ai_passed';
            targetSlip.modelUsed = ocrResult.modelUsed;
            targetSlip.ocrMode = ocrResult.mode;
            targetSlip.usage = ocrResult.usage;
            saveDb(latestDb);
            return sendJson(res, 200, {
              ok: true,
              slip: targetSlip,
              ocrResult
            });
          }
        }

        return sendJson(res, 200, {
          ok: true,
          queuedForAntigravity: true,
          slip: newSlip
        });
      }

      let ocrResult;
      try {
        ocrResult = await analyzeSlipImage({
          base64Image: base64Image || fs.readFileSync(path.join(UPLOADS_DIR, 'slip-16-11-page1.jpg')).toString('base64'),
          columnSlices,
          settings: db.settings,
          learnedRules: db.learnedRules || [],
          customerName,
          runnerLayout: db.runnerLayouts?.[customerName] || null,
          allowDemoFallback: !base64Image
        });
        if (ocrResult && ocrResult.mode === 'live_gemini') {
          geminiApiExhaustedUntil = 0;
          lastGeminiError = '';
        }
      } catch (ocrErr) {
        const errMsg = sanitizeErrorText(ocrErr?.message || 'Gemini API Error').slice(0, 140);
        lastGeminiError = errMsg;
        if (/429|quota|RESOURCE_EXHAUSTED|rate.?limit|billing|exceeded/i.test(errMsg)) {
          geminiApiExhaustedUntil = Date.now() + 30 * 60 * 1000;
        }
        if ((priorityMode === 'api_primary' || priorityMode === 'auto_hybrid') && isAntigravityOnline()) {
          const fallbackSlip = {
            id: `${isTrainingOnly ? 'TRAIN' : 'SLIP'}-${Date.now().toString().slice(-6)}`,
            drawId: isTrainingOnly ? 'TRAINING_ARCHIVE' : currentDraw.id,
            isTrainingOnly,
            roundNumber: isTrainingOnly ? 0 : nextRound,
            title: isTrainingOnly ? `[โพยเก่าฝึกสอน AI] ${title}` : title,
            sheetDate: '16/11',
            sheetPage: String(nextRound),
            customerName,
            customerLineId: body.customerLineId || `U_${Date.now().toString().slice(-5)}`,
            source: isTrainingOnly ? 'โหมดฝึกสอนจากโพยเก่า' : (body.source || 'อัปโหลดรูปโพย (Antigravity Backup)'),
            imageUrl: savedImageUrl,
            rotationDeg: 0,
            isGrid4x30: true,
            status: 'pending_antigravity',
            humanApproved: false,
            approvedBy: null,
            approvedAt: null,
            modelUsed: 'antigravity-agent (Backup หลัง API เต็ม/ขัดข้อง)',
            ocrMode: 'antigravity_backup',
            usage: { inputTokens: 0, outputTokens: 0, estimatedCostTHB: 0 },
            totalItems: 0,
            totalMoney: 0,
            reviewCount: 0,
            createdAt: submittedAt,
            items: []
          };
          db.slips.push(fallbackSlip);
          appendAuditLog(
            db,
            getActorFromReq(req, body),
            'สลับใช้ Antigravity Backup',
            `ส่งบิล ${fallbackSlip.id} ให้ Antigravity อ่านแทนเนื่องจาก Gemini API ขัดข้อง (${errMsg.slice(0, 80)})`
          );
          saveDb(db);
          broadcastSseEvent('state_updated', { source: 'ocr_fallback', drawId: fallbackSlip.drawId, slipId: fallbackSlip.id });
          return sendJson(res, 200, {
            ok: true,
            queuedForAntigravity: true,
            fallbackToBackup: true,
            slip: fallbackSlip
          });
        }
        return sendJson(res, 502, { ok: false, error: `Gemini API ขัดข้อง: ${errMsg}` });
      }

      const nonLotDirect = detectNonLotteryOcrResult(ocrResult);
      if (nonLotDirect.isNotLottery) {
        if (isBankTransferOcrResult(ocrResult, nonLotDirect.reason)) {
          const tsData = parseTransferSlipData(ocrResult, nonLotDirect.reason);
          const payment = recordIncomingTransferSlip(db, {
            customerName,
            fallbackDrawId: currentDraw.id,
            imageUrl: savedImageUrl,
            transferSlip: tsData,
            reason: nonLotDirect.reason,
            source: 'upload_slip',
            createdAt: submittedAt
          });
          appendAuditLog(
            db,
            getActorFromReq(req, body),
            'รับสลิปโอนเงิน (รอตรวจ)',
            `พบสลิปโอนเงิน ${payment.bankName || ''} ${payment.amount.toLocaleString()} บาท จาก "${payment.customerName}"`
          );
          saveDb(db);
          broadcastSseEvent('payment_received', {
            drawId: payment.drawId,
            paymentId: payment.id,
            customerName: payment.customerName,
            amount: payment.amount,
            bankName: payment.bankName
          });
          broadcastSseEvent('state_updated', { source: 'payment_received', drawId: payment.drawId, paymentId: payment.id });
          return sendJson(res, 200, {
            ok: true,
            isPaymentSlip: true,
            payment,
            message: `💳 ตรวจพบสลิปโอนเงิน ${payment.amount.toLocaleString()} บาท — บันทึกเข้าคิวรอตรวจในแท็บ 7 แล้ว`
          });
        }
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'กรองรูปที่ไม่ใช่โพยหวยออกอัตโนมัติ',
          `ข้ามรูปของ "${customerName}" เนื่องจากไม่ใช่โพยหวย (${nonLotDirect.reason})`
        );
        saveDb(db);
        return sendJson(res, 200, {
          ok: false,
          skippedNonLottery: true,
          error: `ภาพนี้ไม่ใช่โพยหวย (${nonLotDirect.reason}) — ระบบข้ามไม่นำเข้าคิวบิลครับ`
        });
      }

      const items = ocrResult.items || [];
      const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
      const maxColInSlip = items.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);
      const totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
      const reviewCount = items.filter(i => i.needsReview).length;

      const newSlip = {
        id: `${isTrainingOnly ? 'TRAIN' : 'SLIP'}-${Date.now().toString().slice(-6)}`,
        drawId: isTrainingOnly ? 'TRAINING_ARCHIVE' : currentDraw.id,
        isTrainingOnly,
        roundNumber: isTrainingOnly ? 0 : nextRound,
        title: isTrainingOnly ? `[โพยเก่าฝึกสอน AI] ${title}` : title,
        sheetDate: ocrResult.sheetDate || '16/11',
        sheetPage: String(nextRound),
        customerName,
        customerLineId: body.customerLineId || `U_${Date.now().toString().slice(-5)}`,
        source: isTrainingOnly ? 'โหมดฝึกสอนจากโพยเก่า' : (body.source || 'อัปโหลดรูปโพย (OCR)'),
        imageUrl: savedImageUrl,
        rotationDeg: Number(ocrResult.rotationNeededDeg) || 0,
        tableBox: ocrResult.tableBox || null,
        rowsPerCol: Number(ocrResult.rowsPerCol) || maxRowInSlip,
        isGrid4x30: maxColInSlip <= 4 && Math.max(maxRowInSlip, Number(ocrResult.rowsPerCol) || 0) >= 25,
        status: reviewCount > 0 ? 'needs_review' : 'ai_passed',
        humanApproved: false,
        approvedBy: null,
        approvedAt: null,
        modelUsed: ocrResult.modelUsed,
        ocrMode: ocrResult.mode,
        usage: ocrResult.usage,
        totalItems: items.filter(i => !i.isEmpty).length,
        totalMoney,
        reviewCount,
        createdAt: submittedAt,
        items
      };

      db.slips.push(newSlip);
      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'เพิ่มโพยกระดาษ (OCR)',
        `เพิ่มโพยของ "${customerName}" (${newSlip.title}) จำนวน ${newSlip.totalItems} รายการ ยอดรวม ${totalMoney.toLocaleString()} บาท`
      );
      saveDb(db);

      return sendJson(res, 200, {
        ok: true,
        slip: newSlip,
        ocrResult
      });
    }

    // API: Flatten / Straighten Slip Image via 8-point Coons Patch (or restore original)
    if (req.method === 'POST' && /^\/api\/slips\/[^/]+\/flatten$/.test(pathname)) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', '').replace('/flatten', ''));
      const body = await parseJsonBody(req);
      const db = loadDb();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });

      if (body.restoreOriginal) {
        if (!slip.originalImageUrl) {
          return sendJson(res, 400, { ok: false, error: 'ไม่มีรูปต้นฉบับให้กู้คืน' });
        }
        const prevFlat = slip.imageUrl;
        slip.imageUrl = slip.originalImageUrl;
        slip.rotationDeg = slip.originalRotationDeg ?? 0;
        slip.isFlattened = false;
        if (Array.isArray(slip.originalTableQuad) && slip.originalTableQuad.length === 4) {
          slip.tableQuad = slip.originalTableQuad;
        }
        if (Array.isArray(slip.originalTableMids) && slip.originalTableMids.length === 4) {
          slip.tableMids = slip.originalTableMids;
        }
        if (Array.isArray(slip.tableQuad) && slip.tableQuad.length === 4) {
          const xs = slip.tableQuad.map(p => Number(p[0]) || 0);
          const ys = slip.tableQuad.map(p => Number(p[1]) || 0);
          slip.tableBox = [Math.round(Math.min(...ys)), Math.round(Math.min(...xs)), Math.round(Math.max(...ys)), Math.round(Math.max(...xs))];
        }
        if (
          prevFlat &&
          prevFlat !== slip.imageUrl &&
          prevFlat.startsWith('/uploads/flattened-')
        ) {
          const oldPath = path.resolve(PUBLIC_DIR, prevFlat.replace(/^\/+/, ''));
          if (oldPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(oldPath)) {
            try { fs.unlinkSync(oldPath); } catch {}
          }
        }
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'คืนค่ารูปโพยต้นฉบับ',
          `คืนค่ารูปต้นฉบับของ "${slip.customerName}" (${slip.title})`
        );
        saveDb(db);
        return sendJson(res, 200, { ok: true, slip });
      }

      const rawImg = String(body.base64Image || '');
      const matches = rawImg.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i);
      if (!matches) {
        return sendJson(res, 400, { ok: false, error: 'ไฟล์ภาพที่แปลงแล้วไม่ถูกต้อง' });
      }
      const flatBuf = Buffer.from(matches[2], 'base64');
      const verifiedFlatExt = validateImageMagicBytes(flatBuf, matches[1]);
      if (!verifiedFlatExt) {
        return sendJson(res, 400, { ok: false, error: 'เนื้อหาไฟล์ภาพที่แปลงแล้วไม่ใช่รูปภาพจริง' });
      }
      const fileName = `flattened-${Date.now()}.${verifiedFlatExt}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), flatBuf);

      if (!slip.isFlattened) {
        slip.originalImageUrl = slip.originalImageUrl || slip.imageUrl;
        slip.originalRotationDeg = slip.originalRotationDeg ?? (slip.rotationDeg || 0);
      } else if (slip.imageUrl && slip.imageUrl.startsWith('/uploads/flattened-')) {
        const oldPath = path.resolve(PUBLIC_DIR, slip.imageUrl.replace(/^\/+/, ''));
        if (oldPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(oldPath)) {
          try { fs.unlinkSync(oldPath); } catch {}
        }
      }

      if (Array.isArray(body.sourceQuad) && body.sourceQuad.length === 4) {
        slip.originalTableQuad = body.sourceQuad;
      }
      if (Array.isArray(body.sourceMids) && body.sourceMids.length === 4) {
        slip.originalTableMids = body.sourceMids;
      }

      db.runnerLayouts = db.runnerLayouts || {};
      if (slip.customerName && Array.isArray(body.sourceQuad) && body.sourceQuad.length === 4) {
        const xs = body.sourceQuad.map(p => Number(p[0]) || 0);
        const ys = body.sourceQuad.map(p => Number(p[1]) || 0);
        db.runnerLayouts[slip.customerName] = {
          ...(db.runnerLayouts[slip.customerName] || {}),
          tableBox: [Math.round(Math.min(...ys)), Math.round(Math.min(...xs)), Math.round(Math.max(...ys)), Math.round(Math.max(...xs))],
          tableQuad: body.sourceQuad,
          tableMids: Array.isArray(body.sourceMids) && body.sourceMids.length === 4 ? body.sourceMids : null,
          colSplits: Array.isArray(body.colSplits) ? body.colSplits : db.runnerLayouts[slip.customerName]?.colSplits || null,
          totalCols: Number(body.totalCols) || db.runnerLayouts[slip.customerName]?.totalCols || 4,
          rowsPerCol: Number(body.rowsPerCol) || db.runnerLayouts[slip.customerName]?.rowsPerCol || 30,
          preferredRotationDeg: slip.originalRotationDeg ?? 0,
          learnedCount: (db.runnerLayouts[slip.customerName]?.learnedCount || 0) + 1,
          updatedAt: new Date().toISOString()
        };
      }

      slip.imageUrl = `/uploads/${fileName}`;
      slip.rotationDeg = 0;
      slip.isFlattened = true;
      if (Array.isArray(body.flatBox) && body.flatBox.length === 4) slip.tableBox = body.flatBox;
      if (Array.isArray(body.flatQuad) && body.flatQuad.length === 4) slip.tableQuad = body.flatQuad;
      if (Array.isArray(body.flatMids) && body.flatMids.length === 4) slip.tableMids = body.flatMids;
      if (Array.isArray(body.colSplits) && body.colSplits.length >= 2) slip.colSplits = body.colSplits;

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'แปลงรูปโพยเป็นภาพเอกสารตรง',
        `ดัดแปลงรูปโพยของ "${slip.customerName}" (${slip.title}) เป็นภาพเอกสารตรง`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'flatten',
        drawId: slip.drawId,
        slipId: slip.id
      });
      return sendJson(res, 200, { ok: true, slip });
    }

    // API: Stage 1 AI Auto-Scan Paper Edges & Mesh (or Recall Runner Layout Memory)
    if (req.method === 'POST' && /^\/api\/slips\/[^/]+\/auto-scan$/.test(pathname)) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const rlKey = `ai_ocr_${getFreshSessionUser(req)?.username || getClientIp(req)}`;
      if (isAiCostActionRateLimited(rlKey, 60000, 15)) {
        return sendJson(res, 429, { ok: false, error: 'เรียกสแกน AI ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่' });
      }
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', '').replace('/auto-scan', ''));
      const body = await parseJsonBody(req);
      const db = loadDb();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });

      const savedLayout = db.runnerLayouts?.[slip.customerName] || null;
      const hasApiKey = Boolean((db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());

      let imgBase64 = '';
      if (typeof body.base64Image === 'string' && body.base64Image.startsWith('data:image/')) {
        imgBase64 = body.base64Image;
      } else if (slip.imageUrl && slip.imageUrl.startsWith('/uploads/')) {
        const resolvedImg = path.resolve(PUBLIC_DIR, slip.imageUrl.replace(/^\/+/, ''));
        if (resolvedImg.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedImg)) {
          imgBase64 = fs.readFileSync(resolvedImg).toString('base64');
        }
      }

      if (hasApiKey && imgBase64) {
        try {
          const mesh = await detectPaperMeshWithGemini({
            base64Image: imgBase64,
            settings: db.settings,
            runnerLayout: savedLayout,
            customerName: slip.customerName
          });
          return sendJson(res, 200, { ok: true, source: 'gemini_vision', mesh });
        } catch (scanErr) {
          const safeScanErr = sanitizeErrorText(scanErr?.message || 'Scan failed');
          if (savedLayout && Array.isArray(savedLayout.tableQuad)) {
            return sendJson(res, 200, {
              ok: true,
              source: 'runner_memory',
              warning: safeScanErr,
              mesh: {
                rotationNeededDeg: savedLayout.preferredRotationDeg || 0,
                totalCols: savedLayout.totalCols || 4,
                rowsPerCol: savedLayout.rowsPerCol || 21,
                tableQuad: savedLayout.tableQuad,
                tableMids: savedLayout.tableMids || null,
                colSplits: savedLayout.colSplits || null,
                learnedCount: savedLayout.learnedCount || 1
              }
            });
          }
          return sendJson(res, 502, { ok: false, error: safeScanErr });
        }
      }

      if (savedLayout && Array.isArray(savedLayout.tableQuad)) {
        return sendJson(res, 200, {
          ok: true,
          source: 'runner_memory',
          mesh: {
            rotationNeededDeg: savedLayout.preferredRotationDeg || 0,
            totalCols: savedLayout.totalCols || 4,
            rowsPerCol: savedLayout.rowsPerCol || 21,
            tableQuad: savedLayout.tableQuad,
            tableMids: savedLayout.tableMids || null,
            colSplits: savedLayout.colSplits || null,
            learnedCount: savedLayout.learnedCount || 1
          }
        });
      }

      return sendJson(res, 200, {
        ok: false,
        needsManualOnce: true,
        message: 'ยังไม่พบ Gemini API Key และยังไม่เคยจำแบบฟอร์มของเด็กโพยคนนี้ — ปรับกรอบ 8 จุดครั้งแรกให้แถว 1 อยู่ใต้หัวตารางถึงแถวสุดท้ายเหนือรวม แล้วกด "📄 แปลงเป็นภาพเอกสารตรง" เพื่อให้ระบบจำไว้ใช้รอบหน้าอัตโนมัติครับ'
      });
    }

    // API: Re-run AI OCR on an Existing Slip Image (supports upright rotated image from client)
    if (req.method === 'POST' && /^\/api\/slips\/[^/]+\/reocr$/.test(pathname)) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const rlKey = `ai_ocr_${getFreshSessionUser(req)?.username || getClientIp(req)}`;
      if (isAiCostActionRateLimited(rlKey, 60000, 15)) {
        return sendJson(res, 429, { ok: false, error: 'เรียกสแกน AI ถี่เกินไป กรุณารอสักครู่แล้วลองใหม่' });
      }
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', '').replace('/reocr', ''));
      const body = await parseJsonBody(req);
      const db = loadDb();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });

      const hasApiKey = Boolean((db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
      if (!hasApiKey) {
        return sendJson(res, 400, {
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า Gemini API Key — กรุณาไปใส่คีย์ในแท็บ 7. ตั้งค่า ➔ 2. โมเดล AI ก่อนกดอ่านใหม่'
        });
      }

      let imgBase64 = '';
      let clientSentPreRotated = false;
      if (typeof body.base64Image === 'string' && body.base64Image.startsWith('data:image/')) {
        imgBase64 = body.base64Image;
        clientSentPreRotated = true;
      } else if (slip.imageUrl && slip.imageUrl.startsWith('/uploads/')) {
        const relImg = slip.imageUrl.replace(/^\/+/, '');
        const resolvedImg = path.resolve(PUBLIC_DIR, relImg);
        if (resolvedImg.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedImg)) {
          imgBase64 = fs.readFileSync(resolvedImg).toString('base64');
        }
      }

      if (!imgBase64) {
        return sendJson(res, 400, { ok: false, error: 'ไม่พบไฟล์รูปภาพของบิลนี้สำหรับการอ่านใหม่' });
      }

      const forceMode =
        typeof body.forceMode === 'string' && ['flash_only', 'fast_two_stage', 'pro_only'].includes(body.forceMode)
          ? body.forceMode
          : '';
      const forceProvider =
        typeof body.forceProvider === 'string' && ['deepseek', 'gemini'].includes(body.forceProvider)
          ? body.forceProvider
          : '';
      const ocrResult = await analyzeSlipImage({
        base64Image: imgBase64,
        settings: forceMode ? { ...db.settings, ocrPipelineMode: forceMode } : db.settings,
        learnedRules: db.learnedRules || [],
        customerName: slip.customerName,
        runnerLayout: db.runnerLayouts?.[slip.customerName] || null,
        allowDemoFallback: false,
        forceProvider
      });

      const items = (ocrResult.items || []).map(it => ({
        ...it,
        ocrOriginalNumText: it.ocrOriginalNumText || it.numText || '',
        ocrOriginalAmtText: it.ocrOriginalAmtText || it.amtText || '',
        box2d: it.box2d || null
      }));

      const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
      const maxColInSlip = items.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);

      slip.items = items;
      slip.rowsPerCol = Number(ocrResult.rowsPerCol) || maxRowInSlip;
      slip.isGrid4x30 = maxColInSlip <= 4 && Math.max(maxRowInSlip, slip.rowsPerCol) >= 25;
      slip.totalItems = items.filter(i => !i.isEmpty).length;
      slip.totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
      slip.reviewCount = items.filter(i => i.needsReview).length;
      recordGeminiUsageDeduction(db, ocrResult);
      if (ocrResult.tableBox && !slip.isFlattened) slip.tableBox = ocrResult.tableBox;
      if (ocrResult.tableQuad && !slip.isFlattened) slip.tableQuad = ocrResult.tableQuad;
      if (ocrResult.tableMids && !slip.isFlattened) slip.tableMids = ocrResult.tableMids;
      if (ocrResult.colSplits && !slip.isFlattened) slip.colSplits = ocrResult.colSplits;
      if (Array.isArray(ocrResult.columnSubtotals) && ocrResult.columnSubtotals.length > 0) {
        slip.columnSubtotals = normalizeColumnSubtotals(ocrResult.columnSubtotals);
      }
      if (ocrResult.sheetDate) slip.sheetDate = ocrResult.sheetDate;
      if (body.rotationDeg !== undefined) {
        slip.rotationDeg = ((Number(body.rotationDeg) || 0) % 360 + 360) % 360;
      } else if (!clientSentPreRotated && ocrResult.rotationNeededDeg) {
        slip.rotationDeg = ((Number(ocrResult.rotationNeededDeg) || 0) % 360 + 360) % 360;
      }
      slip.modelUsed = ocrResult.modelUsed;
      slip.ocrMode = ocrResult.mode;
      slip.usage = ocrResult.usage;
      slip.humanApproved = false;
      slip.approvedBy = null;
      slip.approvedAt = null;
      slip.status = slip.reviewCount > 0 ? 'needs_review' : 'ai_passed';

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'อ่านโพยด้วย AI ใหม่ (Re-OCR)',
        `อ่านโพย "${slip.customerName}" (${slip.title}) ใหม่สำเร็จ (${slip.totalItems} รายการ รวม ${slip.totalMoney.toLocaleString()} บาท)`
      );
      saveDb(db);
      broadcastSseEvent('ocr_completed', {
        drawId: slip.drawId,
        slipId: slip.id,
        customerName: slip.customerName,
        totalItems: slip.totalItems,
        totalMoney: slip.totalMoney
      });
      return sendJson(res, 200, { ok: true, slip });
    }

    // API: Re-parse a LINE Free-Text Slip using Updated Parser Rules (e.g. ลบ / หท)
    if (req.method === 'POST' && /^\/api\/slips\/[^/]+\/reparse-text$/.test(pathname)) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', '').replace('/reparse-text', ''));
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });

      let rawText = typeof slip.rawText === 'string' ? slip.rawText.trim() : '';
      if (!rawText && !slip.imageUrl) {
        const chats = (db.lineChats || []).filter(
          c =>
            c.sender === 'customer' &&
            c.type === 'text' &&
            (!c.drawId || c.drawId === slip.drawId) &&
            c.customerName === slip.customerName &&
            c.text
        );
        const exact = chats.find(c => c.timestamp === slip.createdAt);
        if (exact) {
          rawText = String(exact.text).trim();
        } else {
          const tsSlip = new Date(slip.createdAt).getTime();
          if (Number.isFinite(tsSlip)) {
            let best = null;
            let bestDiff = 60001;
            for (const c of chats) {
              const tsChat = new Date(c.timestamp).getTime();
              if (!Number.isFinite(tsChat)) continue;
              const diff = Math.abs(tsChat - tsSlip);
              if (diff < bestDiff) {
                bestDiff = diff;
                best = c;
              }
            }
            if (best) rawText = String(best.text).trim();
          }
        }
      }

      if (!rawText) {
        return sendJson(res, 400, { ok: false, error: 'ไม่พบข้อความดิบต้นฉบับของบิลนี้สำหรับแปลงใหม่' });
      }

      const items = parseFreeTextMessage(rawText, db.settings);
      if (items.length === 0) {
        return sendJson(res, 400, { ok: false, error: 'ไม่พบรายการตัวเลขที่แปลงได้จากข้อความต้นฉบับ' });
      }

      slip.rawText = rawText;
      slip.items = items;
      slip.totalItems = items.length;
      slip.totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
      slip.reviewCount = items.filter(i => i.needsReview).length;
      recordGeminiUsageDeduction(db, ocrResult);
      slip.humanApproved = false;
      slip.approvedBy = null;
      slip.approvedAt = null;
      slip.status = slip.reviewCount > 0 ? 'needs_review' : 'ai_passed';

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'แปลงข้อความ LINE ใหม่',
        `แปลงข้อความ "${slip.customerName}" (${slip.title}) ใหม่ได้ ${slip.totalItems} รายการ รวม ${slip.totalMoney.toLocaleString()} บาท`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'reparse_text',
        drawId: slip.drawId,
        slipId: slip.id
      });
      return sendJson(res, 200, { ok: true, slip });
    }

    // API: Enter or Append Numbers Manually for a Slip (when AI OCR cannot read / times out)
    if (req.method === 'POST' && /^\/api\/slips\/[^/]+\/manual-text$/.test(pathname)) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', '').replace('/manual-text', ''));
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      const mode = body.mode === 'replace' ? 'replace' : 'append';
      if (!rawText) {
        return sendJson(res, 400, { ok: false, error: 'กรุณากรอกตัวเลขหรือข้อความโพยก่อนบันทึก' });
      }

      const db = loadDb();
      const slip = (db.slips || []).find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });

      const parsedItems = parseFreeTextMessage(rawText, db.settings);
      if (parsedItems.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'ไม่พบรายการตัวเลขที่ระบบอ่านได้ กรุณาพิมพ์รูปแบบ เช่น 59=200, 95-200, 532*6=132 หรือคีย์ลงตารางด้านล่างโดยตรง'
        });
      }

      const existingItems = Array.isArray(slip.items) ? slip.items : [];
      let nextItems;
      if (mode === 'replace') {
        nextItems = parsedItems;
        slip.rawText = rawText;
      } else {
        const maxRowCol1 = existingItems.reduce(
          (maxR, it) => ((Number(it.col) || 1) === 1 ? Math.max(maxR, Number(it.row) || 0) : maxR),
          0
        );
        const appendedItems = parsedItems.map((it, idx) => ({
          ...it,
          col: 1,
          row: maxRowCol1 + idx + 1
        }));
        nextItems = [...existingItems, ...appendedItems];
        slip.rawText = [slip.rawText, rawText].filter(Boolean).join('\n');
      }

      slip.items = nextItems;
      slip.totalItems = nextItems.filter(i => !i.isEmpty && !i.excluded).length;
      slip.excludedCount = nextItems.filter(i => !i.isEmpty && i.excluded).length;
      slip.totalMoney = Math.round(nextItems.reduce((s, i) => s + (i.excluded ? 0 : (i.rowTotalMoney || 0)), 0) * 100) / 100;
      slip.reviewCount = nextItems.filter(i => i.needsReview && !i.excluded).length;
      slip.modelUsed = 'กรอกมือ (Manual)';
      slip.ocrMode = 'manual';
      slip.humanApproved = false;
      slip.approvedBy = null;
      slip.approvedAt = null;
      slip.status = slip.reviewCount > 0 ? 'needs_review' : 'ai_passed';
      removeSlipFromGeminiQueue(slip.id);

      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'กรอกตัวเลขในบิลด้วยมือ',
        `${mode === 'replace' ? 'แทนที่' : 'เพิ่ม'}รายการด้วยมือให้ "${slip.customerName}" (${slip.title}) +${parsedItems.length} รายการ รวม ${slip.totalItems} รายการ (${slip.totalMoney.toLocaleString()} บาท)`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'manual_text',
        drawId: slip.drawId,
        slipId: slip.id
      });
      return sendJson(res, 200, { ok: true, slip, addedCount: parsedItems.length });
    }

    // API: Retry Backup-Waiting / Stalled Slips via Gemini OCR Queue
    if (req.method === 'POST' && pathname === '/api/ai-queue/retry-all') {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      if (isAiCostActionRateLimited('retry_all_global', 20000, 1)) {
        return sendJson(res, 429, { ok: false, error: 'เพิ่งสั่งส่งคิวซ้ำไป กรุณารอ 20 วินาทีแล้วลองใหม่' });
      }
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const hasApiKey = Boolean((db.settings?.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
      if (!hasApiKey) {
        return sendJson(res, 400, { ok: false, error: 'ยังไม่ได้ตั้งค่า Gemini API Key ในระบบ' });
      }

      geminiApiExhaustedUntil = 0;
      lastGeminiError = '';

      const tasksToQueue = [];
      for (const s of db.slips || []) {
        const isRetryCandidate =
          s.status === 'pending_antigravity' ||
          (s.status === 'pending_gemini' && !geminiOcrActive.has(s.id) && !geminiOcrQueue.some(q => q.slipId === s.id));
        if (!isRetryCandidate) continue;
        const absPath = resolveSlipImageAbsPath(s.imageUrl);
        if (!absPath) continue;
        s.status = 'pending_gemini';
        s.ocrMode = 'gemini_background_queue';
        s.modelUsed = 'Gemini API (กำลังอ่านโพย...)';
        tasksToQueue.push({ slipId: s.id, imageAbsPath: absPath });
      }

      if (tasksToQueue.length > 0) {
        appendAuditLog(
          db,
          getActorFromReq(req, body),
          'สั่งลองอ่านคิว AI ใหม่ทั้งหมด',
          `ส่งโพยที่ค้าง/รอ AI สำรอง จำนวน ${tasksToQueue.length} ใบเข้าคิว Gemini API ใหม่`
        );
        saveDb(db);
        for (const t of tasksToQueue) {
          enqueueBackgroundGeminiOcr(t.slipId, t.imageAbsPath);
        }
        broadcastSseEvent('state_updated', { source: 'ai_queue_retry_all', retriedCount: tasksToQueue.length });
      }

      return sendJson(res, 200, { ok: true, retriedCount: tasksToQueue.length });
    }

    // API: Recalculate All Slips Under Updated Lottery Rules (Admin or x-antigravity-key)
    if (req.method === 'POST' && pathname === '/api/slips/recalculate-all') {
      const sessionUser = getFreshSessionUser(req);
      const hasValidAgKey = Boolean(
        req.headers['x-antigravity-key'] &&
        safeEqualStr(req.headers['x-antigravity-key'], ANTIGRAVITY_KEY)
      );
      if ((!sessionUser || sessionUser.role !== 'admin') && !hasValidAgKey) {
        return sendJson(res, 403, {
          ok: false,
          error: 'เฉพาะผู้ดูแลระบบ (Admin) หรือ Antigravity Key ที่ถูกต้องเท่านั้นที่สั่งคำนวณใหม่ทั้งหมดได้'
        });
      }

      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      db.settings = db.settings || {};

      if (typeof body.permutationMode === 'string' && ['keep_raw', 'expand'].includes(body.permutationMode)) {
        db.settings.permutationMode = body.permutationMode;
      }
      if (typeof body.ocrPriorityMode === 'string' && ['api_primary', 'auto_hybrid', 'antigravity_only', 'api_only'].includes(body.ocrPriorityMode)) {
        db.settings.ocrPriorityMode = body.ocrPriorityMode;
      }
      if (typeof body.ocrPipelineMode === 'string' && ['flash_only', 'fast_two_stage', 'pro_only'].includes(body.ocrPipelineMode)) {
        db.settings.ocrPipelineMode = body.ocrPipelineMode;
      }
      if (typeof body.geminiModel === 'string' && /^[a-zA-Z0-9._-]{2,80}$/.test(body.geminiModel.trim())) {
        db.settings.geminiModel = body.geminiModel.trim();
      }
      if (body.payoutRates && typeof body.payoutRates === 'object') {
        const safeRates = sanitizeNumericMap(body.payoutRates, ['threeStraight', 'threeToad', 'threeFourTimes', 'twoTop', 'twoBottom'], { min: 1, max: 100000 });
        if (Object.keys(safeRates).length > 0) {
          db.settings.payoutRates = {
            ...(db.settings.payoutRates || {}),
            ...safeRates
          };
        }
      }

      const activeDrawId = body.drawId || db.currentDrawId;
      const summarizeDraw = drawId => {
        const round2 = v => Math.round((Number(v) || 0) * 100) / 100;
        const slips = (db.slips || []).filter(s => s.drawId === drawId && s.status !== 'cancelled' && !s.isTrainingOnly);
        const patternCounts = {};
        let totalMoney = 0;
        let approvedCount = 0;
        let reviewCount = 0;
        for (const s of slips) {
          totalMoney = round2(totalMoney + (Number(s.totalMoney) || 0));
          if (s.humanApproved) approvedCount += 1;
          reviewCount += Number(s.reviewCount) || 0;
          for (const it of s.items || []) {
            if (it.isEmpty || it.excluded) continue;
            const pt = it.patternType || 'unknown';
            patternCounts[pt] = (patternCounts[pt] || 0) + 1;
          }
        }
        return {
          slipCount: slips.length,
          approvedCount,
          reviewCount,
          totalMoney,
          patternCounts
        };
      };

      const before = summarizeDraw(activeDrawId);
      const beforeSigMap = new Map();
      if (!body.skipRecalc) {
        for (const sl of db.slips || []) {
          beforeSigMap.set(
            sl.id,
            (sl.items || []).map(it => `${it.baseNumber}|${it.patternType}|${it.straightAmt}|${it.toadAmt}|${it.bottomAmt}|${it.permTotalAmt}|${it.excluded ? 1 : 0}`)
          );
        }

        for (const sl of db.slips || []) {
          recalculateSlipItems(sl, db.settings);
        }
      }

      let changedItemsCount = 0;
      if (!body.skipRecalc) {
        for (const sl of db.slips || []) {
          const oldSigs = beforeSigMap.get(sl.id) || [];
          (sl.items || []).forEach((it, idx) => {
            const newSig = `${it.baseNumber}|${it.patternType}|${it.straightAmt}|${it.toadAmt}|${it.bottomAmt}|${it.permTotalAmt}|${it.excluded ? 1 : 0}`;
            if (oldSigs[idx] !== newSig) changedItemsCount += 1;
          });
        }
      }

      const after = summarizeDraw(activeDrawId);
      appendAuditLog(
        db,
        getActorFromReq(req, body),
        body.skipRecalc ? 'อัปเดตโหมด AI OCR' : 'คำนวณบิลทั้งหมดใหม่ตามกติกา',
        body.skipRecalc
          ? `ปรับโหมด OCR: ${db.settings.ocrPriorityMode || '-'} / โมเดล: ${db.settings.geminiModel || '-'}`
          : `คำนวณบิลใหม่ทั้งหมด (${db.slips.length} บิล, อัปเดตรายการ ${changedItemsCount} แถว, งวด ${activeDrawId}: ${after.slipCount} บิล ยอดรวม ${after.totalMoney.toLocaleString()} บาท)`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'recalculate_all', drawId: activeDrawId });

      return sendJson(res, 200, {
        ok: true,
        settings: sanitizeSettings(db.settings),
        activeDrawId,
        before,
        after,
        changedItemsCount
      });
    }

    // API: Batch Approve All Clean Unapproved Slips (0 warnings) in Draw
    if (req.method === 'POST' && pathname === '/api/slips/batch-approve-clean') {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const targetDrawId = String(body.drawId || db.currentDrawId || '').trim();
      const actor = getActorFromReq(req, body);
      const nowIso = new Date().toISOString();
      const approvedIds = [];

      for (const s of db.slips || []) {
        if (s.drawId !== targetDrawId || s.isTrainingOnly) continue;
        if (s.humanApproved || isPendingOcrStatus(s.status)) continue;
        if ((Number(s.reviewCount) || 0) > 0) continue;
        const hasRealItems = Array.isArray(s.items) && s.items.some(it => !it.isEmpty && !it.excluded && it.numText);
        if (!hasRealItems) continue;

        s.humanApproved = true;
        s.status = 'verified';
        s.reviewCount = 0;
        s.approvedBy = actor;
        s.approvedAt = nowIso;
        approvedIds.push(s.id);
      }

      if (approvedIds.length > 0) {
        appendAuditLog(
          db,
          actor,
          'อนุมัติด่วนบิลไม่มีจุดเตือน',
          `ยืนยันและนำเข้า Pool แบบกลุ่มจำนวน ${approvedIds.length} บิล (เฉพาะบิล 0 จุดเตือน)`
        );
        saveDb(db);
        broadcastSseEvent('state_updated', {
          source: 'batch_approve_clean',
          drawId: targetDrawId,
          approvedCount: approvedIds.length
        });
      }
      return sendJson(res, 200, { ok: true, approvedCount: approvedIds.length, approvedIds });
    }

    // API: Update / Verify a Slip & Auto-Learn Handwriting Corrections!
    if (req.method === 'PUT' && pathname.startsWith('/api/slips/')) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', ''));
      const body = await parseJsonBody(req, MEDIUM_JSON_LIMIT);
      const db = loadDb();
      db.learnedRules = db.learnedRules || [];

      const slip = db.slips.find(s => s.id === slipId);
      if (!slip) return sendJson(res, 404, { error: 'ไม่พบบิลนี้ในระบบ' });

      if (body.rotationDeg !== undefined) {
        slip.rotationDeg = ((Number(body.rotationDeg) || 0) % 360 + 360) % 360;
        if (!Array.isArray(body.items) && !body.markVerified && body.customerName === undefined && body.title === undefined) {
          saveDb(db);
          return sendJson(res, 200, { ok: true, slip });
        }
      }

      if (Array.isArray(body.columnSubtotals)) {
        slip.columnSubtotals = normalizeColumnSubtotals(body.columnSubtotals);
        if (!Array.isArray(body.items) && !body.markVerified && !body.unverify) {
          appendAuditLog(
            db,
            getActorFromReq(req, body),
            'บันทึกยอดเทียบท้ายคอลัมน์',
            `ตั้งค่ายอด "รวม" ท้ายคอลัมน์ของ "${slip.customerName}" (${slip.title})`
          );
          saveDb(db);
          return sendJson(res, 200, { ok: true, slip });
        }
      }

      if (body.customerName !== undefined) {
        const cleanCust = String(body.customerName || '').trim().slice(0, 100);
        if (cleanCust) slip.customerName = cleanCust;
      }
      if (body.title !== undefined) {
        slip.title = String(body.title || '').trim().slice(0, 150);
      }
      if (body.createdAt !== undefined) slip.createdAt = safeIsoDate(body.createdAt);

      // Compare previous items against edited items to automatically learn handwriting corrections!
      const prevMap = new Map();
      for (const oldIt of slip.items || []) {
        prevMap.set(`${oldIt.col}_${oldIt.row}`, oldIt);
      }

      const newlyLearned = [];

      if (Array.isArray(body.items)) {
        if (body.items.length > 500) {
          return sendJson(res, 400, { ok: false, error: 'จำนวนรายการในบิลเกินขีดจำกัด (สูงสุด 500 รายการ)' });
        }
        slip.items = body.items.map(it => {
          const key = `${it.col || 1}_${it.row || 1}`;
          const prev = prevMap.get(key);
          const isExcluded = it.excluded !== undefined ? Boolean(it.excluded) : Boolean(prev?.excluded);
          const origNum = prev?.ocrOriginalNumText || prev?.numText || '';
          const origAmt = prev?.ocrOriginalAmtText || prev?.amtText || '';

          const newNum = String(it.numText || '').trim();
          const newAmt = String(it.amtText || '').trim();

          // If admin corrected the number and it differs from what OCR originally read, learn it!
          if (origNum && newNum && origNum !== newNum) {
            const exists = db.learnedRules.some(
              r => r.customerName === slip.customerName && r.field === 'numText' && r.wrongText === origNum
            );
            if (!exists) {
              const rule = {
                id: `LEARN-${Date.now().toString().slice(-5)}-${it.col}${it.row}`,
                customerName: slip.customerName,
                roundNumber: slip.roundNumber || 1,
                field: 'numText',
                wrongText: origNum,
                correctText: newNum,
                reason: `แก้ในรอบที่ ${slip.roundNumber || 1} (คอลัมน์ ${it.col} แถว ${it.row})`,
                learnedAt: slip.createdAt || new Date().toISOString()
              };
              db.learnedRules.unshift(rule);
              newlyLearned.push(`${origNum} ➔ ${newNum}`);
            }
          }

          // If admin corrected the amount and it differs from what OCR originally read, learn it!
          if (origAmt && newAmt && origAmt !== newAmt) {
            const exists = db.learnedRules.some(
              r => r.customerName === slip.customerName && r.field === 'amtText' && r.wrongText === origAmt
            );
            if (!exists) {
              const rule = {
                id: `LEARN-${Date.now().toString().slice(-5)}-A${it.col}${it.row}`,
                customerName: slip.customerName,
                roundNumber: slip.roundNumber || 1,
                field: 'amtText',
                wrongText: origAmt,
                correctText: newAmt,
                reason: `แก้ยอดเงินในรอบที่ ${slip.roundNumber || 1} (คอลัมน์ ${it.col} แถว ${it.row})`,
                learnedAt: slip.createdAt || new Date().toISOString()
              };
              db.learnedRules.unshift(rule);
              newlyLearned.push(`${origAmt} ➔ ${newAmt}`);
            }
          }

          const parsed = parseAndValidateRow(
            {
              col: it.col || 1,
              row: it.row || 1,
              colHeader: it.colHeader || prev?.colHeader || '',
              categoryHint: it.categoryHint || prev?.categoryHint || '3_top',
              numText: newNum,
              amtText: newAmt,
              note: it.clearedNote ? '' : (it.note || ''),
              needsReview: false,
              confidence: 1.0
            },
            db.settings
          );

          return {
            ...parsed,
            excluded: isExcluded,
            needsReview: isExcluded ? false : parsed.needsReview,
            colHeader: it.colHeader || prev?.colHeader || parsed.colHeader || '',
            categoryHint: parsed.categoryHint || it.categoryHint || prev?.categoryHint || '3_top',
            box2d: prev?.box2d || it.box2d || null,
            ocrOriginalNumText: newNum,
            ocrOriginalAmtText: newAmt
          };
        });
      }

      slip.totalItems = slip.items.filter(i => !i.isEmpty && !i.excluded).length;
      slip.excludedCount = slip.items.filter(i => !i.isEmpty && i.excluded).length;
      slip.totalMoney = Math.round(slip.items.reduce((s, i) => s + (i.excluded ? 0 : (i.rowTotalMoney || 0)), 0) * 100) / 100;
      slip.reviewCount = slip.items.filter(i => i.needsReview && !i.excluded).length;
      if (
        slip.totalItems > 0 &&
        (!slip.modelUsed || /pending|รอ|queue/i.test(String(slip.modelUsed)) || isPendingOcrStatus(slip.status))
      ) {
        slip.modelUsed = 'กรอกมือ (Manual)';
        slip.ocrMode = 'manual';
      }
      if (slip.totalItems > 0 || body.markVerified) {
        removeSlipFromGeminiQueue(slip.id);
      }

      const actorName = getActorFromReq(req, body);
      if (body.markVerified) {
        slip.items.forEach(i => {
          i.needsReview = false;
        });
        slip.reviewCount = 0;
        slip.humanApproved = true;
        slip.approvedBy = actorName;
        slip.approvedAt = new Date().toISOString();
        slip.status = 'human_verified';
        appendAuditLog(
          db,
          actorName,
          'ยืนยันความถูกต้องบิล',
          `กดยืนยันยอดบิลของ "${slip.customerName}" (${slip.title}) ยอดรวม ${slip.totalMoney.toLocaleString()} บาท (นำเข้า Pool แล้ว)`
        );
      } else if (body.unverify) {
        slip.humanApproved = false;
        slip.approvedBy = null;
        slip.approvedAt = null;
        slip.status = slip.reviewCount > 0 ? 'needs_review' : 'ai_passed';
        appendAuditLog(
          db,
          actorName,
          'ยกเลิกการยืนยันบิล',
          `ยกเลิกการยืนยันและดึงบิลของ "${slip.customerName}" (${slip.title}) ออกจาก Pool ชั่วคราว`
        );
      } else {
        if (slip.reviewCount > 0) {
          slip.status = 'needs_review';
          slip.humanApproved = false;
        } else if (!slip.humanApproved) {
          slip.status = 'ai_passed';
        } else {
          slip.status = 'human_verified';
        }
        appendAuditLog(
          db,
          actorName,
          'แก้ไขตัวเลขในบิล',
          `แก้ไขข้อมูลโพยของ "${slip.customerName}" (${slip.title})${newlyLearned.length > 0 ? ` [${newlyLearned.join(', ')}]` : ''}${slip.excludedCount > 0 ? ` (ขีดฆ่าไม่เข้า Pool ${slip.excludedCount} รายการ)` : ''} ยอดรวม ${slip.totalMoney.toLocaleString()} บาท`
        );
      }

      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'slip_update', drawId: slip.drawId, slipId: slip.id });
      return sendJson(res, 200, {
        ok: true,
        slip,
        newlyLearnedCount: newlyLearned.length,
        newlyLearned
      });
    }

    // API: Delete / Cancel a Slip
    if (req.method === 'DELETE' && pathname.startsWith('/api/slips/')) {
      if (!requireTabPermission(req, res, 'tab-inspector')) return;
      const slipId = safeDecodeUriParam(pathname.replace('/api/slips/', ''));
      const db = loadDb();
      const target = (db.slips || []).find(s => s.id === slipId);
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบบิลนี้ในระบบ' });
      }
      // Deleting an already-approved slip stays admin-only; cancelling unapproved/junk slips works for staff with tab-inspector
      if (target.humanApproved && !requireAdmin(req, res)) return;

      db.slips = db.slips.filter(s => s.id !== slipId);
      removeSlipFromGeminiQueue(slipId);
      if (
        target.imageUrl &&
        target.imageUrl.startsWith('/uploads/') &&
        target.imageUrl !== '/uploads/slip-16-11-page1.jpg'
      ) {
        const stillUsedInSlips = db.slips.some(s => s.imageUrl === target.imageUrl);
        const stillUsedInChats = (db.lineChats || []).some(c => c.imageUrl === target.imageUrl);
        if (!stillUsedInSlips && !stillUsedInChats) {
          const relImg = target.imageUrl.replace(/^\/+/, '');
          const resolvedImg = path.resolve(PUBLIC_DIR, relImg);
          if (resolvedImg.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedImg)) {
            try {
              fs.unlinkSync(resolvedImg);
            } catch {}
          }
        }
      }
      appendAuditLog(
        db,
        getActorFromReq(req),
        'ยกเลิก/ลบบิลโพย',
        `ลบบิลของ "${target.customerName}" (${target.title}) ยอด ${(target.totalMoney || 0).toLocaleString()} บาท`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'slip_deleted',
        drawId: target.drawId || db.currentDrawId,
        slipId: target.id
      });
      return sendJson(res, 200, { ok: true });
    }

    // API: Mark LINE Chats Read / Unread
    if (req.method === 'POST' && pathname === '/api/line/mark-read') {
      if (!requireTabPermission(req, res, 'tab-line')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      db.lineReadAt = db.lineReadAt || {};
      const nowIso = new Date().toISOString();

      if (body.markAll) {
        const targetDrawId = body.drawId || db.currentDrawId;
        const names = new Set(
          (db.lineChats || [])
            .filter(m => !targetDrawId || (m.drawId || db.currentDrawId) === targetDrawId)
            .map(m => String(m.customerName || '').trim())
            .filter(Boolean)
        );
        for (const name of names) {
          db.lineReadAt[name] = nowIso;
        }
      } else if (body.customerName) {
        const cname = String(body.customerName || '').trim();
        if (cname) {
          if (body.unread === true) {
            delete db.lineReadAt[cname];
          } else {
            db.lineReadAt[cname] = nowIso;
          }
        }
      }

      saveDb(db);
      broadcastSseEvent('line_read_updated', {
        customerName: body.customerName || '',
        markAll: Boolean(body.markAll)
      });
      return sendJson(res, 200, { ok: true, lineReadAt: db.lineReadAt });
    }

    // API: Send Real 2-Way LINE OA Push Message Directly from Tab 5 Inbox
    if (req.method === 'POST' && pathname === '/api/line/reply') {
      if (!requireTabPermission(req, res, 'tab-line')) return;
      const body = await parseJsonBody(req, SMALL_JSON_LIMIT);
      const db = loadDb();
      const targetDrawId = body.drawId || db.currentDrawId;
      const customerName = String(body.customerName || '').trim();
      const text = String(body.text || '').trim();

      if (!customerName) {
        return sendJson(res, 400, { ok: false, error: 'กรุณาเลือกผู้ส่งทางด้านซ้ายก่อนส่งข้อความครับ' });
      }
      if (!text) {
        return sendJson(res, 400, { ok: false, error: 'กรุณาพิมพ์ข้อความก่อนกดส่งครับ' });
      }
      if (text.length > 20000) {
        return sendJson(res, 400, { ok: false, error: 'ข้อความยาวเกิน 20,000 ตัวอักษร' });
      }

      const token = (db.settings.lineChannelAccessToken || process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      if (!token) {
        return sendJson(res, 400, {
          ok: false,
          error: 'ยังไม่ได้ตั้งค่า LINE Channel Access Token (ตั้งค่าได้ในแท็บ 7 ➔ 4. เชื่อมต่อ LINE OA)'
        });
      }

      const targetId = resolveLineTargetIdForCustomer(db, customerName);
      if (!targetId) {
        return sendJson(res, 400, {
          ok: false,
          error: `ไม่พบ LINE ID ปลายทางของ "${customerName}" (ลูกค้าต้องเคยทักหรือส่งโพยผ่าน LINE OA เข้ามาก่อน)`
        });
      }

      let lineOk = false;
      let lineErrMsg = '';
      try {
        const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            to: targetId,
            messages: splitLineTextMessages(text)
          }),
          signal: AbortSignal.timeout(10000)
        });
        if (lineRes.ok) {
          lineOk = true;
          lineQuotaCache.fetchedAt = 0;
        } else {
          const errJson = await lineRes.json().catch(() => ({}));
          lineErrMsg = errJson.message || `HTTP ${lineRes.status}`;
        }
      } catch (err) {
        lineErrMsg = err?.message || 'เชื่อมต่อ LINE Messaging API ไม่ได้';
      }

      if (!lineOk) {
        return sendJson(res, 502, {
          ok: false,
          error: `ส่งข้อความไป LINE ไม่สำเร็จ: ${lineErrMsg}`
        });
      }

      const nowIso = new Date().toISOString();
      const actorName = getActorFromReq(req, body);
      const msgObj = {
        id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        drawId: targetDrawId,
        customerName,
        sender: 'admin',
        actorName,
        type: 'text',
        text,
        lineTargetId: targetId,
        deliveredToLine: true,
        timestamp: nowIso
      };

      db.lineChats = db.lineChats || [];
      db.lineChats.push(msgObj);
      db.lineReadAt = db.lineReadAt || {};
      db.lineReadAt[customerName] = nowIso;

      appendAuditLog(
        db,
        actorName,
        'ตอบแชท LINE OA',
        `ส่งข้อความตอบ "${customerName}": ${text.slice(0, 120)}`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'line_reply',
        drawId: targetDrawId,
        customerName
      });
      return sendJson(res, 200, { ok: true, message: msgObj });
    }

    // API: LINE Simulator / Key-in Thread (Automatically increments Round Number for the runner & reports cumulative total!)
    if (req.method === 'POST' && pathname === '/api/line/simulate') {
      if (!requireTabPermission(req, res, 'tab-line')) return;
      const body = await parseJsonBody(req);
      const db = loadDb();
      const currentDraw = db.draws.find(d => d.id === (body.drawId || db.currentDrawId)) || db.draws[0];
      const customerName = String(body.customerName || 'ลูกค้า LINE').trim().slice(0, 100) || 'ลูกค้า LINE';
      const text = String(body.text || '').trim().slice(0, 20000);
      const useSamplePhoto = Boolean(body.useSamplePhoto);
      const base64Image = body.base64Image || '';
      const submittedAt = body.submittedAt ? safeIsoDate(body.submittedAt) : new Date().toISOString();

      const nextRound = getNextRoundForCustomer(db.slips, currentDraw.id, customerName);

      if (useSamplePhoto || base64Image) {
        let savedImageUrl = '/uploads/slip-16-11-page1.jpg';
        if (base64Image && base64Image.startsWith('data:image/')) {
          const matches = base64Image.match(/^data:(image\/(\w+));base64,(.+)$/);
          if (!matches) {
            return sendJson(res, 400, { ok: false, error: 'รูปแบบไฟล์รูปภาพไม่ถูกต้อง' });
          }
          const imgBuf = Buffer.from(matches[3], 'base64');
          const verifiedExt = validateImageMagicBytes(imgBuf, matches[2]);
          if (!verifiedExt) {
            return sendJson(res, 400, { ok: false, error: 'ไฟล์ที่แนบไม่ใช่รูปภาพจริง' });
          }
          const fileName = `line-slip-${Date.now()}.${verifiedExt}`;
          fs.writeFileSync(path.join(UPLOADS_DIR, fileName), imgBuf);
          savedImageUrl = `/uploads/${fileName}`;
        }

        db.lineChats.push({
          id: `MSG-${Date.now()}-1`,
          drawId: currentDraw.id,
          customerName,
          sender: 'customer',
          type: 'image',
          imageUrl: savedImageUrl,
          text: text || `ส่งรูปโพย รอบที่ ${nextRound}`,
          timestamp: submittedAt
        });

        const ocrResult = await analyzeSlipImage({
          base64Image: base64Image || fs.readFileSync(path.join(UPLOADS_DIR, 'slip-16-11-page1.jpg')).toString('base64'),
          settings: db.settings,
          learnedRules: db.learnedRules || [],
          customerName,
          runnerLayout: db.runnerLayouts?.[customerName] || null,
          allowDemoFallback: Boolean(useSamplePhoto && !base64Image)
        });

        const items = ocrResult.items || [];
        const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
        const maxColInSlip = items.reduce((m, i) => Math.max(m, Number(i.col) || 1), 1);
        const totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
        const reviewCount = items.filter(i => i.needsReview).length;

        const newSlip = {
          id: `SLIP-${Date.now().toString().slice(-6)}`,
          drawId: currentDraw.id,
          roundNumber: nextRound,
          title: `รอบที่ ${nextRound} — โพยรูป LINE`,
          sheetDate: ocrResult.sheetDate || '16/11',
          sheetPage: String(nextRound),
          customerName,
          customerLineId: `U_${customerName}`,
          source: 'LINE รูปโพยกระดาษ',
          imageUrl: savedImageUrl,
          tableBox: ocrResult.tableBox || db.runnerLayouts?.[customerName]?.tableBox || null,
          tableQuad: ocrResult.tableQuad || db.runnerLayouts?.[customerName]?.tableQuad || null,
          tableMids: ocrResult.tableMids || db.runnerLayouts?.[customerName]?.tableMids || null,
          colSplits: ocrResult.colSplits || db.runnerLayouts?.[customerName]?.colSplits || null,
          columnSubtotals: normalizeColumnSubtotals(ocrResult.columnSubtotals),
          rowsPerCol: Number(ocrResult.rowsPerCol) || maxRowInSlip,
          isGrid4x30: maxColInSlip <= 4 && Math.max(maxRowInSlip, Number(ocrResult.rowsPerCol) || 0) >= 25,
          status: reviewCount > 0 ? 'needs_review' : 'ai_passed',
          humanApproved: false,
          approvedBy: null,
          approvedAt: null,
          modelUsed: ocrResult.modelUsed,
          totalItems: items.filter(i => !i.isEmpty).length,
          totalMoney,
          reviewCount,
          createdAt: submittedAt,
          items
        };

        db.slips.push(newSlip);

        const customerTotalCumulative = db.slips
          .filter(s => s.drawId === currentDraw.id && s.customerName === customerName)
          .reduce((sum, s) => sum + (s.totalMoney || 0), 0);

        const restrictedHits = [];
        for (const it of items) {
          const ev = evaluateNumberRestriction(it.baseNumber, submittedAt, currentDraw.restrictedNumbers);
          if (ev.isWithinRestrictionWindow) {
            restrictedHits.push(`${it.baseNumber} (จ่าย ${ev.payoutPercentForThisSlip}%)`);
          }
        }
        const uniqueHits = Array.from(new Set(restrictedHits));

        const botReply =
          `✅ รับรูปโพย ${customerName} — รอบที่ ${nextRound} (${currentDraw.title})\n` +
          `📋 อ่านได้ทั้งหมด: ${newSlip.totalItems} รายการ | ยอดรอบนี้: ${totalMoney.toLocaleString()} บาท\n` +
          (uniqueHits.length > 0
            ? `🔒 มีเลขอั้นในรอบนี้ (ส่งหลังเวลาประกาศ): ${uniqueHits.join(', ')}\n`
            : `🟢 เรทจ่ายรอบนี้: จ่ายเต็ม 100% ทุกรายการ\n`) +
          `📊 ยอดสะสมรวมของ ${customerName} (รวม ${nextRound} รอบ): ${customerTotalCumulative.toLocaleString()} บาท`;

        db.lineChats.push({
          id: `MSG-${Date.now()}-2`,
          drawId: currentDraw.id,
          customerName,
          sender: 'bot',
          type: 'text',
          text: botReply,
          timestamp: new Date().toISOString()
        });

        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'line_composer', drawId: currentDraw.id, customerName });
        return sendJson(res, 200, { ok: true, slip: newSlip, botReply });
      } else {
        db.lineChats.push({
          id: `MSG-${Date.now()}-1`,
          drawId: currentDraw.id,
          customerName,
          sender: 'customer',
          type: 'text',
          text,
          timestamp: submittedAt
        });

        const items = parseFreeTextMessage(text, db.settings);
        if (items.length === 0) {
          const errReply = `❌ ไม่พบรูปแบบตัวเลขในข้อความ กรุณาพิมพ์เช่น:\n21 = 22\n072x6 = 66\n583 = 55x55`;
          db.lineChats.push({
            id: `MSG-${Date.now()}-2`,
            drawId: currentDraw.id,
            customerName,
            sender: 'bot',
            type: 'text',
            text: errReply,
            timestamp: new Date().toISOString()
          });
          saveDb(db);
          broadcastSseEvent('state_updated', { source: 'line_composer', drawId: currentDraw.id, customerName });
          return sendJson(res, 200, { ok: false, botReply: errReply });
        }

        const totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
        const reviewCount = items.filter(i => i.needsReview).length;

        const newSlip = {
          id: `SLIP-${Date.now().toString().slice(-6)}`,
          drawId: currentDraw.id,
          roundNumber: nextRound,
          title: `รอบที่ ${nextRound} — ข้อความ LINE (${items.length} รายการ)`,
          sheetDate: '16/11',
          sheetPage: String(nextRound),
          customerName,
          customerLineId: `U_${customerName}`,
          source: 'LINE ข้อความ',
          imageUrl: '',
          rawText: text,
          isGrid4x30: false,
          status: reviewCount > 0 ? 'needs_review' : 'ai_passed',
          humanApproved: false,
          approvedBy: null,
          approvedAt: null,
          modelUsed: 'ระบบอ่านข้อความอัตโนมัติ',
          totalItems: items.length,
          totalMoney,
          reviewCount,
          createdAt: submittedAt,
          items
        };

        db.slips.push(newSlip);

        const customerTotalCumulative = db.slips
          .filter(s => s.drawId === currentDraw.id && s.customerName === customerName)
          .reduce((sum, s) => sum + (s.totalMoney || 0), 0);

        const botReply = buildSlipEchoReplyText({
          customerName,
          roundNumber: nextRound,
          drawTitle: currentDraw.title,
          items,
          totalMoney,
          cumTotal: customerTotalCumulative,
          submittedAt,
          restrictedNumbers: currentDraw.restrictedNumbers
        });

        db.lineChats.push({
          id: `MSG-${Date.now()}-2`,
          drawId: currentDraw.id,
          customerName,
          sender: 'bot',
          type: 'text',
          text: botReply,
          timestamp: new Date().toISOString()
        });

        saveDb(db);
        broadcastSseEvent('state_updated', { source: 'line_composer', drawId: currentDraw.id, customerName });
        return sendJson(res, 200, { ok: true, slip: newSlip, botReply });
      }
    }

    // API: Real LINE Messaging API Webhook (Automatically rolls over to next GLO draw if previous draw has passed!)
    if (req.method === 'POST' && pathname === '/api/line/webhook') {
      const rawBuf = await readRawBodyBuffer(req);
      const db = loadDb();
      const channelSecret = (db.settings.lineChannelSecret || process.env.LINE_CHANNEL_SECRET || '').trim();
      if (!channelSecret) {
        return sendJson(res, 503, { error: 'LINE Webhook is not configured' });
      }
      const sigHeader = String(req.headers['x-line-signature'] || '');
      const expectedSig = crypto.createHmac('sha256', channelSecret).update(rawBuf).digest('base64');
      const a = Buffer.from(sigHeader, 'utf8');
      const b = Buffer.from(expectedSig, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return sendJson(res, 401, { error: 'Invalid X-Line-Signature' });
      }
      let body = {};
      try {
        const rawStr = rawBuf.toString('utf8');
        body = rawStr ? JSON.parse(rawStr, safeJsonReviver) : {};
      } catch {
        return sendJson(res, 400, { error: 'Invalid JSON payload' });
      }

      const events = Array.isArray(body.events) ? body.events : [];
      if (events.length === 0) {
        return sendJson(res, 200, { status: 'ok' });
      }

      const nowIso = new Date().toISOString();
      const resolved = resolveTargetDrawForSubmission(db, nowIso, db.currentDrawId, true);
      const currentDraw = resolved.draw;
      const token = (db.settings.lineChannelAccessToken || process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
      db.lineChats = db.lineChats || [];
      let lastWebhookEvent = null;
      const bgGeminiTasks = [];

      for (const ev of events) {
        if (ev.type === 'message' && ev.message) {
          const replyToken = ev.replyToken;
          const userId = ev.source?.userId || 'LINE_USER';
          const lineTargetId = ev.source?.groupId || ev.source?.roomId || ev.source?.userId || '';
          const lineSourceType = ev.source?.type || 'user';
          const customerName = await resolveLineDisplayName(ev, token);
          const nextRound = getNextRoundForCustomer(db.slips, currentDraw.id, customerName);
          let replyText = '';

          if (isValidLineTargetId(lineTargetId)) {
            db.lineContacts = db.lineContacts || {};
            db.lineContacts[customerName] = {
              targetId: lineTargetId,
              userId: ev.source?.userId || '',
              sourceType: lineSourceType,
              updatedAt: nowIso
            };
          }

          if (resolved.rejectedClosed) {
            if (ev.message.type === 'text' && ev.message.text) {
              db.lineChats.push({
                id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                drawId: currentDraw.id,
                customerName,
                lineTargetId: isValidLineTargetId(lineTargetId) ? lineTargetId : '',
                sender: 'customer',
                type: 'text',
                text: ev.message.text,
                timestamp: nowIso
              });
              lastWebhookEvent = {
                drawId: currentDraw.id,
                customerName,
                msgType: 'text',
                preview: String(ev.message.text).slice(0, 60)
              };
            }
            replyText = resolved.rejectMessage;
          } else if (ev.message.type === 'image' && token) {
            const msgId = String(ev.message.id || '').trim();
            let imgRes = null;
            if (/^[a-zA-Z0-9_-]{1,64}$/.test(msgId)) {
              try {
                imgRes = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(msgId)}/content`, {
                  headers: { Authorization: `Bearer ${token}` },
                  signal: AbortSignal.timeout(12000)
                });
              } catch (fetchErr) {
                console.error('LINE image fetch error:', fetchErr.message);
              }
            }
            const contentLen = Number(imgRes?.headers?.get('content-length') || 0);
            if (imgRes && imgRes.ok && (!contentLen || contentLen <= 15 * 1024 * 1024)) {
              const arrayBuf = await imgRes.arrayBuffer();
              const buf = Buffer.from(arrayBuf);
              const verifiedExt = buf.length <= 15 * 1024 * 1024 ? validateImageMagicBytes(buf) : null;
              if (verifiedExt) {
                const fileName = `line-webhook-${Date.now()}.${verifiedExt}`;
                const fileAbsPath = path.join(UPLOADS_DIR, fileName);
                fs.writeFileSync(fileAbsPath, buf);
                const imageUrl = `/uploads/${fileName}`;

                db.lineChats.push({
                  id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  drawId: currentDraw.id,
                  customerName,
                  lineTargetId: isValidLineTargetId(lineTargetId) ? lineTargetId : '',
                  sender: 'customer',
                  type: 'image',
                  imageUrl,
                  text: `ส่งรูปโพย รอบที่ ${nextRound}`,
                  timestamp: nowIso
                });
                lastWebhookEvent = {
                  drawId: currentDraw.id,
                  customerName,
                  msgType: 'image',
                  preview: `ส่งรูปโพย รอบที่ ${nextRound}`
                };

                const priorityMode = db.settings.ocrPriorityMode || 'api_primary';
                const hasApiKey = Boolean((db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
                const apiAvailable = hasApiKey && !isGeminiApiQuotaCoolingDown();
                const shouldRunGeminiBg =
                  apiAvailable &&
                  (priorityMode === 'api_primary' || priorityMode === 'api_only' || (priorityMode === 'auto_hybrid' && !isAntigravityOnline()));
                const shouldQueueAntigravity = !shouldRunGeminiBg && priorityMode !== 'api_only';

                const pendingSlip = {
                  id: `SLIP-${Date.now().toString().slice(-6)}`,
                  drawId: currentDraw.id,
                  roundNumber: nextRound,
                  title: `รอบที่ ${nextRound} — โพยรูป LINE`,
                  sheetDate: '',
                  sheetPage: String(nextRound),
                  customerName,
                  customerLineId: userId,
                  source: 'LINE รูปโพยกระดาษ',
                  imageUrl,
                  rotationDeg: 0,
                  isGrid4x30: true,
                  status: shouldRunGeminiBg
                    ? 'pending_gemini'
                    : shouldQueueAntigravity
                      ? 'pending_antigravity'
                      : 'needs_review',
                  humanApproved: false,
                  approvedBy: null,
                  approvedAt: null,
                  modelUsed: shouldRunGeminiBg
                    ? 'Gemini API (กำลังอ่านโพย...)'
                    : shouldQueueAntigravity
                      ? (priorityMode === 'api_primary'
                          ? 'antigravity-agent (Backup รอคิว...)'
                          : 'antigravity-agent (รอคิวอ่าน...)')
                      : 'รอตั้งค่า Gemini API Key',
                  ocrMode: shouldRunGeminiBg
                    ? 'gemini_background_queue'
                    : shouldQueueAntigravity
                      ? (priorityMode === 'api_primary' ? 'antigravity_backup' : 'antigravity_queue')
                      : 'pending_ocr',
                  totalItems: 0,
                  totalMoney: 0,
                  reviewCount: 0,
                  createdAt: nowIso,
                  items: []
                };
                db.slips.push(pendingSlip);
                appendAuditLog(
                  db,
                  customerName,
                  'รับโพยรูปจาก LINE (รออ่านตัวเลข)',
                  `ได้รับรูปโพยของ "${customerName}" (รอบที่ ${nextRound}) เก็บเข้าระบบรออ่านตัวเลขแล้ว`
                );
                if (shouldRunGeminiBg) {
                  bgGeminiTasks.push({ slipId: pendingSlip.id, imageAbsPath: fileAbsPath });
                }
                replyText =
                  `📥 ได้รับรูปภาพจากคุณ ${customerName} แล้วครับ\n` +
                  `⏳ ระบบกำลังตรวจสอบข้อมูลให้สักครู่ครับ`;
              }
            }
          } else if (ev.message.type === 'text') {
            const rawText = String(ev.message.text || '');
            db.lineChats.push({
              id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              drawId: currentDraw.id,
              customerName,
              lineTargetId: isValidLineTargetId(lineTargetId) ? lineTargetId : '',
              sender: 'customer',
              type: 'text',
              text: rawText,
              timestamp: nowIso
            });
            lastWebhookEvent = {
              drawId: currentDraw.id,
              customerName,
              msgType: 'text',
              preview: rawText.slice(0, 60)
            };

            const items = parseFreeTextMessage(rawText, db.settings);
            if (items.length > 0) {
              const totalMoney = items.reduce((s, i) => s + (i.rowTotalMoney || 0), 0);
              const newSlip = {
                id: `SLIP-${Date.now().toString().slice(-6)}`,
                drawId: currentDraw.id,
                roundNumber: nextRound,
                title: `รอบที่ ${nextRound} — ข้อความ LINE`,
                sheetDate: '16/11',
                sheetPage: String(nextRound),
                customerName,
                customerLineId: userId,
                source: 'LINE ข้อความ',
                imageUrl: '',
                rawText,
                isGrid4x30: false,
                status: 'ai_passed',
                humanApproved: false,
                approvedBy: null,
                approvedAt: null,
                modelUsed: 'ระบบอ่านข้อความ',
                totalItems: items.length,
                totalMoney,
                reviewCount: 0,
                createdAt: nowIso,
                items
              };
              db.slips.push(newSlip);
              appendAuditLog(
                db,
                customerName,
                'รับโพยข้อความจาก LINE',
                `รับโพยข้อความของ "${customerName}" (รอบที่ ${nextRound}) จำนวน ${items.length} รายการ ยอด ${totalMoney.toLocaleString()} บาท`
              );

              const cumTotal = db.slips
                .filter(s => s.drawId === currentDraw.id && s.customerName === customerName)
                .reduce((sum, s) => sum + (s.totalMoney || 0), 0);
              replyText = buildSlipEchoReplyText({
                customerName,
                roundNumber: nextRound,
                drawTitle: currentDraw.title,
                items,
                totalMoney,
                cumTotal,
                submittedAt: nowIso,
                restrictedNumbers: currentDraw.restrictedNumbers
              });
            }
          }

          if (replyText) {
            db.lineChats.push({
              id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              drawId: currentDraw.id,
              customerName,
              sender: 'bot',
              type: 'text',
              text: replyText,
              timestamp: new Date().toISOString()
            });
          }

          if (replyText && replyToken && token) {
            try {
              await fetch('https://api.line.me/v2/bot/message/reply', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                  replyToken,
                  messages: splitLineTextMessages(replyText)
                }),
                signal: AbortSignal.timeout(5000)
              });
            } catch (replyErr) {
              console.error('LINE reply error:', replyErr.message);
            }
          }
        }
      }

      saveDb(db);
      for (const task of bgGeminiTasks) {
        enqueueBackgroundGeminiOcr(task.slipId, task.imageAbsPath);
      }
      if (lastWebhookEvent) {
        broadcastSseEvent('line_message', lastWebhookEvent);
      }
      return sendJson(res, 200, { status: 'ok' });
    }

    // API: Save Dealer Layoff Bill (ทยอยส่งเจ้ามือเป็นรอบๆ + บันทึกยอดส่งและยอดเก็บไว้ที่เราเพื่อไม่ให้ส่งซ้ำ)
    if (req.method === 'POST' && pathname === '/api/layoffs') {
      if (!requireTabPermission(req, res, 'tab-layoff')) return;
      const body = await parseJsonBody(req, MEDIUM_JSON_LIMIT);
      const db = loadDb();
      const drawId = body.drawId || db.currentDrawId;
      const existingInDraw = (db.layoffs || []).filter(l => (l.drawId || drawId) === drawId);
      const roundNumber = existingInDraw.length + 1;

      const dealerName = (body.dealerName || 'เจ้ามือสายใหญ่ #1').trim();
      const round2 = v => Math.round((Number(v) || 0) * 100) / 100;
      const items = (body.items || [])
        .map(it => ({
          number: String(it.number || '').trim(),
          betChannel: String(it.betChannel || '').trim(),
          channelLabel: String(it.channelLabel || '').trim(),
          sendTotal: round2(Math.max(0, Number(it.sendTotal) || 0)),
          keepTotal: round2(Math.max(0, Number(it.keepTotal) || 0)),
          isRestricted: Boolean(it.isRestricted),
          payoutPercent: Number(it.payoutPercent) || 100,
          typeDesc: it.typeDesc || ''
        }))
        .filter(it => it.number && it.sendTotal > 0);

      const totalLayoffMoney = round2(items.reduce((s, i) => s + i.sendTotal, 0));
      const totalKeptMoney = round2(items.reduce((s, i) => s + i.keepTotal, 0));

      const newLayoff = {
        id: `LAYOFF-${Date.now().toString().slice(-6)}`,
        drawId,
        roundNumber,
        dealerName,
        itemCount: items.length,
        sentItemCount: items.filter(i => i.sendTotal > 0).length,
        keptItemCount: items.filter(i => i.keepTotal > 0).length,
        totalLayoffMoney,
        totalKeptMoney,
        formattedText: body.formattedText || '',
        items,
        createdAt: new Date().toISOString()
      };

      db.layoffs = db.layoffs || [];
      db.layoffs.push(newLayoff);
      appendAuditLog(
        db,
        getActorFromReq(req, body),
        'ตัดยอดส่งเจ้ามือ',
        `ยืนยันส่ง "${dealerName}" (รอบที่ ${roundNumber}) จำนวน ${newLayoff.sentItemCount} รายการ ยอดส่ง ${totalLayoffMoney.toLocaleString()} บาท | เก็บไว้ที่เรา ${totalKeptMoney.toLocaleString()} บาท`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', { source: 'layoff_saved', drawId });
      return sendJson(res, 200, { ok: true, layoff: newLayoff });
    }

    // API: Delete / Undo a Layoff Round
    if (req.method === 'DELETE' && pathname.startsWith('/api/layoffs/')) {
      if (!requireTabPermission(req, res, 'tab-layoff')) return;
      const layoffId = safeDecodeUriParam(pathname.replace('/api/layoffs/', ''));
      const db = loadDb();
      const target = (db.layoffs || []).find(l => l.id === layoffId);
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'ไม่พบรอบส่งเจ้ามือนี้ในระบบ' });
      }
      db.layoffs = (db.layoffs || []).filter(l => l.id !== layoffId);
      appendAuditLog(
        db,
        getActorFromReq(req),
        'ยกเลิกรอบส่งเจ้ามือ',
        `ยกเลิกส่ง "${target.dealerName}" (รอบที่ ${target.roundNumber || 1}) ยอดส่ง ${(target.totalLayoffMoney || 0).toLocaleString()} บาท`
      );
      saveDb(db);
      broadcastSseEvent('state_updated', {
        source: 'layoff_deleted',
        drawId: target.drawId || db.currentDrawId
      });
      return sendJson(res, 200, { ok: true });
    }

    let decodedPathname = '/';
    try {
      decodedPathname = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bad Request');
    }

    if (decodedPathname.includes('\0') || pathname.includes('\0')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bad Request');
    }
    if (
      decodedPathname.includes('\\') ||
      /(^|[\\/])\.\.([\\/]|$)/.test(decodedPathname) ||
      /(^|[\\/])\.\.([\\/]|$)/.test(pathname)
    ) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }

    const sessionUser = getFreshSessionUser(req);
    let relPath = decodedPathname === '/' ? 'index.html' : decodedPathname.replace(/^\/+/, '');
    if ((decodedPathname === '/' || relPath === 'index.html') && !sessionUser) {
      relPath = 'login.html';
    }

    const filePath = path.resolve(PUBLIC_DIR, relPath);
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }

    // Strict allowlist: only login & quiz pages are reachable without authentication
    const isPublicStaticAsset =
      relPath === 'login.html' ||
      relPath === 'rules-quiz.html' ||
      relPath === 'rules-quiz-2.html';

    if (!isPublicStaticAsset && !sessionUser) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex'
      });
      return res.end('Not Found');
    }

    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      if (stat.isFile()) {
        const realPublicDir = fs.realpathSync(PUBLIC_DIR);
        const realFilePath = fs.realpathSync(filePath);
        if (!realFilePath.startsWith(realPublicDir + path.sep)) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Forbidden');
        }
        const ext = path.extname(filePath).toLowerCase();
        const isHtml = ext === '.html';
        const isUpload = relPath.startsWith('uploads/');
        if (isUpload) {
          const realUploadsDir = fs.realpathSync(UPLOADS_DIR);
          if (!realFilePath.startsWith(realUploadsDir + path.sep)) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Forbidden');
          }
        }
        const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        const rangeHeader = !isHtml && typeof req.headers.range === 'string' ? req.headers.range.trim() : '';

        if (!isHtml && !rangeHeader && req.headers['if-none-match'] === etag) {
          res.writeHead(304, {
            'Cache-Control': isUpload || parsedUrl.searchParams.has('v')
              ? 'private, max-age=86400, immutable'
              : 'private, max-age=3600',
            'ETag': etag,
            'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex'
          });
          return res.end();
        }

        const headers = {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
          'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet, noimageindex'
        };
        if (isUpload) {
          headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'";
          headers['Content-Disposition'] = 'inline';
        }

        if (isHtml) {
          headers['Cache-Control'] = 'no-cache, no-store, must-revalidate';
          headers['Pragma'] = 'no-cache';
          headers['Expires'] = '0';
        } else {
          headers['Cache-Control'] = isUpload || parsedUrl.searchParams.has('v')
            ? 'private, max-age=86400, immutable'
            : 'private, max-age=3600';
          headers['ETag'] = etag;
        }

        if (rangeHeader) {
          const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
          if (!rangeMatch || (rangeMatch[1] === '' && rangeMatch[2] === '')) {
            res.writeHead(416, {
              'Content-Range': `bytes */${stat.size}`,
              'Content-Type': 'text/plain; charset=utf-8'
            });
            return res.end();
          }
          let start = rangeMatch[1] === '' ? Math.max(0, stat.size - parseInt(rangeMatch[2], 10)) : parseInt(rangeMatch[1], 10);
          let end = rangeMatch[1] === ''
            ? stat.size - 1
            : (rangeMatch[2] !== '' ? Math.min(parseInt(rangeMatch[2], 10), stat.size - 1) : stat.size - 1);
          if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= stat.size) {
            res.writeHead(416, {
              'Content-Range': `bytes */${stat.size}`,
              'Content-Type': 'text/plain; charset=utf-8'
            });
            return res.end();
          }
          headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
          headers['Content-Length'] = String(end - start + 1);
          res.writeHead(206, headers);
          if (req.method === 'HEAD') return res.end();
          const stream = fs.createReadStream(filePath, { start, end });
          stream.on('error', () => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
          stream.pipe(res);
          return;
        }

        headers['Content-Length'] = String(stat.size);
        res.writeHead(200, headers);
        if (req.method === 'HEAD') return res.end();
        const stream = fs.createReadStream(filePath);
        stream.on('error', () => {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        });
        stream.pipe(res);
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
      }
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
  } catch (err) {
    const code = err.statusCode || 500;
    if (code >= 500) {
      console.error('Server error:', err.message);
    }
    if (!res.headersSent) {
      const safeMessage =
        code === 413
          ? 'Payload Too Large'
          : code >= 500
            ? 'Internal Server Error'
            : (err.message || 'Bad Request');
      sendJson(
        res,
        code,
        { error: safeMessage },
        code === 413 ? { Connection: 'close' } : {}
      );
    } else {
      try { res.end(); } catch {}
    }
  }
});

function runAutoOpenDrawTick() {
  try {
    const db = loadDb();
    const result = checkAndAutoOpenNextDraw(db);
    if (result.changed) {
      saveDb(db);
      console.log(
        `[auto-draw] ${result.created ? 'Created & switched' : 'Switched'} to ${result.draw.title} (${result.draw.drawDate}) from ${result.fromDraw?.drawDate || '-'}`
      );
      broadcastSseEvent('state_updated', {
        reason: 'auto_open_draw',
        drawId: result.draw.id
      });
    }
  } catch (err) {
    console.error('[auto-draw] tick failed:', err.message);
  }
}

function recoverPendingGeminiQueueOnStartup() {
  try {
    const db = loadDb();
    const hasApiKey = Boolean((db.settings?.geminiApiKey || process.env.GEMINI_API_KEY || '').trim());
    if (!hasApiKey) return;
    const orphaned = (db.slips || []).filter(s => s.status === 'pending_gemini');
    let recovered = 0;
    for (const s of orphaned) {
      const absPath = resolveSlipImageAbsPath(s.imageUrl);
      if (absPath && enqueueBackgroundGeminiOcr(s.id, absPath)) {
        recovered += 1;
      }
    }
    if (recovered > 0) {
      console.log(`[ai-queue] Recovered ${recovered} pending_gemini slip(s) on startup`);
    }
  } catch (err) {
    console.error('[ai-queue] startup recovery failed:', err.message);
  }
}

server.listen(PORT, () => {
  console.log(`Lottery OCR Pro Server running at http://localhost:${PORT}`);
  runAutoOpenDrawTick();
  recoverPendingGeminiQueueOnStartup();
  setInterval(runAutoOpenDrawTick, 15 * 60 * 1000).unref();
});
