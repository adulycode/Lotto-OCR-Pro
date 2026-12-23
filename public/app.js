// ระบบควบคุมหน้าเว็บจัดการโพยหวย (แยกตามงวด • เช็คใครส่งอะไรมา • เลขอั้น 50% ตามเวลาประกาศ • ตัดยอดส่งเจ้ามือ)

let appState = {
  currentDrawId: '',
  currentDraw: null,
  draws: [],
  settings: {},
  slips: [],
  customersInDraw: [],
  aggregated: [],
  layoffs: [],
  lineChats: [],
  lineReadAt: {},
  summary: {}
};

let selectedLineInboxCustomer = '';
let lineInboxFilterMode = 'all';
let lineComposerMode = 'reply'; // 'reply' | 'manual'

let currentAggFilter = 'all';
let aggSortCol = 'total';
let aggSortDir = 'desc';
let selectedCustomerFilter = null; // กรองดูเฉพาะเด็กโพยที่คลิกเลือก (รวมทุกรอบของคนนั้น)
let selectedSlipRoundFilter = null; // กรองดูเฉพาะบิล/รอบที่คลิกเลือก (เฉพาะรอบนั้นใบเดียว)
let expandedRunnerCards = new Set(); // เก็บรายชื่อเด็กโพยที่กดกางดูรายการแต่ละรอบ
let expandedPermDropdownKeys = new Set(); // เก็บรายการเลขที่กดกาง Dropdown ดูประตูชุดกลับ (×6 / ×3)
let selectedAggNumberKey = null;
let selectedLayoffKeys = new Set();
let customLayoffAmounts = {}; // channelRowKey -> sendAmt in this round
let layoffTableFilter = 'pending_only'; // 'pending_only' | 'full_100' | 'restricted_50' | 'all'
let layoffChannelFilter = 'all'; // 'all' | 'two_top' | 'two_bottom' | 'three_straight' | 'three_toad' | 'perm'
let layoffSearchQuery = '';
let layoffSummaryExpanded = (() => {
  try {
    return localStorage.getItem('lotto_layoff_summary_open_v1') === '1';
  } catch {
    return false;
  }
})();
let expandedLayoffRoundIds = new Set();
let currentInspectorRunner = ''; // ชื่อเด็กโพยที่เลือกในหน้าตรวจบิล OCR
let currentLearnedRunnerFilter = 'all'; // กรองความจำ AI ตามชื่อเด็กโพย
let currentInspectedSlipId = null;
let showWarningsOnlyInInspector = false;
let showPhotoMarkers = (() => {
  try {
    return localStorage.getItem('lotto_show_photo_markers') !== '0';
  } catch {
    return true;
  }
})();
let inspectorViewMode = (() => {
  try {
    return localStorage.getItem('lotto_inspector_view_mode') || 'auto';
  } catch {
    return 'auto';
  }
})();
let inspectorSidebarOpen = null;
let inspectorFullscreen = false;
let paperWhiteTheme = (() => {
  try {
    return localStorage.getItem('lotto_paper_white_theme') === '1';
  } catch {
    return false;
  }
})();
let isCalibratingTableBox = false;
let calibDraftBox = null;
let calibDraftQuad = null;
let calibDraftMids = null;
let calibDraftSplits = null;
let lastFocusedInspectorCell = null;
let currentZoom = 1.0;
let uploadedBase64Image = '';
let uploadedColumnSlices = null;

// Theme & User Authentication State
let currentTheme = localStorage.getItem('lotto_theme_v3') || 'light';
let currentUser = null;

// Wrap window.fetch to automatically inject actorName into JSON POST/PUT requests for Audit Logging
const _origFetch = window.fetch.bind(window);
window.fetch = async function (input, init) {
  if (init && init.body && typeof init.body === 'string') {
    try {
      const parsed = JSON.parse(init.body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !parsed.actorName && currentUser) {
        parsed.actorName = currentUser.displayName || currentUser.username;
        init = { ...init, body: JSON.stringify(parsed) };
      }
    } catch {}
  }
  return _origFetch(input, init);
};

function applyTheme(theme) {
  currentTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', currentTheme);
  localStorage.setItem('lotto_theme_v3', currentTheme);
  const btn = document.getElementById('btnThemeToggle');
  if (btn) {
    btn.textContent = currentTheme === 'light' ? '🌙 โหมดมืด' : '☀️ โหมดสว่าง';
  }
}

function toggleThemeMode() {
  const next = currentTheme === 'light' ? 'dark' : 'light';
  applyTheme(next);
  showToast(next === 'light' ? '☀️ สลับเป็นโหมดสว่าง (Light Mode)' : '🌙 สลับเป็นโหมดมืด (Dark Mode)');
}

const FONT_SCALE_STEPS = ['100', '112', '125', '138'];
const FONT_SCALE_LABELS = {
  '100': 'ปกติ (100%)',
  '112': 'ใหญ่ (112%)',
  '125': 'ใหญ่มาก (125%)',
  '138': 'ใหญ่พิเศษ (138%)'
};
let currentFontScale = (() => {
  try {
    return localStorage.getItem('lotto_font_scale_v1') || '100';
  } catch {
    return '100';
  }
})();
let currentFontFamily = (() => {
  try {
    const saved = localStorage.getItem('lotto_font_family_v2');
    return (saved === 'cute' || saved === 'noto' || saved === 'sarabun') ? saved : 'cute';
  } catch {
    return 'cute';
  }
})();

function applyFontScale(scale, showMsg = false) {
  const valid = FONT_SCALE_STEPS.includes(String(scale)) ? String(scale) : '100';
  currentFontScale = valid;
  document.documentElement.setAttribute('data-font-scale', valid);
  try {
    localStorage.setItem('lotto_font_scale_v1', valid);
  } catch {}
  const resetBtn = document.getElementById('btnFontReset');
  if (resetBtn) resetBtn.textContent = `${valid}%`;
  const idx = FONT_SCALE_STEPS.indexOf(valid);
  const decBtn = document.getElementById('btnFontDec');
  const incBtn = document.getElementById('btnFontInc');
  if (decBtn) decBtn.disabled = idx <= 0;
  if (incBtn) incBtn.disabled = idx >= FONT_SCALE_STEPS.length - 1;
  if (showMsg) {
    showToast(`🔎 ขนาดฟอนต์: ${FONT_SCALE_LABELS[valid] || valid + '%'}`);
  }
}

function stepFontScale(delta) {
  const idx = FONT_SCALE_STEPS.indexOf(currentFontScale);
  const curIdx = idx >= 0 ? idx : 0;
  const nextIdx = Math.max(0, Math.min(FONT_SCALE_STEPS.length - 1, curIdx + delta));
  applyFontScale(FONT_SCALE_STEPS[nextIdx], true);
}

function applyFontFamily(family, showMsg = false) {
  const valid = (family === 'noto' || family === 'sarabun' || family === 'cute') ? family : 'cute';
  currentFontFamily = valid;
  document.documentElement.setAttribute('data-font-family', valid);
  try {
    localStorage.setItem('lotto_font_family_v2', valid);
  } catch {}
  const btn = document.getElementById('btnFontFamilyToggle');
  if (btn) {
    btn.textContent =
      valid === 'cute' ? '✨ กลมมน (Mitr)' :
      valid === 'noto' ? '🔤 ไม่มีหัว (Noto)' :
      '🔤 มีหัว (Sarabun)';
  }
  if (showMsg) {
    showToast(
      valid === 'cute'
        ? '✨ เปลี่ยนเป็นฟอนต์กลมมนน่ารัก (Mitr + Nunito)'
        : valid === 'noto'
          ? '🔤 เปลี่ยนเป็นฟอนต์ทันสมัยไม่มีหัว (Noto Sans Thai)'
          : '🔤 เปลี่ยนเป็นฟอนต์ไทยมีหัว (Sarabun)'
    );
  }
}

function toggleFontFamily() {
  const order = ['cute', 'noto', 'sarabun'];
  const next = order[(order.indexOf(currentFontFamily) + 1) % order.length];
  applyFontFamily(next, true);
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
const MENU_TAB_LABELS = {
  'tab-dashboard': '📊 ภาพรวม',
  'tab-line': '💬 แชท LINE',
  'tab-reports': '📊 รายงาน & สถิติ',
  'tab-inspector': '① ตรวจบิล OCR',
  'tab-layoff': '② ตัดยอดส่งเจ้ามือ',
  'tab-winners': '③ ตรวจผลกองสลาก',
  'tab-payments': '④ เคลียร์เงิน',
  'tab-restricted': '🔒 เลขอั้น 50%',
  'tab-template': '⚙️ ตั้งค่า & Log'
};
const STAFF_PERM_PRESETS = {
  ocr_staff: ['tab-line', 'tab-inspector'],
  settlement: ['tab-dashboard', 'tab-reports', 'tab-layoff', 'tab-winners', 'tab-payments'],
  all_staff: [...STAFF_ASSIGNABLE_TABS]
};

function getAllowedTabsForUser(user = currentUser) {
  if (!user) return [...ALL_MENU_TABS];
  if (user.role === 'admin') return [...ALL_MENU_TABS];
  if (Array.isArray(user.allowedTabs)) {
    const clean = user.allowedTabs.filter(t => STAFF_ASSIGNABLE_TABS.includes(t));
    return clean.length > 0 ? clean : ['tab-inspector'];
  }
  return [...STAFF_PERM_PRESETS.ocr_staff];
}

function canAccessTab(tabId, user = currentUser) {
  if (tabId === 'tab-guide') return true;
  if (!user) return true;
  return getAllowedTabsForUser(user).includes(tabId);
}

function applyRolePermissionsUi() {
  if (!currentUser) return;
  const allowed = getAllowedTabsForUser(currentUser);
  const isAdmin = currentUser.role === 'admin';

  document.querySelectorAll('.sidebar-nav .nav-tab[data-tab]').forEach(btn => {
    const tid = btn.getAttribute('data-tab');
    btn.classList.toggle('hidden', tid !== 'tab-guide' && !allowed.includes(tid));
  });

  const groupTabsMap = {
    overview: ['tab-dashboard', 'tab-line', 'tab-reports'],
    steps: ['tab-inspector', 'tab-layoff', 'tab-winners', 'tab-payments'],
    system: ['tab-restricted', 'tab-template', 'tab-guide']
  };
  Object.entries(groupTabsMap).forEach(([groupKey, tabs]) => {
    const hasAny = tabs.some(t => t === 'tab-guide' || allowed.includes(t));
    document.querySelectorAll(`[data-sidebar-group="${groupKey}"]`).forEach(el => {
      el.classList.toggle('hidden', !hasAny);
    });
  });

  document.getElementById('btnTopbarRestricted')?.classList.toggle('hidden', !allowed.includes('tab-restricted'));
  document.getElementById('btnSidebarNewDraw')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('btnSidebarAddSlip')?.classList.toggle('hidden', !allowed.includes('tab-line'));
  document.getElementById('btnLineJumpToOcr')?.classList.toggle('hidden', !allowed.includes('tab-inspector'));

  const canQuick =
    allowed.includes('tab-payments') || allowed.includes('tab-restricted');
  document.getElementById('btnMobileQuickMode')?.classList.toggle('hidden', !canQuick);
  document.getElementById('mobileQuickBottomBar')?.classList.toggle('hidden', !canQuick && !allowed.includes('tab-inspector'));
  document.getElementById('mqBarBtnPending')?.classList.toggle('hidden', !allowed.includes('tab-payments'));
  document.getElementById('mqBarBtnUnpaid')?.classList.toggle('hidden', !allowed.includes('tab-payments'));
  document.getElementById('mqBarBtnRestrict')?.classList.toggle('hidden', !allowed.includes('tab-restricted'));

  if (activeTabId !== 'tab-guide' && !allowed.includes(activeTabId) && allowed.length > 0) {
    switchTab(allowed[0]);
  } else {
    const topKpiStrip = document.getElementById('topSummaryKpiStrip');
    if (topKpiStrip) {
      topKpiStrip.classList.toggle(
        'hidden',
        !allowed.includes('tab-dashboard') ||
          activeTabId === 'tab-inspector' ||
          activeTabId === 'tab-layoff' ||
          activeTabId === 'tab-winners' ||
          activeTabId === 'tab-payments' ||
          activeTabId === 'tab-reports' ||
          activeTabId === 'tab-guide'
      );
    }
  }
}

function setPermissionCheckboxes(group, role, allowedTabs) {
  const isAdmin = role === 'admin';
  const effective = isAdmin ? ALL_MENU_TABS : getAllowedTabsForUser({ role: 'staff', allowedTabs });

  document.querySelectorAll(`input[type="checkbox"][data-perm-group="${group}"]`).forEach(chk => {
    const tid = chk.getAttribute('data-tab');
    const isAdminOnlyTab = tid === 'tab-template';
    chk.checked = effective.includes(tid);
    chk.disabled = isAdmin || isAdminOnlyTab;
    chk.closest('.perm-check-item')?.classList.toggle('is-disabled', chk.disabled);
  });

  const presetsEl = document.getElementById(`${group}PermPresets`);
  if (presetsEl) presetsEl.classList.toggle('hidden', isAdmin);
  const hintEl = document.getElementById(`${group}PermHint`);
  if (hintEl) {
    hintEl.textContent = isAdmin
      ? '(เจ้าของระบบเข้าได้ทุกเมนู)'
      : '(เลือกเมนูที่ให้พนักงานเห็นได้)';
  }
}

function getSelectedPermissionTabs(group, role) {
  if (role === 'admin') return [...ALL_MENU_TABS];
  const selected = [];
  document.querySelectorAll(`input[type="checkbox"][data-perm-group="${group}"]`).forEach(chk => {
    const tid = chk.getAttribute('data-tab');
    if (chk.checked && STAFF_ASSIGNABLE_TABS.includes(tid)) {
      selected.push(tid);
    }
  });
  return selected;
}

function applyPermissionPreset(group, presetKey) {
  const roleSelectId = group === 'create' ? 'newRoleSelect' : 'editUserRoleSelect';
  const roleEl = document.getElementById(roleSelectId);
  if (roleEl) roleEl.value = 'staff';
  const tabs = STAFF_PERM_PRESETS[presetKey] || STAFF_PERM_PRESETS.ocr_staff;
  setPermissionCheckboxes(group, 'staff', tabs);
}

function onUserRoleSelectChange(group) {
  const roleSelectId = group === 'create' ? 'newRoleSelect' : 'editUserRoleSelect';
  const role = document.getElementById(roleSelectId)?.value === 'admin' ? 'admin' : 'staff';
  const prev = getSelectedPermissionTabs(group, 'staff');
  setPermissionCheckboxes(group, role, prev.length > 0 ? prev : STAFF_PERM_PRESETS.ocr_staff);
}

function updateCurrentUserUi() {
  const el = document.getElementById('currentUserDisplayName');
  if (el) {
    el.textContent = currentUser?.displayName || currentUser?.username || '-';
  }
  const avatarEl = document.getElementById('currentUserAvatar');
  if (avatarEl) {
    if (currentUser?.avatarUrl) {
      avatarEl.innerHTML = `<img src="${escapeHtml(currentUser.avatarUrl)}" alt="${escapeHtml(currentUser.displayName || currentUser.username || '')}" />`;
    } else {
      avatarEl.textContent = currentUser?.role === 'admin' ? '👑' : '👤';
    }
  }
  applyRolePermissionsUi();
}

function showAuthenticatedApp(user) {
  currentUser = user;
  if (user) {
    localStorage.setItem('lotto_user', JSON.stringify(user));
  }
  updateCurrentUserUi();
  document.getElementById('loginOverlay')?.classList.add('hidden');
  document.getElementById('appShell')?.classList.remove('hidden');
  const webhookEl = document.getElementById('webhookUrlDisplay');
  if (webhookEl) webhookEl.value = `${window.location.origin}/api/line/webhook`;
  connectRealtimeEvents();
}

function showStealthLogin() {
  const wasAppVisible = !document.getElementById('appShell')?.classList.contains('hidden');
  if (antigravityQueuePollTimer) {
    clearTimeout(antigravityQueuePollTimer);
    antigravityQueuePollTimer = null;
  }
  disconnectRealtimeEvents();
  currentUser = null;
  localStorage.removeItem('lotto_user');
  if (wasAppVisible) {
    window.location.replace('/');
    return;
  }
  updateCurrentUserUi();
  const pEl = document.getElementById('loginPasswordInput');
  if (pEl) pEl.value = '';
  document.getElementById('appShell')?.classList.add('hidden');
  document.getElementById('btnCloseLoginModal')?.classList.add('hidden');
  document.getElementById('loginOverlay')?.classList.remove('hidden');
}

async function readApiError(res, fallbackMsg) {
  try {
    const data = await res.json();
    return data?.error || fallbackMsg;
  } catch {
    return fallbackMsg;
  }
}

function openLoginModal(prefillUsername = '') {
  const overlay = document.getElementById('loginOverlay');
  if (!overlay) return;
  const closeBtn = document.getElementById('btnCloseLoginModal');
  if (closeBtn) {
    closeBtn.classList.toggle('hidden', !currentUser);
  }
  const uEl = document.getElementById('loginUsernameInput');
  const pEl = document.getElementById('loginPasswordInput');
  if (prefillUsername && uEl) {
    uEl.value = prefillUsername;
  }
  if (pEl) pEl.value = '';
  overlay.classList.remove('hidden');
  if (prefillUsername && pEl) {
    pEl.focus();
  }
}

function closeLoginModal() {
  if (!currentUser) return;
  const overlay = document.getElementById('loginOverlay');
  if (overlay) overlay.classList.add('hidden');
}

async function checkAuthAndBoot() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (res.ok && data.ok && data.authenticated && data.user) {
      showAuthenticatedApp(data.user);
      await fetchAppState();
      return;
    }
  } catch {}
  showStealthLogin();
}

async function submitLogin() {
  const username = (document.getElementById('loginUsernameInput')?.value || '').trim();
  const password = (document.getElementById('loginPasswordInput')?.value || '').trim();
  if (!username || !password) {
    showToast('กรุณากรอก Username และ Password');
    return;
  }

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'เข้าสู่ระบบไม่สำเร็จ'}`);
      return;
    }

    const pEl = document.getElementById('loginPasswordInput');
    if (pEl) pEl.value = '';
    showAuthenticatedApp(data.user);
    await fetchAppState();
    showToast(`🔐 เข้าสู่ระบบในนาม "${data.user.displayName}" เรียบร้อย`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการเข้าสู่ระบบ: ${err.message}`);
  }
}

async function logoutSession() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {}
  localStorage.removeItem('lotto_user');
  window.location.replace('/');
}

async function logCustomAuditEvent(actionType, detail) {
  try {
    await fetch('/api/audit-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionType, detail })
    });
  } catch {}
}

document.addEventListener('DOMContentLoaded', async () => {
  applyTheme(currentTheme);
  applyFontScale(currentFontScale, false);
  applyFontFamily(currentFontFamily, false);
  updateAlertSoundBtnUi();
  initInspectorKeyboardShortcuts();
  initAiRobotPixelWidget();
  buildPrintable4x30Template();
  initPhotoViewportDragPan();
  await checkAuthAndBoot();
});

function initPhotoViewportDragPan() {
  const viewport = document.getElementById('photoViewport');
  if (!viewport) return;

  let isDown = false;
  let startX = 0;
  let startY = 0;
  let scrollLeft = 0;
  let scrollTop = 0;

  viewport.addEventListener('mousedown', e => {
    // Allow clicking issue boxes / SVG polygons and dragging calibration handles
    if (isCalibratingTableBox || e.target.closest('.photo-issue-box, .photo-issue-poly, .photo-focus-poly, #tableCalibOverlay')) return;
    isDown = true;
    viewport.classList.add('is-dragging');
    startX = e.pageX - viewport.offsetLeft;
    startY = e.pageY - viewport.offsetTop;
    scrollLeft = viewport.scrollLeft;
    scrollTop = viewport.scrollTop;
  });

  viewport.addEventListener('mouseleave', () => {
    isDown = false;
    viewport.classList.remove('is-dragging');
  });

  viewport.addEventListener('mouseup', () => {
    isDown = false;
    viewport.classList.remove('is-dragging');
  });

  viewport.addEventListener('mousemove', e => {
    if (!isDown) return;
    e.preventDefault();
    const x = e.pageX - viewport.offsetLeft;
    const y = e.pageY - viewport.offsetTop;
    const walkX = (x - startX) * 1.25;
    const walkY = (y - startY) * 1.25;
    viewport.scrollLeft = scrollLeft - walkX;
    viewport.scrollTop = scrollTop - walkY;
  });
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  const div = document.createElement('div');
  div.className = 'toast';
  div.textContent = msg;
  container.appendChild(div);
  setTimeout(() => div.remove(), 3800);
}

function formatThaiDateTime(isoStr) {
  if (!isoStr) return '-';
  try {
    const d = new Date(isoStr);
    return d.toLocaleString('th-TH', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' น.';
  } catch {
    return isoStr;
  }
}

function toggleSidebarCollapse() {
  const shell = document.getElementById('appShell');
  if (!shell) return;
  shell.classList.toggle('sidebar-collapsed');
}

let activeTabId = 'tab-dashboard';
const dirtyTabs = new Set();

function renderActiveTabOnly(tabId) {
  switch (tabId) {
    case 'tab-dashboard':
      renderCustomersInDraw();
      renderAggregatedTable();
      break;
    case 'tab-inspector':
      renderInspectorSelector();
      break;
    case 'tab-restricted':
      renderRestrictedNumbersTab();
      break;
    case 'tab-layoff':
      renderLayoffBuilder();
      break;
    case 'tab-line':
      renderLineSimulator();
      break;
    case 'tab-winners':
      renderWinnersTab();
      break;
    case 'tab-payments':
      renderPaymentsTab();
      break;
    case 'tab-reports':
      loadReportsDashboard(false);
      break;
    case 'tab-template':
      renderLearnedRules();
      populateSettingsForm();
      renderUsersAndAuditLogs();
      fetchAiUsageStats(false);
      break;
    case 'tab-guide':
      initUserGuidePlayer();
      break;
    default:
      renderCustomersInDraw();
      renderAggregatedTable();
  }
}

function switchTab(tabId) {
  if (currentUser && !canAccessTab(tabId)) {
    showToast('🔒 บัญชีของคุณไม่ได้รับสิทธิ์เข้าเมนูนี้');
    return;
  }
  activeTabId = tabId;
  updateWorkflowStepIndicators();
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-tab').forEach(b => b.classList.remove('active'));

  const target = document.getElementById(tabId);
  if (target) target.classList.add('active');

  const btn = document.querySelector(`.nav-tab[data-tab="${tabId}"]`);
  if (btn) btn.classList.add('active');

  const topKpiStrip = document.getElementById('topSummaryKpiStrip');
  if (topKpiStrip) {
    topKpiStrip.classList.toggle(
      'hidden',
      !canAccessTab('tab-dashboard') ||
        tabId === 'tab-inspector' ||
        tabId === 'tab-layoff' ||
        tabId === 'tab-winners' ||
        tabId === 'tab-payments' ||
        tabId === 'tab-reports' ||
        tabId === 'tab-guide'
    );
  }

  if (tabId !== 'tab-guide') {
    const guideVid = document.getElementById('userGuideVideo');
    if (guideVid && !guideVid.paused) {
      guideVid.pause();
    }
  } else {
    initUserGuidePlayer();
  }

  if (tabId !== 'tab-inspector' && inspectorFullscreen) {
    inspectorFullscreen = false;
    document.body.classList.remove('inspector-fs');
    const fsBtn = document.getElementById('btnInspectorFullscreen');
    if (fsBtn) {
      fsBtn.classList.remove('btn-primary');
      fsBtn.classList.add('btn-outline');
    }
  }

  if (tabId === 'tab-reports') {
    loadReportsDashboard(false);
  }

  if (dirtyTabs.has(tabId)) {
    renderActiveTabOnly(tabId);
    dirtyTabs.delete(tabId);
  }
}

let antigravityQueuePollTimer = null;
let sseEventSource = null;
let sseReconnectTimer = null;
let sseRefreshDebounceTimer = null;

function isUserActivelyEditingUi() {
  if (isCalibratingTableBox) return true;
  const active = document.activeElement;
  if (!active || !['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return false;
  return Boolean(
    active.closest(
      '#paperGridContainer, #editUserModalOverlay, #lineMessageInput, #lineReplyInput, #lineComposerCustomerInput, #layoffSelectTableBody, #dealerNameInput'
    )
  );
}

function scheduleRealtimeRefresh() {
  if (sseRefreshDebounceTimer) clearTimeout(sseRefreshDebounceTimer);
  sseRefreshDebounceTimer = setTimeout(async () => {
    sseRefreshDebounceTimer = null;
    if (!currentUser) return;
    if (isUserActivelyEditingUi()) {
      try {
        const url = appState.currentDrawId
          ? `/api/state?drawId=${encodeURIComponent(appState.currentDrawId)}`
          : '/api/state';
        const res = await fetch(url);
        if (!res.ok) return;
        const fresh = await res.json();
        appState.lineChats = fresh.lineChats || [];
        appState.lineReadAt = fresh.lineReadAt || {};
        appState.summary = fresh.summary || appState.summary;
        appState.antigravityStatus = fresh.antigravityStatus || appState.antigravityStatus;
        updateLineUnreadSidebarBadge();
        const activeId = document.activeElement?.id || '';
        if (activeId !== 'lineMessageInput' && activeId !== 'lineComposerCustomerInput') {
          renderLineSimulator();
        }
      } catch {}
      return;
    }
    await fetchAppState(appState.currentDrawId);
  }, 300);
}

function disconnectRealtimeEvents() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseRefreshDebounceTimer) {
    clearTimeout(sseRefreshDebounceTimer);
    sseRefreshDebounceTimer = null;
  }
  if (sseEventSource) {
    try { sseEventSource.close(); } catch {}
    sseEventSource = null;
  }
}

function connectRealtimeEvents() {
  if (!currentUser || typeof EventSource === 'undefined') return;
  if (sseEventSource) return;
  try {
    const es = new EventSource('/api/events');
    sseEventSource = es;

    es.addEventListener('line_message', ev => {
      try {
        const d = JSON.parse(ev.data || '{}');
        if (d.customerName) {
          const preview = d.preview ? `: ${d.preview}` : '';
          showToast(`💬 LINE ใหม่จาก "${d.customerName}"${preview}`);
          triggerRealtimeNotification(
            `LINE ใหม่จาก ${d.customerName}`,
            d.preview || 'ส่งข้อความหรือรูปโพยเข้ามาใหม่',
            'line',
            'tab-line'
          );
        }
      } catch {}
      scheduleRealtimeRefresh();
    });

    es.addEventListener('ocr_completed', ev => {
      try {
        const d = JSON.parse(ev.data || '{}');
        if (d.customerName) {
          showToast(`✅ อ่านโพยของ "${d.customerName}" เสร็จแล้ว (${d.totalItems || 0} รายการ)`);
          triggerRealtimeNotification(
            `อ่านโพย ${d.customerName} เสร็จแล้ว`,
            `พบทั้งหมด ${d.totalItems || 0} รายการ — พร้อมตรวจยืนยัน`,
            'ocr',
            'tab-inspector'
          );
        }
      } catch {}
      scheduleRealtimeRefresh();
    });

    es.addEventListener('line_read_updated', () => {
      scheduleRealtimeRefresh();
    });

    es.addEventListener('payment_received', ev => {
      try {
        const d = JSON.parse(ev.data || '{}');
        const amtStr = d.amount ? `${Number(d.amount).toLocaleString()} ฿` : '';
        showToast(`💳 พบสลิปโอนเงิน ${d.bankName || ''} ${amtStr} จาก "${d.customerName || 'ลูกค้า'}" (รอแอดมินยืนยันในหน้า ④ เคลียร์เงิน & สลิปโอน)`);
        triggerRealtimeNotification(
          `ได้รับสลิปโอน ${amtStr}`,
          `${d.customerName || 'ลูกค้า'} (${d.bankName || 'โอนธนาคาร'})`,
          'payment',
          'tab-payments'
        );
      } catch {}
      scheduleRealtimeRefresh();
    });

    es.addEventListener('state_updated', () => {
      scheduleRealtimeRefresh();
    });

    es.onerror = () => {
      try { es.close(); } catch {}
      if (sseEventSource === es) sseEventSource = null;
      if (currentUser && !sseReconnectTimer) {
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          connectRealtimeEvents();
        }, 4000);
      }
    };
  } catch {}
}

async function fetchAppState(drawIdParam = '') {
  const url = drawIdParam ? `/api/state?drawId=${encodeURIComponent(drawIdParam)}` : '/api/state';
  const res = await fetch(url);
  if (res.status === 401) {
    showStealthLogin();
    return;
  }
  if (!res.ok) return;
  appState = await res.json();

  if (appState.sessionUser) {
    currentUser = appState.sessionUser;
    localStorage.setItem('lotto_user', JSON.stringify(currentUser));
    updateCurrentUserUi();
  }

  renderHeaderAndKpis();
  updateLineUnreadSidebarBadge();
  for (const tid of ['tab-dashboard', 'tab-reports', 'tab-inspector', 'tab-restricted', 'tab-layoff', 'tab-line', 'tab-winners', 'tab-payments', 'tab-template']) {
    dirtyTabs.add(tid);
  }
  renderActiveTabOnly(activeTabId);
  dirtyTabs.delete(activeTabId);

  // If any slip is waiting in queue for AI OCR, poll every 4 seconds automatically
  const hasPendingAg = [...(appState.slips || []), ...(appState.trainingSlips || [])].some(
    isPendingOcrSlip
  );
  if (antigravityQueuePollTimer) {
    clearTimeout(antigravityQueuePollTimer);
    antigravityQueuePollTimer = null;
  }
  if (hasPendingAg) {
    antigravityQueuePollTimer = setTimeout(() => {
      fetchAppState(appState.currentDrawId);
    }, 4000);
  }
}

function isPendingOcrSlip(s) {
  return s?.status === 'pending_antigravity' || s?.status === 'pending_gemini';
}

async function onSwitchDraw(drawId) {
  selectedCustomerFilter = null;
  selectedSlipRoundFilter = null;
  selectedAggNumberKey = null;
  expandedPermDropdownKeys.clear();
  selectedLayoffKeys.clear();
  customLayoffAmounts = {};
  currentInspectedSlipId = null;
  currentInspectorRunner = '';
  lastRestrictedFormDrawId = '';
  inspectorStatusFilter = 'all';
  inspectorCustomerFilter = '';
  if (currentUser?.role === 'admin') {
    await fetch('/api/draws', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'switch', drawId })
    });
  }
  await fetchAppState(drawId);
  showToast(`📅 สลับไปยัง "${appState.currentDraw?.title || ''}" เรียบร้อย`);
}

function openNewDrawModal() {
  const modal = document.getElementById('newDrawModalOverlay');
  const listEl = document.getElementById('upcomingGloDrawsList');
  if (!modal || !listEl) return;

  const upcoming = appState.upcomingGloDraws || [];
  listEl.innerHTML = upcoming
    .map(u => {
      return `
        <div class="contributor-item" style="margin-bottom:0;border-color:${u.isShifted ? 'var(--primary-border)' : 'var(--border)'};background:${u.isShifted ? 'var(--primary-soft)' : 'var(--bg-elevated)'};">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15px;color:${u.isShifted ? 'var(--primary)' : 'var(--text-main)'};">📅 ${escapeHtml(u.title)}</strong>
              ${
                u.isShifted
                  ? `<span class="badge-50">${escapeHtml(u.shiftReason)}</span>`
                  : `<span class="badge-100">🟢 ออกตามวันปกติ</span>`
              }
            </div>
            <div class="text-muted" style="font-size:11.5px;margin-top:2px;">รหัสวันที่กองสลาก: ${escapeHtml(u.drawDate)}</div>
          </div>
          <div>
            ${
              u.alreadyCreated
                ? `<span class="badge-100">เปิดงวดนี้ไว้แล้ว</span>`
                : `<button class="btn btn-primary btn-sm" onclick="createDrawFromSchedule('${escapeJsArg(u.title)}', '${escapeJsArg(u.drawDate)}')">+ เปิดรับโพยงวดนี้</button>`
            }
          </div>
        </div>
      `;
    })
    .join('');

  const curDraw = appState.currentDraw;
  const resBox = document.getElementById('rescheduleCurrentDrawBox');
  if (resBox && curDraw) {
    resBox.classList.remove('hidden');
    const lblEl = document.getElementById('rescheduleCurrentDrawLabel');
    const dateEl = document.getElementById('rescheduleDrawDateInput');
    const titleEl = document.getElementById('rescheduleDrawTitleInput');
    if (lblEl) lblEl.textContent = `${curDraw.title || ''} (${curDraw.drawDate || '-'})`;
    if (dateEl) dateEl.value = curDraw.drawDate || '';
    if (titleEl) titleEl.value = curDraw.title || '';
  } else if (resBox) {
    resBox.classList.add('hidden');
  }

  modal.classList.remove('hidden');
}

function formatThaiDrawTitleFromYmd(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `งวดวันที่ ${Number(m[3])} ${thaiMonths[(Number(m[2]) - 1) % 12]} ${Number(m[1]) + 543}`;
}

function onRescheduleDrawDateChange(val) {
  const titleEl = document.getElementById('rescheduleDrawTitleInput');
  const autoTitle = formatThaiDrawTitleFromYmd(val);
  if (titleEl && autoTitle) titleEl.value = autoTitle;
}

async function rescheduleCurrentDraw() {
  const curDraw = appState.currentDraw;
  if (!curDraw) return;
  const drawDate = (document.getElementById('rescheduleDrawDateInput')?.value || '').trim();
  const title = (document.getElementById('rescheduleDrawTitleInput')?.value || '').trim();
  if (!drawDate) {
    showToast('⚠️ กรุณาเลือกวันที่ออกรางวัลใหม่');
    return;
  }
  const btn = document.getElementById('btnRescheduleCurrentDraw');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/draws', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'reschedule',
        drawId: curDraw.id,
        drawDate,
        title
      })
    });
    if (!res.ok) {
      showToast(`❌ ${await readApiError(res, 'ไม่สามารถเลื่อนวันหวยออกได้')}`);
      return;
    }
    const data = await res.json();
    closeNewDrawModal();
    await fetchAppState(curDraw.id);
    showToast(`✅ เลื่อนวันหวยออกเป็น "${data.draw?.title || title}" เรียบร้อยแล้ว (ข้อมูลบิลทั้งหมดยังอยู่ครบ)`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function closeNewDrawModal() {
  document.getElementById('newDrawModalOverlay')?.classList.add('hidden');
}

async function createDrawFromSchedule(title, drawDate) {
  const res = await fetch('/api/draws', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, drawDate })
  });
  if (res.ok) {
    closeNewDrawModal();
    selectedCustomerFilter = null;
    selectedSlipRoundFilter = null;
    selectedAggNumberKey = null;
    expandedPermDropdownKeys.clear();
    selectedLayoffKeys.clear();
    customLayoffAmounts = {};
    currentInspectedSlipId = null;
    currentInspectorRunner = '';
    lastRestrictedFormDrawId = '';
    await fetchAppState();
    showToast(`✅ เปิด "${title}" ตามปฏิทินกองสลากเรียบร้อยแล้ว!`);
  }
}

async function createCustomNewDraw() {
  const title = document.getElementById('customNewDrawTitleInput')?.value.trim();
  const drawDate = document.getElementById('customNewDrawDateInput')?.value || '';
  if (!title) {
    showToast('กรุณาระบุชื่องวดหวยก่อนครับ');
    return;
  }
  await createDrawFromSchedule(title, drawDate);
}

function renderHeaderAndKpis() {
  const s = appState.summary || {};
  const settings = appState.settings || {};
  const draw = appState.currentDraw || {};

  // Draw dropdown
  const drawSelect = document.getElementById('drawSelect');
  if (drawSelect && Array.isArray(appState.draws)) {
    drawSelect.innerHTML = appState.draws
      .map(d => `<option value="${escapeHtml(d.id)}" ${d.id === appState.currentDrawId ? 'selected' : ''}>${escapeHtml(d.title)}</option>`)
      .join('');
  }

  const modelBadge = document.getElementById('headerModelBadge');
  if (modelBadge) modelBadge.textContent = settings.geminiModel || 'gemini-2.5-pro';
  document.getElementById('kpiTotalCustomers').textContent = `${s.totalCustomers || 0} คน (${s.totalSlips || 0} บิล)`;
  document.getElementById('kpiTotalMoney').textContent = `${(s.totalGrandMoney || 0).toLocaleString()} บาท`;
  const unapprovedCount = s.unapprovedSlipsCount || 0;
  document.getElementById('kpiUniqueNumbers').textContent = unapprovedCount > 0
    ? `เข้า Pool ${s.totalUniqueNumbers || 0} เลข (${s.approvedSlipsCount || 0}/${s.totalSlips || 0} บิล • รอยืนยัน ${unapprovedCount} บิล)`
    : `รวมทั้งหมด ${s.totalUniqueNumbers || 0} เลขไม่ซ้ำกัน (ยืนยันครบ ${s.approvedSlipsCount || 0} บิล)`;

  document.getElementById('kpiFull100').textContent = `${(s.totalFull100Money || 0).toLocaleString()} ฿`;
  document.getElementById('kpiHalf50').textContent = `${(s.totalHalf50Money || 0).toLocaleString()} ฿`;

  const allRestricted = draw.restrictedNumbers || [];
  const activeRestricted = allRestricted.filter(r => !isRestrictionRuleExpired(r));
  const expiredRestrictedCount = allRestricted.length - activeRestricted.length;
  const activeNums = activeRestricted.map(r => r.number);
  document.getElementById('kpiRestrictedList').textContent =
    activeNums.length > 0
      ? `${activeNums.join(', ')} (${activeNums.length} ชุด${expiredRestrictedCount > 0 ? ` • หมดอั้น ${expiredRestrictedCount}` : ''})`
      : expiredRestrictedCount > 0
        ? `หมดอั้นแล้วทั้งหมด (${expiredRestrictedCount} ชุด)`
        : 'ยังไม่มีเลขอั้น';

  const badgeRest = document.getElementById('badgeRestrictedCount');
  if (badgeRest) badgeRest.textContent = activeRestricted.length;

  const badgeRev = document.getElementById('badgeReviewCount');
  if (badgeRev) {
    badgeRev.textContent = unapprovedCount;
    badgeRev.style.display = unapprovedCount > 0 ? 'inline-block' : 'none';
  }

  const badgePay = document.getElementById('badgePendingPayments');
  if (badgePay) {
    const pendingPayCount = Number(appState.paymentSummary?.pendingCountAllDraws) || 0;
    badgePay.textContent = pendingPayCount;
    badgePay.style.display = pendingPayCount > 0 ? 'inline-block' : 'none';
  }

  updateLineUnreadSidebarBadge();

  const noticeHtml = unapprovedCount > 0
    ? `
      <div style="flex:1;min-width:220px;">
        <strong>⏳ มีบิลรอยืนยันการตรวจ OCR จำนวน ${unapprovedCount} บิล (ยอด ${(s.unapprovedMoney || 0).toLocaleString()} ฿)</strong>
        <div style="font-size:12px;margin-top:2px;">ตัวเลขจะยังไม่เข้า Pool รวมจนกว่าจะกดปุ่ม <strong>"✅ ยืนยัน &amp; นำเข้า Pool"</strong> ในแท็บ ① ตรวจบิล OCR</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm" onclick="switchTab('tab-inspector')" style="white-space:nowrap;">🔍 ไปตรวจ &amp; ยืนยันบิล</button>
    `
    : '';
  ['unapprovedPoolNoticeDash', 'unapprovedPoolNoticeLayoff'].forEach(elId => {
    const el = document.getElementById(elId);
    if (!el) return;
    if (unapprovedCount > 0) {
      el.classList.remove('hidden');
      el.innerHTML = noticeHtml;
    } else {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
  });

  const isExpand = settings.permutationMode === 'expand';
  document.getElementById('btnModeExpand')?.classList.toggle('active', isExpand);
  document.getElementById('btnModeRaw')?.classList.toggle('active', !isExpand);

  const subtitle = document.getElementById('aggModeSubtitle');
  if (subtitle) {
    subtitle.innerHTML = isExpand
      ? 'แสดงตัวเลขตามหน้าโพยจริง • เลขที่มีชุดกลับ (<code>×6</code> หรือ <code>×3</code>) สามารถกดปุ่ม <strong>"🔀 ดูประตูเฉลี่ย ▼"</strong> เพื่อกางดูทุกประตูพร้อมราคาเฉลี่ยได้ทันที'
      : 'แสดงตัวเลขคงตามหน้าโพยจริง (ไม่แยกหางชุดกลับ ×6 / ×3)';
  }

  renderAntigravityStatusUi();
  updateWorkflowStepIndicators();
  updateInspectorBatchCleanBtn();

  const mqPendingBadge = document.getElementById('mobileQuickPendingBadge');
  if (mqPendingBadge) {
    const pendingPayCount = Number(appState.paymentSummary?.pendingCountAllDraws) || 0;
    mqPendingBadge.textContent = pendingPayCount;
    mqPendingBadge.classList.toggle('hidden', pendingPayCount === 0);
  }
  const mqOverlay = document.getElementById('mobileQuickOverlay');
  if (mqOverlay && !mqOverlay.classList.contains('hidden')) {
    renderMobileQuickMode();
  }
}

function updateWorkflowStepIndicators() {
  if (!appState) return;
  const restrictedCount = (appState.currentDraw?.restrictedNumbers || []).filter(r => !isRestrictionRuleExpired(r)).length;
  const topbarRestBadge = document.getElementById('topbarRestrictedCount');
  if (topbarRestBadge) topbarRestBadge.textContent = restrictedCount;

  const totalSlips = Number(appState.summary?.totalSlips) || 0;
  const approvedCount = Number(appState.summary?.approvedSlipsCount) || 0;
  const unapprovedCount = Number(appState.summary?.unapprovedSlipsCount) || 0;
  const layoffRounds = Array.isArray(appState.layoffs) ? appState.layoffs.length : 0;
  const hasOfficialResult = Boolean(
    appState.currentDraw?.officialResult?.firstPrize || appState.winnerCheck?.hasResult
  );
  const pendingPayInDraw = Number(appState.paymentSummary?.pendingCountInDraw) || 0;
  const outstandingInDraw =
    (Number(appState.paymentSummary?.totalRemainingDue) || 0) +
    (Number(appState.paymentSummary?.totalPayoutRefundDue) || 0);
  const allSettled =
    hasOfficialResult &&
    (Number(appState.paymentSummary?.totalRunnersCount) || 0) > 0 &&
    pendingPayInDraw === 0 &&
    outstandingInDraw <= 0;

  const setDot = (elId, num, done, recommended) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = done ? '✓' : String(num);
    el.classList.toggle('is-done', Boolean(done));
    el.classList.toggle('is-recommended', Boolean(!done && recommended));
  };

  setDot('stepDotInspector', 1, totalSlips > 0 && unapprovedCount === 0, unapprovedCount > 0);
  const readyForLayoff = approvedCount > 0 && unapprovedCount === 0;
  setDot('stepDotLayoff', 2, false, readyForLayoff && layoffRounds === 0 && !hasOfficialResult);
  setDot('stepDotWinners', 3, hasOfficialResult, false);
  setDot(
    'stepDotPayments',
    4,
    allSettled,
    hasOfficialResult && (pendingPayInDraw > 0 || outstandingInDraw > 0)
  );

  const nextLayoffBadge = document.getElementById('badgeNextLayoff');
  if (nextLayoffBadge) {
    if (layoffRounds > 0) {
      nextLayoffBadge.textContent = `${layoffRounds} รอบ`;
      nextLayoffBadge.classList.remove('hidden');
    } else if (
      readyForLayoff &&
      !hasOfficialResult &&
      activeTabId !== 'tab-layoff' &&
      canAccessTab('tab-layoff')
    ) {
      nextLayoffBadge.textContent = 'ถัดไป';
      nextLayoffBadge.classList.remove('hidden');
    } else {
      nextLayoffBadge.classList.add('hidden');
    }
  }

  const inspectorNextBanner = document.getElementById('inspectorNextStepBanner');
  if (inspectorNextBanner) {
    inspectorNextBanner.classList.toggle('hidden', !readyForLayoff || !canAccessTab('tab-layoff'));
  }

  const winnersNextBtn = document.getElementById('btnWinnersNextPayments');
  if (winnersNextBtn) {
    winnersNextBtn.classList.toggle('hidden', !hasOfficialResult || !canAccessTab('tab-payments'));
  }
}

let aiRobotMode = 'active';
let aiRobotUsingPaidApi = false;
let isDirectOcrRunning = false;
let aiRobotRafStarted = false;

function drawPixelBill(ctx, x, y) {
  const px = Math.round(x);
  const py = Math.round(y);
  // 6x4 crisp 32-bit green banknote
  ctx.fillStyle = '#14532d';
  ctx.fillRect(px, py, 6, 4);
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(px + 1, py + 1, 4, 2);
  ctx.fillStyle = '#bbf7d0';
  ctx.fillRect(px + 1, py + 1, 4, 1);
  ctx.fillStyle = '#dcfce7';
  ctx.fillRect(px + 2, py + 2, 2, 1);
}

function drawPixelCoin(ctx, x, y, spinPhase) {
  const px = Math.round(x);
  const py = Math.round(y);
  const narrow = (spinPhase % 2) === 1;
  if (narrow) {
    // 3x4 side-edge spinning gold coin
    ctx.fillStyle = '#78350f';
    ctx.fillRect(px + 1, py, 2, 4);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(px + 1, py + 1, 1, 2);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(px + 1, py + 1, 1, 1);
  } else {
    // 4x4 front-facing gold coin
    ctx.fillStyle = '#78350f';
    ctx.fillRect(px, py, 4, 4);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(px + 1, py + 1, 2, 2);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(px + 1, py + 1, 1, 1);
  }
}

function pxBox(ctx, x, y, w, h, base, hi, sh, border = '#0f172a') {
  ctx.fillStyle = border;
  ctx.fillRect(x, y, w, h);
  if (w > 2 && h > 2) {
    ctx.fillStyle = base;
    ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
    if (hi) {
      ctx.fillStyle = hi;
      ctx.fillRect(x + 1, y + 1, w - 2, 1);
      ctx.fillRect(x + 1, y + 1, 1, h - 2);
    }
    if (sh) {
      ctx.fillStyle = sh;
      ctx.fillRect(x + 1, y + h - 2, w - 2, 1);
      ctx.fillRect(x + w - 2, y + 1, 1, h - 2);
    }
  }
}

function drawAiRobot32(ctx, tMs) {
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 32, 32);

  const mode = aiRobotMode;
  const isWorking = mode === 'working';
  const isOffline = mode === 'offline';
  const isPaidApi = Boolean(aiRobotUsingPaidApi && !isOffline);

  const bob = isOffline
    ? 1
    : isWorking
      ? Math.round(Math.sin(tMs / 130))
      : ((Math.floor(tMs / 750) % 2) === 0 ? 0 : -1);

  const frameDrop = isOffline ? 1 : 0;
  const dy = bob + frameDrop;

  // Ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(9, 29, 14, 2);

  // Palette (3-tone 32-bit shading)
  const pal = isOffline
    ? { base: '#64748b', hi: '#94a3b8', sh: '#475569', core: '#334155', coreHi: '#475569', ant: '#64748b' }
    : isWorking
      ? { base: '#d97706', hi: '#fbbf24', sh: '#92400e', core: '#f59e0b', coreHi: '#fef08a', ant: '#fde047' }
      : { base: '#10b981', hi: '#6ee7b7', sh: '#047857', core: '#34d399', coreHi: '#a7f3d0', ant: '#4ade80' };

  // Signal waves (Working mode) or Zzz (Offline mode) or sparkle (Active mode)
  if (isWorking) {
    const waveStep = Math.floor(tMs / 180) % 3;
    ctx.fillStyle = '#fbbf24';
    if (waveStep >= 0) ctx.fillRect(13, 2 + dy, 6, 1);
    if (waveStep >= 1) ctx.fillRect(11, 0 + Math.max(0, dy), 10, 1);
  } else if (isOffline) {
    const zPhase = Math.floor(tMs / 480) % 3;
    ctx.fillStyle = '#94a3b8';
    const zy = 4 - zPhase;
    ctx.fillRect(24, zy, 3, 1);
    ctx.fillRect(25, zy + 1, 1, 1);
    ctx.fillRect(24, zy + 2, 3, 1);
  } else if (Math.floor(tMs / 350) % 4 === 0) {
    ctx.fillStyle = '#a7f3d0';
    ctx.fillRect(26, 4, 1, 3);
    ctx.fillRect(25, 5, 3, 1);
  }

  // Antenna mast + glowing tip
  pxBox(ctx, 15, 5 + dy, 2, 3, '#94a3b8', '#cbd5e1', '#475569');
  const tipGlow = isOffline
    ? '#475569'
    : (isWorking && Math.floor(tMs / 140) % 2 === 0)
      ? '#fef08a'
      : pal.ant;
  pxBox(ctx, 14, 3 + dy, 4, 3, tipGlow, '#ffffff', pal.sh);

  // Ear bolts
  pxBox(ctx, 6, 10 + dy, 3, 5, '#64748b', '#94a3b8', '#334155');
  pxBox(ctx, 23, 10 + dy, 3, 5, '#64748b', '#94a3b8', '#334155');

  // Head chassis
  pxBox(ctx, 8, 7 + dy, 16, 11, pal.base, pal.hi, pal.sh);

  // Recessed dark visor
  pxBox(ctx, 10, 9 + dy, 12, 6, '#0b1120', '#1e293b', '#020617');

  // Visor eyes / scanner bar
  if (isOffline) {
    ctx.fillStyle = '#475569';
    ctx.fillRect(12, 12 + dy, 3, 1);
    ctx.fillRect(17, 12 + dy, 3, 1);
  } else if (isWorking) {
    const scanX = 11 + Math.floor((Math.sin(tMs / 140) * 0.5 + 0.5) * 7);
    ctx.fillStyle = isPaidApi ? '#22c55e' : '#22d3ee';
    ctx.fillRect(scanX, 11 + dy, 3, 2);
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(scanX + 1, 11 + dy, 1, 2);
  } else {
    const blink = (tMs % 3200) > 3040;
    const eyeMain = isPaidApi ? '#fbbf24' : '#38bdf8';
    const eyeGlint = isPaidApi ? '#fef9c3' : '#e0f2fe';
    if (blink) {
      ctx.fillStyle = eyeMain;
      ctx.fillRect(12, 12 + dy, 2, 1);
      ctx.fillRect(18, 12 + dy, 2, 1);
    } else {
      ctx.fillStyle = eyeMain;
      ctx.fillRect(12, 10 + dy, 2, 3);
      ctx.fillRect(18, 10 + dy, 2, 3);
      ctx.fillStyle = eyeGlint;
      ctx.fillRect(12, 10 + dy, 1, 1);
      ctx.fillRect(18, 10 + dy, 1, 1);
    }
  }

  // Torso
  pxBox(ctx, 10, 18 + dy, 12, 7, pal.base, pal.hi, pal.sh);

  // Chest energy core
  const pulseOn = !isOffline && (Math.floor(tMs / (isWorking ? 160 : 550)) % 2 === 0);
  const coreColor = isPaidApi
    ? (pulseOn ? '#fef08a' : '#f59e0b')
    : (pulseOn ? pal.coreHi : pal.core);
  pxBox(ctx, 14, 19 + dy, 4, 4, coreColor, '#ffffff', pal.sh);

  // Articulated arms
  const armLShift = isWorking ? ((Math.floor(tMs / 160) % 2 === 0) ? -1 : 1) : 0;
  const armRShift = isWorking ? -armLShift : 0;
  pxBox(ctx, 6, 18 + dy + armLShift, 4, 6, '#94a3b8', '#cbd5e1', '#475569');
  pxBox(ctx, 22, 18 + dy + armRShift, 4, 6, '#94a3b8', '#cbd5e1', '#475569');

  // Dual legs & feet
  pxBox(ctx, 11, 25 + frameDrop, 4, 5, '#475569', '#94a3b8', '#1e293b');
  pxBox(ctx, 17, 25 + frameDrop, 4, 5, '#475569', '#94a3b8', '#1e293b');

  // Foreground floating money particles when running on Paid API Key
  if (isPaidApi) {
    const cycleMs = isWorking ? 1400 : 2100;
    const streams = [
      { kind: 'bill', phase: 0.0, startX: 4, driftX: -2.2, startY: 18, rise: 17 },
      { kind: 'coin', phase: 0.27, startX: 25, driftX: 2.2, startY: 16, rise: 15 },
      { kind: 'bill', phase: 0.54, startX: 21, driftX: 3.0, startY: 11, rise: 12 },
      { kind: 'coin', phase: 0.78, startX: 3, driftX: -1.8, startY: 11, rise: 11 }
    ];
    for (let i = 0; i < streams.length; i++) {
      const p = streams[i];
      const prog = ((tMs / cycleMs) + p.phase) % 1;
      const fx = p.startX + p.driftX * prog + Math.sin(prog * Math.PI * 2 + i) * 1.1;
      const fy = p.startY - p.rise * prog;
      if (fy >= -3 && fy <= 30 && fx >= 0 && fx <= 28) {
        if (p.kind === 'bill') {
          drawPixelBill(ctx, fx, fy);
        } else {
          drawPixelCoin(ctx, fx, fy, Math.floor(tMs / 240) + i);
        }
      }
    }
  }
}

function initAiRobotPixelWidget() {
  if (aiRobotRafStarted) return;
  const canvas = document.getElementById('aiRobotPixelCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  aiRobotRafStarted = true;
  let lastDrawMs = 0;
  const tick = t => {
    if (!document.hidden && !document.getElementById('appShell')?.classList.contains('sidebar-collapsed')) {
      if (t - lastDrawMs >= 80) {
        lastDrawMs = t;
        drawAiRobot32(ctx, t);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function renderAntigravityStatusUi() {
  const ag = appState.antigravityStatus || {
    online: false,
    lastSeenAt: null,
    priorityMode: appState.settings?.ocrPriorityMode || 'auto_hybrid',
    hasApiKey: Boolean((appState.settings?.geminiApiKey || '').trim()),
    pendingQueueCount: 0
  };

  const pendingCnt = Number(ag.pendingQueueCount) || 0;
  const isWorking = pendingCnt > 0 || isDirectOcrRunning;
  const isActive = Boolean(ag.online || ag.hasApiKey);
  const activeEngine = ag.activeEngine || (
    ag.priorityMode === 'api_primary'
      ? (ag.hasApiKey && !ag.geminiApiExhausted ? 'gemini_api' : (ag.online ? 'antigravity_backup' : 'offline'))
      : ag.priorityMode === 'api_only'
        ? (ag.hasApiKey && !ag.geminiApiExhausted ? 'gemini_api' : 'offline')
        : ag.priorityMode === 'antigravity_only'
          ? (ag.online ? 'antigravity_primary' : 'offline')
          : (ag.online ? 'antigravity_primary' : (ag.hasApiKey && !ag.geminiApiExhausted ? 'gemini_api' : 'offline'))
  );
  aiRobotMode = isWorking ? 'working' : (activeEngine !== 'offline' || isActive) ? 'active' : 'offline';
  aiRobotUsingPaidApi = activeEngine === 'gemini_api';

  const pillEl = document.getElementById('antigravityStatusSidebarPill');
  const labelEl = document.getElementById('aiRobotStatusLabel');
  const subEl = document.getElementById('aiRobotStatusSub');
  const qBadgeEl = document.getElementById('aiRobotQueueBadge');
  if (pillEl) {
    pillEl.classList.remove('state-active', 'state-working', 'state-offline');
    pillEl.classList.toggle('api-paid', aiRobotUsingPaidApi && aiRobotMode !== 'offline');
    if (aiRobotMode === 'working') {
      pillEl.classList.add('state-working');
      if (labelEl) labelEl.textContent = aiRobotUsingPaidApi ? 'API AI Working' : 'Backup AI Working';
      if (subEl) {
        subEl.textContent = pendingCnt > 0
          ? `กำลังอ่านโพย ${pendingCnt} ใบ (${aiRobotUsingPaidApi ? 'API AI' : 'AI สำรอง'})...`
          : `กำลังอ่านโพย (${aiRobotUsingPaidApi ? 'API AI' : 'AI สำรอง'})...`;
      }
    } else if (aiRobotMode === 'active') {
      pillEl.classList.add('state-active');
      if (labelEl) labelEl.textContent = aiRobotUsingPaidApi ? 'API AI Active' : (activeEngine === 'antigravity_backup' ? 'Backup AI Active' : 'Free AI Active');
      if (subEl) {
        subEl.textContent = aiRobotUsingPaidApi
          ? 'ใช้ Gemini API หลัก (สำรองพร้อม)'
          : activeEngine === 'antigravity_backup'
            ? 'สลับใช้ Antigravity สำรอง (ฟรี)'
            : 'พร้อมอ่านโพยฟรี (Antigravity)';
      }
    } else {
      pillEl.classList.add('state-offline');
      if (labelEl) labelEl.textContent = 'AI Offline';
      if (subEl) subEl.textContent = 'ยังไม่เปิดใช้งาน AI';
    }
    if (qBadgeEl) {
      qBadgeEl.textContent = pendingCnt > 0 ? `คิว ${pendingCnt}` : '';
      qBadgeEl.classList.toggle('hidden', pendingCnt <= 0);
    }
  }

  const quotaWrapEl = document.getElementById('lineQuotaGaugeWrap');
  if (typeof fetchAiUsageStats === 'function') {
    fetchAiUsageStats(false);
  }
  const quotaTrackEl = document.getElementById('lineQuotaTrack');
  const quotaFillEl = document.getElementById('lineQuotaFill');
  if (quotaWrapEl && quotaTrackEl && quotaFillEl) {
    const q = appState?.lineQuota;
    if (!q || !q.available) {
      quotaWrapEl.classList.add('hidden');
    } else {
      quotaWrapEl.classList.remove('hidden');
      const ratio = Math.max(0, Math.min(1, Number(q.remainingRatio ?? 1)));
      const isZero = q.remaining === 0;
      const pct = isZero ? 0 : Math.max(4, Math.round(ratio * 100));
      quotaFillEl.style.width = `${pct}%`;
      quotaTrackEl.classList.toggle('is-empty', isZero);
      quotaFillEl.classList.remove('level-ok', 'level-warn', 'level-low');
      if (isZero || ratio <= 0.15) {
        quotaFillEl.classList.add('level-low');
        quotaWrapEl.title = isZero
          ? 'โควต้าส่งข้อความ LINE OA เดือนนี้หมดแล้ว'
          : 'โควต้าส่งข้อความ LINE OA เดือนนี้ใกล้หมดแล้ว';
      } else if (ratio <= 0.4) {
        quotaFillEl.classList.add('level-warn');
        quotaWrapEl.title = 'โควต้าส่งข้อความ LINE OA เดือนนี้เหลือปานกลาง';
      } else {
        quotaFillEl.classList.add('level-ok');
        quotaWrapEl.title = 'โควต้าส่งข้อความ LINE OA เดือนนี้ยังเหลือเยอะ';
      }
    }
  }

  const bannerEl = document.getElementById('antigravityStatusBanner');
  if (bannerEl) {
    const modeLabel =
      ag.priorityMode === 'api_primary'
        ? '🔑 Gemini API หลัก ➔ สลับ Antigravity Backup เมื่อ API หมด/ขัดข้อง'
        : ag.priorityMode === 'antigravity_only'
          ? '🤖 บังคับใช้ Antigravity Agent เท่านั้น'
          : ag.priorityMode === 'api_only'
            ? '🔑 บังคับใช้ Gemini API Key เท่านั้น'
            : '⚡ Antigravity หลัก ➔ API Key สำรองตอนออฟไลน์';
    const lastSeenStr = ag.lastSeenAt ? formatThaiDateTime(ag.lastSeenAt) : 'ยังไม่มีประวัติเชื่อมต่อ';

    if (activeEngine === 'gemini_api') {
      bannerEl.style.borderColor = 'rgba(37,99,235,0.35)';
      bannerEl.style.background = 'var(--info-soft)';
      bannerEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-weight:700;color:var(--info);font-size:13.5px;">🔑 กำลังใช้งาน: Gemini API (หลัก) ${ag.online ? '• Antigravity Backup ออนไลน์พร้อมรับช่วงต่อทันที' : ''}</div>
            <div class="text-muted" style="font-size:11.5px;margin-top:2px;">โหมดที่เลือก: <strong>${modeLabel}</strong> • Antigravity ซิงค์ล่าสุด: ${lastSeenStr}</div>
          </div>
          <span class="badge-ai">💸 API AI Active</span>
        </div>
      `;
    } else if (ag.online) {
      const isBackupNow = activeEngine === 'antigravity_backup';
      bannerEl.style.borderColor = 'rgba(16,185,129,0.35)';
      bannerEl.style.background = 'var(--success-soft)';
      bannerEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-weight:700;color:var(--success);font-size:13.5px;">${isBackupNow ? '🛡️ สลับมาใช้ Antigravity Backup อัตโนมัติ (ฟรี) — เนื่องจาก Gemini API โควต้าเต็ม/ขัดข้อง!' : '🟢 กำลังใช้งาน: Antigravity บนเครื่อง (ฟรี ไม่เสียโควต้า API Key)'}</div>
            <div class="text-muted" style="font-size:11.5px;margin-top:2px;">โหมดที่เลือก: <strong>${modeLabel}</strong> • ซิงค์ล่าสุด: ${lastSeenStr}${ag.lastGeminiError ? ` • สาเหตุ API: ${escapeHtml(ag.lastGeminiError)}` : ''}</div>
          </div>
          <span class="badge-100">คิวรออ่าน: ${ag.pendingQueueCount || 0} ใบ</span>
        </div>
      `;
    } else {
      bannerEl.style.borderColor = 'var(--primary-border)';
      bannerEl.style.background = 'var(--primary-soft)';
      bannerEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-weight:700;color:var(--primary);font-size:13.5px;">⚪ ยังไม่มี AI ออนไลน์ (กรุณาใส่ Gemini API Key หรือเปิด Antigravity)</div>
            <div class="text-muted" style="font-size:11.5px;margin-top:2px;">โหมดที่เลือก: <strong>${modeLabel}</strong>${ag.lastGeminiError ? ` • สาเหตุ API: ${escapeHtml(ag.lastGeminiError)}` : ''}</div>
          </div>
          <span class="badge-50">คิวรออ่าน: ${ag.pendingQueueCount || 0} ใบ</span>
        </div>
      `;
    }
  }

  const aiQueueOverlay = document.getElementById('aiQueueModalOverlay');
  if (aiQueueOverlay && !aiQueueOverlay.classList.contains('hidden')) {
    renderAiQueueModalContent();
  }
}

function openAiQueueModal() {
  const overlay = document.getElementById('aiQueueModalOverlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  renderAiQueueModalContent();
  if (typeof fetchAiUsageStats === 'function') {
    fetchAiUsageStats(false);
  }
  if (typeof fetchAppState === 'function') {
    fetchAppState(appState?.currentDrawId || '').catch(() => {});
  }
}

function closeAiQueueModal() {
  const overlay = document.getElementById('aiQueueModalOverlay');
  if (overlay) overlay.classList.add('hidden');
}

function formatAiQueueWaitTime(isoStr) {
  if (!isoStr) return '-';
  const ts = new Date(isoStr).getTime();
  if (!Number.isFinite(ts)) return '-';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec} วิ`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} นาที`;
  const hrs = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  return `${hrs} ชม. ${mins} น.`;
}

function renderAiQueueModalContent() {
  const ag = appState?.antigravityStatus || {};
  const items = Array.isArray(ag.pendingQueueItems) ? ag.pendingQueueItems : [];
  const totalRemain = items.length || Number(ag.pendingQueueCount) || 0;
  const runningCnt = items.length > 0 ? items.filter(i => i.queueState === 'running').length : (Number(ag.runningCount) || 0);
  const queuedCnt = items.length > 0 ? items.filter(i => i.queueState === 'queued').length : (Number(ag.queuedGeminiCount) || 0);
  const standbyCnt = items.length > 0
    ? items.filter(i => i.queueState === 'backup_waiting' || i.queueState === 'stalled').length
    : ((Number(ag.backupWaitingCount) || 0) + (Number(ag.stalledCount) || 0));

  const subEl = document.getElementById('aiQueueModalSubtitle');
  if (subEl) {
    const engineLabel =
      ag.activeEngine === 'gemini_api'
        ? 'Gemini API หลัก'
        : ag.activeEngine === 'antigravity_backup'
          ? 'Antigravity Backup (สำรอง)'
          : ag.online
            ? 'Antigravity Agent'
            : 'ไม่มี AI ออนไลน์';
    const pipelineLabel =
      ag.pipelineMode === 'pro_only'
        ? 'โหมด Pro ล้วน'
        : ag.pipelineMode === 'flash_only'
          ? 'โหมด Flash ล้วน'
          : 'โหมดเร็ว 2 ด่าน';
    subEl.textContent = `โหมดปัจจุบัน: ${engineLabel} (${pipelineLabel}) • รับอ่านพร้อมกันสูงสุด ${ag.concurrency || 6} ใบ • เหลือทั้งหมด ${totalRemain} คิว`;
  }

  const summaryEl = document.getElementById('aiQueueSummaryBar');
  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="ai-queue-stat is-running">
        <span class="ai-queue-stat-num">${runningCnt}</span>
        <span class="ai-queue-stat-lbl">กำลังอ่านตอนนี้</span>
      </div>
      <div class="ai-queue-stat is-queued">
        <span class="ai-queue-stat-num">${queuedCnt}</span>
        <span class="ai-queue-stat-lbl">รอคิว Gemini</span>
      </div>
      <div class="ai-queue-stat is-standby">
        <span class="ai-queue-stat-num">${standbyCnt}</span>
        <span class="ai-queue-stat-lbl">รอสำรอง / ค้าง</span>
      </div>
      <div class="ai-queue-stat is-total">
        <span class="ai-queue-stat-num">${totalRemain}</span>
        <span class="ai-queue-stat-lbl">เหลือทั้งหมด</span>
      </div>
    `;
  }

  const alertEl = document.getElementById('aiQueueAlertBox');
  if (alertEl) {
    const showAlert = Boolean(ag.lastGeminiError || ag.geminiApiExhausted || (standbyCnt > 0 && ag.hasApiKey));
    if (!showAlert) {
      alertEl.classList.add('hidden');
      alertEl.innerHTML = '';
    } else {
      alertEl.classList.remove('hidden');
      const errNote = ag.lastGeminiError
        ? `<div class="ai-queue-alert-err">สาเหตุล่าสุด: ${escapeHtml(ag.lastGeminiError)}</div>`
        : '';
      const exhaustedNote = ag.geminiApiExhausted
        ? `<div class="ai-queue-alert-err">โควต้า Gemini API ติดคูลดาวน์ชั่วคราว${ag.geminiExhaustedUntil ? ` (ถึง ${escapeHtml(formatThaiDateTime(ag.geminiExhaustedUntil))})` : ''}</div>`
        : '';
      const retryBtnHtml =
        standbyCnt > 0 && ag.hasApiKey
          ? `<button type="button" class="btn btn-primary btn-sm" id="btnRetryAllAiQueue" onclick="retryAllPendingAiQueue()">🔄 ส่งคิวที่ค้างให้ Gemini อ่านใหม่ (${standbyCnt} ใบ)</button>`
          : '';
      alertEl.innerHTML = `
        <div class="ai-queue-alert-content">
          <div>
            <strong>${standbyCnt > 0 ? `⚠️ มีโพยค้างรอ AI สำรอง / ค้างคิว ${standbyCnt} ใบ` : '⚠️ แจ้งเตือนจาก Gemini API'}</strong>
            ${exhaustedNote}${errNote}
          </div>
          ${retryBtnHtml}
        </div>
      `;
    }
  }

  const listEl = document.getElementById('aiQueueListBody');
  if (!listEl) return;
  if (items.length === 0) {
    listEl.innerHTML = `
      <div class="ai-queue-empty">
        <div style="font-size:28px;margin-bottom:6px;">✅</div>
        <strong>ไม่มีคิวรออ่านตอนนี้ — AI อ่านครบทุกใบแล้ว</strong>
        <div class="text-muted" style="font-size:12px;margin-top:4px;">เมื่อมีโพยรูปใหม่เข้ามาจาก LINE ระบบจะแสดงคิวกำลังอ่านและลำดับรอที่นี่แบบเรียลไทม์</div>
      </div>
    `;
    return;
  }

  const badgeMap = {
    running: { cls: 'running', text: '⚡ กำลังอ่านตอนนี้' },
    queued: { cls: 'queued', text: '⏳ รอคิว Gemini' },
    backup_waiting: { cls: 'backup', text: '🛡️ รอ AI สำรอง' },
    stalled: { cls: 'stalled', text: '⚠️ ค้างคิว / รอกดอ่านใหม่' }
  };

  listEl.innerHTML = items
    .map(item => {
      const badge = item.queueState === 'running' && item.stageLabel
        ? { cls: 'running', text: item.stageLabel }
        : (badgeMap[item.queueState] || badgeMap.stalled);
      const thumbHtml = item.imageUrl
        ? `<img src="${escapeHtml(item.imageUrl)}" alt="โพย" class="ai-queue-thumb" loading="lazy" />`
        : `<div class="ai-queue-thumb ai-queue-thumb-empty">🖼️</div>`;
      const timeStr = item.queueState === 'running' && item.startedAt
        ? `เริ่มอ่าน ${formatAiQueueWaitTime(item.startedAt)} ที่แล้ว`
        : `ส่งเมื่อ ${formatThaiDateTime(item.createdAt)} (รอ ${formatAiQueueWaitTime(item.createdAt)})`;

      return `
        <div class="ai-queue-row" data-slip-id="${escapeHtml(item.slipId)}">
          <div class="ai-queue-pos">#${item.queuePosition}</div>
          ${thumbHtml}
          <div class="ai-queue-info">
            <div class="ai-queue-info-top">
              <strong class="ai-queue-customer">${escapeHtml(item.customerName)}</strong>
              <span class="ai-queue-badge ${badge.cls}">${escapeHtml(badge.text)}</span>
            </div>
            <div class="ai-queue-meta">
              <span>${escapeHtml(item.title || `รอบที่ ${item.roundNumber || 1}`)}</span>
              ${item.drawTitle ? `<span>• ${escapeHtml(item.drawTitle)}</span>` : ''}
              <span>• ${escapeHtml(timeStr)}</span>
            </div>
          </div>
          <div class="ai-queue-row-actions">
            <button type="button" class="btn btn-outline btn-sm" onclick="openQueuedSlipInInspector('${escapeJsArg(item.slipId)}', '${escapeJsArg(item.drawId || '')}')">
              👁️ เปิดดู/คีย์มือ
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

async function openQueuedSlipInInspector(slipId, drawId = '') {
  closeAiQueueModal();
  if (drawId && appState?.currentDrawId && drawId !== appState.currentDrawId) {
    await onSwitchDraw(drawId);
  }
  switchTab('tab-inspector');
  selectSlipForInspection(slipId);
}

async function retryAllPendingAiQueue() {
  const btn = document.getElementById('btnRetryAllAiQueue');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/ai-queue/retry-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถส่งคิวอ่านใหม่ได้'}`, 'error');
      return;
    }
    await fetchAppState(appState?.currentDrawId || '');
    renderAiQueueModalContent();
    showToast(`🔄 ส่งโพยเข้าคิว Gemini ใหม่แล้ว ${data.retriedCount || 0} ใบ`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function setPermutationMode(mode) {
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ permutationMode: mode })
  });
  await fetchAppState();
  showToast(
    mode === 'expand'
      ? 'สลับเป็นโหมด: แยกเลขกระจายทุกประตู (×6 แตก 6 หาง / ×3 แตก 3 หาง)'
      : 'สลับเป็นโหมด: คงตามหน้าโพย (ไม่แยกหาง)'
  );
}

// ============================================================================
// แท็บที่ 1 (ฝั่งซ้าย): เด็กโพย 1 คน ส่งหลายรอบ (พับ/กางดูทีละรอบ + กรองดูได้ทั้งระดับคนและระดับรอบ)
// ============================================================================
function filterByCustomer(customerName) {
  selectedSlipRoundFilter = null;
  selectedCustomerFilter = selectedCustomerFilter === customerName ? null : customerName;
  renderCustomersInDraw();
  renderAggregatedTable();
}

function filterBySingleRound(customerName, slipId, roundNumber) {
  selectedCustomerFilter = customerName;
  selectedSlipRoundFilter = selectedSlipRoundFilter === slipId ? null : slipId;
  expandedRunnerCards.add(customerName);
  renderCustomersInDraw();
  renderAggregatedTable();
}

function toggleRunnerRoundsDrawer(customerName) {
  if (expandedRunnerCards.has(customerName)) {
    expandedRunnerCards.delete(customerName);
  } else {
    expandedRunnerCards.add(customerName);
  }
  renderCustomersInDraw();
}

function onDashRunnerFilterChange(val) {
  selectedSlipRoundFilter = null;
  selectedCustomerFilter = val ? String(val) : null;
  renderCustomersInDraw();
  renderAggregatedTable();
}

function renderCustomersInDraw() {
  const customers = appState.customersInDraw || [];
  const runnerSelect = document.getElementById('dashRunnerFilterSelect');
  if (runnerSelect) {
    const totalSlips = customers.reduce((s, c) => s + (Number(c.slipCount) || 0), 0);
    runnerSelect.innerHTML = [
      `<option value="">👥 ทุกเด็กโพย (${customers.length} คน • ${totalSlips} บิล)</option>`,
      ...customers.map(c => {
        const name = String(c.customerName || '');
        const sel = selectedCustomerFilter === name ? 'selected' : '';
        return `<option value="${escapeHtml(name)}" ${sel}>👤 ${escapeHtml(name)} (${c.slipCount || 1} บิล • ${(c.totalMoney || 0).toLocaleString()}฿)</option>`;
      })
    ].join('');
    runnerSelect.value = selectedCustomerFilter || '';
  }

  const container = document.getElementById('customerCardsContainer');
  if (!container) return;

  if (customers.length === 0) {
    container.innerHTML = `<div class="text-muted" style="text-align:center;padding:24px;">ยังไม่มีเด็กโพยส่งบิลในงวดนี้ (กดที่แท็บ "💬 5. ส่งโพยเข้าระบบ" เพื่อเพิ่มบิลแรกได้เลย)</div>`;
    return;
  }

  container.innerHTML = customers
    .map(c => {
      const isActive = selectedCustomerFilter === c.customerName;
      const isExpanded = expandedRunnerCards.has(c.customerName);

      const slipsHtml = c.slips
        .map((sl, idx) => {
          const rNum = sl.roundNumber || idx + 1;
          const has50 = sl.half50Money > 0;
          const isRoundSelected = selectedSlipRoundFilter === sl.id;

          return `
            <div class="slip-mini-row ${isRoundSelected ? 'active-round' : ''}"
              onclick="event.stopPropagation(); filterBySingleRound('${escapeJsArg(c.customerName)}', '${escapeJsArg(sl.id)}', ${rNum})">
              <div style="flex:1;min-width:0;">
                <div style="font-weight:700;color:var(--primary);word-break:break-word;">
                  📌 รอบที่ ${rNum}: <span style="color:var(--text-main);font-weight:600;">${escapeHtml(sl.title.replace(/^รอบที่ \d+ — /, ''))}</span>
                </div>
                <div class="text-muted">ส่งเมื่อ: ${formatThaiDateTime(sl.createdAt)} (${sl.totalItems} รายการ)</div>
                <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
                  ${
                    has50
                      ? `<span class="badge-50">🔒 ติดอั้น 50% (${(sl.restrictedHits || []).map(n => escapeHtml(n)).join(', ')}) = ${sl.half50Money.toLocaleString()}฿</span>`
                      : `<span class="badge-100">🟢 ส่งก่อนอั้น จ่ายเต็ม 100%</span>`
                  }
                  ${
                    isPendingOcrSlip(sl)
                      ? `<span class="badge-ai" title="อยู่ในคิวรอ AI อ่านลายมือ (ยังไม่เข้า Pool)">⏳ ${sl.status === 'pending_gemini' ? 'กำลังอ่าน (Gemini API)...' : 'รอคิวอ่าน (Backup)...'}</span>`
                      : sl.humanApproved
                        ? `<span class="badge-100" title="ยืนยันแล้วโดย ${escapeHtml(sl.approvedBy || 'แอดมิน')}">✅ ยืนยันแล้ว (อยู่ใน Pool)</span>`
                        : (sl.reviewCount || 0) > 0
                          ? `<span class="badge-50" title="ยังไม่ได้ยืนยันเข้า Pool • พบจุดควรเช็ค ${sl.reviewCount} จุด">⏳ รอยืนยันเข้า Pool (เช็ค ${sl.reviewCount} จุด)</span>`
                          : `<span class="badge-50" title="AI อ่านผ่านแล้ว แต่ต้องกดยืนยันในหน้า 2. ตรวจบิล OCR ก่อนเข้า Pool">⏳ รอยืนยันเข้า Pool</span>`
                  }
                </div>
              </div>
              <div style="flex-shrink:0;text-align:right;">
                <div style="font-family:var(--font-mono);font-weight:700;color:var(--text-main);white-space:nowrap;">${sl.totalMoney.toLocaleString()} ฿</div>
                <button type="button" class="btn btn-outline btn-sm" style="margin-top:4px;padding:2px 7px;font-size:11px;white-space:nowrap;"
                  onclick="event.stopPropagation(); jumpToSlipInspector('${escapeJsArg(sl.id)}', 1, 1)">
                  🔍 ตรวจใบนี้
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      const custSlips = c.slips || [];
      const pendingSlips = custSlips.filter(sl => !sl.humanApproved || isPendingOcrSlip(sl));
      const pendingCount = pendingSlips.length;
      const pendingWarnPts = pendingSlips.reduce((sum, sl) => sum + (sl.reviewCount || 0), 0);

      return `
        <div class="customer-card ${isActive ? 'active-customer' : ''} ${pendingCount > 0 ? 'has-pending-review' : ''}" onclick="filterByCustomer('${escapeJsArg(c.customerName)}')">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
            <div style="flex:1;min-width:0;">
              <div style="font-size:13.5px;font-weight:700;color:var(--text-main);display:flex;align-items:center;flex-wrap:wrap;gap:4px;">
                <span>👤 ${escapeHtml(c.customerName)}</span>
                <span class="runner-rounds-badge">ส่งแล้ว ${c.slipCount} รอบ</span>
                ${
                  pendingCount > 0
                    ? `<button type="button" class="badge-50 pending-review-pill-btn" onclick="event.stopPropagation(); jumpToSlipInspector('${escapeJsArg(pendingSlips[0].id)}', 1, 1)" title="คลิกเพื่อเปิดหน้าตรวจบิล OCR ของคนนี้ทันที">⏳ รอตรวจ ${pendingCount} บิล${pendingWarnPts > 0 ? ` (${pendingWarnPts} จุดเตือน)` : ''} ➔</button>`
                    : `<span class="badge-100" style="padding:2px 8px;font-size:11px;">✅ ตรวจครบแล้ว (เข้า Pool)</span>`
                }
              </div>
              <div class="text-muted" style="margin-top:2px;font-size:11px;">
                รวมทุกรอบ: <strong>${c.totalItems} รายการ</strong> • ล่าสุด: ${formatThaiDateTime(c.latestAt)}
              </div>
            </div>
            <div style="flex-shrink:0;text-align:right;">
              <div style="font-size:10px;color:var(--text-muted);white-space:nowrap;">ยอดรวม ${c.slipCount} รอบ</div>
              <div style="font-family:var(--font-mono);font-size:16px;font-weight:700;color:var(--text-main);white-space:nowrap;">
                ${c.totalMoney.toLocaleString()} ฿
              </div>
            </div>
          </div>

          <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:5px;font-size:11px;">
            <span class="badge-100" style="padding:2px 8px;font-size:11px;">🟢 ได้ 100%: ${c.full100Money.toLocaleString()} ฿</span>
            ${
              c.half50Money > 0
                ? `<span class="badge-50" style="padding:2px 8px;font-size:11px;">🔒 ติดอั้น 50%: ${c.half50Money.toLocaleString()} ฿</span>`
                : ''
            }
          </div>

          <div class="runner-actions-bar" onclick="event.stopPropagation()">
            <button type="button" class="btn ${isActive && !selectedSlipRoundFilter ? 'btn-primary' : 'btn-outline'} btn-sm" style="flex:1;padding:3px 7px;font-size:11.5px;"
              onclick="filterByCustomer('${escapeJsArg(c.customerName)}')">
              📊 ${isActive && !selectedSlipRoundFilter ? 'กำลังดูยอดรวมคนนี้' : `ดูรวมทั้ง ${c.slipCount} รอบ`}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" style="padding:3px 7px;font-size:11.5px;"
              onclick="toggleRunnerRoundsDrawer('${escapeJsArg(c.customerName)}')">
              📂 ${isExpanded ? 'พับ ▲' : `ทีละรอบ (${c.slipCount}) ▼`}
            </button>
          </div>

          <div class="rounds-drawer ${isExpanded ? '' : 'hidden'}">
            <div style="font-size:11px;color:var(--text-muted);padding:2px 4px 4px 4px;">
              คลิกที่รอบใดก็ได้เพื่อกรองดูตารางตัวเลขเฉพาะรอบนั้น หรือกด "🔍 ตรวจใบนี้" เพื่อดูรูปโพย:
            </div>
            ${slipsHtml}
          </div>
        </div>
      `;
    })
    .join('');
}

// ============================================================================
// แท็บที่ 1 (ฝั่งขวา): สรุปยอดรวมแต่ละเลขในงวดนี้ (รองรับกรอง 3 ระดับ: ทั้งงวด / รายคนทุกรอบ / เฉพาะรอบ)
// ============================================================================
function togglePermDropdown(key) {
  if (expandedPermDropdownKeys.has(key)) {
    expandedPermDropdownKeys.delete(key);
  } else {
    expandedPermDropdownKeys.add(key);
  }
  renderAggregatedTable();
}

function setAggFilter(filter, btnEl) {
  currentAggFilter = filter;
  document.querySelectorAll('.filter-chips .chip').forEach(c => c.classList.remove('active'));
  const targetChip = btnEl || document.querySelector(`.filter-chips .chip[data-filter="${filter}"]`);
  if (targetChip) targetChip.classList.add('active');
  renderAggregatedTable();
}

function toggleAggColumnSort(col) {
  if (aggSortCol === col) {
    aggSortDir = aggSortDir === 'desc' ? 'asc' : 'desc';
  } else {
    aggSortCol = col;
    aggSortDir = col === 'number' ? 'asc' : 'desc';
  }

  const sortSelect = document.getElementById('sortAggSelect');
  if (sortSelect) {
    const presetKey = `${aggSortCol}_${aggSortDir}`;
    if (['total_desc', 'kept_desc', 'sent_desc', 'number_asc'].includes(presetKey)) {
      sortSelect.value = presetKey;
    }
  }
  renderAggregatedTable();
}

function onAggSortDropdownChange(val) {
  if (val === 'kept_desc') {
    aggSortCol = 'kept';
    aggSortDir = 'desc';
  } else if (val === 'sent_desc') {
    aggSortCol = 'sent';
    aggSortDir = 'desc';
  } else if (val === 'number_asc') {
    aggSortCol = 'number';
    aggSortDir = 'asc';
  } else {
    aggSortCol = 'total';
    aggSortDir = 'desc';
  }
  renderAggregatedTable();
}

function updateAggSortHeaderIndicators() {
  document.querySelectorAll('#tab-dashboard th.sortable-th[data-sort-col]').forEach(th => {
    const col = th.getAttribute('data-sort-col');
    const ind = th.querySelector('.sort-indicator');
    const isActive = col === aggSortCol;
    th.classList.toggle('sort-active', isActive);
    if (ind) {
      ind.textContent = isActive ? (aggSortDir === 'asc' ? '▲' : '▼') : '⇅';
    }
  });
}

function renderAggregatedTable() {
  const tbody = document.getElementById('aggTableBody');
  const search = (document.getElementById('searchNumberInput')?.value || '').trim();
  const titleEl = document.getElementById('aggTableTitle');
  updateAggSortHeaderIndicators();

  if (selectedSlipRoundFilter) {
    const slipObj = (appState.slips || []).find(s => s.id === selectedSlipRoundFilter);
    titleEl.innerHTML = `📄 กำลังดูเฉพาะ: <span style="color:var(--primary);">${escapeHtml(selectedCustomerFilter)} — รอบที่ ${slipObj?.roundNumber || ''} (${(slipObj?.totalMoney || 0).toLocaleString()}฿)</span> <button class="btn btn-outline btn-sm" style="margin-left:8px;" onclick="filterByCustomer('${escapeJsArg(selectedCustomerFilter)}')">📊 ดูรวมทุกรอบของคนนี้</button> <button class="btn btn-ghost btn-sm" onclick="filterByCustomer(null)">🌐 ดูรวมทุกคน</button>`;
  } else if (selectedCustomerFilter) {
    const custObj = (appState.customersInDraw || []).find(c => c.customerName === selectedCustomerFilter);
    titleEl.innerHTML = `👤 ยอดรวมทุกรอบของ: <span style="color:var(--primary);">${escapeHtml(selectedCustomerFilter)} (รวม ${custObj?.slipCount || 1} รอบ = ${(custObj?.totalMoney || 0).toLocaleString()}฿)</span> <button class="btn btn-ghost btn-sm" style="margin-left:8px;" onclick="filterByCustomer(null)">🌐 กลับไปดูรวมทุกคนทั้งงวด</button>`;
  } else {
    titleEl.textContent = `📊 สรุปยอดรวมแต่ละเลขในงวดนี้ (รวมเด็กโพยทุกคน ทุกรอบ เป็นยอดเงินเดียว)`;
  }

  const allAgg = (appState.aggregated || []).map(a => {
    const sent = a.alreadySentAmt || 0;
    const netKept = Math.max(0, (a.totalAmt || 0) - sent);
    return {
      ...a,
      netKeptAmt: netKept
    };
  });
  const keptItems = allAgg.filter(a => a.netKeptAmt > 0).sort((a, b) => b.netKeptAmt - a.netKeptAmt);
  const sentItems = allAgg.filter(a => (a.alreadySentAmt || 0) > 0).sort((a, b) => b.alreadySentAmt - a.alreadySentAmt);

  const totalKeptAmt = keptItems.reduce((sum, a) => sum + a.netKeptAmt, 0);
  const totalSentAmt = sentItems.reduce((sum, a) => sum + (a.alreadySentAmt || 0), 0);
  const layoffRoundCount = (appState.layoffs || []).length;

  // อัปเดตตัวเลขบนปุ่ม Filter Chips
  const chipAllEl = document.getElementById('chipCountAll');
  const chipSentEl = document.getElementById('chipCountSent');
  const chipKeptEl = document.getElementById('chipCountKept');
  if (chipAllEl) chipAllEl.textContent = `(${allAgg.length})`;
  if (chipSentEl) chipSentEl.textContent = `(${sentItems.length})`;
  if (chipKeptEl) chipKeptEl.textContent = `(${keptItems.length})`;

  // แถบสรุปสถานะจัดสรรของงวดนี้ (เก็บไว้เองอัตโนมัติ vs ตัดส่งเจ้ามือแล้ว)
  const allocBar = document.getElementById('drawAllocationSummaryBar');
  if (allocBar) {
    const topKeptBadges = keptItems
      .slice(0, 5)
      .map(a => `<span class="alloc-mini-pill" onclick="event.stopPropagation(); inspectAggNumber('${escapeJsArg(a.key)}')"><strong>${escapeHtml(a.number)}</strong> (${a.netKeptAmt.toLocaleString()}฿)</span>`)
      .join('');
    const topSentBadges = sentItems
      .slice(0, 5)
      .map(a => `<span class="alloc-mini-pill" onclick="event.stopPropagation(); inspectAggNumber('${escapeJsArg(a.key)}')"><strong>${escapeHtml(a.number)}</strong> (${a.alreadySentAmt.toLocaleString()}฿)</span>`)
      .join('');

    allocBar.innerHTML = `
      <div class="draw-alloc-card alloc-kept ${currentAggFilter === 'kept_us' ? 'active-filter' : ''}"
        onclick="setAggFilter('${currentAggFilter === 'kept_us' ? 'all' : 'kept_us'}')"
        title="คลิกเพื่อกรองดูเฉพาะเลขที่เราเก็บไว้รับกินเอง (ยอดซื้อรวม หักลบยอดที่ตัดส่งเจ้ามือแล้ว)">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:11.5px;font-weight:700;color:var(--success);">🏠 เก็บไว้รับเอง (${keptItems.length} เลข)</span>
          <span style="font-size:10px;color:var(--text-muted);">${currentAggFilter === 'kept_us' ? '✕ ยกเลิกกรอง' : 'คลิกกรองดู'}</span>
        </div>
        <div style="font-family:var(--font-mono);font-size:15.5px;font-weight:700;color:var(--text-main);">
          ${totalKeptAmt.toLocaleString()} ฿
        </div>
        <div class="alloc-mini-pills">
          ${topKeptBadges || `<span class="text-muted" style="font-size:10.5px;">ส่งเจ้ามือครบทุกเลขแล้ว</span>`}
          ${keptItems.length > 5 ? `<span class="text-muted" style="font-size:10.5px;">+${keptItems.length - 5} เลข</span>` : ''}
        </div>
      </div>

      <div class="draw-alloc-card alloc-sent ${currentAggFilter === 'sent_dealer' ? 'active-filter' : ''}"
        onclick="setAggFilter('${currentAggFilter === 'sent_dealer' ? 'all' : 'sent_dealer'}')"
        title="คลิกเพื่อกรองดูเฉพาะเลขที่ตัดส่งเจ้ามือใหญ่ไปแล้ว">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
          <span style="font-size:11.5px;font-weight:700;color:var(--info);">📤 ส่งเจ้ามือแล้ว (${sentItems.length} เลข • ${layoffRoundCount} รอบ)</span>
          <button type="button" class="btn btn-outline btn-sm" style="padding:1px 7px;font-size:10px;"
            onclick="event.stopPropagation(); switchTab('tab-layoff')">ไปหน้าตัดยอด ➤</button>
        </div>
        <div style="font-family:var(--font-mono);font-size:15.5px;font-weight:700;color:var(--text-main);">
          ${totalSentAmt.toLocaleString()} ฿
        </div>
        <div class="alloc-mini-pills">
          ${topSentBadges || `<span class="text-muted" style="font-size:10.5px;">ยังไม่มีการตัดส่งเจ้ามือในงวดนี้ (เก็บไว้เอง 100%)</span>`}
          ${sentItems.length > 5 ? `<span class="text-muted" style="font-size:10.5px;">+${sentItems.length - 5} เลข</span>` : ''}
        </div>
      </div>
    `;
  }

  // แถบตัวอย่างไฮไลต์ด้านบนตาราง
  const highlightBar = document.getElementById('exampleHighlightBar');
  const num21 = allAgg.find(a => a.number === '21');
  const num583 = allAgg.find(a => a.number === '583');
  const num154 = allAgg.find(a => a.number === '154');

  let hlHtml = `<span>💡 <strong>คลิกดูตัวอย่างเลขที่ส่งมาหลายรอบและแยกเวลาส่งก่อนอั้น (100%) vs หลังอั้น (50%):</strong></span>`;
  if (num21) {
    hlHtml += `<span class="hl-badge" onclick="inspectAggNumber('${escapeJsArg(num21.key)}')">เลข <strong>21</strong> รวม = ${num21.totalAmt}฿ (100% = ${num21.fullPayout100Amt}฿ | 50% = ${num21.halfPayout50Amt}฿)</span>`;
  }
  if (num154) {
    hlHtml += `<span class="hl-badge" onclick="inspectAggNumber('${escapeJsArg(num154.key)}')">เลข <strong>154</strong> รวม = ${num154.totalAmt}฿ (100% = ${num154.fullPayout100Amt}฿ | 50% = ${num154.halfPayout50Amt}฿)</span>`;
  }
  if (num583) {
    hlHtml += `<span class="hl-badge" onclick="inspectAggNumber('${escapeJsArg(num583.key)}')">เลข <strong>583</strong> รวม = ${num583.totalAmt}฿ (รวม ${num583.hitCount} รอบ)</span>`;
  }
  highlightBar.innerHTML = hlHtml;

  // คำนวณรายการตัวเลขตามระดับตัวกรอง (ทั้งงวด vs เฉพาะเด็กโพยคนเดียวรวมทุกรอบ vs เฉพาะรอบเดียว)
  let list = allAgg.map(item => {
    if (!selectedCustomerFilter && !selectedSlipRoundFilter) return item;

    const filteredContribs = item.contributors.filter(c => {
      if (selectedSlipRoundFilter) return c.slipId === selectedSlipRoundFilter;
      if (selectedCustomerFilter) return c.customerName === selectedCustomerFilter;
      return true;
    });

    if (filteredContribs.length === 0) return null;

    let totalAmt = 0;
    let full100 = 0;
    let half50 = 0;
    let threeStraightAmt = 0;
    let threeToadAmt = 0;
    let threePermRawAmt = 0;
    let twoTopAmt = 0;
    let twoBottomAmt = 0;

    for (const fc of filteredContribs) {
      totalAmt += fc.amount;
      if (fc.payoutPercent === 100) full100 += fc.amount;
      else half50 += fc.amount;

      if (fc.fieldKey === 'threeStraightAmt' || fc.fieldKey === 'threeHeadAmt' || fc.fieldKey === 'threeTailAmt') {
        threeStraightAmt += fc.amount;
      } else if (fc.fieldKey === 'threeToadAmt' || fc.fieldKey === 'threeToadHeadAmt' || fc.fieldKey === 'threeToadTailAmt') {
        threeToadAmt += fc.amount;
      } else if (fc.fieldKey === 'threePermRawAmt' || fc.fieldKey === 'threeHeadPermAmt' || fc.fieldKey === 'threeTailPermAmt') {
        threePermRawAmt += fc.amount;
      } else if (fc.fieldKey === 'twoTopAmt') {
        twoTopAmt += fc.amount;
      } else if (fc.fieldKey === 'twoBottomAmt') {
        twoBottomAmt += fc.amount;
      }
    }

    const distinctRowCount = new Set(filteredContribs.map(c => c.rowKey || `${c.slipId}_${c.col}_${c.row}`)).size;

    return {
      ...item,
      threeStraightAmt,
      threeToadAmt,
      threePermRawAmt,
      twoTopAmt,
      twoBottomAmt,
      totalAmt,
      netKeptAmt: Math.max(0, totalAmt - (item.alreadySentAmt || 0)),
      fullPayout100Amt: full100,
      halfPayout50Amt: half50,
      hitCount: distinctRowCount,
      uniqueCustomers: new Set(filteredContribs.map(c => c.customerName)).size,
      contributors: filteredContribs
    };
  }).filter(Boolean);

  if (search) {
    list = list.filter(item => item.number.includes(search));
  }
  if (currentAggFilter === 'sent_dealer') {
    list = list.filter(item => (item.alreadySentAmt || 0) > 0);
  } else if (currentAggFilter === 'kept_us') {
    list = list.filter(item => (item.netKeptAmt ?? Math.max(0, item.totalAmt - (item.alreadySentAmt || 0))) > 0);
  } else if (currentAggFilter === 'restricted') {
    list = list.filter(item => item.isRestricted);
  } else if (currentAggFilter === 'digit_2') {
    list = list.filter(item => item.digitCount === 2);
  } else if (currentAggFilter === 'digit_3') {
    list = list.filter(item => item.digitCount === 3);
  }

  // เรียงลำดับตามหัวคอลัมน์ที่คลิกเลือก (หรือตัวเลือกใน #sortAggSelect)
  const dir = aggSortDir === 'asc' ? 1 : -1;
  const getColSortVal = (item, col) => {
    if (col === 'restricted') return item.isRestricted ? 1 : 0;
    if (col === 'top') return item.digitCount === 2 ? (item.twoTopAmt || 0) : (item.threeStraightAmt || 0);
    if (col === 'second') return item.digitCount === 2 ? (item.twoBottomAmt || 0) : (item.threeToadAmt || 0);
    if (col === 'perm') return item.threePermRawAmt || 0;
    if (col === 'total') return item.totalAmt || 0;
    if (col === 'full100') return item.fullPayout100Amt || 0;
    if (col === 'half50') return item.halfPayout50Amt || 0;
    if (col === 'kept') return item.netKeptAmt ?? Math.max(0, (item.totalAmt || 0) - (item.alreadySentAmt || 0));
    if (col === 'sent') return item.alreadySentAmt || 0;
    if (col === 'hits') return item.hitCount || 0;
    return item.totalAmt || 0;
  };

  list = [...list].sort((a, b) => {
    if (aggSortCol === 'number') {
      if (a.digitCount !== b.digitCount) return (a.digitCount - b.digitCount) * dir;
      return a.number.localeCompare(b.number, 'en') * dir;
    }
    const diff = getColSortVal(a, aggSortCol) - getColSortVal(b, aggSortCol);
    if (diff !== 0) return diff * dir;
    const totalDiff = (b.totalAmt || 0) - (a.totalAmt || 0);
    return totalDiff !== 0 ? totalDiff : a.number.localeCompare(b.number, 'en');
  });

  if (list.length === 0) {
    selectedAggNumberKey = null;
    const s = appState.summary || {};
    const pendingMsg = (s.unapprovedSlipsCount || 0) > 0 && allAgg.length === 0
      ? `🔒 ยังไม่มีตัวเลขใน Pool — มี ${s.unapprovedSlipsCount} บิล (${(s.unapprovedMoney || 0).toLocaleString()} ฿) รอการยืนยันในแท็บ <strong>① ตรวจบิล OCR</strong> ก่อน <button type="button" class="btn btn-primary btn-sm" style="margin-left:8px;" onclick="switchTab('tab-inspector')">🔍 ไปยืนยันบิล</button>`
      : 'ไม่พบรายการตัวเลขในเงื่อนไขที่เลือก';
    tbody.innerHTML = `<tr><td colspan="12" style="text-align:center;padding:24px;color:var(--text-muted);">${pendingMsg}</td></tr>`;
    renderSelectedNumberDetail();
    return;
  }

  if (!selectedAggNumberKey || !list.some(a => a.key === selectedAggNumberKey)) {
    selectedAggNumberKey = (num21 && list.some(a => a.key === num21.key)) ? num21.key : list[0].key;
  }

  tbody.innerHTML = list
    .map(item => {
      const isSelected = item.key === selectedAggNumberKey;
      const topAmt = item.digitCount === 2 ? item.twoTopAmt : item.threeStraightAmt;
      const secondAmt = item.digitCount === 2 ? item.twoBottomAmt : item.threeToadAmt;
      const permAmt = item.threePermRawAmt || 0;
      const doorCount = Array.isArray(item.permBreakdown) && item.permBreakdown.length > 0
        ? item.permBreakdown.length
        : (item.permMult || (item.digitCount === 2 ? 2 : 6));

      const customerNames = Array.from(new Set(item.contributors.map(c => c.customerName))).join(', ');
      const isExpandMode = appState.settings?.permutationMode === 'expand';
      const hasPermDoors = isExpandMode && Array.isArray(item.permBreakdown) && item.permBreakdown.length > 0 && item.threePermRawAmt > 0;
      const isPermExpanded = expandedPermDropdownKeys.has(item.key);
      const avgDoorVal = hasPermDoors ? +(item.threePermRawAmt / item.permBreakdown.length).toFixed(2) : 0;

      const permDropdownBtnHtml = hasPermDoors
        ? `<button type="button" class="perm-dropdown-btn"
            onclick="event.stopPropagation(); togglePermDropdown('${escapeJsArg(item.key)}')"
            title="คลิกเพื่อกางดูเลขกลับทั้ง ${item.permBreakdown.length} ประตู พร้อมราคาเฉลี่ยประตูละ ${avgDoorVal} บาท">
            🔀 ×${item.permBreakdown.length} (${avgDoorVal}฿) ${isPermExpanded ? '▲' : '▼'}
          </button>`
        : '';

      const permSubRowHtml =
        hasPermDoors && isPermExpanded
          ? `
          <tr class="perm-dropdown-row">
            <td colspan="11">
              <div style="font-size:12px;color:var(--text-main);margin-bottom:6px;font-weight:600;">
                ↳ รายการแยกประตูของเลข <strong>${escapeHtml(item.number)}×${item.permBreakdown.length}</strong> (ยอดชุดกลับ ${item.threePermRawAmt.toLocaleString()}฿ ÷ ${item.permBreakdown.length} ประตู = เฉลี่ยประตูละ <strong>${avgDoorVal} บาท</strong>):
              </div>
              <div class="perm-doors-grid">
                ${item.permBreakdown
                  .map(
                    d => `
                  <div class="perm-door-chip">
                    <strong style="color:var(--primary);font-size:14px;">${escapeHtml(d.doorNumber)}</strong>
                    <span style="color:var(--success);font-weight:600;">เฉลี่ย ${d.avgPermAmt} ฿</span>
                    ${
                      d.directStraightAmt > 0
                        ? `<span style="font-size:11px;color:var(--text-muted);">(+เต็ง ${d.directStraightAmt}฿ = รวม ${d.combinedRiskAmt}฿)</span>`
                        : ''
                    }
                  </div>
                `
                  )
                  .join('')}
              </div>
            </td>
          </tr>
        `
          : '';

      const sentAmt = item.alreadySentAmt || 0;
      const netKeptAmt = item.netKeptAmt ?? Math.max(0, (item.totalAmt || 0) - sentAmt);

      const keptCellHtml =
        netKeptAmt > 0
          ? `<strong style="color:var(--success);">🏠 ${netKeptAmt.toLocaleString()} ฿</strong>`
          : '-';

      const sentCellHtml =
        sentAmt > 0
          ? `<strong style="color:var(--info);">📤 ${sentAmt.toLocaleString()} ฿</strong>`
          : '-';

      return `
        <tr class="${isSelected ? 'selected-row' : ''}" onclick="inspectAggNumber('${escapeJsArg(item.key)}')">
          <td>
            <div class="num-cell-wrap">
              <span class="number-pill">${escapeHtml(item.number)}</span>
              ${permDropdownBtnHtml}
            </div>
          </td>
          <td>
            ${
              item.isRestricted
                ? `<span class="badge-50">🔒 เลขอั้น ${item.restrictedRule?.payoutPercent || 50}%</span>`
                : item.isRestrictionExpired
                  ? `<span class="badge-100">🟢 หมดอั้นแล้ว</span>`
                  : `<span class="badge-100">🟢 ปกติ 100%</span>`
            }
          </td>
          <td class="num-col">${topAmt > 0 ? `${topAmt.toLocaleString()} ฿` : '-'}</td>
          <td class="num-col">${secondAmt > 0 ? `${secondAmt.toLocaleString()} ฿` : '-'}</td>
          <td class="num-col">${
            permAmt > 0
              ? `<span style="color:var(--info);font-weight:600;">${permAmt.toLocaleString()} ฿</span> <span class="text-muted" style="font-size:10.5px;">(×${doorCount})</span>`
              : '-'
          }</td>
          <td class="num-col" style="color:var(--text-main);font-weight:700;font-size:13.5px;">
            ${item.totalAmt.toLocaleString()} ฿
          </td>
          <td class="num-col">
            ${
              item.fullPayout100Amt > 0
                ? `<strong style="color:var(--success);">${item.fullPayout100Amt.toLocaleString()} ฿</strong>`
                : '-'
            }
          </td>
          <td class="num-col">
            ${
              item.halfPayout50Amt > 0
                ? `<strong style="color:var(--primary);">${item.halfPayout50Amt.toLocaleString()} ฿</strong>`
                : '-'
            }
          </td>
          <td class="num-col">${keptCellHtml}</td>
          <td class="num-col">${sentCellHtml}</td>
          <td style="font-size:11.5px;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="รวม ${item.hitCount} รายการ (${escapeHtml(customerNames)})">
            <strong>${item.hitCount} ใบ</strong>
            <span class="text-muted">(${escapeHtml(customerNames)})</span>
          </td>
        </tr>
        ${permSubRowHtml}
      `;
    })
    .join('');

  renderSelectedNumberDetail();
}

function inspectAggNumber(key) {
  selectedAggNumberKey = key;
  renderAggregatedTable();
}

function renderSelectedNumberDetail() {
  const container = document.getElementById('selectedNumberBreakdownBox');
  if (!container) return;
  const aggList = appState.aggregated || [];
  const item = aggList.find(a => a.key === selectedAggNumberKey);
  if (!item) {
    container.innerHTML = aggList.length === 0
      ? `<div class="text-muted">ยังไม่มีรายการตัวเลขในงวดนี้</div>`
      : `<div class="text-muted">คลิกที่แถวตัวเลขในตารางด้านบน เพื่อดูว่าใครส่งเลขนั้นมาบ้าง ส่งเวลาไหน ได้เรท 100% หรือ 50%</div>`;
    return;
  }

  const contribHtml = item.contributors
    .map(c => {
      const is100 = c.payoutPercent === 100;
      return `
        <div class="contributor-item" style="margin-top:8px;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="color:var(--text-main);font-size:14px;">👤 ${escapeHtml(c.customerName)}</strong>
              ${
                is100
                  ? `<span class="badge-100">🟢 แทงก่อนเวลาอั้น ➔ ได้เต็ม 100%</span>`
                  : `<span class="badge-50">🔒 แทงหลังเวลาอั้น ➔ ได้ ${c.payoutPercent}%</span>`
              }
            </div>
            <div class="text-muted" style="margin-top:2px;">
              จาก: <strong>${escapeHtml(c.slipTitle)}</strong> • เวลาที่ส่ง: ${formatThaiDateTime(c.createdAt)}
            </div>
            <div style="font-size:12px;margin-top:2px;">
              ที่เขียนในโพย: <code style="color:var(--primary);font-weight:600;">${escapeHtml(c.originalWrite)}</code> (${escapeHtml(c.typeLabel)})
            </div>
          </div>
          <div style="text-align:right;">
            <div style="font-family:var(--font-mono);font-size:16px;font-weight:700;color:${is100 ? 'var(--success)' : 'var(--primary)'};">
              +${c.amount.toLocaleString()} บาท
            </div>
            <button class="btn btn-outline btn-sm" style="margin-top:4px;" onclick="jumpToSlipInspector('${escapeJsArg(c.slipId)}', ${Number(c.col) || 1}, ${Number(c.row) || 1})">
              🔍 ดูในใบโพย
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
      <div>
        <span style="font-size:13px;font-weight:700;">📌 รายละเอียดผู้ส่งเลข:</span>
        <span class="number-pill" style="font-size:18px;margin-left:8px;">${escapeHtml(item.number)}</span>
        ${
          item.isRestricted
            ? `<span class="badge-50" style="margin-left:8px;">🔒 เลขอั้นเจ้ามือ (เริ่ม ${formatThaiDateTime(item.restrictedRule?.announcedAt)}${item.restrictedRule?.expiresAt ? ` • หมดอั้น ${formatThaiDateTime(item.restrictedRule.expiresAt)}` : ''})</span>`
            : item.isRestrictionExpired && item.restrictedRule
              ? `<span class="badge-100" style="margin-left:8px;">🟢 หมดอั้นแล้ว (หมดเมื่อ ${formatThaiDateTime(item.restrictedRule.expiresAt)})</span>`
              : ''
        }
      </div>
      <div style="display:flex;gap:16px;font-family:var(--font-mono);font-size:14px;">
        <span>🟢 ยอดที่ได้ 100%: <strong class="text-success">${item.fullPayout100Amt.toLocaleString()} ฿</strong></span>
        <span>🔒 ยอดที่ได้ 50%: <strong class="text-warn">${item.halfPayout50Amt.toLocaleString()} ฿</strong></span>
        <span>💰 ยอดรวมทั้งหมด: <strong class="text-gold">${item.totalAmt.toLocaleString()} ฿</strong></span>
      </div>
    </div>
    ${contribHtml}
  `;
}

// ============================================================================
// แท็บที่ 2: จัดการเลขอั้นเจ้ามือ 50% ตามเวลาที่ประกาศ
// ============================================================================
let lastRestrictedFormDrawId = '';
let pendingRestrictImageDataUrl = '';
let pendingRestrictUploadedUrl = '';
let lastRestrictOcrData = null;

function getCurrentLocalDateTimeInputValue() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function toLocalDateTimeInputValue(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isRestrictionRuleExpired(rule) {
  if (!rule || !rule.expiresAt) return false;
  const expMs = new Date(rule.expiresAt).getTime();
  return Number.isFinite(expMs) && Date.now() >= expMs;
}

function clearRestrictedImageUpload() {
  pendingRestrictImageDataUrl = '';
  pendingRestrictUploadedUrl = '';
  lastRestrictOcrData = null;
  const fileEl = document.getElementById('restrictImageFileInput');
  const boxEl = document.getElementById('restrictImagePreviewBox');
  const imgEl = document.getElementById('restrictImagePreviewImg');
  const ocrEl = document.getElementById('restrictOcrResultBox');
  const statusEl = document.getElementById('restrictImageStatusText');
  if (fileEl) fileEl.value = '';
  if (imgEl) imgEl.removeAttribute('src');
  if (boxEl) boxEl.classList.add('hidden');
  if (ocrEl) {
    ocrEl.innerHTML = '';
    ocrEl.classList.add('hidden');
  }
  if (statusEl) statusEl.textContent = 'พร้อมให้ AI อ่านตัวเลข';
}

function handleRestrictedImageFile(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    showToast('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP หรือ GIF)');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showToast('❌ รูปภาพมีขนาดใหญ่เกิน 10 MB');
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    pendingRestrictImageDataUrl = await compressImageDataUrl(String(reader.result || ''), 1800, 0.84);
    pendingRestrictUploadedUrl = '';
    lastRestrictOcrData = null;
    const boxEl = document.getElementById('restrictImagePreviewBox');
    const imgEl = document.getElementById('restrictImagePreviewImg');
    const ocrEl = document.getElementById('restrictOcrResultBox');
    const statusEl = document.getElementById('restrictImageStatusText');
    if (imgEl) {
      imgEl.src = pendingRestrictImageDataUrl;
      imgEl.onclick = () => window.open(pendingRestrictUploadedUrl || pendingRestrictImageDataUrl, '_blank', 'noopener');
    }
    if (boxEl) boxEl.classList.remove('hidden');
    if (ocrEl) {
      ocrEl.innerHTML = '';
      ocrEl.classList.add('hidden');
    }
    if (statusEl) statusEl.textContent = `แนบรูป "${file.name || 'ภาพจากคลิปบอร์ด'}" แล้ว — กำลังให้ AI อ่าน...`;
    runRestrictedImageOcr();
  };
  reader.readAsDataURL(file);
}

function onSelectRestrictedImage(e) {
  const file = e?.target?.files?.[0];
  if (file) handleRestrictedImageFile(file);
}

function onRestrictDragOver(e) {
  e.preventDefault();
  document.getElementById('restrictImageDropzone')?.classList.add('drag-over');
}

function onRestrictDragLeave(e) {
  e.preventDefault();
  document.getElementById('restrictImageDropzone')?.classList.remove('drag-over');
}

function onRestrictDrop(e) {
  e.preventDefault();
  document.getElementById('restrictImageDropzone')?.classList.remove('drag-over');
  const file = e?.dataTransfer?.files?.[0];
  if (file) handleRestrictedImageFile(file);
}

document.addEventListener('paste', e => {
  const tab = document.getElementById('tab-restricted');
  if (!tab || !tab.classList.contains('active')) return;
  const items = e.clipboardData?.items || [];
  for (const it of items) {
    if (it.type && it.type.startsWith('image/')) {
      const file = it.getAsFile();
      if (file) {
        e.preventDefault();
        handleRestrictedImageFile(file);
        break;
      }
    }
  }
});

function applyRestrictedOcrToForm() {
  if (!lastRestrictOcrData) return;
  const expandChecked = Boolean(document.getElementById('chkRestrictExpandPerms')?.checked);
  const groups = Array.isArray(lastRestrictOcrData.groups) ? lastRestrictOcrData.groups : [];
  const merged = [];
  const seen = new Set();
  for (const g of groups) {
    const src = expandChecked ? (g.expandedNumbers || g.numbers || []) : (g.numbers || []);
    for (const n of src) {
      if (!seen.has(n)) {
        seen.add(n);
        merged.push(n);
      }
    }
  }
  const numsInput = document.getElementById('restrictNumbersInput');
  if (numsInput) numsInput.value = merged.join(', ');

  if (groups.length === 1) {
    const pctEl = document.getElementById('restrictPayoutPercentInput');
    if (pctEl) pctEl.value = String(groups[0].payoutPercent ?? 50);
  }
}

function renderRestrictedOcrResultBox(data) {
  const box = document.getElementById('restrictOcrResultBox');
  if (!box) return;
  if (!data || !Array.isArray(data.groups) || data.groups.length === 0) {
    box.classList.remove('hidden');
    box.innerHTML = `<div style="color:var(--warning, #d97706);font-weight:600;">⚠️ AI ไม่พบตัวเลขเลขอั้น 2 หรือ 3 หลักในรูปนี้ กรุณาลองรูปที่ชัดขึ้นหรือพิมพ์เลขเองด้านล่างครับ</div>`;
    return;
  }

  const expandChecked = Boolean(data.hasAnyExpandFlag);
  const multiRates = data.groups.length > 1;
  const groupsHtml = data.groups
    .map(g => {
      const pct = Number(g.payoutPercent ?? 50);
      const pctBadge = pct === 0 ? 'ปิดรับ 0%' : `จ่าย ${pct}%`;
      return `
        <div class="restrict-ocr-group-row">
          <span class="badge-50">${escapeHtml(pctBadge)}</span>
          <span style="font-weight:600;">${escapeHtml(g.label || '')}:</span>
          <code style="font-family:var(--font-mono);color:var(--text-main);">${escapeHtml((g.numbers || []).join(', '))}</code>
          ${g.expandPermutations ? `<span class="text-muted">(กลับชุด = ${(g.expandedNumbers || []).length} ตัว)</span>` : ''}
        </div>
      `;
    })
    .join('');

  box.classList.remove('hidden');
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <strong style="color:var(--success);">🤖 AI อ่านได้ทั้งหมด ${(data.allNumbers || []).length} ชุด${data.summary ? ` — ${escapeHtml(data.summary)}` : ''}</strong>
      <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;font-size:12px;">
        <input type="checkbox" id="chkRestrictExpandPerms" ${expandChecked ? 'checked' : ''} onchange="applyRestrictedOcrToForm()" />
        <span>🔀 รวมเลขกลับอัตโนมัติ (${(data.allNumbersExpanded || []).length} ตัว)</span>
      </label>
    </div>
    <div class="restrict-ocr-groups">${groupsHtml}</div>
    ${
      multiRates
        ? `<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" onclick="saveRestrictedOcrGroupedBatch(false)">✨ บันทึกครบทุกเรทที่ AI แยกไว้ตามเวลา</button>
            <button type="button" class="btn btn-outline btn-sm" onclick="saveRestrictedOcrGroupedBatch(true)">⚡ บันทึกครบทุกเรทตั้งแต่เวลานี้</button>
          </div>`
        : ''
    }
  `;
}

async function runRestrictedImageOcr() {
  if (!pendingRestrictImageDataUrl) {
    showToast('กรุณาแนบรูปใบประกาศเลขอั้นก่อนครับ');
    return;
  }
  const btn = document.getElementById('btnRunRestrictOcr');
  const statusEl = document.getElementById('restrictImageStatusText');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ AI กำลังอ่านตัวเลข...';
  }
  if (statusEl) statusEl.textContent = '⏳ กำลังส่งให้ AI OCR อ่านเลขอั้น...';

  try {
    const res = await fetch('/api/draws/restrictions/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drawId: appState.currentDrawId,
        base64Image: pendingRestrictImageDataUrl
      })
    });
    if (!res.ok) {
      const msg = await readApiError(res, 'AI อ่านรูปไม่สำเร็จ');
      if (statusEl) statusEl.textContent = `❌ ${msg}`;
      showToast(`❌ ${msg}`);
      return;
    }
    const data = await res.json();
    pendingRestrictUploadedUrl = data.imageUrl || '';
    lastRestrictOcrData = data;
    if (statusEl) {
      statusEl.textContent = `✅ อ่านสำเร็จ (${(data.allNumbers || []).length} ชุด) — กรอกเข้าช่องด้านล่างแล้ว ตรวจสอบก่อนกดบันทึก`;
    }
    renderRestrictedOcrResultBox(data);
    applyRestrictedOcrToForm();
    if ((data.allNumbers || []).length > 0) {
      showToast(`🤖 AI อ่านเลขอั้นได้ ${data.allNumbers.length} ชุด กรอกให้แล้ว!`);
    } else {
      showToast('⚠️ AI ไม่พบตัวเลขในรูปนี้ กรุณาตรวจสอบรูปภาพ');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🤖 อ่านรูปซ้ำอีกครั้ง';
    }
  }
}

async function saveRestrictedOcrGroupedBatch(useNow = false) {
  if (!lastRestrictOcrData || !Array.isArray(lastRestrictOcrData.groups) || lastRestrictOcrData.groups.length === 0) {
    return;
  }
  const expandChecked = Boolean(document.getElementById('chkRestrictExpandPerms')?.checked);
  const items = [];
  for (const g of lastRestrictOcrData.groups) {
    const pct = Number(g.payoutPercent ?? 50);
    const nums = expandChecked ? (g.expandedNumbers || g.numbers || []) : (g.numbers || []);
    for (const num of nums) {
      items.push({
        number: num,
        payoutPercent: pct,
        note: g.label || `เจ้ามือแจ้งอั้นจ่าย ${pct}%`
      });
    }
  }
  if (items.length === 0) {
    showToast('ไม่พบตัวเลขสำหรับบันทึก');
    return;
  }
  let announcedAt = new Date().toISOString();
  if (!useNow) {
    const dtVal = document.getElementById('restrictAnnouncedAtInput')?.value;
    if (dtVal) announcedAt = new Date(dtVal).toISOString();
  }
  const expInputEl = document.getElementById('restrictExpiresAtInput');
  const expVal = expInputEl?.value?.trim() || '';
  const expiresAt = expVal ? new Date(expVal).toISOString() : null;

  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add_batch',
      drawId: appState.currentDrawId,
      items,
      announcedAt,
      expiresAt,
      attachment: pendingRestrictUploadedUrl
        ? { imageUrl: pendingRestrictUploadedUrl, summary: lastRestrictOcrData.summary || '' }
        : null
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกเลขอั้นได้')}`);
    return;
  }

  const numsInput = document.getElementById('restrictNumbersInput');
  if (numsInput) numsInput.value = '';
  if (expInputEl) expInputEl.value = '';
  clearRestrictedImageUpload();
  await fetchAppState();
  showToast(`🔒 บันทึกเลขอั้นครบ ${items.length} ชุดพร้อมรูปใบประกาศเรียบร้อยแล้ว!`);
}

async function removeRestrictedAttachment(attachmentId) {
  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'remove_attachment',
      drawId: appState.currentDrawId,
      attachmentId
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถลบรูปแนบได้')}`);
    return;
  }
  await fetchAppState();
  showToast('ลบรูปใบประกาศเลขอั้นเรียบร้อยแล้ว');
}

function renderRestrictedNumbersTab() {
  if (appState.currentDrawId && appState.currentDrawId !== lastRestrictedFormDrawId) {
    lastRestrictedFormDrawId = appState.currentDrawId;
    const numsInput = document.getElementById('restrictNumbersInput');
    const dtInput = document.getElementById('restrictAnnouncedAtInput');
    const expInput = document.getElementById('restrictExpiresAtInput');
    const pctInput = document.getElementById('restrictPayoutPercentInput');
    if (numsInput) numsInput.value = '';
    if (dtInput) dtInput.value = getCurrentLocalDateTimeInputValue();
    if (expInput) expInput.value = '';
    if (pctInput) pctInput.value = '50';
    clearRestrictedImageUpload();
  }

  const attachWrap = document.getElementById('restrictedAttachmentsWrap');
  if (attachWrap) {
    const attachments = appState.currentDraw?.restrictedAttachments || [];
    if (attachments.length === 0) {
      attachWrap.innerHTML = '';
    } else {
      attachWrap.innerHTML = `
        <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">🖼️ รูปใบประกาศเลขอั้นที่แนบไว้ในงวดนี้ (${attachments.length} รูป)</div>
        <div class="restrict-attach-strip">
          ${attachments
            .map(
              att => `
            <div class="restrict-attach-card">
              <img src="${escapeHtml(att.imageUrl)}" alt="ใบประกาศเลขอั้น" onclick="window.open('${escapeJsArg(att.imageUrl)}', '_blank', 'noopener')" title="คลิกเพื่อดูรูปขนาดเต็ม" />
              <div class="restrict-attach-info">
                <div class="restrict-attach-summary" title="${escapeHtml(att.summary || '')}">${escapeHtml(att.summary || 'ใบประกาศเลขอั้น')}</div>
                <div class="text-muted" style="font-size:11px;">${formatThaiDateTime(att.uploadedAt)}</div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 6px;" onclick="removeRestrictedAttachment('${escapeJsArg(att.id)}')" title="ลบรูปแนบนี้">✕</button>
            </div>
          `
            )
            .join('')}
        </div>
      `;
    }
  }

  const wrap = document.getElementById('restrictedNumbersTableWrap');
  if (!wrap) return;

  const list = appState.currentDraw?.restrictedNumbers || [];
  if (list.length === 0) {
    wrap.innerHTML = `<div class="text-muted" style="padding:24px;text-align:center;">ยังไม่มีเลขอั้นในงวดนี้ สามารถพิมพ์เลขหรือแนบรูปด้านซ้ายแล้วกดบันทึกได้เลยครับ</div>`;
    return;
  }

  const rowsHtml = list
    .map(r => {
      const agg = (appState.aggregated || []).find(a => a.number === r.number);
      const full100 = agg ? agg.fullPayout100Amt : 0;
      const half50 = agg ? agg.halfPayout50Amt : 0;
      const total = agg ? agg.totalAmt : 0;
      const pctVal = Number(r.payoutPercent ?? 50);
      const isExpired = isRestrictionRuleExpired(r);
      const expiryLocalVal = toLocalDateTimeInputValue(r.expiresAt);
      const statusHtml = isExpired
        ? `<span class="badge-100">🟢 หมดอั้นแล้ว</span>`
        : r.expiresAt
          ? `<span class="badge-50">${pctVal === 0 ? 'ปิดรับ 0%' : `จ่าย ${pctVal}%`}</span><div class="text-muted" style="font-size:10.5px;margin-top:2px;">⏳ อั้นถึง ${formatThaiDateTime(r.expiresAt)}</div>`
          : `<span class="badge-50">${pctVal === 0 ? 'ปิดรับ 0%' : `จ่าย ${pctVal}%`}</span><div class="text-muted" style="font-size:10.5px;margin-top:2px;">🔒 อั้นตลอดงวด</div>`;

      return `
        <tr class="${isExpired ? 'restrict-row-expired' : ''}">
          <td><span class="number-pill">${escapeHtml(r.number)}</span></td>
          <td>${statusHtml}</td>
          <td style="white-space:nowrap;">${formatThaiDateTime(r.announcedAt)}</td>
          <td>
            <div class="restrict-expiry-cell">
              <input type="datetime-local" class="input restrict-expiry-input" value="${escapeHtml(expiryLocalVal)}"
                title="ตั้งวัน-เวลาหมดอั้นเฉพาะเลข ${escapeHtml(r.number)} (เว้นว่าง = อั้นตลอดงวด)"
                onchange="updateRestrictedNumberExpiry('${escapeJsArg(r.number)}', this.value)" />
              <div class="restrict-expiry-actions">
                ${
                  !isExpired
                    ? `<button type="button" class="btn btn-outline btn-xs" onclick="expireRestrictedNumberNow('${escapeJsArg(r.number)}')" title="ปลดอั้นเลขนี้ทันที (บิลที่เข้ามาตั้งแต่ตอนนี้เป็นต้นไปจะได้เต็ม 100%)">⏱️ ปลดอั้นตอนนี้</button>`
                    : ''
                }
                ${
                  r.expiresAt
                    ? `<button type="button" class="btn btn-ghost btn-xs" onclick="updateRestrictedNumberExpiry('${escapeJsArg(r.number)}', '')" title="ล้างเวลาหมดอายุ (กลับไปอั้นตลอดงวด)">ล้างเวลา</button>`
                    : ''
                }
              </div>
            </div>
          </td>
          <td class="num-col" style="color:var(--success);font-weight:700;">${full100.toLocaleString()} ฿</td>
          <td class="num-col" style="color:var(--primary);font-weight:700;">${half50.toLocaleString()} ฿</td>
          <td class="num-col" style="color:var(--text-main);font-weight:700;">${total.toLocaleString()} ฿</td>
          <td style="text-align:right;">
            <button class="btn btn-ghost btn-sm" onclick="removeRestrictedNumber('${escapeJsArg(r.number)}')">ลบ</button>
          </td>
        </tr>
      `;
    })
    .join('');

  wrap.innerHTML = `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>เลขอั้น</th>
            <th>สถานะ / เรท</th>
            <th>เริ่มอั้น</th>
            <th>หมดอั้น (ตั้งรายเลข)</th>
            <th class="num-col">ได้เต็ม (100%)</th>
            <th class="num-col">ติดอั้น (50%)</th>
            <th class="num-col">ยอดรวม</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

async function addRestrictedNumbersBatch(useNow = false) {
  const numbersText = document.getElementById('restrictNumbersInput').value.trim();
  if (!numbersText) {
    showToast('กรุณากรอกตัวเลขที่เจ้ามือแจ้งอั้น (หรือแนบรูปให้ AI อ่าน) ก่อนครับ');
    return;
  }

  const rawPct = document.getElementById('restrictPayoutPercentInput').value;
  const payoutPercent = rawPct !== '' && Number.isFinite(Number(rawPct)) ? Number(rawPct) : 50;
  let announcedAt = new Date().toISOString();
  if (!useNow) {
    const dtVal = document.getElementById('restrictAnnouncedAtInput').value;
    if (dtVal) announcedAt = new Date(dtVal).toISOString();
  }
  const expInputEl = document.getElementById('restrictExpiresAtInput');
  const expVal = expInputEl?.value?.trim() || '';
  const expiresAt = expVal ? new Date(expVal).toISOString() : null;

  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add_batch',
      drawId: appState.currentDrawId,
      numbersText,
      payoutPercent,
      announcedAt,
      expiresAt,
      attachment: pendingRestrictUploadedUrl
        ? { imageUrl: pendingRestrictUploadedUrl, summary: lastRestrictOcrData?.summary || '' }
        : null
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกเลขอั้นได้')}`);
    return;
  }

  const numsInput = document.getElementById('restrictNumbersInput');
  if (numsInput) numsInput.value = '';
  if (expInputEl) expInputEl.value = '';
  clearRestrictedImageUpload();
  await fetchAppState();
  showToast('🔒 บันทึกชุดเลขอั้นและคำนวณแยกบิล 100% / 50% ตามเวลาที่ส่งเรียบร้อยแล้ว!');
}

async function updateRestrictedNumberExpiry(number, localDateTimeVal) {
  const cleanVal = String(localDateTimeVal || '').trim();
  const expiresAt = cleanVal ? new Date(cleanVal).toISOString() : null;
  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_expiry',
      drawId: appState.currentDrawId,
      number,
      expiresAt
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถปรับเวลาหมดอั้นได้')}`);
    renderRestrictedNumbersTab();
    return;
  }
  await fetchAppState();
  showToast(
    expiresAt
      ? `⏳ ตั้งเวลาหมดอั้นเลข ${number} (${formatThaiDateTime(expiresAt)}) แล้ว`
      : `🔒 ล้างเวลาหมดอั้นเลข ${number} (อั้นตลอดงวด) แล้ว`
  );
}

async function expireRestrictedNumberNow(number) {
  const nowIso = new Date().toISOString();
  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'update_expiry',
      drawId: appState.currentDrawId,
      number,
      expiresAt: nowIso
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถปลดอั้นได้')}`);
    return;
  }
  await fetchAppState();
  showToast(`🟢 ปลดอั้นเลข ${number} แล้ว (บิลที่ส่งตั้งแต่ตอนนี้เป็นต้นไปจะได้เต็ม 100%)`);
}

async function removeRestrictedNumber(number) {
  await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'remove',
      drawId: appState.currentDrawId,
      number
    })
  });
  await fetchAppState();
  showToast(`ลบเลข ${number} ออกจากรายการอั้นแล้ว`);
}

async function clearAllRestrictions() {
  const res = await fetch('/api/draws/restrictions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'clear_all',
      drawId: appState.currentDrawId
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถล้างเลขอั้นได้')}`);
    return;
  }
  await fetchAppState();
  showToast('ล้างรายการเลขอั้นทั้งหมดในงวดนี้แล้ว');
}

// ============================================================================
// แท็บที่ 3: ตัดยอดส่งเจ้ามือเป็นรอบๆ (หักลบยอดที่ส่งแล้ว/เก็บแล้วอัตโนมัติ ไม่ส่งซ้ำ)
// ============================================================================
function buildLayoffTypeSummary(item) {
  const doorCount =
    Array.isArray(item.permBreakdown) && item.permBreakdown.length > 0
      ? item.permBreakdown.length
      : item.permMult || (item.digitCount === 2 ? 2 : 6);

  const parts = [];
  const badges = [];

  if (item.digitCount === 2) {
    if ((item.twoTopAmt || 0) > 0) {
      parts.push(`บน ${item.twoTopAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-ai" style="font-size:11px;padding:2px 6px;">บน ${item.twoTopAmt.toLocaleString()}฿</span>`);
    }
    if ((item.twoBottomAmt || 0) > 0) {
      parts.push(`ล่าง ${item.twoBottomAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-50" style="font-size:11px;padding:2px 6px;">ล่าง ${item.twoBottomAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threePermRawAmt || 0) > 0) {
      parts.push(`ชุดกลับ(×${doorCount}) ${item.threePermRawAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-100" style="font-size:11px;padding:2px 6px;">กลับ×${doorCount} ${item.threePermRawAmt.toLocaleString()}฿</span>`);
    }
    if (parts.length === 0) {
      parts.push('2 ตัวบน');
      badges.push(`<span class="badge-ai" style="font-size:11px;padding:2px 6px;">2 ตัวบน</span>`);
    }
  } else {
    if ((item.threeStraightAmt || 0) > 0) {
      parts.push(`เต็ง(หท) ${item.threeStraightAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-100" style="font-size:11px;padding:2px 6px;">เต็ง ${item.threeStraightAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeToadAmt || 0) > 0) {
      parts.push(`โต๊ด(หท) ${item.threeToadAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-ai" style="font-size:11px;padding:2px 6px;">โต๊ด ${item.threeToadAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threePermRawAmt || 0) > 0) {
      parts.push(`ชุดกลับ(×${doorCount}) ${item.threePermRawAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-50" style="font-size:11px;padding:2px 6px;">ชุดกลับ×${doorCount} ${item.threePermRawAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeHeadAmt || 0) > 0) {
      parts.push(`หัวที่1 ${item.threeHeadAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-ai" style="font-size:11px;padding:2px 6px;">หัวที่1 ${item.threeHeadAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeToadHeadAmt || 0) > 0) {
      parts.push(`โต๊ดหัว ${item.threeToadHeadAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-ai" style="font-size:11px;padding:2px 6px;">โต๊ดหัว ${item.threeToadHeadAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeHeadPermAmt || 0) > 0) {
      parts.push(`หัวกลับ ${item.threeHeadPermAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-50" style="font-size:11px;padding:2px 6px;">หัวกลับ ${item.threeHeadPermAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeTailAmt || 0) > 0) {
      parts.push(`ท้ายที่1 ${item.threeTailAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-100" style="font-size:11px;padding:2px 6px;">ท้ายที่1 ${item.threeTailAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeToadTailAmt || 0) > 0) {
      parts.push(`โต๊ดท้าย ${item.threeToadTailAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-100" style="font-size:11px;padding:2px 6px;">โต๊ดท้าย ${item.threeToadTailAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeTailPermAmt || 0) > 0) {
      parts.push(`ท้ายกลับ ${item.threeTailPermAmt.toLocaleString()}฿`);
      badges.push(`<span class="badge-50" style="font-size:11px;padding:2px 6px;">ท้ายกลับ ${item.threeTailPermAmt.toLocaleString()}฿</span>`);
    }
    if ((item.threeFourTimesAmt || 0) > 0) {
      parts.push(`4 ครั้ง ${item.threeFourTimesAmt.toLocaleString()}฿`);
      badges.push(`<span class="layoff-ch-badge ch-three-four-times" style="font-size:11px;padding:2px 6px;">4 ครั้ง ${item.threeFourTimesAmt.toLocaleString()}฿</span>`);
    }
    if (parts.length === 0) {
      parts.push('3 ตัวเต็ง');
      badges.push(`<span class="badge-100" style="font-size:11px;padding:2px 6px;">3 ตัวเต็ง</span>`);
    }
  }

  return {
    typeDesc: parts.join(' + '),
    badgesHtml: `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">${badges.join('')}</div>`
  };
}

const LAYOFF_CHANNEL_ORDER = {
  three_straight: 1,
  three_toad: 2,
  three_perm: 3,
  three_head: 4,
  three_toad_head: 5,
  three_head_perm: 6,
  three_tail: 7,
  three_toad_tail: 8,
  three_tail_perm: 9,
  three_four_times: 10,
  two_top: 11,
  two_bottom: 12,
  two_perm: 13
};

function getLayoffChannelBadgeClass(betChannel) {
  if (betChannel === 'two_top') return 'ch-two-top';
  if (betChannel === 'two_bottom') return 'ch-two-bottom';
  if (betChannel === 'three_straight') return 'ch-three-straight';
  if (betChannel === 'three_toad') return 'ch-three-toad';
  if (betChannel === 'three_head' || betChannel === 'three_toad_head') return 'ch-three-head';
  if (betChannel === 'three_tail' || betChannel === 'three_toad_tail') return 'ch-three-tail';
  if (betChannel === 'three_four_times') return 'ch-three-four-times';
  return 'ch-perm';
}

function getAllLayoffChannelRows() {
  const rows = [];
  for (const item of appState.aggregated || []) {
    if (Array.isArray(item.channels) && item.channels.length > 0) {
      for (const ch of item.channels) {
        rows.push(ch);
      }
    } else {
      const fbChannel = item.digitCount === 2 ? 'two_top' : 'three_straight';
      const fbLabel = item.digitCount === 2 ? 'บน' : 'เต็ง';
      const fbFull = item.digitCount === 2 ? '2 ตัวบน' : '3 ตัวเต็ง';
      rows.push({
        key: `${item.key}_${fbChannel}`,
        parentKey: item.key,
        number: item.number,
        digitCount: item.digitCount,
        betChannel: fbChannel,
        channelLabel: fbLabel,
        channelFullLabel: fbFull,
        receivedAmt: item.totalAmt || 0,
        alreadySentAmt: item.alreadySentAmt || 0,
        remainingAmt: item.newPendingAmt || 0,
        hasNewPending: Boolean(item.hasNewPending),
        isRestricted: Boolean(item.isRestricted),
        restrictedRule: item.restrictedRule || null,
        fullPayout100Amt: item.fullPayout100Amt || 0,
        halfPayout50Amt: item.halfPayout50Amt || 0,
        roundsSent: item.roundsSent || []
      });
    }
  }
  rows.sort((a, b) => {
    const aPend = a.remainingAmt > 0 ? 1 : 0;
    const bPend = b.remainingAmt > 0 ? 1 : 0;
    if (aPend !== bPend) return bPend - aPend;
    if (b.remainingAmt !== a.remainingAmt) return b.remainingAmt - a.remainingAmt;
    if (b.receivedAmt !== a.receivedAmt) return b.receivedAmt - a.receivedAmt;
    const numCmp = String(a.number).localeCompare(String(b.number));
    if (numCmp !== 0) return numCmp;
    return (LAYOFF_CHANNEL_ORDER[a.betChannel] || 99) - (LAYOFF_CHANNEL_ORDER[b.betChannel] || 99);
  });
  return rows;
}

function getFilteredLayoffList() {
  let list = getAllLayoffChannelRows();
  if (layoffTableFilter === 'full_100') {
    list = list.filter(row => row.hasNewPending && !row.isRestricted);
  } else if (layoffTableFilter === 'restricted_50') {
    list = list.filter(row => row.hasNewPending && row.isRestricted);
  } else if (layoffTableFilter !== 'all') {
    list = list.filter(row => row.hasNewPending);
  }

  if (layoffChannelFilter === 'perm') {
    list = list.filter(
      row =>
        row.betChannel === 'three_perm' ||
        row.betChannel === 'two_perm' ||
        row.betChannel === 'three_head_perm' ||
        row.betChannel === 'three_tail_perm'
    );
  } else if (layoffChannelFilter === 'three_head') {
    list = list.filter(
      row =>
        row.betChannel === 'three_head' ||
        row.betChannel === 'three_toad_head' ||
        row.betChannel === 'three_head_perm'
    );
  } else if (layoffChannelFilter === 'three_tail') {
    list = list.filter(
      row =>
        row.betChannel === 'three_tail' ||
        row.betChannel === 'three_toad_tail' ||
        row.betChannel === 'three_tail_perm'
    );
  } else if (layoffChannelFilter === 'three_toad') {
    list = list.filter(
      row =>
        row.betChannel === 'three_toad' ||
        row.betChannel === 'three_toad_head' ||
        row.betChannel === 'three_toad_tail'
    );
  } else if (layoffChannelFilter !== 'all') {
    list = list.filter(row => row.betChannel === layoffChannelFilter);
  }

  const q = String(layoffSearchQuery || '').trim();
  if (q) {
    list = list.filter(row => String(row.number || '').includes(q));
  }
  return list;
}

function setLayoffTableFilter(filterMode) {
  layoffTableFilter = filterMode;
  document.getElementById('btnFilterLayoffPending')?.classList.toggle('active', filterMode === 'pending_only');
  document.getElementById('btnFilterLayoffFull100')?.classList.toggle('active', filterMode === 'full_100');
  document.getElementById('btnFilterLayoffRestricted50')?.classList.toggle('active', filterMode === 'restricted_50');
  document.getElementById('btnFilterLayoffAll')?.classList.toggle('active', filterMode === 'all');
  renderLayoffBuilder();
}

function setLayoffChannelFilter(chMode) {
  layoffChannelFilter = chMode || 'all';
  document.getElementById('btnLayoffChAll')?.classList.toggle('active', layoffChannelFilter === 'all');
  document.getElementById('btnLayoffChTwoTop')?.classList.toggle('active', layoffChannelFilter === 'two_top');
  document.getElementById('btnLayoffChTwoBottom')?.classList.toggle('active', layoffChannelFilter === 'two_bottom');
  document.getElementById('btnLayoffChThreeStraight')?.classList.toggle('active', layoffChannelFilter === 'three_straight');
  document.getElementById('btnLayoffChThreeHead')?.classList.toggle('active', layoffChannelFilter === 'three_head');
  document.getElementById('btnLayoffChThreeTail')?.classList.toggle('active', layoffChannelFilter === 'three_tail');
  document.getElementById('btnLayoffChThreeFourTimes')?.classList.toggle('active', layoffChannelFilter === 'three_four_times');
  document.getElementById('btnLayoffChThreeToad')?.classList.toggle('active', layoffChannelFilter === 'three_toad');
  document.getElementById('btnLayoffChPerm')?.classList.toggle('active', layoffChannelFilter === 'perm');
  renderLayoffBuilder();
}

function onLayoffSearchInput(val) {
  layoffSearchQuery = String(val || '').trim();
  renderLayoffBuilder();
}

function toggleLayoffItem(key, checked) {
  const row = getAllLayoffChannelRows().find(r => r.key === key);
  if (checked && row && !row.hasNewPending) {
    showToast(`เลข ${row.number} [${row.channelLabel}] ส่งเจ้ามือครบ 100% แล้ว จึงไม่ดึงมาส่งซ้ำครับ`);
    renderLayoffBuilder();
    return;
  }
  if (checked && row) {
    selectedLayoffKeys.add(key);
    if (customLayoffAmounts[key] === undefined) {
      const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
      customLayoffAmounts[key] = computeDefaultSendForNewPending(row, mode);
    }
  } else {
    selectedLayoffKeys.delete(key);
    delete customLayoffAmounts[key];
  }
  renderLayoffBuilder();
}

function toggleSelectAllAgg(checked) {
  const filtered = getFilteredLayoffList();
  if (checked) {
    const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
    filtered.forEach(r => {
      if (r.hasNewPending) {
        selectedLayoffKeys.add(r.key);
        if (customLayoffAmounts[r.key] === undefined) {
          customLayoffAmounts[r.key] = computeDefaultSendForNewPending(r, mode);
        }
      }
    });
  } else {
    filtered.forEach(r => {
      selectedLayoffKeys.delete(r.key);
      delete customLayoffAmounts[r.key];
    });
  }
  renderLayoffBuilder();
}

function selectAllNewPendingForDealer() {
  const filtered = getFilteredLayoffList();
  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  let added = 0;
  filtered.forEach(r => {
    if (r.hasNewPending) {
      selectedLayoffKeys.add(r.key);
      customLayoffAmounts[r.key] = computeDefaultSendForNewPending(r, mode);
      added++;
    }
  });
  renderLayoffBuilder();
  showToast(`เลือกทุกรายการที่แสดงในตารางจำนวน ${added} รายการแล้ว`);
}

function clearLayoffSelection() {
  selectedLayoffKeys.clear();
  customLayoffAmounts = {};
  renderLayoffBuilder();
}

function onChangeLayoffPresetMode() {
  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  const rowMap = new Map(getAllLayoffChannelRows().map(r => [r.key, r]));
  selectedLayoffKeys.forEach(key => {
    const row = rowMap.get(key);
    if (row && row.hasNewPending) {
      customLayoffAmounts[key] = computeDefaultSendForNewPending(row, mode);
    }
  });
  renderLayoffBuilder();
}

function safeLayoffDomId(key) {
  return String(key || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function quickFillLayoffRow(key, maxRemaining) {
  const row = getAllLayoffChannelRows().find(r => r.key === key);
  if (!row || !row.hasNewPending) return;
  selectedLayoffKeys.add(key);
  customLayoffAmounts[key] = Math.max(0, Number(maxRemaining) || 0);
  renderLayoffBuilder();
}

function onInlineLayoffInput(key, rawVal, maxRemaining, inputEl) {
  const trimmed = String(rawVal ?? '').trim();
  const maxRem = Math.round(Math.max(0, Number(maxRemaining) || 0) * 100) / 100;
  if (trimmed === '' || Number(trimmed) <= 0 || Number.isNaN(Number(trimmed))) {
    selectedLayoffKeys.delete(key);
    delete customLayoffAmounts[key];
  } else {
    let numVal = Math.round(Number(trimmed) * 100) / 100;
    if (numVal > maxRem) {
      numVal = maxRem;
      if (inputEl) inputEl.value = String(numVal);
    }
    if (numVal <= 0) {
      selectedLayoffKeys.delete(key);
      delete customLayoffAmounts[key];
    } else {
      selectedLayoffKeys.add(key);
      customLayoffAmounts[key] = numVal;
    }
  }
  updateLayoffLiveSummaryOnly(key, maxRem, inputEl);
}

function computeDefaultSendForNewPending(row, mode) {
  const newAmt = Math.round((row.remainingAmt ?? row.newPendingAmt ?? 0) * 100) / 100;
  if (newAmt <= 0) return 0;

  if (mode === 'split_half') {
    return Math.round((newAmt / 2) * 2) / 2;
  }
  return newAmt;
}

function toggleLayoffSummaryPanel() {
  layoffSummaryExpanded = !layoffSummaryExpanded;
  try {
    localStorage.setItem('lotto_layoff_summary_open_v1', layoffSummaryExpanded ? '1' : '0');
  } catch {}
  syncLayoffSummaryVisibility();
}

function syncLayoffSummaryVisibility() {
  const body = document.getElementById('layoffSummaryCollapsible');
  const chev = document.getElementById('layoffSummaryChevron');
  const btn = document.getElementById('btnToggleLayoffSummary');
  if (body) body.classList.toggle('hidden', !layoffSummaryExpanded);
  if (chev) chev.textContent = layoffSummaryExpanded ? '▾' : '▸';
  if (btn) btn.setAttribute('aria-expanded', layoffSummaryExpanded ? 'true' : 'false');
}

function toggleLayoffRoundDetails(layoffId) {
  if (expandedLayoffRoundIds.has(layoffId)) {
    expandedLayoffRoundIds.delete(layoffId);
  } else {
    expandedLayoffRoundIds.add(layoffId);
  }
  renderLayoffHistoryOnly();
}

function getEffectiveSendForRow(row, mode) {
  const rem = row.remainingAmt || 0;
  if (!selectedLayoffKeys.has(row.key) || rem <= 0) return 0;
  if (customLayoffAmounts[row.key] !== undefined) {
    return Math.min(rem, Math.max(0, Number(customLayoffAmounts[row.key]) || 0));
  }
  return computeDefaultSendForNewPending(row, mode);
}

function updateLayoffLiveSummaryOnly(changedKey, maxRem, inputEl) {
  const s = appState.summary || {};
  const nextRound = s.nextLayoffRound || ((appState.layoffs || []).length + 1);
  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  const dealerName = document.getElementById('dealerNameInput')?.value || 'เจ้ามือสายใหญ่ #1';

  if (changedKey) {
    const safeId = safeLayoffDomId(changedKey);
    const tr = document.getElementById(`layoffRow_${safeId}`);
    const chk = document.getElementById(`layoffChk_${safeId}`);
    const keepCell = document.getElementById(`layoffKeepCell_${safeId}`);
    const isSel = selectedLayoffKeys.has(changedKey);
    const sendVal = isSel
      ? Math.round(Math.min(maxRem, Math.max(0, Number(customLayoffAmounts[changedKey]) || 0)) * 100) / 100
      : 0;
    const keepAfter = Math.round(Math.max(0, maxRem - sendVal) * 100) / 100;
    if (tr) tr.classList.toggle('selected-row', isSel && sendVal > 0);
    if (chk) chk.checked = isSel;
    if (inputEl) inputEl.classList.toggle('has-value', sendVal > 0);
    if (keepCell) {
      keepCell.textContent = `${keepAfter.toLocaleString()} ฿`;
      keepCell.style.color = keepAfter > 0 ? 'var(--success)' : 'var(--text-muted)';
    }
  }

  const allRows = getAllLayoffChannelRows();
  const activeRows = [];
  let totalSendThisRound = 0;
  let totalKeepSelected = 0;

  for (const row of allRows) {
    if (!selectedLayoffKeys.has(row.key) || !row.hasNewPending) continue;
    const sendAmt = getEffectiveSendForRow(row, mode);
    if (sendAmt <= 0) continue;
    const keepAmt = Math.round(Math.max(0, row.remainingAmt - sendAmt) * 100) / 100;
    totalSendThisRound = Math.round((totalSendThisRound + sendAmt) * 100) / 100;
    totalKeepSelected = Math.round((totalKeepSelected + keepAmt) * 100) / 100;
    activeRows.push({
      key: row.key,
      number: row.number,
      betChannel: row.betChannel,
      channelLabel: row.channelLabel,
      channelFullLabel: row.channelFullLabel,
      payoutPercent: row.isRestricted ? (row.restrictedRule?.payoutPercent || 50) : 100,
      sendTotal: sendAmt,
      keepTotal: keepAmt
    });
  }

  const elNewPending = document.getElementById('layoffKpiNewPending');
  const elNewPendingSub = document.getElementById('layoffKpiNewPendingSub');
  if (elNewPending && elNewPendingSub) {
    elNewPending.textContent = `${totalSendThisRound.toLocaleString()} ฿`;
    elNewPendingSub.textContent = `เลือก ${activeRows.length} รายการ (เหลือเก็บไว้ที่เรา: ${Math.max(0, (s.totalKeptByUsMoney || 0) - totalSendThisRound).toLocaleString()} ฿)`;
  }

  const elCompactCount = document.getElementById('layoffCompactCount');
  const elCompactSend = document.getElementById('layoffCompactSend');
  if (elCompactCount) elCompactCount.textContent = String(activeRows.length);
  if (elCompactSend) elCompactSend.textContent = `${totalSendThisRound.toLocaleString()} ฿`;

  const elCount = document.getElementById('layoffSelectedCount');
  const elKeep = document.getElementById('layoffKeepTotal');
  const elSend = document.getElementById('layoffSendTotal');
  if (elCount) elCount.textContent = `${activeRows.length} รายการ`;
  if (elKeep) elKeep.textContent = `${totalKeepSelected.toLocaleString()} บาท`;
  if (elSend) elSend.textContent = `${totalSendThisRound.toLocaleString()} บาท`;

  const lines = [
    `📋 ใบตัดยอดส่ง: ${dealerName} (รอบที่ ${nextRound})`,
    `📅 ${appState.currentDraw?.title || ''}`,
    `-------------------------`,
    ...(activeRows.length > 0
      ? activeRows.map(
          r => `${r.number} [${r.channelLabel}] = ${r.sendTotal} บ. (${r.payoutPercent < 100 ? `อั้น ${r.payoutPercent}%` : 'จ่ายเต็ม 100%'})`
        )
      : ['(ยังไม่ได้เลือกยอดส่งเจ้ามือในรอบนี้)']),
    `-------------------------`,
    `รวมส่งรอบที่ ${nextRound}: ${activeRows.length} รายการ | ${totalSendThisRound.toLocaleString()} บาท`
  ];
  const txtEl = document.getElementById('layoffFormattedText');
  if (txtEl) txtEl.value = lines.join('\n');
}

function renderLayoffHistoryOnly() {
  const layoffHistoryEl = document.getElementById('layoffHistoryList');
  if (!layoffHistoryEl) return;
  const layoffs = [...(appState.layoffs || [])].sort(
    (a, b) => (b.roundNumber || 0) - (a.roundNumber || 0)
  );
  if (layoffs.length === 0) {
    layoffHistoryEl.innerHTML = `<div class="text-muted" style="font-size:12px;">ยังไม่มีประวัติการส่งเจ้ามือในงวดนี้</div>`;
    return;
  }
  layoffHistoryEl.innerHTML = layoffs
    .map((l, idx) => {
      const roundNo = l.roundNumber || idx + 1;
      const isExpanded = expandedLayoffRoundIds.has(l.id);
      const itemCount = (l.items || []).length;
      const itemsText = (l.items || [])
        .map(it => {
          const chTag = it.channelLabel
            ? `[${it.channelLabel}]`
            : it.typeDesc
            ? `[${it.typeDesc}]`
            : '';
          return `${escapeHtml(it.number)}${chTag ? ` ${escapeHtml(chTag)}` : ''} ส่ง ${(Number(it.sendTotal) || 0).toLocaleString()}฿`;
        })
        .join(' • ');

      return `
        <div class="layoff-round-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="badge-100" style="font-size:11px;">รอบที่ ${roundNo}</span>
              <strong style="font-size:12.5px;">📤 ${escapeHtml(l.dealerName || 'เจ้ามือ')}</strong>
            </div>
            <strong style="color:var(--primary);font-family:var(--font-mono);font-size:13px;">${(l.totalLayoffMoney || 0).toLocaleString()} ฿</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap;">
            <span class="text-muted" style="font-size:11px;">${formatThaiDateTime(l.createdAt)} • ${itemCount} รายการ</span>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline btn-sm" style="padding:2px 8px;font-size:11px;" onclick="exportSavedLayoffRoundJpeg('${escapeJsArg(l.id)}')">🖼️ JPG</button>
              <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 6px;font-size:11px;" onclick="toggleLayoffRoundDetails('${escapeJsArg(l.id)}')">${isExpanded ? 'ซ่อน' : `ดู (${itemCount})`} ${isExpanded ? '▴' : '▾'}</button>
              <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 6px;font-size:11px;color:var(--danger);" onclick="undoLayoffRound('${escapeJsArg(l.id)}')">ยกเลิก</button>
            </div>
          </div>
          ${isExpanded ? `<div class="layoff-round-items-drawer">${itemsText}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

function renderLayoffBuilder() {
  const s = appState.summary || {};
  const nextRound = s.nextLayoffRound || ((appState.layoffs || []).length + 1);

  const elGrand = document.getElementById('layoffKpiGrandTotal');
  if (elGrand) {
    elGrand.textContent = `${(s.totalGrandMoney || 0).toLocaleString()} ฿`;
    document.getElementById('layoffKpiAlreadySent').textContent = `${(s.totalSentToDealerMoney || 0).toLocaleString()} ฿`;
    document.getElementById('layoffKpiAlreadyKept').textContent = `${(s.totalKeptByUsMoney || 0).toLocaleString()} ฿`;
    document.getElementById('currentLayoffRoundTitle').textContent = `รอบที่ ${nextRound}`;
    document.getElementById('rightLayoffRoundBadge').textContent = `รอบที่ ${nextRound}`;
  }

  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  const selectTbody = document.getElementById('layoffSelectTableBody');
  const tableList = getFilteredLayoffList();

  if (selectTbody) {
    const chkAllEl = document.getElementById('chkSelectAllAgg');
    if (chkAllEl) {
      const selectable = tableList.filter(r => r.hasNewPending);
      chkAllEl.checked =
        selectable.length > 0 && selectable.every(r => selectedLayoffKeys.has(r.key));
    }

    if (tableList.length === 0) {
      const hasUnapprovedWait = (appState.aggregated || []).length === 0 && (s.unapprovedSlipsCount || 0) > 0;
      selectTbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align:center;padding:28px;color:${hasUnapprovedWait ? 'var(--warning, #d97706)' : 'var(--success)'};font-weight:600;">
            ${
              hasUnapprovedWait
                ? `🔒 ยังไม่มีเลขใน Pool — มี ${s.unapprovedSlipsCount} บิล (${(s.unapprovedMoney || 0).toLocaleString()} ฿) รอยืนยันตรวจ OCR ก่อน <button type="button" class="btn btn-primary btn-sm" style="margin-left:8px;" onclick="switchTab('tab-inspector')">🔍 ไปตรวจ &amp; ยืนยันบิล</button>`
                : '✅ ไม่มีรายการคงเหลือในตัวกรองนี้ — สามารถสลับตัวกรองด้านบนเพื่อดูทั้งหมดได้ครับ'
            }
          </td>
        </tr>
      `;
    } else {
      selectTbody.innerHTML = tableList
        .map(row => {
          const isChecked = selectedLayoffKeys.has(row.key) && row.hasNewPending;
          const sendVal = isChecked ? getEffectiveSendForRow(row, mode) : 0;
          const keepAfter = Math.round(Math.max(0, (row.remainingAmt || 0) - sendVal) * 100) / 100;
          const safeId = safeLayoffDomId(row.key);
          const jsKey = escapeJsArg(row.key);
          const payoutPct = row.restrictedRule?.payoutPercent || 50;
          const chBadgeClass = getLayoffChannelBadgeClass(row.betChannel);

          let sideBadgeHtml = '';
          if (row.betChannel === 'three_head' || row.betChannel === 'three_toad_head' || row.betChannel === 'three_head_perm') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-three-head">หัว</span>`;
          } else if (row.betChannel === 'three_tail' || row.betChannel === 'three_toad_tail' || row.betChannel === 'three_tail_perm') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-three-tail">ท้าย</span>`;
          } else if (row.betChannel === 'three_four_times') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-three-four-times">4 ครั้ง</span>`;
          } else if (row.betChannel === 'two_top') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-two-top">บน</span>`;
          } else if (row.betChannel === 'two_bottom') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-two-bottom">ล่าง</span>`;
          } else if (row.betChannel === 'two_perm') {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-perm">ล่าง-บน</span>`;
          } else {
            sideBadgeHtml = `<span class="layoff-ch-badge ch-three-straight">หัว-ท้าย</span>`;
          }

          const rateCellHtml = row.isRestricted
            ? `<div style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;">${sideBadgeHtml}<span class="badge-50" style="font-size:10.5px;padding:1px 6px;">🔒 ${payoutPct}%</span></div>`
            : row.isRestrictionExpired
              ? `<div style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;">${sideBadgeHtml}<span class="badge-100" style="font-size:10.5px;padding:1px 6px;">🟢 หมดอั้น</span></div>`
              : sideBadgeHtml;

          const inputHtml = row.hasNewPending
            ? `
              <div class="layoff-inline-wrap" onclick="event.stopPropagation()">
                <input
                  type="number"
                  class="cell-input layoff-inline-input ${sendVal > 0 ? 'has-value' : ''}"
                  min="0"
                  max="${row.remainingAmt}"
                  step="0.5"
                  value="${isChecked ? sendVal : ''}"
                  placeholder="0"
                  oninput="onInlineLayoffInput('${jsKey}', this.value, ${row.remainingAmt}, this)"
                />
                <button
                  type="button"
                  class="layoff-quick-max-btn"
                  title="ใส่ยอดเต็ม ${row.remainingAmt.toLocaleString()} ฿"
                  onclick="quickFillLayoffRow('${jsKey}', ${row.remainingAmt})"
                >เต็ม</button>
              </div>
            `
            : `<span class="badge-ai" style="font-size:11px;">✅ ส่งครบแล้ว</span>`;

          return `
            <tr id="layoffRow_${safeId}" class="${isChecked && sendVal > 0 ? 'selected-row' : ''}" onclick="toggleLayoffItem('${jsKey}', ${!isChecked})" style="cursor:pointer;">
              <td style="text-align:center;" onclick="event.stopPropagation()">
                <input
                  type="checkbox"
                  id="layoffChk_${safeId}"
                  ${isChecked ? 'checked' : ''}
                  ${!row.hasNewPending ? 'disabled' : ''}
                  onchange="toggleLayoffItem('${jsKey}', this.checked)"
                />
              </td>
              <td>
                <div class="num-cell-wrap">
                  <span class="number-pill">${escapeHtml(row.number)}</span>
                </div>
              </td>
              <td>
                <span class="layoff-ch-badge ${chBadgeClass}">${escapeHtml(row.channelLabel)}</span>
              </td>
              <td>${rateCellHtml}</td>
              <td class="num-col">${(row.receivedAmt || 0).toLocaleString()} ฿</td>
              <td class="num-col" style="color:var(--info);">
                ${row.alreadySentAmt > 0 ? `${row.alreadySentAmt.toLocaleString()} ฿` : '-'}
              </td>
              <td class="num-col" style="color:var(--success);font-weight:700;font-size:13px;">
                ${row.remainingAmt > 0 ? `${row.remainingAmt.toLocaleString()} ฿` : '0 ฿'}
              </td>
              <td style="text-align:right;">${inputHtml}</td>
              <td id="layoffKeepCell_${safeId}" class="num-col" style="color:${keepAfter > 0 ? 'var(--success)' : 'var(--text-muted)'};font-weight:600;">
                ${keepAfter.toLocaleString()} ฿
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  syncLayoffSummaryVisibility();
  updateLayoffLiveSummaryOnly(null);
  renderLayoffHistoryOnly();
}

async function copyAndSaveLayoff(downloadFormat = 'jpeg') {
  const format =
    downloadFormat === 'text_only'
      ? 'text_only'
      : downloadFormat === 'jpeg'
        ? 'jpeg'
        : 'pdf';
  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  const dealerName = document.getElementById('dealerNameInput')?.value?.trim() || 'เจ้ามือสายใหญ่ #1';
  const s = appState.summary || {};
  const nextRound = s.nextLayoffRound || ((appState.layoffs || []).length + 1);
  const drawTitle = appState.currentDraw?.title || '';

  const rowsForExport = buildCurrentRoundLayoffRows().filter(r => r.sendTotal > 0);
  if (rowsForExport.length === 0) {
    showToast('กรุณาติ๊กเลือกหรือพิมพ์ยอดส่งเจ้ามือมากกว่า 0 บาทในตารางก่อนครับ');
    return;
  }

  const lines = [
    `📋 ใบตัดยอดส่ง: ${dealerName} (รอบที่ ${nextRound})`,
    `📅 ${drawTitle}`,
    `-------------------------`,
    ...rowsForExport.map(
      r => `${r.number} [${r.channelLabel || r.typeDesc}] = ${r.sendTotal} บ. (${r.payoutPercent < 100 ? `อั้น ${r.payoutPercent}%` : 'จ่ายเต็ม 100%'})`
    ),
    `-------------------------`,
    `รวมส่งรอบที่ ${nextRound}: ${rowsForExport.length} รายการ | ${rowsForExport.reduce((acc, r) => acc + r.sendTotal, 0).toLocaleString()} บาท`
  ];
  const text = lines.join('\n');

  try {
    await navigator.clipboard.writeText(text);
  } catch {}

  const itemsPayload = rowsForExport.map(r => ({
    number: r.number,
    betChannel: r.betChannel,
    channelLabel: r.channelLabel,
    sendTotal: r.sendTotal,
    keepTotal: r.keepTotal,
    isRestricted: Boolean(r.isRestricted),
    payoutPercent: r.payoutPercent,
    typeDesc: r.typeDesc
  }));

  const res = await fetch('/api/layoffs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      drawId: appState.currentDrawId,
      dealerName,
      formattedText: text,
      items: itemsPayload
    })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    showToast(`❌ บันทึกตัดยอดไม่สำเร็จ: ${errData.error || res.statusText}`);
    return;
  }

  const savedData = await res.json().catch(() => ({}));
  const confirmedRoundNumber = savedData?.layoff?.roundNumber || nextRound;
  const confirmedCreatedAt = savedData?.layoff?.createdAt || new Date().toISOString();

  let jpegExportRes = null;
  try {
    if (format === 'pdf') {
      await generateDealerLayoffPdfFile({
        roundNumber: confirmedRoundNumber,
        dealerName,
        drawTitle,
        createdAt: confirmedCreatedAt,
        rows: rowsForExport
      });
    } else if (format === 'jpeg') {
      jpegExportRes = await generateDealerLayoffJpegFiles({
        roundNumber: confirmedRoundNumber,
        dealerName,
        drawTitle,
        createdAt: confirmedCreatedAt,
        rows: rowsForExport
      });
    }
  } catch (err) {
    showToast(`⚠️ บันทึกตัดยอดรอบที่ ${confirmedRoundNumber} สำเร็จ แต่สร้างไฟล์ไม่สำเร็จ: ${err?.message || 'Unknown error'}`);
  }

  selectedLayoffKeys.clear();
  customLayoffAmounts = {};
  await fetchAppState();

  if (format === 'pdf') {
    showToast(`✅ ยืนยันตัดยอดรอบที่ ${confirmedRoundNumber} & ดาวน์โหลดไฟล์ PDF เรียบร้อย!`);
  } else if (format === 'jpeg') {
    if (jpegExportRes?.openedModal) {
      showToast(`✅ ยืนยันตัดยอดรอบที่ ${confirmedRoundNumber} แล้ว — เลือกรวมเป็นรูปยาว 1 ไฟล์ หรือโหลดครบ ${jpegExportRes.pageCount} หน้าได้เลย!`);
    } else {
      showToast(`✅ ยืนยันตัดยอดรอบที่ ${confirmedRoundNumber} & เซฟรูป JPG เรียบร้อย!`);
    }
  } else {
    showToast(`✅ ยืนยันตัดยอดรอบที่ ${confirmedRoundNumber} & คัดลอกข้อความเรียบร้อย!`);
  }
}

function triggerReliableBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.rel = 'noopener';
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      document.body.removeChild(a);
    } catch {}
  }, 1000);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 60000);
}

/**
 * Helper to trigger browser file download with UTF-8 BOM
 */
function downloadBlobFile(content, fileName, mimeType) {
  const bom = '\uFEFF';
  const blob = new Blob([bom + content], { type: mimeType });
  triggerReliableBlobDownload(blob, fileName);
}

function buildCurrentRoundLayoffRows() {
  const mode = document.getElementById('layoffModeSelect')?.value || 'send_all_new';
  const rows = [];
  for (const row of getAllLayoffChannelRows()) {
    if (!selectedLayoffKeys.has(row.key) || !row.hasNewPending) continue;
    const newAmt = row.remainingAmt || 0;
    const sendTotal = getEffectiveSendForRow(row, mode);
    const keepTotal = Math.round(Math.max(0, newAmt - sendTotal) * 100) / 100;
    rows.push({
      number: row.number,
      digitCount: row.digitCount,
      betChannel: row.betChannel,
      channelLabel: row.channelLabel,
      typeDesc: row.channelFullLabel || row.channelLabel,
      isRestricted: Boolean(row.isRestricted),
      payoutPercent: row.isRestricted ? (row.restrictedRule?.payoutPercent || 50) : 100,
      newPendingAmt: newAmt,
      sendTotal,
      keepTotal
    });
  }
  return rows;
}

/**
 * Exports formatted Microsoft Excel (.xls) file for sending to the dealer in the current round.
 * Preserves leading zeros (e.g. "072" stays "072") using mso-number-format:'\@'.
 */
function exportCurrentLayoffExcel() {
  const rows = buildCurrentRoundLayoffRows();
  if (rows.length === 0) {
    showToast('กรุณาติ๊กเลือกตัวเลขที่จะส่งเจ้ามือในรอบนี้ก่อนดาวน์โหลด Excel ครับ');
    return;
  }

  const s = appState.summary || {};
  const nextRound = s.nextLayoffRound || ((appState.layoffs || []).length + 1);
  const dealerName = document.getElementById('dealerNameInput')?.value || 'เจ้ามือสายใหญ่ #1';
  const drawTitle = appState.currentDraw?.title || 'งวดวันที่ 16/11';

  generateDealerLayoffExcelFile({
    roundNumber: nextRound,
    dealerName,
    drawTitle,
    createdAt: new Date().toISOString(),
    rows
  });
}

function exportSavedLayoffRoundExcel(layoffId) {
  const lf = (appState.layoffs || []).find(l => l.id === layoffId);
  if (!lf) return;
  const drawTitle = appState.currentDraw?.title || 'งวดวันที่ 16/11';

  generateDealerLayoffExcelFile({
    roundNumber: lf.roundNumber || 1,
    dealerName: lf.dealerName || 'เจ้ามือสายใหญ่',
    drawTitle,
    createdAt: lf.createdAt,
    rows: (lf.items || []).map(it => ({
      number: it.number,
      channelLabel: it.channelLabel || '',
      typeDesc: it.typeDesc || (String(it.number).length === 2 ? '2 ตัวบน' : '3 ตัวบน'),
      payoutPercent: it.payoutPercent || 100,
      sendTotal: Number(it.sendTotal) || 0,
      keepTotal: Number(it.keepTotal) || 0
    }))
  });
}

function buildSavedLayoffExportPayload(layoffId) {
  const lf = (appState.layoffs || []).find(l => l.id === layoffId);
  if (!lf) return null;
  return {
    roundNumber: lf.roundNumber || 1,
    dealerName: lf.dealerName || 'เจ้ามือสายใหญ่',
    drawTitle: appState.currentDraw?.title || '',
    createdAt: lf.createdAt,
    rows: (lf.items || []).map(it => ({
      number: it.number,
      betChannel: it.betChannel || '',
      channelLabel: it.channelLabel || '',
      typeDesc: it.typeDesc || (String(it.number).length === 2 ? '2 ตัวบน' : '3 ตัวบน'),
      payoutPercent: it.payoutPercent || 100,
      sendTotal: Number(it.sendTotal) || 0,
      keepTotal: Number(it.keepTotal) || 0
    }))
  };
}

async function exportSavedLayoffRoundPdf(layoffId) {
  try {
    let payload = buildSavedLayoffExportPayload(layoffId);
    if (!payload) {
      await fetchAppState(appState?.currentDrawId || '');
      payload = buildSavedLayoffExportPayload(layoffId);
    }
    if (!payload) {
      showToast('⚠️ ไม่พบข้อมูลรอบตัดยอดนี้ (อาจถูกยกเลิกหรือสลับงวดไปแล้ว)');
      return;
    }
    await generateDealerLayoffPdfFile(payload);
    showToast(`📑 ดาวน์โหลดไฟล์ PDF รอบที่ ${payload.roundNumber} เรียบร้อย!`);
  } catch (err) {
    showToast(`❌ ดาวน์โหลด PDF ไม่สำเร็จ: ${err?.message || 'เกิดข้อผิดพลาด'}`);
  }
}

async function exportSavedLayoffRoundJpeg(layoffId) {
  try {
    let payload = buildSavedLayoffExportPayload(layoffId);
    if (!payload) {
      await fetchAppState(appState?.currentDrawId || '');
      payload = buildSavedLayoffExportPayload(layoffId);
    }
    if (!payload) {
      showToast('⚠️ ไม่พบข้อมูลรอบตัดยอดนี้ (อาจถูกยกเลิกหรือสลับงวดไปแล้ว)');
      return;
    }
    const res = await generateDealerLayoffJpegFiles(payload);
    if (res?.openedModal) {
      showToast(`🖼️ รอบที่ ${payload.roundNumber} มี ${res.pageCount} หน้า — เลือกรวมเป็น 1 รูปยาว หรือกดโหลดทีละหน้าได้เลย`);
    } else if (res?.pageCount === 1) {
      showToast(`🖼️ ดาวน์โหลดรูป JPG รอบที่ ${payload.roundNumber} เรียบร้อย!`);
    }
  } catch (err) {
    showToast(`❌ ดาวน์โหลด JPG ไม่สำเร็จ: ${err?.message || 'เกิดข้อผิดพลาด'}`);
  }
}

function base64ToUint8Array(base64) {
  const binStr = atob(base64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

/**
 * Assembles one or more A4 JPEG page buffers into a valid PDF 1.4 binary Uint8Array.
 * Zero external dependencies — direct byte-offset xref table for instant offline download.
 */
function buildJpegPagesPdfBytes(jpegPages) {
  const pageWidthPt = 595.28;
  const pageHeightPt = 841.89;
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [0]; // index 0 is free object 0000000000 65535 f
  let byteLen = 0;

  function pushStr(str) {
    const u8 = enc.encode(str);
    chunks.push(u8);
    byteLen += u8.length;
  }

  function pushBytes(u8) {
    chunks.push(u8);
    byteLen += u8.length;
  }

  function startObj(objNum) {
    offsets[objNum] = byteLen;
    pushStr(`${objNum} 0 obj\n`);
  }

  pushBytes(enc.encode('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n'));

  const pageCount = jpegPages.length;
  // Object allocation:
  // 1 = Catalog, 2 = Pages
  // For page i (0..pageCount-1):
  //   imgObj = 3 + i*3, contentObj = 4 + i*3, pageObj = 5 + i*3
  const pageObjNums = [];
  for (let i = 0; i < pageCount; i++) {
    pageObjNums.push(5 + i * 3);
  }

  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  startObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pageCount} >>\nendobj\n`);

  for (let i = 0; i < pageCount; i++) {
    const pg = jpegPages[i];
    const imgObj = 3 + i * 3;
    const contentObj = 4 + i * 3;
    const pageObj = 5 + i * 3;

    startObj(imgObj);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`
    );
    pushBytes(pg.bytes);
    pushStr('\nendstream\nendobj\n');

    const streamStr = `q\n${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const streamBytes = enc.encode(streamStr);
    startObj(contentObj);
    pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr('\nendstream\nendobj\n');

    startObj(pageObj);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );
  }

  const totalObjs = 2 + pageCount * 3;
  const xrefStart = byteLen;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    const offStr = String(offsets[id] || 0).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  const out = new Uint8Array(byteLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function normalizeDealerPdfText(rawStr) {
  return String(rawStr || '')
    .replace(/(\d)\s*(?:฿|บาท|บ\.|B)\b/gi, '$1')
    .replace(/[฿]/g, '')
    .replace(/บาท/g, '')
    .replace(/\s*\+\s*/g, ' x ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getDealerPdfChannelLabel(row) {
  const ch = String(row.betChannel || '').trim();
  if (ch === 'two_top') return 'บน';
  if (ch === 'two_bottom') return 'ล่าง';
  if (ch === 'two_perm') return row.channelLabel || 'กลับ×2';
  if (ch === 'three_straight') return 'เต็ง';
  if (ch === 'three_toad') return 'โต๊ด';
  if (ch === 'three_perm') return row.channelLabel || 'ชุดกลับ';
  if (ch === 'three_head') return 'เต็งหัว';
  if (ch === 'three_toad_head') return 'โต๊ดหัว';
  if (ch === 'three_head_perm') return row.channelLabel || 'หัวกลับ';
  if (ch === 'three_tail') return 'เต็งท้าย';
  if (ch === 'three_toad_tail') return 'โต๊ดท้าย';
  if (ch === 'three_tail_perm') return row.channelLabel || 'ท้ายกลับ';
  if (ch === 'three_four_times') return '4 ครั้ง';
  return normalizeDealerPdfText(row.channelLabel || '');
}

function formatDealerPdfAmount(val) {
  const n = Math.round((Number(val) || 0) * 100) / 100;
  return n.toLocaleString('th-TH', { maximumFractionDigits: 2 });
}

function resolveDealerRowHeadTail(r) {
  const num = String(r.number || '').trim();
  const sendVal = Math.round((Number(r.sendTotal) || 0) * 100) / 100;
  if (num.length !== 3 || sendVal <= 0) {
    return { scope: num.length === 2 ? 'two' : 'both', headAmt: 0, tailAmt: 0 };
  }
  const ch = String(r.betChannel || '').trim();
  const descNorm = `${ch} ${r.channelLabel || ''} ${r.typeDesc || ''}`;
  if (ch === 'three_four_times' || /4\s*ครั้ง|สี่\s*ครั้ง/.test(descNorm)) {
    return { scope: 'four_times', headAmt: 0, tailAmt: 0 };
  }
  let scope = 'both';
  if (
    ch === 'three_head' ||
    ch === 'three_toad_head' ||
    ch === 'three_head_perm' ||
    (/หัวที่\s*1|หัวล้วน|โต๊ดหัว|หัวกลับ/.test(descNorm) && !/ท้าย|หท/.test(descNorm))
  ) {
    scope = 'head';
  } else if (
    ch === 'three_tail' ||
    ch === 'three_toad_tail' ||
    ch === 'three_tail_perm' ||
    (/ท้ายที่\s*1|ท้ายล้วน|โต๊ดท้าย|ท้ายกลับ/.test(descNorm) && !/หัว|หท/.test(descNorm))
  ) {
    scope = 'tail';
  }
  if (scope === 'head') return { scope, headAmt: sendVal, tailAmt: 0 };
  if (scope === 'tail') return { scope, headAmt: 0, tailAmt: sendVal };
  const half = Math.round((sendVal / 2) * 100) / 100;
  return { scope: 'both', headAmt: half, tailAmt: Math.round((sendVal - half) * 100) / 100 };
}

function buildDealerPdfSideGroups(validRows) {
  const threeMap = new Map();
  const twoMap = new Map();

  for (const r of validRows || []) {
    const num = String(r.number || '').trim();
    const sendVal = Math.round((Number(r.sendTotal) || 0) * 100) / 100;
    if (!num || sendVal <= 0) continue;

    const ch = String(r.betChannel || '').trim();
    const descNorm = `${ch} ${r.channelLabel || ''} ${r.typeDesc || ''}`;
    const isPermRow =
      ch === 'three_perm' ||
      ch === 'three_head_perm' ||
      ch === 'three_tail_perm' ||
      ch === 'two_perm' ||
      /ชุดกลับ|กลับ×/.test(descNorm);

    const { scope, headAmt, tailAmt } = resolveDealerRowHeadTail(r);
    const targetMap = num.length === 2 ? twoMap : threeMap;

    const sendStr = formatDealerPdfAmount(sendVal);
    const chLabel = getDealerPdfChannelLabel(r);
    const payoutPct = Number(r.payoutPercent) || 100;
    // แยกชุดกลับ (×6/×3) และแยกฝั่ง หัวล้วน/ท้ายล้วน ออกจากกันเสมอ (เช่น 532 ชุดกลับ×6 กับ 532 เต็ง)
    const groupKey = isPermRow
      ? `${num}::${scope}::perm::${chLabel}::${payoutPct}`
      : `${num}::${scope}::base::${payoutPct}`;

    if (!targetMap.has(groupKey)) {
      targetMap.set(groupKey, {
        number: num,
        parts: [],
        headParts: [],
        tailParts: [],
        headTotal: 0,
        tailTotal: 0,
        totalSend: 0,
        payoutPercent: payoutPct
      });
    }
    const grp = targetMap.get(groupKey);
    grp.totalSend = Math.round((grp.totalSend + sendVal) * 100) / 100;
    if (num.length === 3) {
      if (headAmt > 0) {
        grp.headTotal = Math.round((grp.headTotal + headAmt) * 100) / 100;
        grp.headParts.push(formatDealerPdfAmount(headAmt));
      }
      if (tailAmt > 0) {
        grp.tailTotal = Math.round((grp.tailTotal + tailAmt) * 100) / 100;
        grp.tailParts.push(formatDealerPdfAmount(tailAmt));
      }
    }

    if (r.betChannel || r.channelLabel) {
      grp.parts.push(`${chLabel || 'ยอด'} ${sendStr}`);
    } else {
      const norm = normalizeDealerPdfText(r.typeDesc || '');
      if (!norm) {
        grp.parts.push(sendStr);
      } else {
        const subParts = norm.split(/\s+x\s+/);
        if (subParts.length === 1) {
          if (/\d+(?:,\d{3})*(?:\.\d+)?\s*$/.test(norm)) {
            grp.parts.push(norm.replace(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*$/, sendStr));
          } else {
            grp.parts.push(`${norm} ${sendStr}`);
          }
        } else {
          let sumParts = 0;
          let allMatched = true;
          for (const sp of subParts) {
            const m = sp.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*$/);
            if (m) sumParts += Number(m[1].replace(/,/g, '')) || 0;
            else allMatched = false;
          }
          if (allMatched && Math.abs(sumParts - sendVal) <= 0.01) {
            grp.parts.push(norm);
          } else {
            grp.parts.push(`${norm} (ส่ง ${sendStr})`);
          }
        }
      }
    }
  }

  const finalize = map =>
    Array.from(map.values()).map(g => ({
      number: g.number,
      desc: g.parts.join(' x '),
      headText: g.headParts.length > 0 ? g.headParts.join('×') : '-',
      tailText: g.tailParts.length > 0 ? g.tailParts.join('×') : '-',
      headTotal: g.headTotal,
      tailTotal: g.tailTotal,
      totalSend: g.totalSend,
      payoutPercent: g.payoutPercent
    }));

  const threeGroups = finalize(threeMap);
  const twoGroups = finalize(twoMap);
  const threeTotal = Math.round(threeGroups.reduce((s, g) => s + g.totalSend, 0) * 100) / 100;
  const threeHeadTotal = Math.round(threeGroups.reduce((s, g) => s + g.headTotal, 0) * 100) / 100;
  const threeTailTotal = Math.round(threeGroups.reduce((s, g) => s + g.tailTotal, 0) * 100) / 100;
  const twoTotal = Math.round(twoGroups.reduce((s, g) => s + g.totalSend, 0) * 100) / 100;

  return {
    threeGroups,
    twoGroups,
    threeTotal,
    threeHeadTotal,
    threeTailTotal,
    twoTotal
  };
}

function renderDealerLayoffPdfCanvases({ roundNumber, dealerName, drawTitle, createdAt, rows }) {
  const validRows = (rows || []).filter(r => Number(r.sendTotal) > 0);
  const { threeGroups, twoGroups, threeTotal, threeHeadTotal, threeTailTotal, twoTotal } =
    buildDealerPdfSideGroups(validRows);
  const totalSend = Math.round((threeTotal + twoTotal) * 100) / 100;
  const tsText = formatThaiDateTime(createdAt || new Date().toISOString());

  const W = 1240;
  const H = 1754;
  const M = 48;
  const CW = W - M * 2; // 1144
  const MAX_ROWS_PER_PAGE = 25;
  const rowH = 56;
  const bannerH = 42;
  const thH = 42;
  const footH = 46;
  const grandH = 48;
  const safeBottom = H - 56;

  const thaiFont = '"Sarabun", "Noto Sans Thai", "Tahoma", sans-serif';
  const monoFont = '"JetBrains Mono", "Consolas", monospace';

  function getColOffsets(baseX, cols) {
    const out = [baseX];
    let acc = baseX;
    for (let i = 0; i < cols.length - 1; i++) {
      acc += cols[i];
      out.push(acc);
    }
    return out;
  }

  function startNewPage(pages, isContinuation) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    let y = M;
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 26px ${thaiFont}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(isContinuation ? `รอบที่ ${roundNumber} (ต่อ)` : `รอบที่ ${roundNumber}`, M, y);

    ctx.fillStyle = '#334155';
    ctx.font = `600 19px ${thaiFont}`;
    ctx.textAlign = 'right';
    ctx.fillText(`วันที่: ${tsText}`, W - M, y + 4);
    ctx.textAlign = 'left';

    y += 34;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(M, y);
    ctx.lineTo(W - M, y);
    ctx.stroke();
    y += 10;

    pages.push({ canvas, ctx });
    return { canvas, ctx, y };
  }

  function drawBannerBox(ctx, baseX, bannerY, boxW, text, bg, fg) {
    ctx.fillStyle = bg;
    ctx.fillRect(baseX, bannerY, boxW, bannerH);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(baseX, bannerY, boxW, bannerH);

    ctx.fillStyle = fg;
    ctx.font = `700 19px ${thaiFont}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, baseX + 14, bannerY + bannerH / 2);
    return bannerY + bannerH;
  }

  function drawTableHeaderRow(ctx, baseX, thY, cols, headers) {
    const panelW = cols.reduce((a, b) => a + b, 0);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(baseX, thY, panelW, thH);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(baseX, thY, panelW, thH);

    const cx = getColOffsets(baseX, cols);
    for (let c = 1; c < cx.length; c++) {
      ctx.beginPath();
      ctx.moveTo(cx[c], thY);
      ctx.lineTo(cx[c], thY + thH);
      ctx.stroke();
    }

    ctx.font = `700 18px ${thaiFont}`;
    ctx.textBaseline = 'middle';
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      ctx.fillStyle = h.color || '#0f172a';
      ctx.textAlign = h.align || 'left';
      const tx = h.align === 'center' ? cx[c] + cols[c] / 2 : cx[c] + 10;
      ctx.fillText(h.label, tx, thY + thH / 2);
    }

    return thY + thH;
  }

  function drawRowShell(ctx, baseX, ry, cols, zebra) {
    const panelW = cols.reduce((a, b) => a + b, 0);
    ctx.fillStyle = zebra ? '#f8fafc' : '#ffffff';
    ctx.fillRect(baseX, ry, panelW, rowH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(baseX, ry, panelW, rowH);

    const cx = getColOffsets(baseX, cols);
    for (let c = 1; c < cx.length; c++) {
      ctx.beginPath();
      ctx.moveTo(cx[c], ry);
      ctx.lineTo(cx[c], ry + rowH);
      ctx.stroke();
    }
    return cx;
  }

  function drawDescWithHalfTag(ctx, colX, colW, ry, item, badgeW, fontStart) {
    const midY = ry + rowH / 2;
    const isHalf = (item.payoutPercent || 100) < 100;
    const tagReserve = isHalf ? badgeW + 8 : 10;
    const maxDescW = colW - 18 - tagReserve;

    if (isHalf) {
      const tagX = colX + colW - badgeW - 8;
      drawRoundedRectPath(ctx, tagX, ry + 11, badgeW, rowH - 22, 7);
      ctx.fillStyle = '#fef3c7';
      ctx.fill();
      ctx.fillStyle = '#92400e';
      ctx.font = `700 14px ${thaiFont}`;
      ctx.textAlign = 'center';
      ctx.fillText(`อั้น ${item.payoutPercent}%`, tagX + badgeW / 2, midY);
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(colX + 8, ry + 2, Math.max(20, maxDescW + 2), rowH - 4);
    ctx.clip();
    ctx.fillStyle = '#1e293b';
    ctx.textAlign = 'left';
    let fontSize = fontStart;
    ctx.font = `600 ${fontSize}px ${thaiFont}`;
    while (fontSize > 13.5 && ctx.measureText(item.desc).width > maxDescW) {
      fontSize -= 1;
      ctx.font = `600 ${fontSize}px ${thaiFont}`;
    }
    ctx.fillText(item.desc, colX + 10, midY);
    ctx.restore();
  }

  function drawThreeCells(ctx, baseX, ry, cols, rowNum, item, zebra) {
    const cx = drawRowShell(ctx, baseX, ry, cols, zebra);
    if (!item) return;

    const midY = ry + rowH / 2;
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#64748b';
    ctx.font = `600 18px ${thaiFont}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(rowNum), cx[0] + cols[0] / 2, midY);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 26px ${monoFont}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(item.number), cx[1] + cols[1] / 2, midY);

    drawDescWithHalfTag(ctx, cx[2], cols[2], ry, item, 72, 20);

    const drawSplitCell = (colIdx, text, activeColor) => {
      const val = String(text || '-');
      const hasVal = val !== '-';
      const maxW = cols[colIdx] - 10;
      let fs = 20;
      ctx.font = `700 ${fs}px ${monoFont}`;
      while (fs > 13.5 && ctx.measureText(val).width > maxW) {
        fs -= 1;
        ctx.font = `700 ${fs}px ${monoFont}`;
      }
      ctx.fillStyle = hasVal ? activeColor : '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText(val, cx[colIdx] + cols[colIdx] / 2, midY);
    };

    drawSplitCell(3, item.headText, '#b45309');
    drawSplitCell(4, item.tailText, '#0369a1');
  }

  function drawTwoCells(ctx, baseX, ry, cols, rowNum, item, zebra) {
    const cx = drawRowShell(ctx, baseX, ry, cols, zebra);
    if (!item) return;

    const midY = ry + rowH / 2;
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#64748b';
    ctx.font = `600 18px ${thaiFont}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(rowNum), cx[0] + cols[0] / 2, midY);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 26px ${monoFont}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(item.number), cx[1] + cols[1] / 2, midY);

    drawDescWithHalfTag(ctx, cx[2], cols[2], ry, item, 74, 21);
  }

  function drawGrandTotalBar(ctx, grandY) {
    drawRoundedRectPath(ctx, M, grandY, CW, grandH, 8);
    ctx.fillStyle = '#fff7ed';
    ctx.fill();
    ctx.strokeStyle = '#fb923c';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#9a3412';
    ctx.font = `700 21px ${thaiFont}`;
    ctx.textAlign = 'center';
    ctx.fillText(
      `รวมยอดส่งเจ้ามือรอบที่ ${roundNumber} ทั้งสิ้น: ${formatDealerPdfAmount(totalSend)} บาท`,
      M + CW / 2,
      grandY + grandH / 2
    );
  }

  const leftHeaders = [
    { label: 'ลำดับ', align: 'center' },
    { label: 'เลข', align: 'center' },
    { label: 'ประเภท', align: 'left' },
    { label: 'หัว', align: 'center', color: '#b45309' },
    { label: 'ท้าย', align: 'center', color: '#0369a1' }
  ];
  const rightHeaders = [
    { label: 'ลำดับ', align: 'center' },
    { label: 'เลข', align: 'center' },
    { label: 'ประเภท', align: 'left' }
  ];

  const pages = [];
  let curPage = null;

  function renderSection({ items, bannerTitle, bannerBg, bannerFg, headers, numCols, colGap, cols, drawRow, drawFooter, isFinalSection }) {
    const panelW = cols.reduce((a, b) => a + b, 0);
    const subGap = 6;
    const footGap = 8;
    const pageCapacity = MAX_ROWS_PER_PAGE * numCols; // 25 * 2 = 50 items per page

    let cursor = 0;
    while (cursor < items.length) {
      curPage = startNewPage(pages, pages.length > 0);
      const ctx = curPage.ctx;
      const remaining = items.length - cursor;
      const takeCount = Math.min(remaining, pageCapacity);
      const isSectionLastPage = cursor + takeCount >= items.length;
      const rowsThisPage = MAX_ROWS_PER_PAGE;

      const afterBannerY = drawBannerBox(
        ctx,
        M,
        curPage.y,
        CW,
        cursor > 0 ? `${bannerTitle} (ต่อ)` : bannerTitle,
        bannerBg,
        bannerFg
      );
      const thY = afterBannerY + subGap;
      let bodyY = thY + thH;

      for (let c = 0; c < numCols; c++) {
        const colX = M + c * (panelW + colGap);
        bodyY = drawTableHeaderRow(ctx, colX, thY, cols, headers);
        for (let r = 0; r < rowsThisPage; r++) {
          const itemIdx = cursor + c * rowsThisPage + r;
          const ry = bodyY + r * rowH;
          const item = itemIdx < cursor + takeCount ? items[itemIdx] : null;
          drawRow(ctx, colX, ry, cols, itemIdx + 1, item, r % 2 === 1);
        }
      }

      curPage.y = bodyY + rowsThisPage * rowH;

      if (isSectionLastPage) {
        const footY = curPage.y + footGap;
        drawFooter(ctx, footY, cols, numCols);
        curPage.y = footY + footH;
        if (isFinalSection) {
          drawGrandTotalBar(ctx, curPage.y + 10);
        }
      }

      cursor += takeCount;
    }
  }

  const sections = [];

  if (threeGroups.length > 0) {
    const numCols = 2;
    const colGap = 16;
    const cols = [48, 76, 256, 92, 92]; // sum = 564; 564*2 + 16 = 1144 = CW
    sections.push({
      items: threeGroups,
      bannerTitle: `ชุดเลข 3 ตัว แยกหัว-ท้าย (${threeGroups.length} แถว • รวม ${formatDealerPdfAmount(threeTotal)} บาท)`,
      bannerBg: '#ecfdf5',
      bannerFg: '#065f46',
      headers: leftHeaders,
      numCols,
      colGap,
      cols,
      drawRow: drawThreeCells,
      drawFooter: (ctx, footY) => {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(M, footY, CW, footH);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(M, footY, CW, footH);
        ctx.textBaseline = 'middle';

        ctx.fillStyle = '#065f46';
        ctx.font = `700 18px ${thaiFont}`;
        ctx.textAlign = 'left';
        ctx.fillText(
          `รวมชุด 3 ตัว (${threeGroups.length} แถว): ${formatDealerPdfAmount(threeTotal)} บาท`,
          M + 16,
          footY + footH / 2
        );

        ctx.textAlign = 'right';
        ctx.fillStyle = '#0369a1';
        ctx.fillText(`รวมท้าย: ${formatDealerPdfAmount(threeTailTotal)} บ.`, M + CW - 16, footY + footH / 2);
        const tailW = ctx.measureText(`รวมท้าย: ${formatDealerPdfAmount(threeTailTotal)} บ.`).width;
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('  |  ', M + CW - 16 - tailW, footY + footH / 2);
        const sepW = ctx.measureText('  |  ').width;
        ctx.fillStyle = '#b45309';
        ctx.fillText(`รวมหัว: ${formatDealerPdfAmount(threeHeadTotal)} บ.`, M + CW - 16 - tailW - sepW, footY + footH / 2);
      }
    });
  }

  if (twoGroups.length > 0) {
    const numCols = 2;
    const colGap = 16;
    const cols = [54, 86, 424]; // sum = 564; 564*2 + 16 = 1144 = CW
    sections.push({
      items: twoGroups,
      bannerTitle: `ชุดเลข 2 ตัว ล่าง-บน (${twoGroups.length} แถว • รวม ${formatDealerPdfAmount(twoTotal)} บาท)`,
      bannerBg: '#eff6ff',
      bannerFg: '#1e40af',
      headers: rightHeaders,
      numCols,
      colGap,
      cols,
      drawRow: drawTwoCells,
      drawFooter: (ctx, footY) => {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(M, footY, CW, footH);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(M, footY, CW, footH);

        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#1e40af';
        ctx.font = `700 18px ${thaiFont}`;
        ctx.textAlign = 'right';
        ctx.fillText(
          `รวมชุด 2 ตัว (${twoGroups.length} แถว): ${formatDealerPdfAmount(twoTotal)} บาท`,
          M + CW - 16,
          footY + footH / 2
        );
      }
    });
  }

  if (sections.length === 0) {
    curPage = startNewPage(pages, false);
    drawGrandTotalBar(curPage.ctx, curPage.y);
  } else {
    sections.forEach((sec, idx) => {
      renderSection({ ...sec, isFinalSection: idx === sections.length - 1 });
    });
  }

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const ctx = pages[pIdx].ctx;
    ctx.fillStyle = '#64748b';
    ctx.font = `500 14px ${thaiFont}`;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText('สร้างโดย LottoOCR Pro (mlots.net)', M, H - 30);
    ctx.textAlign = 'right';
    ctx.fillText(`หน้า ${pIdx + 1} / ${pages.length}`, W - M, H - 30);
    ctx.textAlign = 'left';
  }

  return pages.map(p => p.canvas);
}

let currentLayoffJpegExportState = null;

async function ensureDocumentFontsReadyQuick() {
  if (document.fonts && document.fonts.status !== 'loaded' && document.fonts.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 800))
    ]);
  }
}

async function generateDealerLayoffPdfFile({ roundNumber, dealerName, drawTitle, createdAt, rows }) {
  const validRows = (rows || []).filter(r => Number(r.sendTotal) > 0);
  if (validRows.length === 0) {
    showToast('⚠️ ไม่มีรายการส่งเจ้ามือในรอบนี้สำหรับสร้าง PDF');
    return;
  }

  // Only await font readiness if not already loaded so user-gesture click stays intact
  if (document.fonts && document.fonts.status !== 'loaded') {
    await ensureDocumentFontsReadyQuick();
  }

  const canvases = renderDealerLayoffPdfCanvases({ roundNumber, dealerName, drawTitle, createdAt, rows: validRows });
  const jpegPages = canvases.map(canvas => {
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const b64 = dataUrl.split(',')[1] || '';
    return {
      width: canvas.width,
      height: canvas.height,
      bytes: base64ToUint8Array(b64)
    };
  });

  const pdfBytes = buildJpegPagesPdfBytes(jpegPages);
  const safeDealer = String(dealerName || 'เจ้ามือ')
    .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const fileName = `ใบตัดยอดส่งเจ้ามือ_รอบที่${roundNumber}_${safeDealer}.pdf`;

  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  triggerReliableBlobDownload(blob, fileName);
}

async function generateDealerLayoffJpegFiles({ roundNumber, dealerName, drawTitle, createdAt, rows }) {
  const validRows = (rows || []).filter(r => Number(r.sendTotal) > 0);
  if (validRows.length === 0) {
    showToast('⚠️ ไม่มีรายการส่งเจ้ามือในรอบนี้สำหรับเซฟรูป JPG');
    return { pageCount: 0, openedModal: false };
  }

  if (document.fonts && document.fonts.status !== 'loaded') {
    await ensureDocumentFontsReadyQuick();
  }

  const canvases = renderDealerLayoffPdfCanvases({ roundNumber, dealerName, drawTitle, createdAt, rows: validRows });
  const safeDealer = String(dealerName || 'เจ้ามือ')
    .replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_')
    .slice(0, 40);

  if (canvases.length === 1) {
    const dataUrl = canvases[0].toDataURL('image/jpeg', 0.92);
    const b64 = dataUrl.split(',')[1] || '';
    const bytes = base64ToUint8Array(b64);
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    const fileName = `ใบตัดยอดส่งเจ้ามือ_รอบที่${roundNumber}_${safeDealer}.jpg`;
    triggerReliableBlobDownload(blob, fileName);
    return { pageCount: 1, openedModal: false };
  }

  currentLayoffJpegExportState = {
    roundNumber,
    dealerName: dealerName || 'เจ้ามือ',
    safeDealer,
    itemCount: validRows.length,
    pages: canvases.map((canvas, idx) => ({
      pageNum: idx + 1,
      canvas,
      dataUrl: canvas.toDataURL('image/jpeg', 0.92),
      fileName: `ใบตัดยอดส่งเจ้ามือ_รอบที่${roundNumber}_${safeDealer}_หน้า${idx + 1}.jpg`,
      downloaded: false
    }))
  };
  openLayoffJpegPagesModal();
  return { pageCount: canvases.length, openedModal: true };
}

function openLayoffJpegPagesModal() {
  const overlay = document.getElementById('layoffJpegPagesModalOverlay');
  const st = currentLayoffJpegExportState;
  if (!overlay || !st) return;
  const subEl = document.getElementById('layoffJpegModalSubtitle');
  if (subEl) {
    subEl.textContent = `รอบที่ ${st.roundNumber} (${st.dealerName}) • ${st.itemCount} รายการ — แบ่งเป็น ${st.pages.length} หน้า`;
  }
  const gridEl = document.getElementById('layoffJpegPagesGrid');
  if (gridEl) {
    gridEl.innerHTML = st.pages
      .map(
        (p, idx) => `
          <div class="layoff-jpeg-card">
            <img src="${p.dataUrl}" alt="หน้า ${p.pageNum}" class="layoff-jpeg-preview" />
            <div class="layoff-jpeg-card-foot">
              <span class="layoff-jpeg-page-lbl">หน้า ${p.pageNum} / ${st.pages.length}</span>
              <button type="button" class="btn ${p.downloaded ? 'btn-success' : 'btn-outline'} btn-sm" id="btnDownloadJpegPage-${idx}" onclick="downloadSingleLayoffJpegPage(${idx})">
                ${p.downloaded ? `✅ โหลดหน้า ${p.pageNum} แล้ว` : `⬇️ โหลดหน้า ${p.pageNum}`}
              </button>
            </div>
          </div>
        `
      )
      .join('');
  }
  overlay.classList.remove('hidden');
}

function closeLayoffJpegPagesModal() {
  const overlay = document.getElementById('layoffJpegPagesModalOverlay');
  if (overlay) overlay.classList.add('hidden');
}

function downloadSingleLayoffJpegPage(idx) {
  const st = currentLayoffJpegExportState;
  const page = st?.pages?.[idx];
  if (!page) return;
  const bytes = base64ToUint8Array(page.dataUrl.split(',')[1] || '');
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  triggerReliableBlobDownload(blob, page.fileName);
  page.downloaded = true;
  const btn = document.getElementById(`btnDownloadJpegPage-${idx}`);
  if (btn) {
    btn.className = 'btn btn-success btn-sm';
    btn.textContent = `✅ โหลดหน้า ${page.pageNum} แล้ว`;
  }
}

function downloadCombinedLayoffJpeg() {
  const st = currentLayoffJpegExportState;
  if (!st || !Array.isArray(st.pages) || st.pages.length === 0) return;
  const totalRawW = Math.max(...st.pages.map(p => p.canvas.width));
  const dividerH = 6;
  const totalRawH = st.pages.reduce((s, p) => s + p.canvas.height, 0) + Math.max(0, st.pages.length - 1) * dividerH;
  const scale = totalRawH > 15000 ? 15000 / totalRawH : 1;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, Math.round(totalRawW * scale));
  outCanvas.height = Math.max(1, Math.round(totalRawH * scale));
  const ctx = outCanvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  let y = 0;
  st.pages.forEach((p, idx) => {
    const drawW = Math.round(p.canvas.width * scale);
    const drawH = Math.round(p.canvas.height * scale);
    ctx.drawImage(p.canvas, 0, y, drawW, drawH);
    y += drawH;
    if (idx < st.pages.length - 1) {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(0, y, outCanvas.width, Math.max(2, Math.round(dividerH * scale)));
      y += Math.round(dividerH * scale);
    }
  });

  const dataUrl = outCanvas.toDataURL('image/jpeg', 0.90);
  const bytes = base64ToUint8Array(dataUrl.split(',')[1] || '');
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  const fileName = `ใบตัดยอดส่งเจ้ามือ_รอบที่${st.roundNumber}_${st.safeDealer}_รวมทุกหน้า.jpg`;
  triggerReliableBlobDownload(blob, fileName);
  showToast(`🖼️ บันทึกรูปยาวรวมทุกหน้า (${st.pages.length} หน้าใน 1 รูป) เรียบร้อย!`);
}

function downloadModalLayoffPdf() {
  const st = currentLayoffJpegExportState;
  if (!st || !Array.isArray(st.pages) || st.pages.length === 0) return;
  const jpegPages = st.pages.map(p => ({
    width: p.canvas.width,
    height: p.canvas.height,
    bytes: base64ToUint8Array(p.dataUrl.split(',')[1] || '')
  }));
  const pdfBytes = buildJpegPagesPdfBytes(jpegPages);
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const fileName = `ใบตัดยอดส่งเจ้ามือ_รอบที่${st.roundNumber}_${st.safeDealer}.pdf`;
  triggerReliableBlobDownload(blob, fileName);
  showToast(`📑 ดาวน์โหลด PDF รวมทุกหน้า (${st.pages.length} หน้า) เรียบร้อย!`);
}

function generateDealerLayoffExcelFile({ roundNumber, dealerName, drawTitle, createdAt, rows }) {
  const rowsToSend = rows.filter(r => r.sendTotal > 0);
  const targetRows = rowsToSend.length > 0 ? rowsToSend : rows;
  const totalSend = targetRows.reduce((sum, r) => sum + (Number(r.sendTotal) || 0), 0);
  const totalKeep = targetRows.reduce((sum, r) => sum + (Number(r.keepTotal) || 0), 0);
  let totalHeadExcel = 0;
  let totalTailExcel = 0;

  const tableRowsHtml = targetRows
    .map((r, idx) => {
      const ht = resolveDealerRowHeadTail(r);
      totalHeadExcel = Math.round((totalHeadExcel + ht.headAmt) * 100) / 100;
      totalTailExcel = Math.round((totalTailExcel + ht.tailAmt) * 100) / 100;
      const headCell = ht.scope === 'two' ? '-' : (ht.headAmt > 0 ? ht.headAmt : '-');
      const tailCell = ht.scope === 'two' ? '-' : (ht.tailAmt > 0 ? ht.tailAmt : '-');
      return `
      <tr>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${idx + 1}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;font-weight:bold;font-size:14pt;mso-number-format:'\\@';">${escapeHtml(sanitizeSpreadsheetCell(r.number))}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${escapeHtml(sanitizeSpreadsheetCell(r.typeDesc || ''))}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;color:#b45309;font-weight:bold;">${headCell}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;color:#0369a1;font-weight:bold;">${tailCell}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;color:${r.payoutPercent < 100 ? '#d97706' : '#059669'};">
          ${r.payoutPercent < 100 ? `เลขอั้น จ่าย ${Number(r.payoutPercent) || 0}%` : 'จ่ายเต็ม 100%'}
        </td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;font-size:13pt;background:#fef3c7;">${Number(r.sendTotal) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;color:#64748b;">${Number(r.keepTotal) || 0}</td>
      </tr>
    `;
    })
    .join('');

  const safeRound = Number(roundNumber) || 1;
  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="UTF-8">
      <!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>ใบส่งเจ้ามือ รอบที่ ${safeRound}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->
    </head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;">
        <tr>
          <td colspan="8" style="font-size:16pt;font-weight:bold;background:#1e293b;color:#ffffff;padding:10px;text-align:center;">
            ใบตัดยอดส่งเจ้ามือ: ${escapeHtml(sanitizeSpreadsheetCell(dealerName))} — รอบที่ ${safeRound}
          </td>
        </tr>
        <tr>
          <td colspan="8" style="font-size:11pt;background:#f1f5f9;padding:8px;text-align:center;border:1px solid #cbd5e1;">
            ${escapeHtml(sanitizeSpreadsheetCell(drawTitle))} | วัน-เวลาที่ทำรายการ: ${formatThaiDateTime(createdAt)} | จำนวน ${targetRows.length} รายการ
          </td>
        </tr>
        <tr style="background:#334155;color:#ffffff;font-weight:bold;">
          <th style="border:1px solid #cbd5e1;padding:8px;width:60px;">ลำดับ</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:110px;">ตัวเลข</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:140px;">ประเภท</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:100px;color:#fcd34d;">หัว (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:100px;color:#7dd3fc;">ท้าย (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:140px;">เรทจ่าย</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:150px;">ยอดส่งเจ้ามือ (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:8px;width:150px;">เก็บไว้ที่เรา (บาท)</th>
        </tr>
        ${tableRowsHtml}
        <tr style="background:#1e293b;color:#ffffff;font-weight:bold;font-size:13pt;">
          <td colspan="3" style="text-align:right;border:1px solid #cbd5e1;padding:8px;">รวมยอดรอบที่ ${roundNumber} ทั้งสิ้น:</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#fcd34d;">${totalHeadExcel}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#7dd3fc;">${totalTailExcel}</td>
          <td style="border:1px solid #cbd5e1;padding:8px;"></td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#fbbf24;">${totalSend}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#6ee7b7;">${totalKeep}</td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const safeDealer = dealerName.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_');
  const fileName = `ใบส่งเจ้ามือ_${safeDealer}_รอบที่_${roundNumber}.xls`;
  downloadBlobFile(html, fileName, 'application/vnd.ms-excel;charset=utf-8');
  showToast(`📊 ดาวน์โหลดไฟล์ Excel "${fileName}" เรียบร้อยแล้ว!`);
}

function exportCurrentLayoffCsv() {
  const rows = buildCurrentRoundLayoffRows();
  if (rows.length === 0) {
    showToast('กรุณาติ๊กเลือกตัวเลขที่จะส่งเจ้ามือในรอบนี้ก่อนดาวน์โหลด CSV ครับ');
    return;
  }
  const s = appState.summary || {};
  const nextRound = s.nextLayoffRound || ((appState.layoffs || []).length + 1);
  const dealerName = document.getElementById('dealerNameInput')?.value || 'เจ้ามือสายใหญ่ #1';

  generateDealerLayoffCsvFile({
    roundNumber: nextRound,
    dealerName,
    rows
  });
}

function exportSavedLayoffRoundCsv(layoffId) {
  const lf = (appState.layoffs || []).find(l => l.id === layoffId);
  if (!lf) return;

  generateDealerLayoffCsvFile({
    roundNumber: lf.roundNumber || 1,
    dealerName: lf.dealerName || 'เจ้ามือสายใหญ่',
    rows: (lf.items || []).map(it => ({
      number: it.number,
      typeDesc: it.typeDesc || (String(it.number).length === 2 ? '2 ตัวบน' : '3 ตัวบน'),
      payoutPercent: it.payoutPercent || 100,
      sendTotal: Number(it.sendTotal) || 0,
      keepTotal: Number(it.keepTotal) || 0
    }))
  });
}

function generateDealerLayoffCsvFile({ roundNumber, dealerName, rows }) {
  const rowsToSend = rows.filter(r => r.sendTotal > 0);
  const targetRows = rowsToSend.length > 0 ? rowsToSend : rows;

  const csvLines = [
    ['ลำดับ', 'ตัวเลข', 'ประเภท', 'เรทจ่าย', 'ยอดส่งเจ้ามือ (บาท)', 'เก็บไว้ที่เรา (บาท)'].join(',')
  ];

  let totalSend = 0;
  let totalKeep = 0;
  const csvQuote = val => `"${String(val ?? '').replace(/"/g, '""')}"`;
  targetRows.forEach((r, idx) => {
    const sendVal = Number(r.sendTotal) || 0;
    const keepVal = Number(r.keepTotal) || 0;
    totalSend += sendVal;
    totalKeep += keepVal;
    const rawNum = String(r.number ?? '').trim();
    const numCell = /^\d{1,6}$/.test(rawNum) ? `="${rawNum}"` : csvQuote(sanitizeSpreadsheetCell(rawNum));
    csvLines.push(
      [
        idx + 1,
        numCell,
        csvQuote(sanitizeSpreadsheetCell(r.typeDesc || '')),
        csvQuote(sanitizeSpreadsheetCell(r.payoutPercent < 100 ? `เลขอั้น ${Number(r.payoutPercent) || 0}%` : 'ปกติ 100%')),
        sendVal,
        keepVal
      ].join(',')
    );
  });
  csvLines.push(['', 'รวมทั้งสิ้น', '', '', totalSend, totalKeep].join(','));

  const safeDealer = (dealerName || 'เจ้ามือสายใหญ่').replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_');
  const fileName = `ใบส่งเจ้ามือ_${safeDealer}_รอบที่_${roundNumber}.csv`;
  downloadBlobFile(csvLines.join('\r\n'), fileName, 'text/csv;charset=utf-8');
  showToast(`📄 ดาวน์โหลดไฟล์ CSV "${fileName}" เรียบร้อยแล้ว!`);
}

function exportFullDrawSummaryExcel() {
  const list = appState.aggregated || [];
  if (list.length === 0) {
    showToast('ยังไม่มีข้อมูลตัวเลขในงวดนี้');
    return;
  }

  const drawTitle = appState.currentDraw?.title || 'งวดวันที่ 16/11';
  const totalAll = list.reduce((sum, a) => sum + (a.totalAmt || 0), 0);
  const totalTop = list.reduce((sum, a) => sum + (a.digitCount === 2 ? (a.twoTopAmt || 0) : (a.threeStraightAmt || 0)), 0);
  const totalSecond = list.reduce((sum, a) => sum + (a.digitCount === 2 ? (a.twoBottomAmt || 0) : (a.threeToadAmt || 0)), 0);
  const totalPerm = list.reduce((sum, a) => sum + (a.threePermRawAmt || 0), 0);
  const total100 = list.reduce((sum, a) => sum + (a.fullPayout100Amt || 0), 0);
  const total50 = list.reduce((sum, a) => sum + (a.halfPayout50Amt || 0), 0);
  const totalSent = list.reduce((sum, a) => sum + (a.alreadySentAmt || 0), 0);
  const totalKept = list.reduce((sum, a) => sum + Math.max(0, (a.totalAmt || 0) - (a.alreadySentAmt || 0)), 0);

  const rowsHtml = list
    .map((item, idx) => {
      const topAmt = item.digitCount === 2 ? item.twoTopAmt : item.threeStraightAmt;
      const secondAmt = item.digitCount === 2 ? item.twoBottomAmt : item.threeToadAmt;
      const permAmt = item.threePermRawAmt || 0;
      const runners = Array.from(new Set(item.contributors.map(c => c.customerName))).join(', ');
      const sentAmt = item.alreadySentAmt || 0;
      const netKeptAmt = Math.max(0, (item.totalAmt || 0) - sentAmt);

      return `
        <tr>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:5px;">${idx + 1}</td>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:5px;font-weight:bold;font-size:13pt;mso-number-format:'\\@';">${escapeHtml(sanitizeSpreadsheetCell(item.number))}</td>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:5px;">${item.isRestricted ? 'เลขอั้น 50%' : 'ปกติ 100%'}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;">${Number(topAmt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;">${Number(secondAmt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;color:#2563eb;">${Number(permAmt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;font-weight:bold;background:#fef3c7;">${Number(item.totalAmt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;color:#059669;">${Number(item.fullPayout100Amt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;color:#d97706;">${Number(item.halfPayout50Amt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;color:#059669;font-weight:bold;">${Number(netKeptAmt) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:5px;color:#2563eb;font-weight:bold;">${Number(sentAmt) || 0}</td>
          <td style="text-align:left;border:1px solid #cbd5e1;padding:5px;">${escapeHtml(sanitizeSpreadsheetCell(runners))}</td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;">
        <tr>
          <td colspan="12" style="font-size:15pt;font-weight:bold;background:#1e293b;color:#ffffff;padding:10px;text-align:center;">
            สรุปยอดรวมเลขหวยทั้งหมด — ${escapeHtml(sanitizeSpreadsheetCell(drawTitle))}
          </td>
        </tr>
        <tr style="background:#334155;color:#ffffff;font-weight:bold;">
          <th style="border:1px solid #cbd5e1;padding:6px;">ลำดับ</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เลข</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">สถานะ</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เต็ง/บน</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">โต๊ด/ล่าง</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ชุดกลับ (×6/×3)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ยอดรวมเงินเดียว</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ส่งก่อนอั้น (100%)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ส่งหลังอั้น (50%)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เก็บไว้เอง (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ส่งเจ้ามือแล้ว (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">สายเด็กโพย</th>
        </tr>
        ${rowsHtml}
        <tr style="background:#1e293b;color:#ffffff;font-weight:bold;">
          <td colspan="3" style="text-align:right;border:1px solid #cbd5e1;padding:8px;">รวมทั้งงวด:</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;">${totalTop}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;">${totalSecond}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#93c5fd;">${totalPerm}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#fbbf24;">${totalAll}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#6ee7b7;">${total100}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#fdba74;">${total50}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#6ee7b7;">${totalKept}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#93c5fd;">${totalSent}</td>
          <td style="border:1px solid #cbd5e1;padding:8px;"></td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const fileName = `สรุปยอดรวมทั้งงวด_${drawTitle.replace(/\s+/g, '_')}.xls`;
  downloadBlobFile(html, fileName, 'application/vnd.ms-excel;charset=utf-8');
  showToast(`📊 ดาวน์โหลดไฟล์ Excel สรุปยอดรวมทั้งงวดเรียบร้อย!`);
}

async function undoLayoffRound(layoffId) {
  const res = await fetch(`/api/layoffs/${encodeURIComponent(layoffId)}`, { method: 'DELETE' });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถยกเลิกรอบนี้ได้')}`);
    return;
  }
  await fetchAppState();
  showToast('🔄 ยกเลิกรอบการส่งเจ้ามือนั้นแล้ว ยอดกลับมารอจัดสรรใหม่');
}

// ============================================================================
// แท็บที่ 4: ตรวจบิล OCR เทียบรูปกระดาษ (แยกชื่อเด็กโพย & รอบวันเวลาชัดเจน)
// ============================================================================
function jumpToSlipInspector(slipId, col, row) {
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const targetSlip = allInspectableSlips.find(s => s.id === slipId);
  if (targetSlip) {
    currentInspectorRunner = targetSlip.customerName;
  }
  currentInspectedSlipId = slipId;
  switchTab('tab-inspector');
  renderInspectorSelector();
  selectSlipForInspection(slipId, col, row);
}

function onInspectorRunnerChange(runnerName) {
  currentInspectorRunner = runnerName;
  currentLearnedRunnerFilter = runnerName;
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const runnerSlips = allInspectableSlips.filter(s => s.customerName === runnerName);
  if (runnerSlips.length > 0) {
    currentInspectedSlipId = runnerSlips[0].id;
  }
  renderInspectorSelector();
  renderLearnedRules();
}

function renderInspectorSelector() {
  const sidebarEl = document.getElementById('inspectorSidebarList');
  const allInspectableSlips = [...(appState.slips || [])];

  if (!sidebarEl) return;
  if (allInspectableSlips.length === 0) {
    currentInspectedSlipId = null;
    currentInspectorRunner = '';
    sidebarEl.innerHTML = `<div class="text-muted" style="padding:16px;text-align:center;">ไม่มีบิลในงวดนี้</div>`;
    const metaEl = document.getElementById('inspectorMetaText');
    if (metaEl) metaEl.textContent = 'ยังไม่มีบิลโพยในงวดนี้';
    const imgEl = document.getElementById('inspectorImage');
    if (imgEl) {
      imgEl.removeAttribute('src');
      imgEl.style.display = 'none';
    }
    const leftTitleEl = document.getElementById('inspectorLeftTitle');
    if (leftTitleEl) leftTitleEl.textContent = '📷 รูปกระดาษโพยต้นฉบับ';
    document.getElementById('inspectorPhotoZoomControls')?.classList.remove('hidden');
    document.getElementById('inspectorRawTextControls')?.classList.add('hidden');
    document.getElementById('photoViewport')?.classList.remove('raw-text-mode');
    document.getElementById('photoCanvasWrap')?.classList.remove('hidden');
    const rawViewerEl = document.getElementById('inspectorRawTextViewer');
    if (rawViewerEl) {
      rawViewerEl.classList.add('hidden');
      rawViewerEl.innerHTML = '';
    }
    const emptyPhotoEl = document.getElementById('inspectorPhotoEmpty');
    if (emptyPhotoEl) {
      emptyPhotoEl.classList.remove('hidden');
      emptyPhotoEl.textContent = '📷 ยังไม่มีรูปโพยกระดาษในงวดนี้';
    }
    const markersEl = document.getElementById('photoIssueMarkers');
    if (markersEl) markersEl.innerHTML = '';
    document.getElementById('gridOverlay4x30')?.classList.add('hidden');
    const banner = document.getElementById('validationSummaryBanner');
    if (banner) {
      banner.className = 'validation-banner';
      banner.innerHTML = `<div>ยังไม่มีบิลโพยในงวดนี้ — กดปุ่ม <strong>"+ เพิ่มโพย"</strong> เพื่ออัปโหลดรูปโพยหรือรับโพยทาง LINE ได้เลยครับ</div>`;
    }
    const paperGrid = document.getElementById('paperGridContainer');
    if (paperGrid) {
      paperGrid.style.gridTemplateColumns = '1fr';
      paperGrid.innerHTML = `<div class="text-muted" style="padding:36px 16px;text-align:center;">ยังไม่มีรายการตัวเลขในงวดนี้</div>`;
    }
    return;
  }

  if (!currentInspectedSlipId || !allInspectableSlips.find(s => s.id === currentInspectedSlipId)) {
    currentInspectedSlipId = allInspectableSlips[0].id;
  }

  selectSlipForInspection(currentInspectedSlipId);
}

function renderSidebarListForInspector() {
  const sidebarEl = document.getElementById('inspectorSidebarList');
  if (!sidebarEl) return;
  const allInspectableSlips = getFilteredAndSortedInspectorSlips();
  if (allInspectableSlips.length === 0) {
    sidebarEl.innerHTML = `<div class="text-muted" style="padding:16px;text-align:center;">ไม่พบบิลตามตัวกรองที่เลือก</div>`;
    return;
  }

  const runnerGroups = new Map();
  for (const s of allInspectableSlips) {
    if (!runnerGroups.has(s.customerName)) {
      runnerGroups.set(s.customerName, []);
    }
    runnerGroups.get(s.customerName).push(s);
  }

  sidebarEl.innerHTML = Array.from(runnerGroups.entries())
    .map(([runnerName, list]) => {
      const totalRunnerMoney = list.reduce((sum, x) => sum + (x.totalMoney || 0), 0);
      const roundsHtml = list
        .map((s, idx) => {
          const rNum = s.roundNumber || idx + 1;
          const isCurrent = s.id === currentInspectedSlipId;
          const hasWarn = (s.reviewCount || 0) > 0;
          let statusBadgeHtml = '';
          if (isPendingOcrSlip(s)) {
            statusBadgeHtml = `<span class="badge-ai" style="padding:1px 7px;font-size:10.5px;" title="กำลังรอ AI อ่านลายมือโพยใบนี้">⏳ ${s.status === 'pending_gemini' ? 'กำลังอ่าน (Gemini API)...' : 'รอ Antigravity Backup...'}</span>`;
          } else if (hasWarn) {
            statusBadgeHtml = `<span class="badge-50" style="padding:1px 7px;font-size:10.5px;" title="AI พบจุดที่ควรตรวจสอบเทียบกับรูปกระดาษ">⚠️ รอเช็ค ${s.reviewCount} จุด</span>`;
          } else if (s.humanApproved) {
            statusBadgeHtml = `<span class="badge-100" style="padding:1px 7px;font-size:10.5px;" title="คนตรวจและกดยืนยันแล้วโดย ${escapeHtml(s.approvedBy || 'แอดมิน')}">✅ คนยืนยันแล้ว</span>`;
          } else {
            statusBadgeHtml = `<span class="badge-ai" style="padding:1px 7px;font-size:10.5px;" title="AI อ่านและตรวจกฎคณิตศาสตร์ผ่านอัตโนมัติ (รอคนกดปุ่มยืนยัน)">🤖 AI อ่านผ่าน</span>`;
          }
          return `
            <div class="round-list-item ${isCurrent ? 'active' : ''}" onclick="selectSlipForInspection('${escapeJsArg(s.id)}')">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="color:${isCurrent ? 'var(--primary)' : 'var(--text-main)'};font-size:13px;">
                  📌 รอบที่ ${rNum}
                </strong>
                ${statusBadgeHtml}
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;font-size:11.5px;">
                <span class="text-muted">${formatThaiDateTime(s.createdAt)} (${s.totalItems} รายการ)</span>
                <strong style="font-family:var(--font-mono);color:var(--text-main);">${s.totalMoney.toLocaleString()} ฿</strong>
              </div>
              ${
                !hasWarn && s.humanApproved && s.approvedBy
                  ? `<div style="font-size:10.5px;color:var(--success);margin-top:3px;">👤 ยืนยันโดย: ${escapeHtml(s.approvedBy)}${s.approvedAt ? ` (${formatThaiDateTime(s.approvedAt)})` : ''}</div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');

      return `
        <div class="runner-sidebar-group">
          <div class="runner-sidebar-header">
            <span>👤 ${escapeHtml(runnerName)}</span>
            <span style="font-family:var(--font-mono);font-size:12px;color:var(--gold);">${list.length} รอบ (${totalRunnerMoney.toLocaleString()}฿)</span>
          </div>
          <div>${roundsHtml}</div>
        </div>
      `;
    })
    .join('');
}

function boxToQuad(box) {
  const [ymin, xmin, ymax, xmax] = box || [125, 55, 925, 965];
  return [
    [xmin, ymin],
    [xmax, ymin],
    [xmax, ymax],
    [xmin, ymax]
  ];
}

function quadToBox(quad) {
  const xs = (quad || []).map(p => Number(p[0]) || 0);
  const ys = (quad || []).map(p => Number(p[1]) || 0);
  if (xs.length !== 4 || ys.length !== 4) return [125, 55, 925, 965];
  return [
    Math.round(Math.min(...ys)),
    Math.round(Math.min(...xs)),
    Math.round(Math.max(...ys)),
    Math.round(Math.max(...xs))
  ];
}

function makeEqualSplits(colCount) {
  const n = Math.max(1, Number(colCount) || 1);
  return Array.from({ length: n + 1 }, (_, i) => Number((i / n).toFixed(4)));
}

function normalizeColSplits(splits, maxCol) {
  const n = Math.max(1, Number(maxCol) || 1);
  if (!Array.isArray(splits) || splits.length !== n + 1) {
    return makeEqualSplits(n);
  }
  const nums = splits.map(v => Math.max(0, Math.min(1, Number(v) || 0)));
  nums[0] = 0;
  nums[n] = 1;
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] <= nums[i - 1] + 0.005) return makeEqualSplits(n);
  }
  return nums;
}

function quadPoint(quad, u, v) {
  const [p0, p1, p2, p3] = quad;
  const topX = p0[0] + (p1[0] - p0[0]) * u;
  const topY = p0[1] + (p1[1] - p0[1]) * u;
  const botX = p3[0] + (p2[0] - p3[0]) * u;
  const botY = p3[1] + (p2[1] - p3[1]) * u;
  return [topX + (botX - topX) * v, topY + (botY - topY) * v];
}

function defaultEdgeMids(quad) {
  const [p0, p1, p2, p3] = quad;
  return [
    [Math.round((p0[0] + p1[0]) / 2), Math.round((p0[1] + p1[1]) / 2)], // 0: Top Mid
    [Math.round((p1[0] + p2[0]) / 2), Math.round((p1[1] + p2[1]) / 2)], // 1: Right Mid
    [Math.round((p3[0] + p2[0]) / 2), Math.round((p3[1] + p2[1]) / 2)], // 2: Bottom Mid
    [Math.round((p0[0] + p3[0]) / 2), Math.round((p0[1] + p3[1]) / 2)]  // 3: Left Mid
  ];
}

function normalizeEdgeMids(mids, quad) {
  if (
    Array.isArray(mids) &&
    mids.length === 4 &&
    mids.every(p => Array.isArray(p) && p.length === 2)
  ) {
    return mids.map(p => [Number(p[0]) || 0, Number(p[1]) || 0]);
  }
  return defaultEdgeMids(quad);
}

function quadBezier(p0, mid, p1, t) {
  const ctrlX = 2 * mid[0] - 0.5 * (p0[0] + p1[0]);
  const ctrlY = 2 * mid[1] - 0.5 * (p0[1] + p1[1]);
  const mt = 1 - t;
  return [
    mt * mt * p0[0] + 2 * mt * t * ctrlX + t * t * p1[0],
    mt * mt * p0[1] + 2 * mt * t * ctrlY + t * t * p1[1]
  ];
}

function coonsPoint(quad, mids, u, v) {
  if (!mids || mids.length !== 4) return quadPoint(quad, u, v);
  const [p0, p1, p2, p3] = quad;
  const T = quadBezier(p0, mids[0], p1, u);
  const R = quadBezier(p1, mids[1], p2, v);
  const B = quadBezier(p3, mids[2], p2, u);
  const L = quadBezier(p0, mids[3], p3, v);
  const Bi = quadPoint(quad, u, v);
  return [
    (1 - v) * T[0] + v * B[0] + (1 - u) * L[0] + u * R[0] - Bi[0],
    (1 - v) * T[1] + v * B[1] + (1 - u) * L[1] + u * R[1] - Bi[1]
  ];
}

function sampleCurvePath(quad, mids, axis, fixedVal, steps = 14) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push(axis === 'u' ? coonsPoint(quad, mids, fixedVal, t) : coonsPoint(quad, mids, t, fixedVal));
  }
  return pts;
}

function sampleQuadPerimeter(quad, mids, steps = 12) {
  const pts = [];
  for (let i = 0; i < steps; i++) pts.push(coonsPoint(quad, mids, i / steps, 0));
  for (let i = 0; i < steps; i++) pts.push(coonsPoint(quad, mids, 1, i / steps));
  for (let i = 0; i < steps; i++) pts.push(coonsPoint(quad, mids, 1 - i / steps, 1));
  for (let i = 0; i < steps; i++) pts.push(coonsPoint(quad, mids, 0, 1 - i / steps));
  return pts;
}

function cellCurvedPolygonPoints(quad, mids, colSplits, col, row, sheetRows, subSteps = 3) {
  const maxC = Math.max(1, colSplits.length - 1);
  const c = Math.max(1, Math.min(maxC, Number(col) || 1));
  const r = Math.max(1, Math.min(sheetRows, Number(row) || 1));
  const u0 = colSplits[c - 1];
  const u1 = colSplits[c];
  const v0 = (r - 1) / sheetRows;
  const v1 = r / sheetRows;
  const pts = [];
  for (let i = 0; i < subSteps; i++) pts.push(coonsPoint(quad, mids, u0 + ((u1 - u0) * i) / subSteps, v0));
  for (let i = 0; i < subSteps; i++) pts.push(coonsPoint(quad, mids, u1, v0 + ((v1 - v0) * i) / subSteps));
  for (let i = 0; i < subSteps; i++) pts.push(coonsPoint(quad, mids, u1 - ((u1 - u0) * i) / subSteps, v1));
  for (let i = 0; i < subSteps; i++) pts.push(coonsPoint(quad, mids, u0, v1 - ((v1 - v0) * i) / subSteps));
  return pts;
}

function cellQuadPoints(quad, colSplits, col, row, sheetRows) {
  return cellCurvedPolygonPoints(quad, null, colSplits, col, row, sheetRows, 1);
}

function svgPtsStr(pts) {
  return pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
}

function getSlipGridMetrics(slip) {
  const items = slip?.items || [];
  const itemCols = items.map(i => Number(i.col) || 1);
  const maxCol = Math.max(slip?.isGrid4x30 ? 4 : 1, ...itemCols, 1);
  const maxRowInSlip = items.reduce((m, i) => Math.max(m, Number(i.row) || 1), 1);
  const savedLayout = slip ? appState.runnerLayouts?.[slip.customerName] : null;
  const hasCalibratedGeometry = Boolean(
    (Array.isArray(slip?.tableQuad) && slip.tableQuad.length === 4) ||
    (Array.isArray(slip?.tableBox) && slip.tableBox.length === 4) ||
    (Array.isArray(savedLayout?.tableQuad) && savedLayout.tableQuad.length === 4) ||
    (Array.isArray(savedLayout?.tableBox) && savedLayout.tableBox.length === 4)
  );
  const explicitRows = Number(slip?.rowsPerCol) || Number(savedLayout?.rowsPerCol) || 0;
  const sheetRows = Math.max(
    maxRowInSlip,
    explicitRows,
    slip?.isGrid4x30 && maxCol <= 4 && maxRowInSlip >= 25 ? 30 : 0,
    1
  );
  const defaultBox = maxCol >= 6 ? [125, 55, 925, 965] : [141, 142, 914, 975];
  const tableQuad =
    Array.isArray(slip?.tableQuad) && slip.tableQuad.length === 4
      ? slip.tableQuad.map(p => [Number(p[0]) || 0, Number(p[1]) || 0])
      : Array.isArray(savedLayout?.tableQuad) && savedLayout.tableQuad.length === 4
        ? savedLayout.tableQuad.map(p => [Number(p[0]) || 0, Number(p[1]) || 0])
        : null;
  const tableBox =
    Array.isArray(slip?.tableBox) && slip.tableBox.length === 4
      ? slip.tableBox
      : tableQuad
        ? quadToBox(tableQuad)
        : Array.isArray(savedLayout?.tableBox) && savedLayout.tableBox.length === 4
          ? savedLayout.tableBox
          : defaultBox;
  const resolvedQuad = tableQuad || boxToQuad(tableBox);
  const rawMids =
    Array.isArray(slip?.tableMids) && slip.tableMids.length === 4
      ? slip.tableMids
      : !slip?.tableQuad && Array.isArray(savedLayout?.tableMids) && savedLayout.tableMids.length === 4
        ? savedLayout.tableMids
        : null;
  const tableMids = normalizeEdgeMids(rawMids, resolvedQuad);
  const colSplits = normalizeColSplits(slip?.colSplits || savedLayout?.colSplits, maxCol);
  return { maxCol, sheetRows, tableBox, tableQuad: resolvedQuad, tableMids, colSplits, savedLayout, hasCalibratedGeometry };
}

function isEffectivePaperView() {
  return inspectorViewMode === 'paper';
}

let inspectorStatusFilter = 'all';
let inspectorCustomerFilter = '';
let inspectorSortMode = 'status';

function getInspectorSlipStatusCategory(s) {
  if (isPendingOcrSlip(s)) return 'pending_ai';
  if (s && s.humanApproved) return 'verified';
  return 'ready';
}

function getInspectorStatusRank(s) {
  const cat = getInspectorSlipStatusCategory(s);
  if (cat === 'ready') return (s?.reviewCount || 0) > 0 ? 0 : 1;
  if (cat === 'pending_ai') return 2;
  return 3;
}

function formatInspectorSlipOptionLabel(s) {
  const cat = getInspectorSlipStatusCategory(s);
  let prefix = '[🟡 รอตรวจ/ยืนยัน]';
  if (cat === 'pending_ai') {
    prefix = '[🤖 รอ AI อ่าน]';
  } else if (cat === 'verified') {
    prefix = '[✅ ตรวจเสร็จแล้ว]';
  } else if ((s?.reviewCount || 0) > 0) {
    prefix = `[⚠️ รอตรวจ ${s.reviewCount} จุด]`;
  }
  return `${prefix} ${s.customerName || 'ลูกค้า'} — รอบ ${s.roundNumber || 1} (${(s.totalMoney || 0).toLocaleString()}฿)`;
}

function getFilteredAndSortedInspectorSlips() {
  const allSlips = [...(appState.slips || [])];
  if (
    inspectorCustomerFilter &&
    !allSlips.some(s => (s.customerName || 'ลูกค้า') === inspectorCustomerFilter)
  ) {
    inspectorCustomerFilter = '';
  }

  const filtered = allSlips.filter(s => {
    const custName = s.customerName || 'ลูกค้า';
    if (inspectorCustomerFilter && custName !== inspectorCustomerFilter) return false;
    if (inspectorStatusFilter !== 'all' && getInspectorSlipStatusCategory(s) !== inspectorStatusFilter) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (inspectorSortMode === 'customer') {
      const cmp = String(a.customerName || '').localeCompare(String(b.customerName || ''), 'th');
      if (cmp !== 0) return cmp;
      const rDiff = getInspectorStatusRank(a) - getInspectorStatusRank(b);
      if (rDiff !== 0) return rDiff;
      return (Number(a.roundNumber) || 0) - (Number(b.roundNumber) || 0);
    }
    if (inspectorSortMode === 'newest') {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }
    const rDiff = getInspectorStatusRank(a) - getInspectorStatusRank(b);
    if (rDiff !== 0) return rDiff;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return filtered;
}

function renderInspectorFilterControls() {
  const allSlips = appState.slips || [];
  if (
    inspectorCustomerFilter &&
    !allSlips.some(s => (s.customerName || 'ลูกค้า') === inspectorCustomerFilter)
  ) {
    inspectorCustomerFilter = '';
  }

  const scopedSlips = inspectorCustomerFilter
    ? allSlips.filter(s => (s.customerName || 'ลูกค้า') === inspectorCustomerFilter)
    : allSlips;

  let readyCnt = 0;
  let pendingAiCnt = 0;
  let verifiedCnt = 0;
  for (const s of scopedSlips) {
    const cat = getInspectorSlipStatusCategory(s);
    if (cat === 'ready') readyCnt += 1;
    else if (cat === 'pending_ai') pendingAiCnt += 1;
    else verifiedCnt += 1;
  }

  const pillsEl = document.getElementById('inspectorStatusSummaryPills');
  if (pillsEl) {
    const chips = [
      { key: 'all', cls: '', label: `ทั้งหมด (${scopedSlips.length})` },
      { key: 'ready', cls: 'pill-ready', label: `🟡 รอตรวจ (${readyCnt})` },
      { key: 'pending_ai', cls: 'pill-pending', label: `🤖 รอ AI (${pendingAiCnt})` },
      { key: 'verified', cls: 'pill-verified', label: `✅ ตรวจเสร็จแล้ว (${verifiedCnt})` }
    ];
    pillsEl.innerHTML = chips
      .map(
        c =>
          `<button type="button" class="inspector-status-pill ${c.cls} ${inspectorStatusFilter === c.key ? 'active' : ''}" onclick="onChangeInspectorStatusFilter('${c.key}')">${c.label}</button>`
      )
      .join('');
  }

  const custSel = document.getElementById('inspectorCustomerFilterSelect');
  if (custSel) {
    const custMap = new Map();
    for (const s of allSlips) {
      const name = s.customerName || 'ลูกค้า';
      if (!custMap.has(name)) custMap.set(name, { ready: 0, pending: 0, verified: 0 });
      const stats = custMap.get(name);
      const cat = getInspectorSlipStatusCategory(s);
      if (cat === 'ready') stats.ready += 1;
      else if (cat === 'pending_ai') stats.pending += 1;
      else stats.verified += 1;
    }
    const sortedNames = Array.from(custMap.keys()).sort((a, b) => a.localeCompare(b, 'th'));
    custSel.innerHTML =
      `<option value="">👤 ทุกคน (${allSlips.length} บิล)</option>` +
      sortedNames
        .map(name => {
          const st = custMap.get(name);
          const parts = [];
          if (st.ready > 0) parts.push(`รอตรวจ ${st.ready}`);
          if (st.pending > 0) parts.push(`รอ AI ${st.pending}`);
          if (st.verified > 0) parts.push(`เสร็จ ${st.verified}`);
          return `<option value="${escapeHtml(name)}">👤 ${escapeHtml(name)} (${parts.join(' • ') || '0'})</option>`;
        })
        .join('');
    custSel.value = inspectorCustomerFilter || '';
  }

  const sortSel = document.getElementById('inspectorSlipSortSelect');
  if (sortSel) {
    sortSel.value = inspectorSortMode;
  }
}

function onChangeInspectorStatusFilter(mode) {
  inspectorStatusFilter = mode || 'all';
  const filtered = getFilteredAndSortedInspectorSlips();
  populateQuickSlipSelect(currentInspectedSlipId);
  renderSidebarListForInspector();
  if (filtered.length > 0 && !filtered.some(s => s.id === currentInspectedSlipId)) {
    selectSlipForInspection(filtered[0].id);
  }
}

function onChangeInspectorCustomerFilter(customerName) {
  inspectorCustomerFilter = customerName || '';
  const filtered = getFilteredAndSortedInspectorSlips();
  populateQuickSlipSelect(currentInspectedSlipId);
  renderSidebarListForInspector();
  if (filtered.length > 0 && !filtered.some(s => s.id === currentInspectedSlipId)) {
    selectSlipForInspection(filtered[0].id);
  }
}

function onChangeInspectorSortMode(sortMode) {
  inspectorSortMode = sortMode || 'status';
  populateQuickSlipSelect(currentInspectedSlipId);
  renderSidebarListForInspector();
}

function populateQuickSlipSelect(activeSlipId) {
  renderInspectorFilterControls();
  const sel = document.getElementById('inspectorQuickSlipSelect');
  if (!sel) return;
  const allSlips = appState.slips || [];
  if (allSlips.length === 0) {
    sel.innerHTML = '<option value="">-- ไม่มีบิลในงวดนี้ --</option>';
    return;
  }
  const slips = getFilteredAndSortedInspectorSlips();
  if (slips.length === 0) {
    sel.innerHTML = '<option value="">-- ไม่พบบิลตามตัวกรองนี้ --</option>';
    return;
  }

  const renderOption = s =>
    `<option value="${escapeHtml(s.id)}">${escapeHtml(formatInspectorSlipOptionLabel(s))}</option>`;

  if (inspectorSortMode === 'customer') {
    const groups = new Map();
    for (const s of slips) {
      const name = s.customerName || 'ลูกค้า';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(s);
    }
    sel.innerHTML = Array.from(groups.entries())
      .map(([name, list]) => {
        const ready = list.filter(x => getInspectorSlipStatusCategory(x) === 'ready').length;
        const pend = list.filter(x => getInspectorSlipStatusCategory(x) === 'pending_ai').length;
        const ver = list.filter(x => getInspectorSlipStatusCategory(x) === 'verified').length;
        const summary = [];
        if (ready > 0) summary.push(`รอตรวจ ${ready}`);
        if (pend > 0) summary.push(`รอ AI ${pend}`);
        if (ver > 0) summary.push(`เสร็จ ${ver}`);
        return `<optgroup label="${escapeHtml(`👤 ${name} (${summary.join(' • ')})`)}">${list.map(renderOption).join('')}</optgroup>`;
      })
      .join('');
  } else if (inspectorSortMode === 'status' && inspectorStatusFilter === 'all') {
    const readyList = slips.filter(s => getInspectorSlipStatusCategory(s) === 'ready');
    const pendingList = slips.filter(s => getInspectorSlipStatusCategory(s) === 'pending_ai');
    const verifiedList = slips.filter(s => getInspectorSlipStatusCategory(s) === 'verified');
    const groupsHtml = [];
    if (readyList.length > 0) {
      groupsHtml.push(`<optgroup label="🟡 รอตรวจ/ยืนยัน (${readyList.length} ใบ)">${readyList.map(renderOption).join('')}</optgroup>`);
    }
    if (pendingList.length > 0) {
      groupsHtml.push(`<optgroup label="🤖 กำลังรอ AI อ่าน (${pendingList.length} ใบ)">${pendingList.map(renderOption).join('')}</optgroup>`);
    }
    if (verifiedList.length > 0) {
      groupsHtml.push(`<optgroup label="✅ ตรวจเสร็จแล้ว / ใน Pool (${verifiedList.length} ใบ)">${verifiedList.map(renderOption).join('')}</optgroup>`);
    }
    sel.innerHTML = groupsHtml.join('');
  } else {
    sel.innerHTML = slips.map(renderOption).join('');
  }

  if (activeSlipId && slips.some(s => s.id === activeSlipId)) {
    sel.value = activeSlipId;
  }
}

function applyInspectorLayoutUI(slip) {
  const { maxCol, sheetRows } = getSlipGridMetrics(slip);
  const paperMode = isEffectivePaperView(maxCol);
  const sidebarShown = inspectorSidebarOpen === null ? false : inspectorSidebarOpen;

  const root = document.getElementById('inspectorLayoutRoot');
  if (root) {
    root.classList.toggle('paper-view-mode', paperMode);
    root.classList.toggle('sidebar-hidden', !sidebarShown);
  }

  document.body.classList.toggle('inspector-fs', inspectorFullscreen);

  const btnView = document.getElementById('btnInspectorViewMode');
  if (btnView) {
    btnView.textContent = paperMode ? '◫ วางซ้าย–ขวา (แบบเดิม)' : '⬆️⬇️ วางบน–ล่าง';
    btnView.classList.toggle('btn-primary', paperMode);
    btnView.classList.toggle('btn-outline', !paperMode);
  }

  const btnSidebar = document.getElementById('btnToggleInspectorSidebar');
  if (btnSidebar) {
    btnSidebar.textContent = sidebarShown ? '◀ ซ่อนรายชื่อบิล' : '📋 รายชื่อบิล';
    btnSidebar.classList.toggle('btn-primary', sidebarShown);
    btnSidebar.classList.toggle('btn-outline', !sidebarShown);
  }

  const btnFs = document.getElementById('btnInspectorFullscreen');
  if (btnFs) {
    btnFs.textContent = inspectorFullscreen ? '✖ ออกจากเต็มจอ' : '⛶ เต็มจอ';
    btnFs.classList.toggle('btn-primary', inspectorFullscreen);
    btnFs.classList.toggle('btn-outline', !inspectorFullscreen);
  }

  const btnWhite = document.getElementById('btnPaperWhiteTheme');
  if (btnWhite) {
    btnWhite.textContent = paperWhiteTheme ? '🌙 โทนมืด' : '📃 สีกระดาษขาว';
    btnWhite.classList.toggle('btn-primary', paperWhiteTheme);
    btnWhite.classList.toggle('btn-outline', !paperWhiteTheme);
  }

  const gridEl = document.getElementById('paperGridContainer');
  if (gridEl) {
    gridEl.classList.toggle('paper-sheet-mode', paperMode);
    gridEl.classList.toggle('paper-sheet-white', paperWhiteTheme);
  }

  const metaBar = document.getElementById('paperSheetMetaBar');
  if (metaBar) {
    if (paperMode && slip) {
      metaBar.classList.remove('hidden');
      metaBar.classList.toggle('paper-sheet-white', paperWhiteTheme);
      metaBar.innerHTML = `
        <span>📄 <strong>ผู้ส่ง:</strong> ${escapeHtml(slip.customerName || '-')} &nbsp;|&nbsp; <strong>แผ่นที่:</strong> ${escapeHtml(slip.sheetPage || String(slip.roundNumber || 1))} &nbsp;|&nbsp; <strong>วันที่:</strong> ${escapeHtml(slip.sheetDate || '-')}</span>
        <span>📐 ตาราง <strong>${maxCol} คอลัมน์ × ${sheetRows} แถว</strong> &nbsp;|&nbsp; ยอดรวม <strong style="color:var(--gold);">${(slip.totalMoney || 0).toLocaleString()} ฿</strong></span>
      `;
    } else {
      metaBar.classList.add('hidden');
    }
  }
}

function findFallbackRawTextFromChats(slip) {
  if (!slip) return '';
  if (typeof slip.rawText === 'string' && slip.rawText.trim()) return slip.rawText;
  const chats = (appState.lineChats || []).filter(
    c => c.sender === 'customer' && c.type === 'text' && c.customerName === slip.customerName && c.text
  );
  if (chats.length === 0) return '';
  const exact = chats.find(c => c.timestamp === slip.createdAt);
  if (exact) return String(exact.text);
  const tsSlip = new Date(slip.createdAt).getTime();
  if (!Number.isFinite(tsSlip)) return '';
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
  return best ? String(best.text) : '';
}

function getActiveInspectorRawText(slip) {
  if (!slip) return '';
  const raw = findFallbackRawTextFromChats(slip);
  if (raw) return raw;
  const parsedLines = (slip.items || [])
    .filter(it => !it.isEmpty && (it.numText || it.amtText))
    .map(it => `${it.numText || ''}${it.amtText ? ` = ${it.amtText}` : ''}`);
  return parsedLines.join('\n');
}

async function copyInspectorRawText() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip) return;
  const txt = getActiveInspectorRawText(slip);
  if (!txt) {
    showToast('ไม่มีข้อความดิบให้คัดลอกครับ');
    return;
  }
  try {
    await navigator.clipboard.writeText(txt);
    showToast('📋 คัดลอกข้อความดิบจาก LINE เรียบร้อยแล้ว!');
  } catch {
    showToast('ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาลากคลุมข้อความแล้วกด Ctrl+C ครับ');
  }
}

function openInspectorSenderInLineInbox() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip || !slip.customerName) return;
  switchTab('tab-line');
  if (typeof selectLineInboxCustomer === 'function') {
    selectLineInboxCustomer(slip.customerName);
  }
}

async function reparseInspectorRawText() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip) return;
  const btn = document.getElementById('btnReparseRawText');
  const prevLabel = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ กำลังแปลง...';
  }
  try {
    const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}/reparse-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'แปลงข้อความใหม่ไม่สำเร็จ'}`);
      return;
    }
    await fetchAppState();
    selectSlipForInspection(slip.id);
    const updated = data.slip || {};
    showToast(
      `🔄 แปลงข้อความใหม่สำเร็จ: ${updated.totalItems || 0} รายการ รวม ${(updated.totalMoney || 0).toLocaleString()} ฿`
    );
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการเชื่อมต่อ: ${err?.message || err}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel || '🔄 แปลงข้อความใหม่';
    }
  }
}

function formatEchoCategoryTagClient(item) {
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

function buildSlipEchoMessageClient(slip) {
  if (!slip) return '';
  const drawTitle = appState.currentDraw?.title || '-';
  const rules = appState.currentDraw?.restrictedNumbers || [];
  const slipMs = new Date(slip.createdAt || Date.now()).getTime();
  const activeItems = (slip.items || []).filter(i => !i.isEmpty && !i.excluded && i.baseNumber);
  const excludedCount = (slip.items || []).filter(i => !i.isEmpty && i.excluded).length;
  const restrictedHits = [];

  const lines = activeItems.map((it, idx) => {
    const tag = formatEchoCategoryTagClient(it);
    const numDisp = String(it.numText || it.baseNumber || '').trim();
    const cleanAmt = String(it.amtText || '').trim();
    const moneyNum = Number(it.rowTotalMoney) || 0;
    const pricePart = cleanAmt && cleanAmt !== String(moneyNum)
      ? `${cleanAmt} = ${moneyNum.toLocaleString()} ฿`
      : `= ${moneyNum.toLocaleString()} ฿`;

    const rule = rules.find(r => r.number === it.baseNumber);
    let restTag = '';
    if (rule) {
      const startMs = new Date(rule.announcedAt).getTime();
      const expMs = rule.expiresAt ? new Date(rule.expiresAt).getTime() : NaN;
      const inWindow =
        (!Number.isFinite(startMs) || slipMs >= startMs) &&
        (!Number.isFinite(expMs) || slipMs < expMs);
      if (inWindow) {
        const pct = rule.payoutPercent ?? 50;
        restTag = ` 🔒อั้น ${pct}%`;
        restrictedHits.push(`${it.baseNumber} (${pct}%)`);
      }
    }
    return `${idx + 1}. ${numDisp} [${tag}] ${pricePart}${restTag}`;
  });

  const uniqueHits = Array.from(new Set(restrictedHits));
  const cumTotal = (appState.slips || [])
    .filter(s => s.customerName === slip.customerName && !s.isTrainingOnly && s.status !== 'cancelled')
    .reduce((sum, s) => sum + (Number(s.totalMoney) || 0), 0);

  return [
    `✅ ทวนบิลรอบที่ ${slip.roundNumber || 1} (${drawTitle})`,
    `📋 ทวนเลขและราคา (${activeItems.length} รายการ${excludedCount > 0 ? ` • ตัดออก ${excludedCount}` : ''}):`,
    ...lines,
    '-------------------',
    `💰 รวมรอบนี้: ${(Number(slip.totalMoney) || 0).toLocaleString()} บาท`,
    uniqueHits.length > 0
      ? `🔒 เลขอั้นในรอบนี้: ${uniqueHits.join(', ')}`
      : `🟢 เรทจ่าย: จ่ายเต็ม 100%`,
    `📊 ยอดสะสมรวม = ${cumTotal.toLocaleString()} บาท`,
    '(ตรวจสอบเลขและยอด หากไม่ครบแจ้งทักกลับได้เลยครับ)'
  ].join('\n');
}

async function sendCurrentSlipEchoToCustomer() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip) return;
  const text = buildSlipEchoMessageClient(slip);
  if (!text) {
    showToast('⚠️ ไม่มีรายการตัวเลขที่ใช้งานอยู่ในบิลนี้');
    return;
  }

  const canPushLine = Boolean(appState.lineReplyTargets?.[slip.customerName]) && canAccessTab('tab-line');
  if (canPushLine) {
    const ok = confirm(
      `ส่งข้อความทวนเลขและราคา (${slip.totalItems || 0} รายการ • ${(Number(slip.totalMoney) || 0).toLocaleString()} บาท) ให้ "${slip.customerName}" ทาง LINE ตอนนี้เลยไหม?`
    );
    if (!ok) return;

    const btn = document.getElementById('btnSendSlipEchoToLine');
    const prevLabel = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ กำลังส่ง...';
    }
    try {
      const res = await fetch('/api/line/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drawId: appState.currentDrawId,
          customerName: slip.customerName,
          text
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        showToast(`❌ ${data.error || 'ส่งข้อความไป LINE ไม่สำเร็จ'}`);
        return;
      }
      await fetchAppState();
      showToast(`📤 ส่งทวนเลขและราคาให้ "${slip.customerName}" ทาง LINE เรียบร้อย!`);
    } catch (err) {
      showToast(`❌ เกิดข้อผิดพลาดในการเชื่อมต่อ: ${err?.message || err}`);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevLabel || '📤 ส่งทวนเลขให้ลูกค้า';
      }
    }
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    showToast(`📋 คัดลอกข้อความทวนเลข (${slip.totalItems || 0} รายการ) แล้ว — นำไปวางส่งในแชทได้เลย!`);
  } catch {
    window.prompt('คัดลอกข้อความทวนเลขด้านล่าง:', text);
  }
}

let inspectorWarnDrawerOpen = false;

function toggleInspectorWarnDrawer() {
  inspectorWarnDrawerOpen = !inspectorWarnDrawerOpen;
  const drawer = document.getElementById('validationWarnDrawer');
  const btn = document.getElementById('btnToggleWarnDrawer');
  if (drawer) drawer.classList.toggle('hidden', !inspectorWarnDrawerOpen);
  if (btn) {
    const cnt = btn.dataset.warnCount || '0';
    btn.textContent = inspectorWarnDrawerOpen
      ? '▴ พับรายละเอียด'
      : `▾ ดูรายละเอียดทั้ง ${cnt} จุด`;
  }
}

function selectSlipForInspection(slipId, highlightCol = null, highlightRow = null) {
  const slipChanged = currentInspectedSlipId !== slipId;
  currentInspectedSlipId = slipId;
  if (slipChanged) {
    lastFocusedInspectorCell = null;
    inspectorWarnDrawerOpen = false;
  }
  if (slipChanged && isCalibratingTableBox) {
    isCalibratingTableBox = false;
    calibDraftBox = null;
    const calibBar = document.getElementById('tableBoxCalibrationBar');
    if (calibBar) calibBar.classList.add('hidden');
  }
  const allInspectableSlips = [...(appState.slips || [])];
  const slip = allInspectableSlips.find(s => s.id === slipId);
  if (!slip) return;

  const { maxCol, sheetRows, tableQuad, tableMids, colSplits } = getSlipGridMetrics(slip);
  populateQuickSlipSelect(slip.id);
  applyInspectorLayoutUI(slip);
  const btnRestore = document.getElementById('btnRestoreOriginalPhoto');
  if (btnRestore) {
    btnRestore.classList.toggle('hidden', !Boolean(slip.isFlattened && slip.originalImageUrl));
  }

  currentInspectorRunner = slip.customerName;
  const learnInput = document.getElementById('learnCustomerInput');
  if (learnInput) learnInput.value = slip.customerName;

  renderSidebarListForInspector();
  renderLearnedRules();

  const imgEl = document.getElementById('inspectorImage');
  const emptyPhotoEl = document.getElementById('inspectorPhotoEmpty');
  const leftTitleEl = document.getElementById('inspectorLeftTitle');
  const photoZoomCtrls = document.getElementById('inspectorPhotoZoomControls');
  const rawTextCtrls = document.getElementById('inspectorRawTextControls');
  const photoViewportEl = document.getElementById('photoViewport');
  const canvasWrapEl = document.getElementById('photoCanvasWrap');
  const rawViewerEl = document.getElementById('inspectorRawTextViewer');
  const btnReOcrEl = document.getElementById('btnReOcrSlip');
  const btnReOcrProEl = document.getElementById('btnReOcrSlipPro');
  currentInspectorRotation = ((Number(slip.rotationDeg) || 0) % 360 + 360) % 360;

  if (slip.imageUrl) {
    if (leftTitleEl) leftTitleEl.textContent = '📷 รูปกระดาษโพยต้นฉบับ';
    if (photoZoomCtrls) photoZoomCtrls.classList.remove('hidden');
    if (rawTextCtrls) rawTextCtrls.classList.add('hidden');
    if (photoViewportEl) photoViewportEl.classList.remove('raw-text-mode');
    if (canvasWrapEl) canvasWrapEl.classList.remove('hidden');
    if (rawViewerEl) {
      rawViewerEl.classList.add('hidden');
      rawViewerEl.innerHTML = '';
    }
    if (btnReOcrEl) btnReOcrEl.classList.remove('hidden');
    if (btnReOcrProEl) btnReOcrProEl.classList.remove('hidden');

    imgEl.style.transform = '';
    imgEl.style.display = '';
    imgEl.src = slip.imageUrl;
    if (emptyPhotoEl) emptyPhotoEl.classList.add('hidden');
    if (currentInspectorRotation !== 0) {
      const expectedSlipId = slip.id;
      const degToApply = currentInspectorRotation;
      rotateBase64Image90(slip.imageUrl, degToApply).then(rotatedUrl => {
        if (currentInspectedSlipId === expectedSlipId && rotatedUrl && rotatedUrl.startsWith('data:image/')) {
          imgEl.src = rotatedUrl;
        }
      });
    }
  } else {
    imgEl.removeAttribute('src');
    imgEl.style.display = 'none';
    if (emptyPhotoEl) emptyPhotoEl.classList.add('hidden');

    if (leftTitleEl) leftTitleEl.textContent = '💬 ข้อความต้นฉบับจาก LINE (Raw Data)';
    if (photoZoomCtrls) photoZoomCtrls.classList.add('hidden');
    if (rawTextCtrls) rawTextCtrls.classList.remove('hidden');
    if (photoViewportEl) photoViewportEl.classList.add('raw-text-mode');
    if (canvasWrapEl) canvasWrapEl.classList.add('hidden');
    if (btnReOcrEl) btnReOcrEl.classList.add('hidden');
    if (btnReOcrProEl) btnReOcrProEl.classList.add('hidden');

    const exactRawText = findFallbackRawTextFromChats(slip);
    if (rawViewerEl) {
      rawViewerEl.classList.remove('hidden');
      if (exactRawText) {
        const rawLines = exactRawText.split(/\r?\n/);
        rawViewerEl.innerHTML = `
          <div class="raw-text-header">
            <span>💬 ส่งโดย <strong style="color:var(--text-main);">${escapeHtml(slip.customerName)}</strong></span>
            <span>${formatThaiDateTime(slip.createdAt)} • ${rawLines.length} บรรทัด</span>
          </div>
          <div class="raw-text-body">
            ${rawLines
              .map(
                (line, idx) => `
              <div class="raw-text-line">
                <span class="raw-text-ln">${idx + 1}</span>
                <span class="raw-text-content">${escapeHtml(line) || '&nbsp;'}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `;
      } else {
        const parsedItems = (slip.items || []).filter(it => !it.isEmpty && (it.numText || it.amtText));
        rawViewerEl.innerHTML = `
          <div class="raw-text-header">
            <span>💬 ส่งโดย <strong style="color:var(--text-main);">${escapeHtml(slip.customerName)}</strong></span>
            <span>${formatThaiDateTime(slip.createdAt)}</span>
          </div>
          <div class="raw-text-empty-note">
            ไม่พบข้อความแชท LINE ดิบต้นฉบับของบิลนี้ในประวัติแชท — แสดงค่าที่ระบบอ่านได้แทนครับ:
          </div>
          <div class="raw-text-body">
            ${parsedItems
              .map(
                (it, idx) => `
              <div class="raw-text-line">
                <span class="raw-text-ln">${idx + 1}</span>
                <span class="raw-text-content">${escapeHtml(`${it.numText || ''} = ${it.amtText || ''}`)}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `;
      }
    }
  }
  document.getElementById('inspectorMetaText').textContent =
    `👤 ${slip.customerName} | 📌 รอบที่ ${slip.roundNumber || 1} (${formatThaiDateTime(slip.createdAt)}) | ยอดบิล: ${slip.totalMoney.toLocaleString()}฿`;

  const btnVerify = document.getElementById('btnVerifySlip');
  const btnVerifyNext = document.getElementById('btnVerifyAndNextSlip');
  const btnUnverify = document.getElementById('btnUnverifySlip');
  if (btnVerify) {
    if (isPendingOcrSlip(slip)) {
      btnVerify.disabled = true;
      btnVerify.textContent = '⏳ รออ่าน OCR ก่อนยืนยัน';
      btnVerify.className = 'btn btn-outline btn-sm';
    } else if (slip.humanApproved) {
      btnVerify.disabled = false;
      btnVerify.textContent = '✅ อยู่ใน Pool แล้ว (อัปเดตซ้ำ)';
      btnVerify.className = 'btn btn-outline btn-sm';
    } else {
      btnVerify.disabled = false;
      btnVerify.textContent = '✅ ยืนยัน & นำเข้า Pool';
      btnVerify.className = 'btn btn-success btn-sm';
    }
  }
  if (btnVerifyNext) {
    btnVerifyNext.disabled = isPendingOcrSlip(slip);
  }
  const btnEcho = document.getElementById('btnSendSlipEchoToLine');
  if (btnEcho) {
    const activeCount = (slip.items || []).filter(i => !i.isEmpty && !i.excluded && i.baseNumber).length;
    btnEcho.disabled = isPendingOcrSlip(slip) || activeCount === 0;
  }
  if (btnUnverify) {
    btnUnverify.classList.toggle('hidden', !slip.humanApproved);
  }
  updateInspectorBatchCleanBtn();

  const banner = document.getElementById('validationSummaryBanner');
  const warnItems = (slip.items || []).filter(
    i => !i.excluded && (i.needsReview || (i.warnings && i.warnings.length > 0))
  );
  const excludedItems = (slip.items || []).filter(i => !i.isEmpty && i.excluded);
  const excludedMoney = Math.round(excludedItems.reduce((s, i) => s + (i.rowTotalMoney || 0), 0) * 100) / 100;
  const excludedBadgeHtml = excludedItems.length > 0
    ? `<span class="val-excluded-pill">🚫 ขีดฆ่าไม่เข้า Pool ${excludedItems.length} แถว (-${excludedMoney.toLocaleString()}฿)</span>`
    : '';
  const subtotalMismatches = (slip.columnSubtotalChecks || []).filter(c => !c.isMatch);
  const mismatchHtml = subtotalMismatches.length > 0
    ? `<div style="margin-top:6px;padding:6px 8px;border-radius:6px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.45);color:#fca5a5;">
        <strong>🚨 ยอด "รวม" ท้ายคอลัมน์ไม่ตรงกับที่เขียนในกระดาษ ${subtotalMismatches.length} คอลัมน์:</strong>
        ${subtotalMismatches.map(m => `คอลัมน์ ${m.col} (ระบบ ${m.calculatedTotal.toLocaleString()}฿ vs ใบเขียน ${m.writtenTotal.toLocaleString()}฿, ต่าง ${m.diff > 0 ? '+' : ''}${m.diff.toLocaleString()}฿)`).join(' • ')}
      </div>`
    : '';

  if (lastManualDrawerSlipId !== slip.id) {
    lastManualDrawerSlipId = slip.id;
    const manualInput = document.getElementById('inspectorManualTextInput');
    if (manualInput) manualInput.value = '';
    toggleInspectorManualDrawer(false);
  }
  if (isPendingOcrSlip(slip)) {
    const agStatus = appState.antigravityStatus || {};
    if (!agStatus.online && !agStatus.hasApiKey) {
      banner.className = 'validation-banner warn';
      banner.innerHTML = `
        <div>
          <strong>⚠️ ยังไม่ได้ตั้งค่า Gemini API Key (ระบบจึงยังไม่สามารถอ่านลายมือจากรูปจริงใบนี้ได้)</strong>
          <div style="margin-top:3px;">ไปที่แท็บ <strong>7. ตั้งค่า & ประวัติ Log ➔ 2. โมเดล AI & รหัส API</strong> เพื่อใส่ Gemini API Key แล้วหมุนรูปให้ตั้งตรงจากนั้นกดปุ่ม <strong>"🤖 อ่านโพยนี้ใหม่"</strong> ด้านบน หรือกดคีย์เลขด้วยมือได้เลยครับ</div>
          <div style="margin-top:6px;">
            <button type="button" class="btn btn-primary btn-sm" onclick="toggleInspectorManualDrawer(true)">⌨️ ไม่รอ AI — คีย์ตัวเลขด้วยมือทันที</button>
          </div>
        </div>
        <span style="font-family:var(--font-mono);font-weight:700;white-space:nowrap;">🔑 รอใส่ Gemini API Key</span>
      `;
    } else {
      banner.className = 'validation-banner ai';
      banner.innerHTML = `
        <div>
          <strong>🤖 บิลนี้อยู่ในคิวรอระบบอ่านลายมือ... (หรือหมุนรูปให้ตั้งตรงแล้วกด "🤖 อ่านโพยนี้ใหม่" ด้านบนได้ทันที)</strong>
          <div style="margin-top:6px;">
            <button type="button" class="btn btn-primary btn-sm" onclick="toggleInspectorManualDrawer(true)">⌨️ ไม่รอ AI — คีย์ตัวเลขด้วยมือทันที</button>
          </div>
        </div>
        <span style="font-family:var(--font-mono);font-weight:700;white-space:nowrap;">⏳ รอการอ่านตัวเลข</span>
      `;
    }
  } else if (warnItems.length > 0 || subtotalMismatches.length > 0) {
    banner.className = 'validation-banner warn has-warn-drawer';
    const warnPillsHtml = warnItems
      .map(w => {
        const msg =
          w.warnings && w.warnings.length > 0
            ? w.warnings.join(', ')
            : w.note || 'ตรวจพบรอยขีดฆ่า/ตัวเลขไม่ชัดเจน กรุณาตรวจสอบกับรูปจริง';
        const colN = Number(w.col) || 1;
        const rowN = Number(w.row) || 1;
        return `<button type="button" class="val-warn-pill" title="${escapeHtml(msg)}" onclick="focusInspectorCell(${colN}, ${rowN})">📍 ค.${colN} แถว ${rowN} (${escapeHtml(w.numText)}=${escapeHtml(w.amtText)})</button>`;
      })
      .join('');
    const warnDrawerHtml = warnItems
      .map(w => {
        const msg =
          w.warnings && w.warnings.length > 0
            ? w.warnings.join(', ')
            : w.note || 'ตรวจพบรอยขีดฆ่า/ตัวเลขไม่ชัดเจน กรุณาตรวจสอบกับรูปจริง';
        const colN = Number(w.col) || 1;
        const rowN = Number(w.row) || 1;
        return `<div class="val-warn-drawer-item" onclick="focusInspectorCell(${colN}, ${rowN})"><strong>📍 ค.${colN} แถว ${rowN} (${escapeHtml(w.numText)}=${escapeHtml(w.amtText)}):</strong> ${escapeHtml(msg)}</div>`;
      })
      .join('');
    banner.innerHTML = `
      <div class="val-banner-top">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          ${warnItems.length > 0 ? `<strong>⚠️ พบจุดที่ควรเช็ค ${warnItems.length} จุด</strong>` : `<strong>⚠️ ตรวจสอบยอดรวมคอลัมน์</strong>`}
          ${warnItems.length > 0 ? `<button type="button" id="btnToggleWarnDrawer" data-warn-count="${warnItems.length}" class="val-toggle-btn" onclick="toggleInspectorWarnDrawer()">${inspectorWarnDrawerOpen ? '▴ พับรายละเอียด' : `▾ ดูรายละเอียดทั้ง ${warnItems.length} จุด`}</button>` : ''}
          ${excludedBadgeHtml}
        </div>
        <span style="font-family:var(--font-mono);font-weight:700;white-space:nowrap;">ยอดรวมใบนี้: ${slip.totalMoney.toLocaleString()} ฿</span>
      </div>
      ${warnItems.length > 0 ? `<div class="val-banner-pills">${warnPillsHtml}</div>` : ''}
      ${warnItems.length > 0 ? `<div id="validationWarnDrawer" class="val-warn-drawer ${inspectorWarnDrawerOpen ? '' : 'hidden'}">${warnDrawerHtml}</div>` : ''}
      ${mismatchHtml}
    `;
  } else if (slip.humanApproved) {
    banner.className = 'validation-banner ok';
    banner.innerHTML = `
      <div>
        <strong>✅ คนตรวจยืนยันความถูกต้องแล้ว (Human Approved โดย ${escapeHtml(slip.approvedBy || 'แอดมิน')}${slip.approvedAt ? ` เมื่อ ${formatThaiDateTime(slip.approvedAt)}` : ''}) — ผ่านกฎคณิตศาสตร์ครบทุกแถว (${slip.totalItems} รายการ):</strong>
        กฎ ×6 (เลขไม่ซ้ำ/หาร 6 ลงตัว) • กฎ ×3 (เลขเบิ้ล/หาร 3 ลงตัว) • กฎพหูคูณ 11 บาท ถูกต้อง 100%
        ${excludedBadgeHtml ? `<div style="margin-top:4px;">${excludedBadgeHtml}</div>` : ''}
      </div>
      <span style="font-family:var(--font-mono);font-weight:700;white-space:nowrap;">ยอดรวมใบนี้: ${slip.totalMoney.toLocaleString()} ฿</span>
    `;
  } else {
    banner.className = 'validation-banner ai';
    banner.innerHTML = `
      <div>
        <strong>🤖 AI อ่านและตรวจกฎคณิตศาสตร์ 4 ชั้นผ่านอัตโนมัติครบ ${slip.totalItems} รายการ:</strong>
        (ยังไม่ได้กดยืนยันโดยคน — กรุณาตรวจทานแล้วกดปุ่ม <strong>"✅ ยืนยันยอดบิลรอบนี้"</strong> ด้านบน)
        ${excludedBadgeHtml ? `<div style="margin-top:4px;">${excludedBadgeHtml}</div>` : ''}
      </div>
      <span style="font-family:var(--font-mono);font-weight:700;white-space:nowrap;">ยอดรวมใบนี้: ${slip.totalMoney.toLocaleString()} ฿</span>
    `;
  }

  // วาดกรอบชี้ตำแหน่งที่มีปัญหาบนรูปกระดาษโพยต้นฉบับ (SVG Polygon โค้งตามกรอบ 8 จุด & เส้นแบ่งคอลัมน์จริง)
  const gridOverlayEl = document.getElementById('gridOverlay4x30');
  if (gridOverlayEl) {
    const colLinesSvg = colSplits
      .slice(1, -1)
      .map(u => {
        const pts = sampleCurvePath(tableQuad, tableMids, 'u', u, 14);
        return `<polyline points="${svgPtsStr(pts)}" fill="none" stroke="rgba(245,158,11,0.88)" stroke-width="2" stroke-dasharray="6 4" vector-effect="non-scaling-stroke" />`;
      })
      .join('');
    const colLabelsHtml = Array.from({ length: maxCol }, (_, idx) => {
      const uMid = (colSplits[idx] + colSplits[idx + 1]) / 2;
      const pt = coonsPoint(tableQuad, tableMids, uMid, 0);
      return `<div class="calib-col-tag" style="left:${(pt[0] / 10).toFixed(2)}%;top:${(pt[1] / 10).toFixed(2)}%;">ค.${idx + 1}</div>`;
    }).join('');
    gridOverlayEl.innerHTML = `
      <svg class="photo-markers-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        <polygon points="${svgPtsStr(sampleQuadPerimeter(tableQuad, tableMids, 12))}" fill="none" stroke="rgba(249,115,22,0.9)" stroke-width="2.2" vector-effect="non-scaling-stroke" />
        ${colLinesSvg}
      </svg>
      ${colLabelsHtml}
    `;
  }

  renderIssueMarkersWithMesh(slip, tableQuad, tableMids, colSplits);
  renderTableBoxCalibrator();

  const container = document.getElementById('paperGridContainer');
  const paperMode = isEffectivePaperView(maxCol);
  const cols = Array.from({ length: maxCol }, (_, idx) => idx + 1);
  if (container) {
    if (paperMode) {
      container.style.gridTemplateColumns = `repeat(${maxCol}, minmax(162px, 1fr))`;
    } else {
      container.style.gridTemplateColumns =
        maxCol > 4 ? 'repeat(auto-fit, minmax(192px, 1fr))' : '';
    }
  }

  container.innerHTML = cols
    .map(colNum => {
      const colItems = (slip.items || []).filter(i => (i.col || 1) === colNum);
      const maxRowInCol = colItems.reduce((m, it) => Math.max(m, Number(it.row) || 1), 1);
      const isPending = isPendingOcrSlip(slip);
      const maxRows = paperMode
        ? sheetRows
        : (slip.isGrid4x30 && maxCol === 4 && sheetRows >= 25
            ? Math.max(30, maxRowInCol)
            : Math.max(maxRowInCol, colItems.length, isPending && colItems.length === 0 ? 5 : 1));
      const sampleColItem = colItems.find(i => i.colHeader || i.categoryHint) || {};
      const colHint = sampleColItem.categoryHint || '3_top';
      const colHeaderLabel = sampleColItem.colHeader
        ? sampleColItem.colHeader
        : colHint === '3_head'
          ? 'หัวที่ 1'
          : colHint === '3_tail'
            ? 'ท้ายที่ 1'
            : colHint === '3_four_times'
              ? '4 ครั้ง'
              : colHint === '3_toad_head'
              ? 'โต๊ดหัว'
              : colHint === '3_toad_tail'
                ? 'โต๊ดท้าย'
                : colHint === '3_toad'
                  ? 'โต๊ด ห.ท.1'
                  : colHint === '2_bottom'
                    ? '2 ล่าง'
                    : colHint === '2_top'
                      ? '2 บน'
                      : colHint === '2_bottom_top'
                        ? 'ล.บ'
                        : 'ห.ท.1';
      const rowsHtml = [];
      let colTotal = 0;
      let colExcludedCount = 0;

      for (let rIdx = 1; rIdx <= maxRows; rIdx++) {
        const item = colItems.find(i => i.row === rIdx) || {
          col: colNum,
          row: rIdx,
          colHeader: sampleColItem.colHeader || '',
          categoryHint: sampleColItem.categoryHint || '3_top',
          numText: '',
          amtText: '',
          rowTotalMoney: 0,
          warnings: [],
          needsReview: false,
          excluded: false
        };
        const isExcluded = Boolean(item.excluded);
        if (isExcluded) {
          if (!item.isEmpty && (item.numText || item.amtText)) colExcludedCount += 1;
        } else {
          colTotal += item.rowTotalMoney || 0;
        }

        const hasIssue = !isExcluded && Boolean(
          item.needsReview || (item.warnings && item.warnings.length > 0)
        );

        if (showWarningsOnlyInInspector && !hasIssue) continue;

        const isHighlighted = highlightCol === colNum && highlightRow === rIdx;
        const rowClass = `${isExcluded ? 'row-excluded' : ''} ${hasIssue || (isHighlighted && !isExcluded) ? 'row-warn' : ''}`.trim();
        const warnMessages =
          !isExcluded && item.warnings && item.warnings.length > 0
            ? item.warnings
            : !isExcluded && item.needsReview
              ? [item.note || 'ตรวจพบรอยขีดฆ่า/เขียนทับตรงกลางช่องจำนวนเงิน กรุณาตรวจสอบกับรูปจริง']
              : [];

        const numValStr = String(item.numText || '');
        const amtValStr = String(item.amtText || '');
        const hasContent = Boolean(numValStr || amtValStr);
        const numSizeCls = numValStr.length >= 7 ? 'cell-xlong' : numValStr.length >= 5 ? 'cell-long' : '';
        const amtSizeCls = amtValStr.length >= 10 ? 'cell-xlong' : amtValStr.length >= 7 ? 'cell-long' : '';
        const excludeActionHtml =
          hasContent || isExcluded
            ? `<button type="button" class="row-exclude-btn ${isExcluded ? 'is-excluded' : ''}" title="${isExcluded ? 'ยกเลิกขีดฆ่า — นำเลขนี้กลับเข้า Pool' : 'ขีดฆ่า — ไม่นำเลขนี้เข้า Pool'}" onclick="toggleExcludeSlipRow(${colNum}, ${rIdx})">${isExcluded ? '↺' : '✕'}</button>`
            : '<span class="row-exclude-spacer"></span>';

        rowsHtml.push(`
          <div class="paper-row-item ${rowClass}" id="cell-${colNum}-${rIdx}">
            <span class="row-idx">${rIdx}</span>
            <input type="text" class="cell-input ${numSizeCls}" data-col="${colNum}" data-row="${rIdx}" data-field="numText"
              data-excluded="${isExcluded ? '1' : '0'}"
              data-col-header="${escapeHtml(item.colHeader || sampleColItem.colHeader || '')}"
              data-category-hint="${escapeHtml(item.categoryHint || sampleColItem.categoryHint || '3_top')}"
              value="${escapeHtml(numValStr)}" title="${escapeHtml(numValStr)}" placeholder="เลข"
              oninput="syncCellInputSizeClass(this)"
              onfocus="highlightActivePhotoCell(${colNum}, ${rIdx}, '${escapeJsArg(numValStr)}', '${escapeJsArg(amtValStr)}')"
              onkeydown="onPaperCellKeydown(event, ${colNum}, ${rIdx}, 'numText')"
              onchange="onCellEdit(${colNum}, ${rIdx})" />
            <input type="text" class="cell-input ${amtSizeCls}" data-col="${colNum}" data-row="${rIdx}" data-field="amtText"
              value="${escapeHtml(amtValStr)}" title="${escapeHtml(amtValStr)}" placeholder="ยอดเงิน"
              oninput="syncCellInputSizeClass(this)"
              onfocus="highlightActivePhotoCell(${colNum}, ${rIdx}, '${escapeJsArg(numValStr)}', '${escapeJsArg(amtValStr)}')"
              onkeydown="onPaperCellKeydown(event, ${colNum}, ${rIdx}, 'amtText')"
              onchange="onCellEdit(${colNum}, ${rIdx})" />
            ${excludeActionHtml}
            ${
              warnMessages.length > 0
                ? `<div class="row-warn-note">⚠️ ${escapeHtml(warnMessages.join(' | '))}</div>`
                : ''
            }
          </div>
        `);
      }

      const subEntry = (slip.columnSubtotalChecks || []).find(c => c.col === colNum) ||
        (() => {
          const raw = (slip.columnSubtotals || []).find(c => Number(c.col) === colNum);
          if (!raw || !(Number(raw.writtenTotal) > 0)) return null;
          const wt = Number(raw.writtenTotal);
          return { col: colNum, writtenTotal: wt, calculatedTotal: colTotal, diff: colTotal - wt, isMatch: colTotal === wt };
        })();
      const footerClass = subEntry ? (subEntry.isMatch ? 'footer-match' : 'footer-mismatch') : '';
      const subBtnClass = subEntry ? (subEntry.isMatch ? 'match' : 'mismatch') : '';
      const subBtnText = subEntry
        ? (subEntry.isMatch
            ? `✅ ตรงใบ (${subEntry.writtenTotal.toLocaleString()}฿)`
            : `⚠️ ใบเขียน ${subEntry.writtenTotal.toLocaleString()}฿ (ต่าง ${subEntry.diff > 0 ? '+' : ''}${subEntry.diff.toLocaleString()}฿)`)
        : '+ เทียบยอดรวมใบ';

      const colCatOptions = [
        { val: '3_top', hdr: 'ห.ท.1', label: 'ห.ท. (หัว-ท้าย)' },
        { val: '3_head', hdr: 'หัวที่ 1', label: 'หัวที่ 1 (ล้วน)' },
        { val: '3_tail', hdr: 'ท้ายที่ 1', label: 'ท้ายที่ 1 (ล้วน)' },
        { val: '3_four_times', hdr: '4 ครั้ง', label: '4 ครั้ง' },
        { val: '3_toad', hdr: 'โต๊ด ห.ท.1', label: 'โต๊ด ห.ท.' },
        { val: '3_toad_head', hdr: 'โต๊ดหัว', label: 'โต๊ดหัวล้วน' },
        { val: '3_toad_tail', hdr: 'โต๊ดท้าย', label: 'โต๊ดท้ายล้วน' },
        { val: '2_bottom_top', hdr: 'ล.บ.', label: 'ล.บ. (2 ตัว)' },
        { val: '2_top', hdr: '2 บน', label: '2 ตัวบน' },
        { val: '2_bottom', hdr: '2 ล่าง', label: '2 ตัวล่าง' }
      ];
      const currentSelectVal = colCatOptions.some(o => o.val === colHint) ? colHint : '3_top';
      const colSelectHtml = `<select class="col-category-select" title="เปลี่ยนประเภทของคอลัมน์นี้ทั้งแถว" onchange="onChangeColumnCategory(${colNum}, this.value)">${colCatOptions
        .map(o => `<option value="${o.val}" data-hdr="${escapeHtml(o.hdr)}" ${o.val === currentSelectVal ? 'selected' : ''}>${escapeHtml(o.label)}</option>`)
        .join('')}</select>`;

      return `
        <div class="paper-col-box">
          <div class="paper-col-header">
            <span>${paperMode ? `${colNum}. ${escapeHtml(colHeaderLabel)}` : `คอลัมน์ที่ ${colNum}`}</span>
            ${colSelectHtml}
          </div>
          <div class="paper-col-body" data-col-body="${colNum}">
            ${rowsHtml.join('') || '<div class="text-muted" style="padding:12px;text-align:center;">ไม่มีรายการในคอลัมน์นี้</div>'}
            <button type="button" class="btn-add-grid-row" onclick="addInspectorGridRow(${colNum})" title="เพิ่มแถวว่างต่อท้ายคอลัมน์นี้เพื่อคีย์เลขด้วยมือ">+ เพิ่มแถว</button>
          </div>
          <div class="paper-col-footer ${footerClass}">
            <div class="paper-col-footer-top">
              <span>${paperMode ? 'รวม' : `รวมคอลัมน์ ${colNum}:`}${colExcludedCount > 0 ? ` <small style="color:#ef4444;font-weight:600;">(ขีดฆ่า ${colExcludedCount})</small>` : ''}</span>
              <span>${colTotal.toLocaleString()} ฿</span>
            </div>
            <button type="button" class="col-subtotal-sub ${subBtnClass}" onclick="promptColumnWrittenTotal('${escapeJsArg(slip.id)}', ${colNum}, ${subEntry ? subEntry.writtenTotal : 0})" title="กรอกยอดรวมท้ายคอลัมน์ที่เขียนในกระดาษเพื่อตรวจเทียบ">
              ${subBtnText}
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  if (highlightCol && highlightRow) {
    setTimeout(() => {
      const el = document.getElementById(`cell-${highlightCol}-${highlightRow}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  }

  if (
    keepInspectorBlankRow &&
    keepInspectorBlankRow.slipId === slip.id &&
    Date.now() - keepInspectorBlankRow.ts < 2500
  ) {
    const targetCol = keepInspectorBlankRow.col;
    const colBody = document.querySelector(`.paper-col-body[data-col-body="${targetCol}"]`);
    const rowsInCol = colBody ? colBody.querySelectorAll('.paper-row-item') : [];
    const lastRowEl = rowsInCol.length > 0 ? rowsInCol[rowsInCol.length - 1] : null;
    const lastNum = lastRowEl ? lastRowEl.querySelector('.cell-input[data-field="numText"]')?.value?.trim() : 'x';
    const lastAmt = lastRowEl ? lastRowEl.querySelector('.cell-input[data-field="amtText"]')?.value?.trim() : 'x';
    if (lastNum || lastAmt) {
      addInspectorGridRow(targetCol, true);
    }
  } else if (keepInspectorBlankRow && keepInspectorBlankRow.slipId !== slip.id) {
    keepInspectorBlankRow = null;
  }
}

let lastManualDrawerSlipId = null;
let keepInspectorBlankRow = null;

function toggleInspectorManualDrawer(forceOpen = null) {
  const drawer = document.getElementById('inspectorManualEntryDrawer');
  const btn = document.getElementById('btnToggleManualEntry');
  if (!drawer) return;
  const shouldOpen = forceOpen === null ? drawer.classList.contains('hidden') : Boolean(forceOpen);
  drawer.classList.toggle('hidden', !shouldOpen);
  if (btn) btn.classList.toggle('active', shouldOpen);
  if (shouldOpen) {
    const ta = document.getElementById('inspectorManualTextInput');
    if (ta) ta.focus();
  }
}

async function submitInspectorManualText(mode = 'append') {
  const ta = document.getElementById('inspectorManualTextInput');
  const rawText = ta ? ta.value.trim() : '';
  if (!rawText) {
    showToast('❌ กรุณาพิมพ์ตัวเลขหรือข้อความโพยก่อนบันทึก', 'error');
    if (ta) ta.focus();
    return;
  }
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  if (!slip) {
    showToast('❌ กรุณาเลือกบิลที่ต้องการกรอกเลขก่อน', 'error');
    return;
  }
  if (mode === 'replace' && (slip.items || []).length > 0) {
    const ok = window.confirm(
      `ต้องการแทนที่ตัวเลขเดิมทั้งหมด (${slip.items.length} รายการ) ของ "${slip.customerName}" ด้วยรายการที่พิมพ์ใหม่หรือไม่?`
    );
    if (!ok) return;
  }

  const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}/manual-text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: rawText, mode })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    showToast(`❌ ${data.error || 'ไม่สามารถบันทึกรายการที่กรอกได้'}`, 'error');
    return;
  }
  if (ta) ta.value = '';
  toggleInspectorManualDrawer(false);
  await fetchAppState();
  selectSlipForInspection(slip.id);
  showToast(
    `✅ บันทึกเลขที่กรอกมือ +${data.addedCount || 0} รายการ (รวม ${(data.slip?.totalMoney || 0).toLocaleString()} ฿) แล้ว`
  );
}

function addInspectorGridRow(colNum = 1, preserveTs = false) {
  const colBody = document.querySelector(`.paper-col-body[data-col-body="${colNum}"]`);
  if (!colBody) return null;
  const emptyNotice = colBody.querySelector(':scope > .text-muted');
  if (emptyNotice) emptyNotice.remove();

  const existingInputs = Array.from(colBody.querySelectorAll(`.cell-input[data-col="${colNum}"][data-field="numText"]`));
  const nextRow = existingInputs.reduce((m, el) => Math.max(m, parseInt(el.getAttribute('data-row'), 10) || 0), 0) + 1;
  if (!preserveTs) {
    keepInspectorBlankRow = { slipId: currentInspectedSlipId, col: Number(colNum) || 1, createdRow: nextRow, ts: Date.now() };
  }
  const colBox = colBody.closest('.paper-col-box');
  const sel = colBox ? colBox.querySelector('.col-category-select') : null;
  const categoryHint = sel ? sel.value : '3_top';
  const colHeader = sel?.selectedOptions?.[0]?.getAttribute('data-hdr') || 'ห.ท.1';

  const rowEl = document.createElement('div');
  rowEl.className = 'paper-row-item';
  rowEl.id = `cell-${colNum}-${nextRow}`;
  rowEl.innerHTML = `
    <span class="row-idx">${nextRow}</span>
    <input type="text" class="cell-input" data-col="${colNum}" data-row="${nextRow}" data-field="numText"
      data-excluded="0"
      data-col-header="${escapeHtml(colHeader)}"
      data-category-hint="${escapeHtml(categoryHint)}"
      value="" title="" placeholder="เลข"
      oninput="syncCellInputSizeClass(this)"
      onfocus="highlightActivePhotoCell(${colNum}, ${nextRow}, '', '')"
      onkeydown="onPaperCellKeydown(event, ${colNum}, ${nextRow}, 'numText')"
      onchange="onCellEdit(${colNum}, ${nextRow})" />
    <input type="text" class="cell-input" data-col="${colNum}" data-row="${nextRow}" data-field="amtText"
      value="" title="" placeholder="ยอดเงิน"
      oninput="syncCellInputSizeClass(this)"
      onfocus="highlightActivePhotoCell(${colNum}, ${nextRow}, '', '')"
      onkeydown="onPaperCellKeydown(event, ${colNum}, ${nextRow}, 'amtText')"
      onchange="onCellEdit(${colNum}, ${nextRow})" />
    <span class="row-exclude-spacer"></span>
  `;
  const addBtn = colBody.querySelector('.btn-add-grid-row');
  if (addBtn) {
    colBody.insertBefore(rowEl, addBtn);
  } else {
    colBody.appendChild(rowEl);
  }
  const numInput = rowEl.querySelector('.cell-input[data-field="numText"]');
  if (numInput) {
    numInput.focus();
  }
  return numInput;
}

function onPaperCellKeydown(event, col, row, field) {
  let nextEl = null;
  if (event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault();
    nextEl = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row + 1}"][data-field="${field}"]`);
    if (
      !nextEl &&
      event.key === 'Enter' &&
      field === 'amtText' &&
      !document.querySelector(`.cell-input[data-col="${col + 1}"][data-row="1"][data-field="numText"]`)
    ) {
      nextEl = addInspectorGridRow(col);
    }
    if (!nextEl) {
      nextEl = document.querySelector(`.cell-input[data-col="${col + 1}"][data-row="1"][data-field="numText"]`);
    }
  } else if (event.key === 'ArrowUp' && row > 1) {
    event.preventDefault();
    nextEl = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row - 1}"][data-field="${field}"]`);
  }
  if (nextEl) {
    nextEl.focus();
    nextEl.select();
  }
}

function renderIssueMarkersWithMesh(slip, tableQuad, tableMids, colSplits) {
  const markersEl = document.getElementById('photoIssueMarkers');
  if (!markersEl || !slip) return;
  if (!slip.imageUrl) {
    markersEl.innerHTML = '';
    return;
  }
  const { maxCol, sheetRows, hasCalibratedGeometry } = getSlipGridMetrics(slip);
  const warnItems = (slip.items || []).filter(i => !i.excluded && (i.needsReview || (i.warnings && i.warnings.length > 0)));
  markersEl.style.top = '';
  markersEl.style.left = '';
  markersEl.style.bottom = '';
  markersEl.style.right = '';

  const hasUnboxedWarn = warnItems.some(w => !(Array.isArray(w.box2d) && w.box2d.length === 4));
  const needsUncalibratedHint = !hasCalibratedGeometry && !isCalibratingTableBox && hasUnboxedWarn;
  const uncalibratedHtml = needsUncalibratedHint
    ? `<button type="button" class="photo-uncalibrated-pill" onclick="toggleTableBoxCalibration()">📐 บิลนี้ยังไม่มีพิกัดกรอบ — กดปรับกรอบให้ตรง</button>`
    : '';

  if (slip.isGrid4x30 || maxCol >= 2) {
    const boxesSvg = warnItems
      .map(w => {
        const hasOwnBox = Array.isArray(w.box2d) && w.box2d.length === 4 && !isCalibratingTableBox;
        if (!hasOwnBox && !hasCalibratedGeometry && !isCalibratingTableBox) {
          return '';
        }
        const pts = hasOwnBox
          ? [
              [w.box2d[1], w.box2d[0]],
              [w.box2d[3], w.box2d[0]],
              [w.box2d[3], w.box2d[2]],
              [w.box2d[1], w.box2d[2]]
            ]
          : cellCurvedPolygonPoints(tableQuad, tableMids, colSplits, w.col || 1, w.row || 1, sheetRows, 3);
        const tipX = Math.min(...pts.map(p => p[0]));
        const tipY = Math.min(...pts.map(p => p[1]));
        const label = `คอลัมน์ ${Number(w.col) || 1} แถว ${Number(w.row) || 1} (${escapeHtml(w.numText)}=${escapeHtml(w.amtText)})`;
        return `
          <polygon class="photo-issue-poly"
            points="${svgPtsStr(pts)}"
            data-tip="${label}"
            data-tip-x="${tipX.toFixed(1)}"
            data-tip-y="${tipY.toFixed(1)}"
            onclick="focusInspectorCell(${Number(w.col) || 1}, ${Number(w.row) || 1})"
            onmouseenter="showPhotoMarkerTooltip(this)"
            onmouseleave="hidePhotoMarkerTooltip()" />
        `;
      })
      .join('');
    markersEl.innerHTML = `
      <svg class="photo-markers-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        ${boxesSvg}
        <g id="activeFocusPhotoSvgGroup"></g>
      </svg>
      ${uncalibratedHtml}
      <div id="photoMarkerTooltip" class="photo-marker-tooltip hidden"></div>
    `;
  } else {
    markersEl.innerHTML = `
      <svg class="photo-markers-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">
        <g id="activeFocusPhotoSvgGroup"></g>
      </svg>
      ${uncalibratedHtml}
      <div id="photoMarkerTooltip" class="photo-marker-tooltip hidden"></div>
    `;
  }
  if (lastFocusedInspectorCell && showPhotoMarkers) {
    renderActiveFocusPolygon(slip, tableQuad, tableMids, colSplits, lastFocusedInspectorCell.col, lastFocusedInspectorCell.row);
  }
  applyPhotoMarkersVisibility();
}

function getActiveFocusPolygonPoints(slip, tableQuad, tableMids, colSplits, col, row, ignoreBox2d = false) {
  const { sheetRows, hasCalibratedGeometry } = getSlipGridMetrics(slip);
  const matchingItem = (slip?.items || []).find(i => Number(i.col) === Number(col) && Number(i.row) === Number(row));
  if (!ignoreBox2d && Array.isArray(matchingItem?.box2d) && matchingItem.box2d.length === 4) {
    return [
      [matchingItem.box2d[1], matchingItem.box2d[0]],
      [matchingItem.box2d[3], matchingItem.box2d[0]],
      [matchingItem.box2d[3], matchingItem.box2d[2]],
      [matchingItem.box2d[1], matchingItem.box2d[2]]
    ];
  }
  if (!hasCalibratedGeometry && !isCalibratingTableBox) {
    return null;
  }
  return cellCurvedPolygonPoints(tableQuad, tableMids, colSplits, col, row, sheetRows, 3);
}

function renderActiveFocusPolygon(slip, tableQuad, tableMids, colSplits, col, row, ignoreBox2d = false) {
  const focusGroup = document.getElementById('activeFocusPhotoSvgGroup');
  if (!focusGroup) return null;
  const pts = getActiveFocusPolygonPoints(slip, tableQuad, tableMids, colSplits, col, row, ignoreBox2d);
  if (!pts) {
    focusGroup.innerHTML = '';
    return null;
  }
  const tipX = Math.min(...pts.map(p => p[0]));
  const tipY = Math.min(...pts.map(p => p[1]));
  focusGroup.innerHTML = `
    <polygon class="photo-focus-poly"
      points="${svgPtsStr(pts)}"
      data-tip="📍 คอลัมน์ ${col} แถว ${row}"
      data-tip-x="${tipX.toFixed(1)}"
      data-tip-y="${tipY.toFixed(1)}"
      onmouseenter="showPhotoMarkerTooltip(this, true)"
      onmouseleave="hidePhotoMarkerTooltip()" />
  `;
  return pts;
}

function showPhotoMarkerTooltip(el, isFocus = false) {
  const tip = document.getElementById('photoMarkerTooltip');
  if (!tip || !el) return;
  const text = el.getAttribute('data-tip') || '';
  const x = Number(el.getAttribute('data-tip-x')) || 0;
  const y = Number(el.getAttribute('data-tip-y')) || 0;
  tip.textContent = text;
  tip.style.left = `${(x / 10).toFixed(2)}%`;
  tip.style.top = `${(y / 10).toFixed(2)}%`;
  tip.classList.toggle('focus-tip', isFocus);
  tip.classList.remove('hidden');
}

function hidePhotoMarkerTooltip() {
  const tip = document.getElementById('photoMarkerTooltip');
  if (tip) tip.classList.add('hidden');
}

function highlightActivePhotoCell(col, row, numText = '', amtText = '') {
  lastFocusedInspectorCell = { col: Number(col) || 1, row: Number(row) || 1 };
  document.querySelectorAll('.paper-row-item.row-active').forEach(el => el.classList.remove('row-active'));
  const activeCellRow = document.getElementById(`cell-${col}-${row}`);
  if (activeCellRow) activeCellRow.classList.add('row-active');

  const focusGroup = document.getElementById('activeFocusPhotoSvgGroup');
  if (!showPhotoMarkers) {
    if (focusGroup) focusGroup.innerHTML = '';
    return;
  }
  if (!focusGroup) return;
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  const { tableQuad, tableMids, colSplits } = getSlipGridMetrics(slip);
  const useDraft = Boolean(isCalibratingTableBox && calibDraftQuad && calibDraftMids && calibDraftSplits);
  const activeQuad = useDraft ? calibDraftQuad : tableQuad;
  const activeMids = useDraft ? calibDraftMids : tableMids;
  const activeSplits = useDraft ? calibDraftSplits : colSplits;

  const pts = renderActiveFocusPolygon(slip, activeQuad, activeMids, activeSplits, col, row, useDraft);
  if (!pts || useDraft) return;

  // Auto-pan the zoomed photo viewport to the exact polygon centroid!
  const viewport = document.getElementById('photoViewport');
  const wrap = document.getElementById('photoCanvasWrap');
  if (viewport && wrap) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / (pts.length * 1000);
    const cy = pts.reduce((s, p) => s + p[1], 0) / (pts.length * 1000);
    const targetX = wrap.offsetWidth * cx;
    const targetY = wrap.offsetHeight * cy;
    viewport.scrollTo({
      left: Math.max(0, targetX - viewport.clientWidth / 2),
      top: Math.max(0, targetY - viewport.clientHeight / 2),
      behavior: 'smooth'
    });
  }
}

function focusInspectorCell(col, row) {
  highlightActivePhotoCell(col, row);
  const el = document.getElementById(`cell-${col}-${row}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const inp = el.querySelector('input');
    if (inp) inp.focus();
  }
}

function filterInspectorWarningsOnly() {
  showWarningsOnlyInInspector = !showWarningsOnlyInInspector;
  const btn = document.getElementById('btnFilterWarnings');
  btn.textContent = showWarningsOnlyInInspector ? '📋 แสดงครบทั้ง 120 แถว' : '⚠️ ดูเฉพาะแถวที่ระบบแจ้งเตือน';
  selectSlipForInspection(currentInspectedSlipId);
}

function syncCellInputSizeClass(inputEl) {
  if (!inputEl) return;
  if (
    keepInspectorBlankRow &&
    Number(inputEl.getAttribute('data-col')) === keepInspectorBlankRow.col &&
    Number(inputEl.getAttribute('data-row')) === keepInspectorBlankRow.createdRow
  ) {
    keepInspectorBlankRow = null;
  }
  const field = inputEl.dataset?.field || 'amtText';
  const len = String(inputEl.value || '').length;
  const isLong = field === 'numText' ? len >= 5 : len >= 7;
  const isXLong = field === 'numText' ? len >= 7 : len >= 10;
  inputEl.classList.toggle('cell-long', isLong && !isXLong);
  inputEl.classList.toggle('cell-xlong', isXLong);
  inputEl.title = inputEl.value || '';
}

async function onChangeColumnCategory(colNum, newHint) {
  const hdrMap = {
    '3_top': 'ห.ท.1',
    '3_head': 'หัวที่ 1',
    '3_tail': 'ท้ายที่ 1',
    '3_four_times': '4 ครั้ง',
    '3_toad': 'โต๊ด ห.ท.1',
    '3_toad_head': 'โต๊ดหัว',
    '3_toad_tail': 'โต๊ดท้าย',
    '2_bottom_top': 'ล.บ.',
    '2_top': '2 บน',
    '2_bottom': '2 ล่าง'
  };
  const newHdr = hdrMap[newHint] || 'ห.ท.1';
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  if (slip) {
    for (const it of slip.items || []) {
      if (Number(it.col || 1) === Number(colNum)) {
        it.categoryHint = newHint;
        it.colHeader = newHdr;
      }
    }
  }
  document.querySelectorAll(`.cell-input[data-col="${colNum}"][data-field="numText"]`).forEach(el => {
    el.setAttribute('data-category-hint', newHint);
    el.setAttribute('data-col-header', newHdr);
  });
  await saveAndVerifyCurrentSlip(false);
  showToast(`✅ อัปเดตประเภทคอลัมน์ที่ ${colNum} เป็น "${newHdr}" แล้ว`);
}

async function onCellEdit(col, row) {
  const numInput = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row}"][data-field="numText"]`);
  const amtInput = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row}"][data-field="amtText"]`);
  syncCellInputSizeClass(numInput);
  syncCellInputSizeClass(amtInput);
  await saveAndVerifyCurrentSlip(false);
}

async function promptColumnWrittenTotal(slipId, colNum, currentVal = 0) {
  const slip = (appState.slips || []).find(s => s.id === slipId);
  if (!slip) return;
  const raw = window.prompt(
    `กรอกยอด "รวม" ท้ายคอลัมน์ที่ ${colNum} ตามที่เขียนในกระดาษ (เว้นว่างหรือใส่ 0 เพื่อยกเลิกการเทียบ):`,
    currentVal > 0 ? String(currentVal) : ''
  );
  if (raw === null) return;
  const numVal = Number(String(raw).replace(/,/g, '').trim()) || 0;
  const nextSubs = (slip.columnSubtotals || []).filter(c => Number(c.col) !== colNum);
  if (numVal > 0) {
    nextSubs.push({ col: colNum, writtenTotal: Math.round(numVal) });
  }
  const res = await fetch(`/api/slips/${encodeURIComponent(slipId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ columnSubtotals: nextSubs })
  });
  if (res.ok) {
    await fetchAppState();
    showToast(numVal > 0 ? `🧮 บันทึกยอดเทียบคอลัมน์ที่ ${colNum} (${numVal.toLocaleString()}฿) แล้ว` : `ล้างยอดเทียบคอลัมน์ที่ ${colNum} แล้ว`);
  } else {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกยอดเทียบคอลัมน์ได้')}`);
  }
}

async function toggleExcludeSlipRow(col, row) {
  const numEl = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row}"][data-field="numText"]`);
  if (!numEl) return;
  const nextExcluded = numEl.getAttribute('data-excluded') !== '1';
  numEl.setAttribute('data-excluded', nextExcluded ? '1' : '0');
  const numLabel = numEl.value.trim() || `ค.${col} แถว ${row}`;
  const toastMsg = nextExcluded
    ? `🚫 ขีดฆ่า "${numLabel}" ไม่นำเข้า Pool แล้ว (กด ↺ เพื่อนำกลับเข้า Pool)`
    : `♻️ ยกเลิกขีดฆ่า — นำ "${numLabel}" กลับเข้า Pool แล้ว`;
  await saveAndVerifyCurrentSlip(false, false, toastMsg);
}

async function saveAndVerifyCurrentSlip(markVerified = false, advanceToNext = false, customToast = null) {
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  if (!slip) return;
  if (markVerified && isPendingOcrSlip(slip)) {
    showToast('⏳ บิลนี้ยังรอ AI อ่านอยู่ กรุณารอสักครู่หรือกด "⌨️ คีย์มือเอง" ก่อนยืนยัน');
    return;
  }

  const numInputs = document.querySelectorAll('.cell-input[data-field="numText"]');
  const updatedMap = new Map();

  for (const it of slip.items || []) {
    updatedMap.set(`${it.col}_${it.row}`, {
      col: it.col,
      row: it.row,
      colHeader: it.colHeader || '',
      categoryHint: it.categoryHint || '3_top',
      numText: it.numText,
      amtText: it.amtText,
      excluded: Boolean(it.excluded),
      note: markVerified ? '' : it.note,
      clearedNote: markVerified
    });
  }

  numInputs.forEach(numEl => {
    const col = parseInt(numEl.getAttribute('data-col'), 10);
    const row = parseInt(numEl.getAttribute('data-row'), 10);
    const colHeader = numEl.getAttribute('data-col-header') || '';
    const categoryHint = numEl.getAttribute('data-category-hint') || '3_top';
    const excluded = numEl.getAttribute('data-excluded') === '1';
    const amtEl = document.querySelector(`.cell-input[data-col="${col}"][data-row="${row}"][data-field="amtText"]`);
    const numText = numEl.value.trim();
    const amtText = amtEl ? amtEl.value.trim() : '';

    if (numText || amtText) {
      updatedMap.set(`${col}_${row}`, {
        col,
        row,
        colHeader,
        categoryHint,
        numText,
        amtText,
        excluded,
        clearedNote: true
      });
    } else {
      updatedMap.delete(`${col}_${row}`);
    }
  });

  const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: Array.from(updatedMap.values()),
      markVerified
    })
  });

  if (res.ok) {
    const prevId = slip.id;
    await fetchAppState();
    if (markVerified && advanceToNext) {
      const candidates = (appState.slips || []).filter(
        s => s.id !== prevId && !s.isTrainingOnly && !s.humanApproved && !isPendingOcrSlip(s)
      );
      const nextSlip =
        (inspectorCustomerFilter
          ? candidates.find(s => (s.customerName || 'ลูกค้า') === inspectorCustomerFilter)
          : null) || candidates[0];
      if (nextSlip) {
        currentInspectedSlipId = nextSlip.id;
        currentInspectorRunner = nextSlip.customerName || '';
        renderInspectorSelector();
        selectSlipForInspection(nextSlip.id);
        showToast(`✅ ยืนยันแล้ว → เปิดบิลถัดไป: "${nextSlip.customerName}" (${nextSlip.title || ''})`);
      } else {
        const stillPendingCnt = (appState.slips || []).filter(
          s => !s.isTrainingOnly && isPendingOcrSlip(s)
        ).length;
        showToast(
          stillPendingCnt > 0
            ? `✅ ยืนยันครบทุกบิลที่ AI อ่านเสร็จแล้ว! (ข้ามบิลที่ยังรอ AI อีก ${stillPendingCnt} ใบ)`
            : '🎉 ยืนยันและนำเข้า Pool ครบทุกบิลในงวดนี้แล้ว!'
        );
      }
      return;
    }
    showToast(
      customToast ||
        (markVerified
          ? '✅ ยืนยันความถูกต้องและนำตัวเลขบิลนี้เข้า Pool เรียบร้อยแล้ว!'
          : '💾 บันทึกการแก้ไขและคำนวณยอดบิลใหม่เรียบร้อย')
    );
  }
}

async function unverifyCurrentSlip() {
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  if (!slip) return;

  const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unverify: true })
  });
  if (res.ok) {
    await fetchAppState();
    showToast('↩️ ยกเลิกการยืนยันและดึงตัวเลขบิลนี้ออกจาก Pool ชั่วคราวแล้ว');
  } else {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถดึงบิลออกจาก Pool ได้')}`);
  }
}

async function deleteCurrentSlip() {
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const slip = allInspectableSlips.find(s => s.id === currentInspectedSlipId);
  if (!slip) return;

  const amtText = `${(slip.totalMoney || 0).toLocaleString()} บาท`;
  const confirmed = confirm(
    `ต้องการยกเลิกและลบบิล "${slip.customerName || '-'}" (${slip.title || slip.id} • ยอด ${amtText}) ออกจากคิวใช่ไหมครับ?`
  );
  if (!confirmed) return;

  const btn = document.getElementById('btnDeleteSlip');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}`, {
      method: 'DELETE'
    });
    if (!res.ok) {
      showToast(`❌ ${await readApiError(res, 'ไม่สามารถลบบิลนี้ได้')}`);
      return;
    }
    currentInspectedSlipId = null;
    await fetchAppState();
    renderInspectorSelector();
    showToast('🗑️ ยกเลิกและลบบิลออกจากคิวเรียบร้อยแล้ว');
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการลบบิล: ${err?.message || err}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function toggleLearnedMemoryPanel() {
  const panel = document.getElementById('learnedMemoryPanel');
  if (panel) panel.classList.toggle('hidden');
}

function jumpFromLearnedRule(customerName, roundNumber) {
  const allInspectableSlips = [...(appState.slips || []), ...(appState.trainingSlips || [])];
  const target =
    allInspectableSlips.find(s => s.customerName === customerName && (s.roundNumber || 1) === roundNumber) ||
    allInspectableSlips.find(s => s.customerName === customerName);
  if (target) {
    currentInspectorRunner = target.customerName;
    currentInspectedSlipId = target.id;
    renderInspectorSelector();
    showToast(`🔍 เปิดบิลของ "${target.customerName} — รอบที่ ${target.roundNumber || 1}" เรียบร้อย`);
  }
}
function setLearnedRunnerFilter(filterVal) {
  currentLearnedRunnerFilter = filterVal;
  renderLearnedRules();
}

function renderLearnedRules() {
  const allRules = appState.learnedRules || [];
  const activeRunner = currentInspectorRunner || 'ทุกสาย';

  // Filter chips by runner
  const chipsEl = document.getElementById('learnedRunnerFilterChips');
  const runnerNames = Array.from(new Set(allRules.map(r => r.customerName)));
  if (chipsEl) {
    chipsEl.innerHTML =
      `<button class="chip ${currentLearnedRunnerFilter === 'all' ? 'active' : ''}" onclick="setLearnedRunnerFilter('all')">ดูทุกสาย (${allRules.length})</button>` +
      runnerNames
        .map(name => {
          const cnt = allRules.filter(r => r.customerName === name).length;
          return `<button class="chip ${currentLearnedRunnerFilter === name ? 'active' : ''}" onclick="setLearnedRunnerFilter('${escapeJsArg(name)}')">👤 ${escapeHtml(name)} (${cnt})</button>`;
        })
        .join('');
  }

  const rules =
    currentLearnedRunnerFilter === 'all'
      ? allRules
      : allRules.filter(r => r.customerName === currentLearnedRunnerFilter);

  const labelEl = document.getElementById('learnedActiveRunnerLabel');
  if (labelEl) {
    labelEl.textContent = currentLearnedRunnerFilter === 'all' ? 'รวมเด็กโพยทุกสาย' : currentLearnedRunnerFilter;
  }

  const countEl = document.getElementById('learnedRulesCountText');
  if (countEl) countEl.textContent = rules.length;

  const container = document.getElementById('learnedRulesListContainer');
  if (!container) return;

  if (rules.length === 0) {
    container.innerHTML = `<div class="text-muted">ยังไม่มีประวัติความจำลายมือของคนนี้</div>`;
    return;
  }

  container.innerHTML = rules
    .map(
      r => `
      <div class="contributor-item" style="padding:8px 12px;margin-bottom:6px;font-size:12.5px;flex-wrap:wrap;gap:8px;">
        <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
          <span class="badge-100" style="cursor:pointer;" onclick="jumpFromLearnedRule('${escapeJsArg(r.customerName)}', ${r.roundNumber || 1})">👤 ${escapeHtml(r.customerName)}</span>
          <span class="runner-rounds-badge" style="margin-left:0;cursor:pointer;" onclick="jumpFromLearnedRule('${escapeJsArg(r.customerName)}', ${r.roundNumber || 1})" title="คลิกเพื่อเปิดดูบิลรอบนี้">
            📌 รอบที่ ${r.roundNumber || 1} • 📅 ${formatThaiDateTime(r.learnedAt)} (คลิกดูบิล ➔)
          </span>
          <span>
            ช่อง${r.field === 'amtText' ? 'ยอดเงิน' : 'ตัวเลข'}: หากเขียนคล้าย
            <code style="color:var(--danger);font-weight:700;">${escapeHtml(r.wrongText)}</code>
            ➔ ให้แปลงเป็น
            <code style="color:var(--success);font-weight:700;">${escapeHtml(r.correctText)}</code>
          </span>
          <span class="text-muted">(${escapeHtml(r.reason || '')})</span>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="removeLearnedRule('${escapeJsArg(r.id)}')">ลบ</button>
      </div>
    `
    )
    .join('');
}

async function addManualLearnedRule() {
  const customerName = document.getElementById('learnCustomerInput').value.trim() || 'ทุกสาย (Global)';
  const field = document.getElementById('learnFieldSelect').value;
  const wrongText = document.getElementById('learnWrongInput').value.trim();
  const correctText = document.getElementById('learnCorrectInput').value.trim();

  if (!wrongText || !correctText) {
    showToast('กรุณาระบุทั้งลายมือที่มักอ่านเพี้ยน และค่าที่ถูกต้องจริงครับ');
    return;
  }

  await fetch('/api/learning', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add',
      customerName,
      field,
      wrongText,
      correctText,
      reason: 'แอดมินสอนเพิ่มด้วยตัวเอง'
    })
  });

  document.getElementById('learnWrongInput').value = '';
  document.getElementById('learnCorrectInput').value = '';
  await fetchAppState();
  showToast(`🧠 บันทึกเข้าสมอง AI เรียบร้อย: "${wrongText}" ➔ "${correctText}" (${customerName})`);
}

async function removeLearnedRule(id) {
  await fetch('/api/learning', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'remove', id })
  });
  await fetchAppState();
  showToast('ลบกฎความจำลายมือเรียบร้อย');
}

function toggleGridOverlay() {
  document.getElementById('gridOverlay4x30').classList.toggle('hidden');
}

function applyPhotoMarkersVisibility() {
  const markersEl = document.getElementById('photoIssueMarkers');
  if (markersEl) {
    markersEl.classList.toggle('hidden', !showPhotoMarkers);
  }
  const btn = document.getElementById('btnTogglePhotoMarkers');
  if (btn) {
    btn.textContent = showPhotoMarkers ? '🎯 มาร์คบนรูป: เปิด' : '🙈 มาร์คบนรูป: ปิด';
    btn.classList.toggle('btn-primary', showPhotoMarkers);
    btn.classList.toggle('btn-outline', !showPhotoMarkers);
  }
}

function togglePhotoMarkers() {
  showPhotoMarkers = !showPhotoMarkers;
  try {
    localStorage.setItem('lotto_show_photo_markers', showPhotoMarkers ? '1' : '0');
  } catch {}
  applyPhotoMarkersVisibility();
  showToast(
    showPhotoMarkers
      ? '🎯 เปิดกรอบมาร์คจุดบนรูปโพยแล้ว'
      : '🙈 ซ่อนกรอบมาร์คบนรูปโพยแล้ว (ช่องกรอกในตารางยังไฮไลต์ตามปกติ)'
  );
}

function toggleInspectorViewMode() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const { maxCol } = getSlipGridMetrics(slip);
  const nextPaper = !isEffectivePaperView(maxCol);
  inspectorViewMode = nextPaper ? 'paper' : 'side';
  try {
    localStorage.setItem('lotto_inspector_view_mode', inspectorViewMode);
  } catch {}
  if (slip) {
    selectSlipForInspection(slip.id);
  } else {
    applyInspectorLayoutUI(null);
  }
  showToast(
    nextPaper
      ? '⬆️⬇️ สลับเป็นวางรูปบน – ตารางล่างแล้ว'
      : '◫ สลับเป็นวางรูปซ้าย – ตารางขวา (แบบเดิม) แล้ว'
  );
}

function toggleInspectorSidebar() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const currentlyShown = inspectorSidebarOpen === null ? false : inspectorSidebarOpen;
  inspectorSidebarOpen = !currentlyShown;
  applyInspectorLayoutUI(slip || null);
}

function toggleInspectorFullscreen() {
  inspectorFullscreen = !inspectorFullscreen;
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  applyInspectorLayoutUI(slip || null);
  showToast(inspectorFullscreen ? '⛶ ขยายหน้าตรวจบิลเต็มหน้าจอแล้ว' : 'ออกจากโหมดเต็มจอแล้ว');
}

function togglePaperWhiteTheme() {
  paperWhiteTheme = !paperWhiteTheme;
  try {
    localStorage.setItem('lotto_paper_white_theme', paperWhiteTheme ? '1' : '0');
  } catch {}
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  applyInspectorLayoutUI(slip || null);
}

function toggleTableBoxCalibration() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip || !slip.imageUrl) {
    showToast('⚠️ บิลนี้ไม่มีรูปกระดาษสำหรับปรับกรอบ');
    return;
  }
  isCalibratingTableBox = !isCalibratingTableBox;
  const bar = document.getElementById('tableBoxCalibrationBar');
  const btn = document.getElementById('btnCalibrateTableBox');
  if (isCalibratingTableBox) {
    const { tableQuad, tableMids, colSplits } = getSlipGridMetrics(slip);
    calibDraftQuad = tableQuad.map(p => [...p]);
    calibDraftMids = tableMids.map(p => [...p]);
    calibDraftSplits = [...colSplits];
    calibDraftBox = quadToBox(calibDraftQuad);
    if (bar) bar.classList.remove('hidden');
    if (btn) {
      btn.classList.add('btn-primary');
      btn.classList.remove('btn-outline');
    }
    renderTableBoxCalibrator();
  } else {
    cancelTableBoxCalibration();
  }
}

function cancelTableBoxCalibration() {
  isCalibratingTableBox = false;
  calibDraftBox = null;
  calibDraftQuad = null;
  calibDraftMids = null;
  calibDraftSplits = null;
  const bar = document.getElementById('tableBoxCalibrationBar');
  if (bar) bar.classList.add('hidden');
  const btn = document.getElementById('btnCalibrateTableBox');
  if (btn) {
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-outline');
  }
  const existing = document.getElementById('tableCalibOverlay');
  if (existing) existing.remove();
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (slip) {
    const { tableQuad, tableMids, colSplits } = getSlipGridMetrics(slip);
    renderIssueMarkersWithMesh(slip, tableQuad, tableMids, colSplits);
  }
}

function resetCalibrationSplits() {
  if (!isCalibratingTableBox || !calibDraftQuad) return;
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const { maxCol } = getSlipGridMetrics(slip);
  calibDraftSplits = makeEqualSplits(maxCol);
  calibDraftMids = defaultEdgeMids(calibDraftQuad);
  renderTableBoxCalibrator();
  showToast('↺ รีเซ็ตเส้นตรงและแบ่งคอลัมน์เท่ากันทุกช่องแล้ว');
}

function renderTableBoxCalibrator() {
  const existing = document.getElementById('tableCalibOverlay');
  if (!isCalibratingTableBox || !calibDraftQuad || !calibDraftMids || !calibDraftSplits) {
    if (existing) existing.remove();
    return;
  }
  const wrap = document.getElementById('photoCanvasWrap');
  if (!wrap) return;
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const { maxCol, sheetRows } = getSlipGridMetrics(slip);

  let overlayEl = existing;
  if (!overlayEl) {
    overlayEl = document.createElement('div');
    overlayEl.id = 'tableCalibOverlay';
    overlayEl.className = 'table-calib-overlay';
    wrap.appendChild(overlayEl);
  }

  const cornerNames = ['มุมบนซ้าย', 'มุมบนขวา', 'มุมล่างขวา', 'มุมล่างซ้าย'];
  const cornerHandlesHtml = calibDraftQuad
    .map((_, idx) => `<div class="calib-corner-handle" data-drag-kind="corner" data-idx="${idx}" title="ลากปรับ ${cornerNames[idx]}"></div>`)
    .join('');

  const midNames = ['จุดกลางขอบบน (ดัดโค้งบน)', 'จุดกลางขอบขวา (ดัดโค้งขวา)', 'จุดกลางขอบล่าง (ดัดโค้งล่าง)', 'จุดกลางขอบซ้าย (ดัดโค้งซ้าย)'];
  const midHandlesHtml = calibDraftMids
    .map((_, idx) => `<div class="calib-mid-handle" data-drag-kind="mid" data-idx="${idx}" title="ลาก ${midNames[idx]}"></div>`)
    .join('');

  const splitHandlesHtml = [];
  for (let i = 1; i < maxCol; i++) {
    splitHandlesHtml.push(`<div class="calib-split-handle" data-drag-kind="split" data-idx="${i}" data-v="0" title="ลากขยับความกว้างคอลัมน์ ${i} / ${i + 1}">↔</div>`);
    splitHandlesHtml.push(`<div class="calib-split-handle" data-drag-kind="split" data-idx="${i}" data-v="0.5" title="ลากขยับความกว้างคอลัมน์ ${i} / ${i + 1}">↔</div>`);
  }

  const colTagsHtml = Array.from(
    { length: maxCol },
    (_, idx) => `<div class="calib-col-tag" data-col-tag="${idx}">${idx + 1}</div>`
  ).join('');

  const rowTagsHtml = Array.from(
    { length: sheetRows },
    (_, idx) => `<div class="calib-row-tag" data-row-tag="${idx + 1}">${idx + 1}</div>`
  ).join('');

  const learnedBadge = document.getElementById('calibLearnedBadge');
  if (learnedBadge) {
    const savedLayout = appState.runnerLayouts?.[slip?.customerName];
    learnedBadge.textContent = savedLayout?.tableQuad
      ? `🧠 (จำแบบฟอร์มของ "${slip.customerName}" แล้ว ${savedLayout.learnedCount || 1} ครั้ง)`
      : '(ยังไม่เคยจำแบบฟอร์มของคนนี้)';
  }

  overlayEl.innerHTML = `
    <svg class="calib-svg" id="calibSvgCanvas" viewBox="0 0 1000 1000" preserveAspectRatio="none"></svg>
    ${rowTagsHtml}
    ${colTagsHtml}
    ${splitHandlesHtml.join('')}
    ${midHandlesHtml}
    ${cornerHandlesHtml}
  `;

  const updateVisuals = () => {
    const svg = document.getElementById('calibSvgCanvas');
    if (svg) {
      const rowLines = [];
      for (let r = 1; r < sheetRows; r++) {
        const pts = sampleCurvePath(calibDraftQuad, calibDraftMids, 'v', r / sheetRows, 14);
        rowLines.push(`<polyline class="calib-row-line" fill="none" points="${svgPtsStr(pts)}" />`);
      }
      const colLines = [];
      for (let i = 1; i < calibDraftSplits.length - 1; i++) {
        const pts = sampleCurvePath(calibDraftQuad, calibDraftMids, 'u', calibDraftSplits[i], 14);
        colLines.push(`<polyline class="calib-col-line" fill="none" points="${svgPtsStr(pts)}" />`);
      }
      svg.innerHTML = `
        <polygon class="calib-body-poly" data-drag-kind="move" points="${svgPtsStr(sampleQuadPerimeter(calibDraftQuad, calibDraftMids, 14))}" />
        ${rowLines.join('')}
        ${colLines.join('')}
      `;
    }

    overlayEl.querySelectorAll('.calib-corner-handle').forEach(el => {
      const idx = Number(el.getAttribute('data-idx'));
      const p = calibDraftQuad[idx];
      if (p) {
        el.style.left = `${(p[0] / 10).toFixed(2)}%`;
        el.style.top = `${(p[1] / 10).toFixed(2)}%`;
      }
    });

    overlayEl.querySelectorAll('.calib-mid-handle').forEach(el => {
      const idx = Number(el.getAttribute('data-idx'));
      const p = calibDraftMids[idx];
      if (p) {
        el.style.left = `${(p[0] / 10).toFixed(2)}%`;
        el.style.top = `${(p[1] / 10).toFixed(2)}%`;
      }
    });

    overlayEl.querySelectorAll('.calib-split-handle').forEach(el => {
      const idx = Number(el.getAttribute('data-idx'));
      const v = Number(el.getAttribute('data-v')) || 0;
      const p = coonsPoint(calibDraftQuad, calibDraftMids, calibDraftSplits[idx], v);
      el.style.left = `${(p[0] / 10).toFixed(2)}%`;
      el.style.top = `${(p[1] / 10).toFixed(2)}%`;
    });

    overlayEl.querySelectorAll('.calib-col-tag').forEach(el => {
      const idx = Number(el.getAttribute('data-col-tag'));
      const uMid = (calibDraftSplits[idx] + calibDraftSplits[idx + 1]) / 2;
      const p = coonsPoint(calibDraftQuad, calibDraftMids, uMid, 0);
      el.style.left = `${(p[0] / 10).toFixed(2)}%`;
      el.style.top = `${(p[1] / 10).toFixed(2)}%`;
    });

    overlayEl.querySelectorAll('.calib-row-tag').forEach(el => {
      const rNum = Number(el.getAttribute('data-row-tag'));
      const vMid = (rNum - 0.5) / sheetRows;
      const p = coonsPoint(calibDraftQuad, calibDraftMids, 0, vMid);
      el.style.left = `${(p[0] / 10).toFixed(2)}%`;
      el.style.top = `${(p[1] / 10).toFixed(2)}%`;
    });

    // Update red warning markers LIVE while dragging so user sees alignment instantly!
    renderIssueMarkersWithMesh(slip, calibDraftQuad, calibDraftMids, calibDraftSplits);
  };

  updateVisuals();

  const adjMidsForCorner = [
    [0, 3], // corner 0 (TL) -> top mid, left mid
    [0, 1], // corner 1 (TR) -> top mid, right mid
    [1, 2], // corner 2 (BR) -> right mid, bottom mid
    [2, 3]  // corner 3 (BL) -> bottom mid, left mid
  ];

  overlayEl.onpointerdown = ev => {
    const kind = ev.target?.getAttribute?.('data-drag-kind');
    if (!kind) return;
    ev.preventDefault();
    ev.stopPropagation();

    const rect = wrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const startX = ev.clientX;
    const startY = ev.clientY;
    const origQuad = calibDraftQuad.map(p => [...p]);
    const origMids = calibDraftMids.map(p => [...p]);
    const idx = Number(ev.target.getAttribute('data-idx'));
    const handleV = Number(ev.target.getAttribute('data-v')) || 0;

    const onMove = mv => {
      if (kind === 'corner') {
        const dx = ((mv.clientX - startX) / rect.width) * 1000;
        const dy = ((mv.clientY - startY) / rect.height) * 1000;
        const nx = Math.max(0, Math.min(1000, Math.round(origQuad[idx][0] + dx)));
        const ny = Math.max(0, Math.min(1000, Math.round(origQuad[idx][1] + dy)));
        const actualDx = nx - origQuad[idx][0];
        const actualDy = ny - origQuad[idx][1];
        calibDraftQuad[idx] = [nx, ny];
        adjMidsForCorner[idx].forEach(mIdx => {
          calibDraftMids[mIdx] = [
            Math.max(0, Math.min(1000, Math.round(origMids[mIdx][0] + actualDx * 0.5))),
            Math.max(0, Math.min(1000, Math.round(origMids[mIdx][1] + actualDy * 0.5)))
          ];
        });
      } else if (kind === 'mid') {
        const dx = ((mv.clientX - startX) / rect.width) * 1000;
        const dy = ((mv.clientY - startY) / rect.height) * 1000;
        calibDraftMids[idx] = [
          Math.max(0, Math.min(1000, Math.round(origMids[idx][0] + dx))),
          Math.max(0, Math.min(1000, Math.round(origMids[idx][1] + dy)))
        ];
      } else if (kind === 'move') {
        const dx = ((mv.clientX - startX) / rect.width) * 1000;
        const dy = ((mv.clientY - startY) / rect.height) * 1000;
        const allPts = [...origQuad, ...origMids];
        const minDx = -Math.min(...allPts.map(p => p[0]));
        const maxDx = 1000 - Math.max(...allPts.map(p => p[0]));
        const minDy = -Math.min(...allPts.map(p => p[1]));
        const maxDy = 1000 - Math.max(...allPts.map(p => p[1]));
        const clDx = Math.max(minDx, Math.min(maxDx, dx));
        const clDy = Math.max(minDy, Math.min(maxDy, dy));
        calibDraftQuad = origQuad.map(p => [Math.round(p[0] + clDx), Math.round(p[1] + clDy)]);
        calibDraftMids = origMids.map(p => [Math.round(p[0] + clDx), Math.round(p[1] + clDy)]);
      } else if (kind === 'split') {
        const mx = ((mv.clientX - rect.left) / rect.width) * 1000;
        const my = ((mv.clientY - rect.top) / rect.height) * 1000;
        const pL = coonsPoint(calibDraftQuad, calibDraftMids, 0, handleV);
        const pR = coonsPoint(calibDraftQuad, calibDraftMids, 1, handleV);
        const vx = pR[0] - pL[0];
        const vy = pR[1] - pL[1];
        const len2 = vx * vx + vy * vy;
        if (len2 > 1) {
          const proj = ((mx - pL[0]) * vx + (my - pL[1]) * vy) / len2;
          const lo = calibDraftSplits[idx - 1] + 0.025;
          const hi = calibDraftSplits[idx + 1] - 0.025;
          calibDraftSplits[idx] = Number(Math.max(lo, Math.min(hi, proj)).toFixed(4));
        }
      }
      calibDraftBox = quadToBox(calibDraftQuad);
      updateVisuals();
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
}

async function saveCalibratedTableBox() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip || !calibDraftQuad || !calibDraftMids || !calibDraftSplits) return;
  const { maxCol, sheetRows } = getSlipGridMetrics(slip);
  const colHeaders = Array.from({ length: maxCol }, (_, idx) => {
    const sample = (slip.items || []).find(i => Number(i.col) === idx + 1 && i.colHeader);
    return sample ? sample.colHeader : '';
  });

  const res = await fetch('/api/runner-layouts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: slip.customerName,
      slipId: slip.id,
      tableBox: quadToBox(calibDraftQuad),
      tableQuad: calibDraftQuad,
      tableMids: calibDraftMids,
      colSplits: calibDraftSplits,
      totalCols: maxCol,
      rowsPerCol: sheetRows,
      colHeaders,
      preferredRotationDeg: currentInspectorRotation
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกกรอบตารางได้')}`);
    return;
  }
  cancelTableBoxCalibration();
  await fetchAppState();
  showToast(`💾 จำกรอบโค้ง 8 จุด & ช่องคอลัมน์ ${maxCol}×${sheetRows} ไว้ให้ "${slip.customerName}" เรียบร้อย!`);
}

async function flattenSlipPhotoFromCalibration(autoReOcrAfter = false) {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const imgEl = document.getElementById('inspectorImage');
  if (!slip || !imgEl || !imgEl.src || !calibDraftQuad || !calibDraftMids || !calibDraftSplits) {
    showToast('⚠️ กรุณากด "📐 ปรับกรอบให้ตรง" และรอรูปโหลดก่อนครับ');
    return false;
  }

  const btn = document.getElementById('btnFlattenSlipPhoto');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ กำลังปรับภาพเอกสารตรง...';
  }

  try {
    const loadedImg = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพต้นฉบับได้'));
      im.src = imgEl.src;
    });

    const srcW = loadedImg.naturalWidth || loadedImg.width;
    const srcH = loadedImg.naturalHeight || loadedImg.height;
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = srcW;
    srcCanvas.height = srcH;
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    srcCtx.drawImage(loadedImg, 0, 0, srcW, srcH);
    const srcImgData = srcCtx.getImageData(0, 0, srcW, srcH).data;

    // Estimate straightened table dimensions in source pixels
    const topPxW = Math.hypot((calibDraftQuad[1][0] - calibDraftQuad[0][0]) * srcW / 1000, (calibDraftQuad[1][1] - calibDraftQuad[0][1]) * srcH / 1000);
    const botPxW = Math.hypot((calibDraftQuad[2][0] - calibDraftQuad[3][0]) * srcW / 1000, (calibDraftQuad[2][1] - calibDraftQuad[3][1]) * srcH / 1000);
    const leftPxH = Math.hypot((calibDraftQuad[3][0] - calibDraftQuad[0][0]) * srcW / 1000, (calibDraftQuad[3][1] - calibDraftQuad[0][1]) * srcH / 1000);
    const rightPxH = Math.hypot((calibDraftQuad[2][0] - calibDraftQuad[1][0]) * srcW / 1000, (calibDraftQuad[2][1] - calibDraftQuad[1][1]) * srcH / 1000);
    let tableOutW = Math.max(400, (topPxW + botPxW) / 2);
    let tableOutH = Math.max(300, (leftPxH + rightPxH) / 2);

    const padLeftFrac = 0.04;
    const padRightFrac = 0.04;
    const padTopFrac = 0.11;
    const padBotFrac = 0.08;

    let outW = Math.round(tableOutW / (1 - padLeftFrac - padRightFrac));
    let outH = Math.round(tableOutH / (1 - padTopFrac - padBotFrac));
    const maxDim = 1600;
    if (Math.max(outW, outH) > maxDim) {
      const sc = maxDim / Math.max(outW, outH);
      outW = Math.round(outW * sc);
      outH = Math.round(outH * sc);
    }

    const outLeftPx = Math.round(outW * padLeftFrac);
    const outRightPx = Math.round(outW * (1 - padRightFrac));
    const outTopPx = Math.round(outH * padTopFrac);
    const outBotPx = Math.round(outH * (1 - padBotFrac));
    const effTableW = Math.max(1, outRightPx - outLeftPx);
    const effTableH = Math.max(1, outBotPx - outTopPx);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    const outImageData = outCtx.createImageData(outW, outH);
    const outData = outImageData.data;

    // Precompute Coons patch delta LUTs along X (u) and Y (v) for fast bilinear warp
    const quadPx = calibDraftQuad.map(p => [(p[0] / 1000) * srcW, (p[1] / 1000) * srcH]);
    const midsPx = calibDraftMids.map(p => [(p[0] / 1000) * srcW, (p[1] / 1000) * srcH]);
    const [q0, q1, q2, q3] = quadPx;

    const uArr = new Float32Array(outW);
    const dTopX = new Float32Array(outW);
    const dTopY = new Float32Array(outW);
    const dBotX = new Float32Array(outW);
    const dBotY = new Float32Array(outW);
    for (let ox = 0; ox < outW; ox++) {
      const u = (ox - outLeftPx) / effTableW;
      uArr[ox] = u;
      const tPt = quadBezier(q0, midsPx[0], q1, u);
      const bPt = quadBezier(q3, midsPx[2], q2, u);
      dTopX[ox] = tPt[0] - (q0[0] + (q1[0] - q0[0]) * u);
      dTopY[ox] = tPt[1] - (q0[1] + (q1[1] - q0[1]) * u);
      dBotX[ox] = bPt[0] - (q3[0] + (q2[0] - q3[0]) * u);
      dBotY[ox] = bPt[1] - (q3[1] + (q2[1] - q3[1]) * u);
    }

    const vArr = new Float32Array(outH);
    const lX = new Float32Array(outH);
    const lY = new Float32Array(outH);
    const rX = new Float32Array(outH);
    const rY = new Float32Array(outH);
    for (let oy = 0; oy < outH; oy++) {
      const v = (oy - outTopPx) / effTableH;
      vArr[oy] = v;
      const lPt = quadBezier(q0, midsPx[3], q3, v);
      const rPt = quadBezier(q1, midsPx[1], q2, v);
      lX[oy] = lPt[0];
      lY[oy] = lPt[1];
      rX[oy] = rPt[0];
      rY[oy] = rPt[1];
    }

    const maxSrcX = srcW - 1.001;
    const maxSrcY = srcH - 1.001;
    let dstOff = 0;
    for (let oy = 0; oy < outH; oy++) {
      const v = vArr[oy];
      const oneMinusV = 1 - v;
      const curLX = lX[oy];
      const curLY = lY[oy];
      const curRX = rX[oy];
      const curRY = rY[oy];
      for (let ox = 0; ox < outW; ox++) {
        const u = uArr[ox];
        const oneMinusU = 1 - u;
        let sx = oneMinusV * dTopX[ox] + v * dBotX[ox] + oneMinusU * curLX + u * curRX;
        let sy = oneMinusV * dTopY[ox] + v * dBotY[ox] + oneMinusU * curLY + u * curRY;
        if (sx < 0) sx = 0;
        else if (sx > maxSrcX) sx = maxSrcX;
        if (sy < 0) sy = 0;
        else if (sy > maxSrcY) sy = maxSrcY;

        const x0 = sx | 0;
        const y0 = sy | 0;
        const fx = sx - x0;
        const fy = sy - y0;
        const fx1 = 1 - fx;
        const fy1 = 1 - fy;

        const w00 = fx1 * fy1;
        const w10 = fx * fy1;
        const w01 = fx1 * fy;
        const w11 = fx * fy;

        const i00 = (y0 * srcW + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + srcW * 4;
        const i11 = i01 + 4;

        outData[dstOff] = srcImgData[i00] * w00 + srcImgData[i10] * w10 + srcImgData[i01] * w01 + srcImgData[i11] * w11;
        outData[dstOff + 1] = srcImgData[i00 + 1] * w00 + srcImgData[i10 + 1] * w10 + srcImgData[i01 + 1] * w01 + srcImgData[i11 + 1] * w11;
        outData[dstOff + 2] = srcImgData[i00 + 2] * w00 + srcImgData[i10 + 2] * w10 + srcImgData[i01 + 2] * w01 + srcImgData[i11 + 2] * w11;
        outData[dstOff + 3] = 255;
        dstOff += 4;
      }
    }
    outCtx.putImageData(outImageData, 0, 0);
    const dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);

    const flatBox = [
      Math.round(padTopFrac * 1000),
      Math.round(padLeftFrac * 1000),
      Math.round((1 - padBotFrac) * 1000),
      Math.round((1 - padRightFrac) * 1000)
    ];
    const flatQuad = boxToQuad(flatBox);
    const flatMids = defaultEdgeMids(flatQuad);
    const { maxCol, sheetRows } = getSlipGridMetrics(slip);

    const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}/flatten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base64Image: dataUrl,
        sourceQuad: calibDraftQuad,
        sourceMids: calibDraftMids,
        colSplits: calibDraftSplits,
        totalCols: maxCol,
        rowsPerCol: sheetRows,
        flatBox,
        flatQuad,
        flatMids
      })
    });
    if (!res.ok) {
      throw new Error(await readApiError(res, 'ไม่สามารถบันทึกรูปภาพเอกสารตรงได้'));
    }
    cancelTableBoxCalibration();
    await fetchAppState();
    if (autoReOcrAfter && appState.antigravityStatus?.hasApiKey) {
      showToast('📄 ปรับภาพตรงสำเร็จ — กำลังส่งภาพตรงให้ AI อ่านตัวเลขต่อทันที...');
      await reOcrCurrentSlip();
    } else {
      showToast('📄 แปลงรูปโพยเป็นภาพเอกสารตรงเรียบร้อย! (กด "↩️ คืนรูปต้นฉบับ" ได้ตลอดเวลา)');
    }
    return true;
  } catch (err) {
    showToast(`❌ ${err.message || 'แปลงภาพไม่สำเร็จ'}`);
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📄 แปลงเป็นภาพเอกสารตรง';
    }
  }
}

async function aiAutoScanAndFlattenSlip() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  const imgEl = document.getElementById('inspectorImage');
  if (!slip || !slip.imageUrl) {
    showToast('⚠️ บิลนี้ไม่มีรูปภาพกระดาษสำหรับสแกน');
    return;
  }

  const btn = document.getElementById('btnAiAutoScanFlatten');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ กำลังสแกนขอบกระดาษ...';
  }

  try {
    const payload = {};
    if (imgEl && imgEl.src && imgEl.src.startsWith('data:image/')) {
      payload.base64Image = imgEl.src;
    }
    const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}/auto-scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'ไม่สามารถสแกนขอบกระดาษได้');
    }

    if (data.needsManualOnce || !data.ok || !data.mesh) {
      if (!isCalibratingTableBox) toggleTableBoxCalibration();
      showToast(data.message || 'กรุณาปรับกรอบ 8 จุดครั้งแรกให้ตรง แล้วกดแปลงภาพตรงเพื่อจำไว้ใช้รอบหน้าครับ');
      return;
    }

    const mesh = data.mesh;
    if (data.source === 'runner_memory' && mesh.rotationNeededDeg && currentInspectorRotation === 0) {
      await rotateInspectorImage(mesh.rotationNeededDeg);
    }

    const { maxCol } = getSlipGridMetrics(slip);
    const targetCols = Math.max(maxCol, Number(mesh.totalCols) || 1);
    calibDraftQuad = mesh.tableQuad.map(p => [...p]);
    calibDraftMids = normalizeEdgeMids(mesh.tableMids, calibDraftQuad);
    calibDraftSplits = normalizeColSplits(mesh.colSplits, targetCols);
    calibDraftBox = quadToBox(calibDraftQuad);
    isCalibratingTableBox = true;

    const okFlat = await flattenSlipPhotoFromCalibration(data.source === 'gemini_vision');
    if (okFlat && data.source === 'runner_memory') {
      showToast(`🧠 ใช้แบบฟอร์มที่จำไว้ของ "${slip.customerName}" ปรับภาพตรงอัตโนมัติแล้ว!`);
    }
  } catch (err) {
    showToast(`❌ ${err.message || 'สแกนปรับภาพตรงไม่สำเร็จ'}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '✨ AI สแกนภาพตรง';
    }
  }
}

async function restoreOriginalSlipPhoto() {
  const slip = (appState.slips || []).find(s => s.id === currentInspectedSlipId);
  if (!slip) return;
  const res = await fetch(`/api/slips/${encodeURIComponent(slip.id)}/flatten`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ restoreOriginal: true })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถคืนรูปต้นฉบับได้')}`);
    return;
  }
  cancelTableBoxCalibration();
  await fetchAppState();
  showToast('↩️ คืนค่ารูปโพยต้นฉบับเรียบร้อยแล้ว');
}

function adjustZoom(delta) {
  currentZoom = Math.min(3.0, Math.max(0.75, currentZoom + delta));
  const wrap = document.getElementById('photoCanvasWrap');
  if (wrap) {
    wrap.style.transform = 'none';
    wrap.style.width = `${Math.round(currentZoom * 100)}%`;
  }
  document.getElementById('zoomLevelText').textContent = `${Math.round(currentZoom * 100)}%`;
}

function resetZoom() {
  currentZoom = 1.0;
  const wrap = document.getElementById('photoCanvasWrap');
  if (wrap) {
    wrap.style.transform = 'none';
    wrap.style.width = '100%';
  }
  document.getElementById('zoomLevelText').textContent = `100%`;
}

// ============================================================================
// แท็บที่ 5: อัปโหลดโพยกระดาษ / กล่องข้อความ LINE OA จริง + สถานะอ่าน/ยังไม่อ่าน
// ============================================================================
function getUnreadLineSendersCountFromClient() {
  const chats = appState.lineChats || [];
  const readMap = appState.lineReadAt || {};
  const unreadSet = new Set();
  for (const m of chats) {
    if (m.sender !== 'customer') continue;
    const cname = String(m.customerName || '').trim();
    if (!cname) continue;
    const readTs = readMap[cname] ? new Date(readMap[cname]).getTime() : 0;
    const msgTs = m.timestamp ? new Date(m.timestamp).getTime() : 0;
    if (msgTs > readTs) unreadSet.add(cname);
  }
  return unreadSet.size;
}

function updateLineUnreadSidebarBadge() {
  const badgeLine = document.getElementById('badgeLineUnread');
  if (!badgeLine) return;
  const unreadSenders = getUnreadLineSendersCountFromClient();
  badgeLine.textContent = unreadSenders;
  badgeLine.style.display = unreadSenders > 0 ? 'inline-block' : 'none';
  badgeLine.title = unreadSenders > 0 ? `มีแชท LINE ยังไม่อ่าน ${unreadSenders} คน` : '';
}

function getSimCustomerName() {
  const composerEl = document.getElementById('lineComposerCustomerInput');
  const typed = (composerEl?.value || '').trim();
  if (typed) return typed;
  if (selectedLineInboxCustomer && selectedLineInboxCustomer !== '__ALL__') {
    return selectedLineInboxCustomer;
  }
  return '';
}

function getSimSubmittedAt(selectId) {
  const mode = document.getElementById(selectId)?.value || 'after_cutoff';
  if (mode === 'before_cutoff') {
    return '2026-11-14T11:00:00.000Z';
  }
  return new Date().toISOString();
}

function setLineInboxFilter(mode) {
  lineInboxFilterMode = mode === 'unread' ? 'unread' : 'all';
  renderLineSimulator();
}

function buildLineInboxThreads() {
  const chats = appState.lineChats || [];
  const slips = appState.slips || [];
  const readMap = appState.lineReadAt || {};
  const byName = new Map();

  const ensureThread = name => {
    if (!byName.has(name)) {
      byName.set(name, {
        customerName: name,
        messages: [],
        unreadCount: 0,
        lastMsg: null,
        lastTimeMs: 0,
        slipCount: 0,
        latestSlipId: null,
        unapprovedCount: 0
      });
    }
    return byName.get(name);
  };

  for (const m of chats) {
    const cname = String(m.customerName || '').trim();
    if (!cname) continue;
    const t = ensureThread(cname);
    t.messages.push(m);
    const tsMs = m.timestamp ? new Date(m.timestamp).getTime() : 0;
    if (tsMs >= t.lastTimeMs) {
      t.lastTimeMs = tsMs;
      t.lastMsg = m;
    }
    if (m.sender === 'customer') {
      const readTs = readMap[cname] ? new Date(readMap[cname]).getTime() : 0;
      if (tsMs > readTs) {
        t.unreadCount += 1;
      }
    }
  }

  for (const s of slips) {
    const cname = String(s.customerName || '').trim();
    if (!cname) continue;
    const t = ensureThread(cname);
    t.slipCount += 1;
    t.latestSlipId = s.id;
    if (!s.humanApproved) t.unapprovedCount += 1;
    const tsMs = s.createdAt ? new Date(s.createdAt).getTime() : 0;
    if (!t.lastTimeMs && tsMs > 0) t.lastTimeMs = tsMs;
  }

  return Array.from(byName.values()).sort((a, b) => {
    const aUnread = a.unreadCount > 0 ? 1 : 0;
    const bUnread = b.unreadCount > 0 ? 1 : 0;
    if (bUnread !== aUnread) return bUnread - aUnread;
    return b.lastTimeMs - a.lastTimeMs;
  });
}

function renderUploadQuickCustomerChips(threads) {
  const wrap = document.getElementById('uploadQuickCustomerChips');
  if (!wrap) return;
  const names = [];
  for (const t of threads) {
    if (t.customerName && !names.includes(t.customerName)) names.push(t.customerName);
    if (names.length >= 10) break;
  }
  for (const kn of appState.knownCustomers || []) {
    if (kn && kn !== 'ทุกสาย (Global)' && !names.includes(kn)) names.push(kn);
    if (names.length >= 10) break;
  }
  const chipsHtml = [
    `<button type="button" class="chip" style="padding:2px 7px;font-size:10.5px;" onclick="document.getElementById('uploadCustomerName').value='ทุกสาย (Global)'">🌐 ทุกสาย (Global)</button>`,
    ...names.map(
      name =>
        `<button type="button" class="chip" style="padding:2px 7px;font-size:10.5px;" onclick="document.getElementById('uploadCustomerName').value='${escapeJsArg(name)}'">👤 ${escapeHtml(name)}</button>`
    )
  ];
  wrap.innerHTML = chipsHtml.join('');
}

async function selectLineInboxCustomer(customerName) {
  const cleanName = String(customerName || '').trim();
  if (!cleanName || cleanName === '__ALL__') return;
  selectedLineInboxCustomer = cleanName;
  const composerEl = document.getElementById('lineComposerCustomerInput');
  if (composerEl) {
    composerEl.value = selectedLineInboxCustomer;
  }

  appState.lineReadAt = {
    ...(appState.lineReadAt || {}),
    [selectedLineInboxCustomer]: new Date().toISOString()
  };
  updateLineUnreadSidebarBadge();
  renderLineSimulator();

  try {
    const res = await fetch('/api/line/mark-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerName: selectedLineInboxCustomer })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.lineReadAt) {
        appState.lineReadAt = data.lineReadAt;
        updateLineUnreadSidebarBadge();
      }
    }
  } catch {}
}

async function markLineCustomerUnread(customerName) {
  if (!customerName || customerName === '__ALL__') return;
  const nextRead = { ...(appState.lineReadAt || {}) };
  delete nextRead[customerName];
  appState.lineReadAt = nextRead;
  updateLineUnreadSidebarBadge();
  renderLineSimulator();

  try {
    const res = await fetch('/api/line/mark-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerName, unread: true })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.lineReadAt) appState.lineReadAt = data.lineReadAt;
    }
  } catch {}
  updateLineUnreadSidebarBadge();
  renderLineSimulator();
  showToast(`📩 ทำเครื่องหมาย "${customerName}" เป็นยังไม่อ่านแล้ว`);
}

async function markAllLineChatsRead() {
  const nowIso = new Date().toISOString();
  const nextRead = { ...(appState.lineReadAt || {}) };
  for (const m of appState.lineChats || []) {
    if (m.customerName) nextRead[m.customerName] = nowIso;
  }
  appState.lineReadAt = nextRead;
  updateLineUnreadSidebarBadge();
  renderLineSimulator();

  try {
    const res = await fetch('/api/line/mark-read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markAll: true, drawId: appState.currentDrawId })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.lineReadAt) appState.lineReadAt = data.lineReadAt;
    }
  } catch {}
  updateLineUnreadSidebarBadge();
  renderLineSimulator();
  showToast('✅ ทำเครื่องหมายอ่านแชท LINE ครบทุกคนแล้ว');
}

function openSlipFromLineChat(imageUrl, customerName) {
  if (!imageUrl) return;
  const match = (appState.slips || []).find(
    s => s.imageUrl === imageUrl || (customerName && s.customerName === customerName && s.originalImageUrl === imageUrl)
  );
  if (match) {
    currentInspectedSlipId = match.id;
    switchTab('tab-inspector');
    return;
  }
  window.open(imageUrl, '_blank', 'noopener');
}

function renderLineSimulator() {
  const threads = buildLineInboxThreads();
  renderUploadQuickCustomerChips(threads);
  updateLineUnreadSidebarBadge();

  const chats = appState.lineChats || [];
  const totalUnreadSenders = threads.filter(t => t.unreadCount > 0).length;

  const summarySub = document.getElementById('lineInboxSummarySub');
  if (summarySub) {
    summarySub.textContent =
      totalUnreadSenders > 0
        ? `มีคนส่งข้อความใหม่ที่ยังไม่อ่าน ${totalUnreadSenders} คน — คลิกชื่อด้านซ้ายเพื่อเปิดอ่าน`
        : `รายชื่อลูกค้าจริง ${threads.length} คนในงวดนี้ (อ่านครบทุกคนแล้ว)`;
  }

  const filterUnreadCountEl = document.getElementById('lineFilterUnreadCount');
  if (filterUnreadCountEl) {
    filterUnreadCountEl.textContent = totalUnreadSenders > 0 ? `(${totalUnreadSenders})` : '';
  }
  document.getElementById('btnLineFilterAll')?.classList.toggle('active', lineInboxFilterMode === 'all');
  document.getElementById('btnLineFilterUnread')?.classList.toggle('active', lineInboxFilterMode === 'unread');
  const markAllBtn = document.getElementById('btnMarkAllLineRead');
  if (markAllBtn) {
    markAllBtn.disabled = totalUnreadSenders === 0;
  }

  if (
    !selectedLineInboxCustomer ||
    selectedLineInboxCustomer === '__ALL__' ||
    !threads.some(t => t.customerName === selectedLineInboxCustomer)
  ) {
    selectedLineInboxCustomer = threads[0]?.customerName || '';
  }

  const searchQuery = (document.getElementById('lineInboxSearchInput')?.value || '').trim().toLowerCase();
  const visibleThreads = threads.filter(t => {
    if (lineInboxFilterMode === 'unread' && t.unreadCount === 0) return false;
    if (searchQuery && !t.customerName.toLowerCase().includes(searchQuery)) return false;
    return true;
  });

  const listEl = document.getElementById('lineInboxCustomerList');
  if (listEl) {
    const rowsHtml =
      visibleThreads.length === 0
        ? `<div class="text-muted" style="font-size:12px;text-align:center;padding:18px 8px;">${
            lineInboxFilterMode === 'unread'
              ? '🎉 ไม่มีข้อความที่ยังไม่อ่าน'
              : threads.length === 0
                ? 'ยังไม่มีข้อความเข้าจาก LINE OA ในงวดนี้'
                : 'ไม่พบรายชื่อที่ค้นหา'
          }</div>`
        : visibleThreads
            .map(t => {
              const isSelected = selectedLineInboxCustomer === t.customerName;
              const isUnread = t.unreadCount > 0;
              const initial = escapeHtml(Array.from(t.customerName.trim())[0] || '👤');
              const previewText = t.lastMsg
                ? t.lastMsg.text || (t.lastMsg.imageUrl ? '📷 ส่งรูปโพย' : '')
                : t.slipCount > 0
                  ? `ส่งโพยแล้ว ${t.slipCount} บิล`
                  : 'ยังไม่มีข้อความ';
              const timeStr = t.lastTimeMs ? formatThaiDateTime(new Date(t.lastTimeMs).toISOString()) : '';
              return `
                <div class="line-sender-item ${isUnread ? 'is-unread' : ''} ${isSelected ? 'active' : ''}"
                     onclick="selectLineInboxCustomer('${escapeJsArg(t.customerName)}')">
                  <div class="line-sender-avatar">
                    ${initial}
                    ${isUnread ? '<span class="line-sender-dot" title="ยังไม่อ่าน"></span>' : ''}
                  </div>
                  <div style="min-width:0;flex:1;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                      <span style="font-size:12.5px;font-weight:${isUnread ? '800' : '600'};color:var(--text-main);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${escapeHtml(t.customerName)}
                      </span>
                      ${
                        isUnread
                          ? `<span class="line-unread-badge" title="ยังไม่อ่าน ${t.unreadCount} ข้อความ">${t.unreadCount}</span>`
                          : t.slipCount > 0
                            ? `<span class="badge-100" style="font-size:10px;flex-shrink:0;">${t.slipCount} บิล</span>`
                            : ''
                      }
                    </div>
                    <div class="text-muted" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;">
                      ${escapeHtml(previewText)}
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-top:2px;font-size:10px;color:var(--text-muted);">
                      <span>${escapeHtml(timeStr)}</span>
                      <span>${isUnread ? '🟢 ยังไม่อ่าน' : t.messages.length > 0 ? '✓ อ่านแล้ว' : ''}</span>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('');

    listEl.innerHTML = rowsHtml;
  }

  const activeThread = selectedLineInboxCustomer
    ? threads.find(t => t.customerName === selectedLineInboxCustomer) || null
    : null;
  const filteredChats = selectedLineInboxCustomer
    ? chats.filter(m => String(m.customerName || '').trim() === selectedLineInboxCustomer)
    : [];

  const threadHeaderEl = document.getElementById('lineActiveThreadHeader');
  if (threadHeaderEl) {
    if (!activeThread) {
      threadHeaderEl.innerHTML = `
        <div>
          <strong style="font-size:13.5px;">💬 กล่องข้อความ LINE OA</strong>
          <div class="text-muted" style="font-size:11.5px;">ยังไม่มีแชทลูกค้าในงวดนี้ หรือเลือกรายชื่อทางด้านซ้ายเพื่อสนทนา</div>
        </div>
      `;
    } else {
      const otherUnpaid = (appState.customerUnpaidAcrossDraws || {})[activeThread.customerName] || [];
      const unpaidChipsHtml = otherUnpaid
        .map(u => {
          const shortTitle = String(u.drawTitle || u.drawId || '').replace(/^งวดวันที่\s*/, '');
          const goTab = u.remainingDue > 0 || u.pendingCount > 0 ? 'tab-payments' : 'tab-inspector';
          if (u.remainingDue > 0.01) {
            return `<button type="button" class="line-unpaid-chip" onclick="jumpToDrawAndTab('${escapeJsArg(u.drawId)}', '${goTab}')" title="คลิกเพื่อสลับไปเปิดหน้าเคลียร์เงินของงวดนี้ทันที">⚠️ ค้าง${escapeHtml(shortTitle)}: ${u.remainingDue.toLocaleString()} ฿</button>`;
          }
          if (u.pendingCount > 0) {
            return `<button type="button" class="line-unpaid-chip is-pending" onclick="jumpToDrawAndTab('${escapeJsArg(u.drawId)}', 'tab-payments')" title="คลิกเพื่อดูสลิปที่รอยืนยันในงวดนี้">⏳ สลิปรอยืนยัน ${escapeHtml(shortTitle)} (${u.pendingCount})</button>`;
          }
          return `<button type="button" class="line-unpaid-chip is-pending" onclick="jumpToDrawAndTab('${escapeJsArg(u.drawId)}', 'tab-inspector')" title="คลิกเพื่อเปิดตรวจบิลในงวดนี้">📝 รอตรวจบิล ${escapeHtml(shortTitle)} (${u.unapprovedCount} ใบ)</button>`;
        })
        .join('');

      threadHeaderEl.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:13.5px;">👤 ${escapeHtml(activeThread.customerName)}</strong>
            ${unpaidChipsHtml ? `<span class="line-unpaid-strip">${unpaidChipsHtml}</span>` : ''}
          </div>
          <div class="text-muted" style="font-size:11.5px;margin-top:2px;">
            ${activeThread.messages.length} ข้อความ • ${activeThread.slipCount} บิลในงวดนี้
            ${activeThread.unapprovedCount > 0 ? `• <span style="color:#f59e0b;font-weight:700;">รอตรวจ ${activeThread.unapprovedCount} บิล</span>` : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          ${
            activeThread.latestSlipId
              ? `<button type="button" class="btn btn-primary btn-sm" onclick="currentInspectedSlipId='${escapeJsArg(activeThread.latestSlipId)}'; switchTab('tab-inspector');">🔍 เปิดตรวจบิล</button>`
              : ''
          }
          <button type="button" class="btn btn-outline btn-sm" onclick="markLineCustomerUnread('${escapeJsArg(activeThread.customerName)}')">📩 ทำเป็นยังไม่อ่าน</button>
        </div>
      `;
    }
  }

  const stream = document.getElementById('lineChatStream');
  if (!stream) return;

  if (filteredChats.length === 0) {
    stream.innerHTML = `<div class="text-muted" style="margin:auto;text-align:center;font-size:13px;padding:24px;">ยังไม่มีข้อความแชทในห้องนี้</div>`;
  } else {
    const canManagePay = canAccessTab('tab-payments');
    const payMap = appState.paymentImageMap || {};
    stream.innerHTML = filteredChats
      .map(msg => {
        const isCustomer = msg.sender === 'customer';
        const isAdmin = msg.sender === 'admin';
        const wrapClass = isCustomer ? 'customer' : isAdmin ? 'admin' : 'bot';
        const senderLabel = isCustomer
          ? `👤 ${escapeHtml(msg.customerName)} (${formatThaiDateTime(msg.timestamp)})`
          : isAdmin
            ? `🧑‍💼 ${escapeHtml(msg.actorName || 'แอดมิน')} • ส่งไป LINE OA ✓ (${formatThaiDateTime(msg.timestamp)})`
            : `🤖 ระบบตอบรับอัตโนมัติ (${formatThaiDateTime(msg.timestamp)})`;
        const payLink =
          msg.imageUrl &&
          (payMap[msg.imageUrl] ||
            (msg.paymentId
              ? { paymentId: msg.paymentId, drawId: msg.paymentDrawId || appState.currentDrawId }
              : null));
        let imageActionsHtml = '';
        if (msg.imageUrl && canManagePay) {
          imageActionsHtml = payLink
            ? `<div class="chat-img-actions"><button type="button" class="chat-img-pay-btn is-linked" onclick="jumpToDrawAndTab('${escapeJsArg(payLink.drawId || appState.currentDrawId)}', 'tab-payments')">💸 ดูสลิปในหน้าเคลียร์เงิน ➔</button></div>`
            : `<div class="chat-img-actions"><button type="button" class="chat-img-pay-btn" onclick="convertLineChatImageToPayment('${escapeJsArg(msg.imageUrl)}', '${escapeJsArg(msg.customerName || '')}', this)">💸 บันทึกเป็นสลิปโอน</button></div>`;
        }
        return `
          <div class="chat-bubble-wrap ${wrapClass}">
            <div class="chat-sender-name">${senderLabel}</div>
            <div class="chat-bubble">${escapeHtml(msg.text || '')}${
          msg.imageUrl
            ? `<br/><img src="${escapeHtml(msg.imageUrl)}" class="chat-thumb" alt="รูปโพย" onclick="openSlipFromLineChat('${escapeJsArg(msg.imageUrl)}', '${escapeJsArg(msg.customerName || '')}')" title="คลิกเพื่อเปิดตรวจบิลนี้" />${imageActionsHtml}`
            : ''
        }</div>
          </div>
        `;
      })
      .join('');
  }

  stream.scrollTop = stream.scrollHeight;
  updateLineReplyComposerUi();
}

async function jumpToDrawAndTab(drawId, tabId) {
  if (drawId && drawId !== appState.currentDrawId) {
    await onSwitchDraw(drawId);
  }
  if (tabId) {
    switchTab(tabId);
  }
}

async function convertLineChatImageToPayment(imageUrl, customerName, btnEl) {
  if (!imageUrl) return;
  const origText = btnEl ? btnEl.textContent : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = '⏳ AI กำลังอ่านสลิป...';
  }
  try {
    const res = await fetch('/api/payments/from-chat-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl, customerName })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถแปลงเป็นสลิปโอนเงินได้'}`);
      return;
    }
    const targetDrawId = data.payment?.drawId || appState.currentDrawId;
    await fetchAppState(targetDrawId);
    switchTab('tab-payments');
    const amt = Number(data.payment?.amount || 0);
    const bank = data.payment?.bankName || 'โอนธนาคาร';
    const drawTitle = data.matchedDrawTitle || appState.currentDraw?.title || '';
    showToast(
      amt > 0
        ? `💸 บันทึกสลิป ${bank} ${amt.toLocaleString()} ฿ → ผูกเข้า ${drawTitle} แล้ว!`
        : `💸 บันทึกรูปเข้าคิวสลิปใน ${drawTitle} แล้ว (กรุณาระบุยอดเงินและกดยืนยัน)`
    );
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err?.message || err}`);
  } finally {
    if (btnEl && btnEl.isConnected) {
      btnEl.disabled = false;
      btnEl.textContent = origText;
    }
  }
}

function setLineComposerMode(mode) {
  lineComposerMode = mode === 'manual' ? 'manual' : 'reply';
  document.getElementById('btnLineModeReply')?.classList.toggle('active', lineComposerMode === 'reply');
  document.getElementById('btnLineModeManual')?.classList.toggle('active', lineComposerMode === 'manual');
  document.getElementById('lineRealReplyPanel')?.classList.toggle('hidden', lineComposerMode !== 'reply');
  document.getElementById('lineManualEntryPanel')?.classList.toggle('hidden', lineComposerMode !== 'manual');
  updateLineReplyComposerUi();
}

function updateLineReplyComposerUi() {
  const statusEl = document.getElementById('lineReplyTargetStatus');
  const sendBtn = document.getElementById('btnSendLineReply');
  const inputEl = document.getElementById('lineReplyInput');
  if (!statusEl || !sendBtn) return;

  const targetCustomer =
    selectedLineInboxCustomer && selectedLineInboxCustomer !== '__ALL__'
      ? selectedLineInboxCustomer
      : '';
  const hasToken = Boolean(appState.hasLineAccessToken);
  const hasTargetId = Boolean(targetCustomer && appState.lineReplyTargets?.[targetCustomer]);

  statusEl.classList.remove('ready', 'warn');
  if (!targetCustomer) {
    statusEl.innerHTML = '<span>💬 กรุณาคลิกเลือกรายชื่อผู้ส่งทางด้านซ้าย เพื่อส่งข้อความตอบกลับไปยัง LINE OA ของลูกค้า</span>';
    sendBtn.disabled = true;
    if (inputEl) inputEl.disabled = true;
    return;
  }

  if (!hasToken) {
    statusEl.classList.add('warn');
    statusEl.innerHTML = `<span>ส่งถึง: <strong>👤 ${escapeHtml(targetCustomer)}</strong></span><span style="color:var(--warning);font-weight:600;">⚠️ ยังไม่ได้ใส่ LINE Channel Access Token (ตั้งค่าในแท็บ 7)</span>`;
    sendBtn.disabled = true;
    if (inputEl) inputEl.disabled = true;
    return;
  }

  if (!hasTargetId) {
    statusEl.classList.add('warn');
    statusEl.innerHTML = `<span>ส่งถึง: <strong>👤 ${escapeHtml(targetCustomer)}</strong></span><span style="color:var(--warning);font-weight:600;">⚠️ ข้อความเก่าเข้ามาก่อนเปิดระบบตอบแชต — รอคนนี้ทักมาอีก 1 ครั้ง ระบบจะเชื่อม LINE ID ให้อัตโนมัติ</span>`;
    sendBtn.disabled = true;
    if (inputEl) inputEl.disabled = true;
    return;
  }

  statusEl.classList.add('ready');
  statusEl.innerHTML = `<span>กำลังตอบกลับถึง: <strong>👤 ${escapeHtml(targetCustomer)}</strong></span><span style="color:var(--line-green);font-weight:700;">🟢 เชื่อมต่อ LINE OA ✓</span>`;
  sendBtn.disabled = false;
  if (inputEl) inputEl.disabled = false;
}

function insertLineQuickReply(text) {
  const inputEl = document.getElementById('lineReplyInput');
  if (!inputEl || inputEl.disabled) {
    showToast('กรุณาคลิกเลือกผู้ส่งทางด้านซ้ายที่มีการเชื่อมต่อ LINE OA ก่อนครับ');
    return;
  }
  const cur = inputEl.value.trim();
  inputEl.value = cur ? `${cur} ${text}` : text;
  inputEl.focus();
}

function onLineReplyKeydown(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    sendRealLineReply();
  }
}

async function sendRealLineReply() {
  const targetCustomer =
    selectedLineInboxCustomer && selectedLineInboxCustomer !== '__ALL__'
      ? selectedLineInboxCustomer
      : '';
  if (!targetCustomer) {
    showToast('กรุณาคลิกเลือกชื่อลูกค้าทางด้านซ้ายก่อนส่งข้อความครับ');
    return;
  }
  const inputEl = document.getElementById('lineReplyInput');
  const sendBtn = document.getElementById('btnSendLineReply');
  const text = (inputEl?.value || '').trim();
  if (!text) {
    showToast('กรุณาพิมพ์ข้อความก่อนกดส่งครับ');
    inputEl?.focus();
    return;
  }

  const prevLabel = sendBtn ? sendBtn.textContent : '';
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = '⏳ กำลังส่ง...';
  }
  try {
    const res = await fetch('/api/line/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drawId: appState.currentDrawId,
        customerName: targetCustomer,
        text
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ส่งข้อความไป LINE ไม่สำเร็จ'}`);
      return;
    }
    if (inputEl) inputEl.value = '';
    await fetchAppState();
    showToast(`📤 ส่งข้อความถึง "${targetCustomer}" ทาง LINE OA เรียบร้อยแล้ว!`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการเชื่อมต่อ: ${err?.message || err}`);
  } finally {
    if (sendBtn) {
      sendBtn.textContent = prevLabel || '📤 ส่งข้อความไป LINE';
    }
    updateLineReplyComposerUi();
  }
}

async function sendLineTextMessage() {
  const textEl = document.getElementById('lineMessageInput');
  const text = textEl.value.trim();
  if (!text) {
    showToast('กรุณาพิมพ์ตัวเลขหวยก่อนกดบันทึกครับ');
    return;
  }

  const customerName = getSimCustomerName();
  if (!customerName) {
    showToast('กรุณาคลิกเลือกชื่อลูกค้าด้านซ้าย หรือพิมพ์ชื่อลูกค้าก่อนครับ');
    return;
  }

  const submittedAt = getSimSubmittedAt('simTimingSelect');
  textEl.value = '';

  await fetch('/api/line/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      drawId: appState.currentDrawId,
      customerName,
      text,
      submittedAt
    })
  });

  selectedLineInboxCustomer = customerName;
  await fetchAppState();
  showToast(`💬 บันทึกบิลของ "${customerName}" เข้าสู่ ${appState.currentDraw?.title || 'งวดนี้'} เรียบร้อย!`);
}

async function sendLineCustomPhoto(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;
  const customerName = getSimCustomerName();
  if (!customerName) {
    inputEl.value = '';
    showToast('กรุณาคลิกเลือกชื่อลูกค้าด้านซ้าย หรือพิมพ์ชื่อลูกค้าก่อนแนบรูปครับ');
    return;
  }
  const submittedAt = getSimSubmittedAt('simTimingSelect');
  const rawBase64 = await fileToBase64(file);
  const base64Image = await compressImageDataUrl(rawBase64, 1800, 0.84);

  showToast(`📸 กำลังส่งรูปโพยของ "${customerName}" เข้าระบบ...`);
  await fetch('/api/line/simulate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      drawId: appState.currentDrawId,
      customerName,
      base64Image,
      submittedAt,
      text: `ส่งรูปโพย (${file.name})`
    })
  });

  inputEl.value = '';
  selectedLineInboxCustomer = customerName;
  await fetchAppState();
  showToast(`✅ บันทึกรูปโพยของ "${customerName}" สำเร็จ!`);
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function sliceImageInto4Columns(dataUrl) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const slices = [];
      const tableLeft = img.width * 0.05;
      const tableWidth = img.width * 0.92;
      const colWidth = tableWidth / 4;
      const tableTop = img.height * 0.11;
      const tableHeight = img.height * 0.86;

      for (let i = 0; i < 4; i++) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(colWidth);
        canvas.height = Math.round(tableHeight);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(
          img,
          Math.round(tableLeft + i * colWidth),
          Math.round(tableTop),
          Math.round(colWidth),
          Math.round(tableHeight),
          0,
          0,
          canvas.width,
          canvas.height
        );
        slices.push(canvas.toDataURL('image/jpeg', 0.92));
      }
      resolve(slices);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function rotateBase64Image90(dataUrl, degrees = 90) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const rad = (degrees * Math.PI) / 180;
      const isRightAngle = Math.abs(degrees) % 180 === 90;
      canvas.width = isRightAngle ? img.height : img.width;
      canvas.height = isRightAngle ? img.width : img.height;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.94));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function renderUploadFullImagePreview() {
  const grid = document.getElementById('slicePreviewGrid');
  if (!grid || !uploadedBase64Image) return;
  document.getElementById('btnClearUploadPreview')?.classList.remove('hidden');
  grid.innerHTML = `
    <div class="slice-item" style="grid-column: 1 / -1; text-align:center;">
      <div style="margin-bottom:6px;font-weight:700;color:var(--text-main);">📄 ภาพโพยความละเอียดสูงเต็มใบ (รองรับ 2, 4, 5 และ 8 คอลัมน์อัตโนมัติ)</div>
      <img src="${escapeHtml(uploadedBase64Image)}" style="max-width:100%;max-height:280px;object-fit:contain;border-radius:6px;border:1px solid var(--border);" />
    </div>
  `;
}

function clearUploadPreviewImage(silent = false) {
  uploadedBase64Image = '';
  uploadedColumnSlices = null;
  const input = document.getElementById('directFileInput');
  if (input) input.value = '';
  const grid = document.getElementById('slicePreviewGrid');
  if (grid) {
    grid.innerHTML = '<div class="slice-item">ยังไม่ได้เลือกรูปโพย (รองรับ 2, 4, 5 และ 8 คอลัมน์อัตโนมัติ)</div>';
  }
  document.getElementById('btnClearUploadPreview')?.classList.add('hidden');
  if (!silent) {
    showToast('🗑️ ยกเลิกรูปที่เลือกแล้ว');
  }
}

async function rotateUploadPreviewImage(degrees) {
  if (!uploadedBase64Image) {
    showToast('กรุณาเลือกรูปโพยก่อนกดหมุนภาพครับ');
    return;
  }
  uploadedBase64Image = await rotateBase64Image90(uploadedBase64Image, degrees);
  uploadedColumnSlices = null;
  renderUploadFullImagePreview();
  showToast(`🔄 หมุนรูปโพย ${degrees > 0 ? 'ขวา 90°' : 'ซ้าย 90°'} เรียบร้อย พร้อมส่งให้ AI อ่าน`);
}

let currentInspectorRotation = 0;
async function rotateInspectorImage(degrees) {
  const imgEl = document.getElementById('inspectorImage');
  if (!imgEl) return;
  const targetSlipId = currentInspectedSlipId;
  currentInspectorRotation = ((currentInspectorRotation + degrees) % 360 + 360) % 360;

  if (imgEl.src) {
    const rotated = await rotateBase64Image90(imgEl.src, degrees);
    if (rotated && rotated.startsWith('data:image/')) {
      imgEl.style.transform = '';
      imgEl.src = rotated;
    } else {
      imgEl.style.transform = `rotate(${currentInspectorRotation}deg)`;
    }
  } else {
    imgEl.style.transform = `rotate(${currentInspectorRotation}deg)`;
  }

  if (targetSlipId) {
    const slipObj = (appState.slips || []).find(s => s.id === targetSlipId);
    if (slipObj) slipObj.rotationDeg = currentInspectorRotation;
    fetch(`/api/slips/${encodeURIComponent(targetSlipId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rotationDeg: currentInspectorRotation })
    }).catch(() => {});
  }

  showToast(`🔄 หมุนรูปโพยต้นฉบับ ${degrees > 0 ? 'ขวา 90°' : 'ซ้าย 90°'} และบันทึกมุมภาพเรียบร้อย`);
}

async function reOcrCurrentSlip(forceMode = '', forceProvider = '') {
  if (!currentInspectedSlipId) {
    showToast('กรุณาเลือกบิลที่ต้องการอ่านใหม่ก่อนครับ');
    return;
  }
  const isProForced = forceMode === 'pro_only';
  const isDeepSeekForced = forceProvider === 'deepseek';
  const btn = document.getElementById(
    isDeepSeekForced ? 'btnReOcrSlipDeepSeek' : isProForced ? 'btnReOcrSlipPro' : 'btnReOcrSlip'
  );
  const imgEl = document.getElementById('inspectorImage');
  const payload = { rotationDeg: currentInspectorRotation };
  if (forceMode) payload.forceMode = forceMode;
  if (forceProvider) payload.forceProvider = forceProvider;
  if (imgEl && imgEl.src && imgEl.src.startsWith('data:image/')) {
    payload.base64Image = imgEl.src;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = isDeepSeekForced
      ? '🐋 กำลังอ่านด้วย DeepSeek...'
      : isProForced
        ? '🎯 กำลังอ่านด้วย Pro...'
        : '⏳ กำลังอ่านลายมือ...';
  }
  try {
    const res = await fetch(`/api/slips/${encodeURIComponent(currentInspectedSlipId)}/reocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถอ่านโพยใหม่ได้'}`);
      return;
    }
    await fetchAppState(appState.currentDrawId);
    showToast(
      `✅ ${isDeepSeekForced ? 'อ่านด้วย DeepSeek สำเร็จ!' : isProForced ? 'อ่านใหม่ด้วย Pro สำเร็จ!' : 'อ่านโพยใหม่สำเร็จ!'} พบ ${data.slip?.totalItems || 0} รายการ (ยอดรวม ${(data.slip?.totalMoney || 0).toLocaleString()} บาท)`
    );
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการอ่านโพยใหม่: ${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = isDeepSeekForced
        ? '🐋 อ่านด้วย DeepSeek'
        : isProForced
          ? '🎯 อ่านใหม่ด้วย Pro'
          : '🤖 อ่านโพยนี้ใหม่';
    }
  }
}

async function previewUploadImage(inputEl) {
  const file = inputEl.files?.[0];
  if (!file) return;

  const rawBase64 = await fileToBase64(file);
  uploadedBase64Image = await compressImageDataUrl(rawBase64, 1800, 0.84);
  // Send compressed high-resolution image directly to Gemini Pro so multi-column slips stay readable without bloating uploads/
  uploadedColumnSlices = null;
  renderUploadFullImagePreview();
  showToast('📸 โหลดรูปโพยความละเอียดสูงเต็มใบพร้อมส่งให้ AI อ่านแล้ว (กดหมุนภาพได้หากรูปตะแคง)');
}

function openUploadSlipModal(prefillCustomer = '') {
  const overlay = document.getElementById('uploadSlipModalOverlay');
  if (!overlay) return;
  renderUploadQuickCustomerChips(buildLineInboxThreads());
  const custInput = document.getElementById('uploadCustomerName');
  const candidate = String(prefillCustomer || selectedLineInboxCustomer || '').trim();
  if (custInput && !custInput.value.trim() && candidate && candidate !== '__ALL__') {
    custInput.value = candidate;
  }
  overlay.classList.remove('hidden');
}

function closeUploadSlipModal() {
  const overlay = document.getElementById('uploadSlipModalOverlay');
  if (overlay) overlay.classList.add('hidden');
}

document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') {
    const overlay = document.getElementById('uploadSlipModalOverlay');
    if (overlay && !overlay.classList.contains('hidden')) {
      closeUploadSlipModal();
    }
  }
});

async function runDirectOcrUpload() {
  if (!uploadedBase64Image) {
    showToast('⚠️ กรุณาเลือกรูปโพยกระดาษก่อนกดเริ่มอ่านครับ');
    return;
  }
  const btn = document.getElementById('btnRunOcr');
  const customerName = document.getElementById('uploadCustomerName').value.trim() || 'ลูกค้าทั่วไป';
  const title = document.getElementById('uploadSlipTitle').value.trim() || `โพยกระดาษ - ${customerName}`;
  const timingMode = document.getElementById('uploadTimingSelect')?.value || 'after_cutoff';
  const isTrainingOnly = timingMode === 'training_only';
  const submittedAt = getSimSubmittedAt('uploadTimingSelect');

  btn.disabled = true;
  isDirectOcrRunning = true;
  renderAntigravityStatusUi();
  btn.textContent = isTrainingOnly
    ? '🧠 กำลังอ่านโพยเก่าเพื่อฝึกสอนลายมือให้ AI (ไม่คิดเงินรวมในงวดปัจจุบัน)...'
    : '⏳ กำลังอ่านลายมือด้วย AI + ตรวจสอบกฎคณิตศาสตร์ 4 ชั้น...';

  try {
    const res = await fetch('/api/slips/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drawId: appState.currentDrawId,
        customerName,
        title,
        submittedAt,
        isTrainingOnly,
        base64Image: uploadedBase64Image,
        columnSlices: uploadedColumnSlices
      })
    });
    const data = await res.json();
    await fetchAppState();

    if (data.isPaymentSlip) {
      clearUploadPreviewImage(true);
      closeUploadSlipModal();
      switchTab('tab-payments');
      showToast(data.message || `💳 ตรวจพบสลิปโอนเงิน ${Number(data.payment?.amount || 0).toLocaleString()} บาท — บันทึกเข้าคิวรอตรวจในแท็บ 7 แล้ว`);
      return;
    }

    if (data.skippedNonLottery || !data.slip) {
      if (data.skippedNonLottery) {
        clearUploadPreviewImage(true);
        closeUploadSlipModal();
      }
      showToast(`🚫 ${data.error || 'ภาพนี้ไม่ใช่โพยหวย — ระบบข้ามไม่นำเข้าคิวบิลครับ'}`);
      return;
    }

    if (data.slip) {
      clearUploadPreviewImage(true);
      closeUploadSlipModal();
      currentInspectedSlipId = data.slip.id;
      switchTab('tab-inspector');
      renderInspectorSelector();
      if (data.queuedForAntigravity || isPendingOcrSlip(data.slip)) {
        showToast(
          `🤖 ส่งรูปโพยให้ระบบ AI อ่านแล้ว! หน้าเว็บจะอัปเดตตัวเลขอัตโนมัติทันทีที่อ่านเสร็จ`
        );
      } else {
        showToast(
          isTrainingOnly
            ? `🧠 โหลดโพยเก่าเข้าโหมดฝึกสอนสำเร็จ! แก้ไขตัวเลขที่เพี้ยนในตารางเพื่อให้ AI จำลายมือได้เลย (ไม่รวมในยอดเงินงวดปัจจุบัน)`
            : `✅ อ่านโพยสำเร็จ (${data.slip.totalItems} รายการ รวม ${data.slip.totalMoney.toLocaleString()} บาท)`
        );
      }
    }
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  } finally {
    isDirectOcrRunning = false;
    renderAntigravityStatusUi();
    btn.disabled = false;
    btn.textContent = '🚀 เริ่มอ่านลายมือในโพยด้วย AI';
  }
}

// ============================================================================
// แท็บที่ 6: ดึงผลสลากกินแบ่งรัฐบาล (กองสลาก) & ตรวจเช็คคนถูกรางวัล
// ============================================================================
function onWinningDigitInput(el, maxLen) {
  if (!el) return;
  const clean = String(el.value || '').replace(/[^\d]/g, '').slice(0, maxLen);
  if (el.value !== clean) el.value = clean;
}

function onFirstPrizeInput(elOrVal) {
  if (elOrVal && typeof elOrVal === 'object' && 'value' in elOrVal) {
    onWinningDigitInput(elOrVal, 6);
  }
}

async function fetchLatestGloLotteryResult() {
  const btn = document.getElementById('btnFetchGloResult');
  if (btn) btn.disabled = true;
  showToast('🔄 กำลังดึงผลสลากจริงจากกองสลาก (glo.or.th)...');
  try {
    const res = await fetch('/api/draws/winning-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drawId: appState.currentDrawId,
        action: 'fetch_glo'
      })
    });
    if (!res.ok) {
      showToast(`⏳ ${await readApiError(res, 'ไม่สามารถดึงผลรางวัลได้')}`);
      return;
    }
    const data = await res.json();
    await fetchAppState();
    const w = data.winningResult || {};
    const fStr = Array.isArray(w.threeFront) && w.threeFront.length ? ` | 3 ตัวหน้า: ${w.threeFront.join(', ')}` : '';
    const bStr = Array.isArray(w.threeBack) && w.threeBack.length ? ` | 3 ตัวหลัง: ${w.threeBack.join(', ')}` : '';
    showToast(`🏆 ดึงผลกองสลากจริงสำเร็จ! รางวัลที่ 1: ${w.firstPrize || '-'}${fStr}${bStr} | เลขท้าย 2 ตัว: ${w.twoBottom || '-'}`);
  } finally {
    renderWinnersTab();
  }
}

async function clearWinningResult() {
  const res = await fetch('/api/draws/winning-result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      drawId: appState.currentDrawId,
      action: 'clear'
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถล้างผลรางวัลได้')}`);
    return;
  }
  await fetchAppState();
  showToast('🗑️ ล้างผลรางวัลงวดนี้แล้ว');
}

async function saveManualWinningResult() {
  const firstPrize = (document.getElementById('winFirstPrizeInput')?.value || '').trim();
  const front1 = (document.getElementById('winThreeFront1Input')?.value || '').trim();
  const front2 = (document.getElementById('winThreeFront2Input')?.value || '').trim();
  const back1 = (document.getElementById('winThreeBack1Input')?.value || '').trim();
  const back2 = (document.getElementById('winThreeBack2Input')?.value || '').trim();
  const twoBottom = (document.getElementById('winTwoBottomInput')?.value || '').trim();

  const threeFront = [front1, front2].filter(Boolean);
  const threeBack = [back1, back2].filter(Boolean);

  const res = await fetch('/api/draws/winning-result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      drawId: appState.currentDrawId,
      action: 'manual',
      firstPrize,
      threeFront,
      threeBack,
      twoBottom
    })
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกผลรางวัลได้')}`);
    return;
  }

  await fetchAppState();
  showToast('🎯 คำนวณตรวจเช็คคนถูกรางวัลครบทุกบิลเรียบร้อยแล้ว!');
}

function renderWinnersTab() {
  const wc = appState.winnerCheck;
  if (!wc) return;

  const win = wc.winningResult || {};
  const fin = wc.financialSummary || {};
  const tickets = wc.winningTickets || [];
  const runners = wc.winnersByRunner || [];
  const claims = wc.dealerClaims || [];
  const drawTitle = appState.currentDraw?.title || 'งวดนี้';
  const isFuture = Boolean(win.isFutureDraw);
  const hasResult = Boolean(win.hasWinningResult);

  const fpEl = document.getElementById('winFirstPrizeInput');
  const f1El = document.getElementById('winThreeFront1Input');
  const f2El = document.getElementById('winThreeFront2Input');
  const b1El = document.getElementById('winThreeBack1Input');
  const b2El = document.getElementById('winThreeBack2Input');
  const twoBotEl = document.getElementById('winTwoBottomInput');

  const frontArr = Array.isArray(win.threeFront) ? win.threeFront : [];
  const backArr = Array.isArray(win.threeBack) ? win.threeBack : [];

  if (fpEl) {
    fpEl.value = hasResult ? (win.firstPrize || '') : '';
    fpEl.disabled = isFuture;
  }
  if (f1El) {
    f1El.value = hasResult ? (frontArr[0] || '') : '';
    f1El.disabled = isFuture;
  }
  if (f2El) {
    f2El.value = hasResult ? (frontArr[1] || '') : '';
    f2El.disabled = isFuture;
  }
  if (b1El) {
    b1El.value = hasResult ? (backArr[0] || '') : '';
    b1El.disabled = isFuture;
  }
  if (b2El) {
    b2El.value = hasResult ? (backArr[1] || '') : '';
    b2El.disabled = isFuture;
  }
  if (twoBotEl) {
    twoBotEl.value = hasResult ? (win.twoBottom || '') : '';
    twoBotEl.disabled = isFuture;
  }

  const fetchBtn = document.getElementById('btnFetchGloResult');
  const saveWinBtn = document.getElementById('btnSaveManualWin');
  const clearWinBtn = document.getElementById('btnClearWinResult');
  if (fetchBtn) fetchBtn.disabled = isFuture;
  if (saveWinBtn) saveWinBtn.disabled = isFuture;
  if (clearWinBtn) clearWinBtn.classList.toggle('hidden', !hasResult || isFuture);

  const statusBannerEl = document.getElementById('winDrawStatusBanner');
  if (statusBannerEl) {
    if (isFuture) {
      statusBannerEl.className = 'validation-banner warn';
      statusBannerEl.innerHTML = `<div><strong>⏳ งวด "${escapeHtml(drawTitle)}" ยังไม่ถึงวันออกรางวัล</strong> — ยังไม่สามารถดึงหรือแสดงผลรางวัลงวดนี้ได้</div>`;
    } else if (!hasResult) {
      statusBannerEl.className = 'validation-banner ai';
      statusBannerEl.innerHTML = `<div><strong>📌 ยังไม่ได้ดึงผลรางวัลงวด "${escapeHtml(drawTitle)}"</strong> — กดปุ่ม <strong>"🔄 ดึงผลกองสลากงวดนี้ (glo.or.th)"</strong> เพื่อดึงผลรางวัลจริง</div>`;
    } else {
      statusBannerEl.className = 'validation-banner hidden';
      statusBannerEl.innerHTML = '';
    }
  }

  const srcEl = document.getElementById('winResultSourceText');
  if (srcEl) {
    if (isFuture) {
      srcEl.textContent = `⏳ ยังไม่ถึงวันออกรางวัล (${drawTitle}) — ระบบจะเปิดให้ดึงผลจริงจากสำนักงานสลากฯ ได้ในวันออกรางวัล`;
    } else if (!hasResult) {
      srcEl.textContent = `ยังไม่มีผลรางวัลงวดนี้ (${drawTitle}) — กดดึงผลจริงจากกองสลากหรือกรอกเลขรางวัลเมื่อออกผลแล้ว`;
    } else {
      const frontStr = frontArr.length ? frontArr.join(' / ') : '-';
      const backStr = backArr.length ? backArr.join(' / ') : '-';
      srcEl.textContent = `${win.source || 'ผลรางวัลจริง'} • รางวัลที่ 1: ${win.firstPrize || '-'} • 3 ตัวหน้า: ${frontStr} • 3 ตัวหลัง: ${backStr} • เลขท้าย 2 ตัว: ${win.twoBottom || '-'}`;
    }
  }

  const kpiCnt = document.getElementById('winKpiTicketCount');
  if (kpiCnt) {
    const rates = wc.payoutRates || appState.settings?.payoutRates || { threeStraight: 550, threeToad: 110, threeFourTimes: 125, twoTop: 65, twoBottom: 65 };
    kpiCnt.textContent = `${tickets.length} รายการ`;
    document.getElementById('winKpiRunnerCount').textContent = `จากเด็กโพย ${runners.length} คน`;
    document.getElementById('winKpiTotalPayout').textContent = `${(fin.totalCustomerPayout || 0).toLocaleString()} ฿`;
    document.getElementById('winKpiSaved50').textContent =
      fin.totalSavedBy50Cutoff > 0
        ? `ประหยัดจากกติกาเลขอั้น 50% ได้ถึง ${fin.totalSavedBy50Cutoff.toLocaleString()} ฿!`
        : `ไม่มีรายการที่ติดหัก 50%`;
    document.getElementById('winKpiDealerRecovery').textContent = `${(fin.totalDealerRecovery || 0).toLocaleString()} ฿`;
    document.getElementById('winKpiNetOutPocket').textContent = `${(fin.netOutOfPocketPayout || 0).toLocaleString()} ฿`;
    const ratesEl = document.getElementById('winKpiTierRates');
    if (ratesEl) {
      ratesEl.textContent = `เรทจ่าย: 3 ตัวตรง×${rates.threeStraight ?? 550} (หท 50/50) | โต๊ด×${rates.threeToad ?? 110} | 4 ครั้ง×${rates.threeFourTimes ?? 125} | 2 ตัวบน×${rates.twoTop ?? 65} ล่าง×${rates.twoBottom ?? 65}`;
    }
  }

  const tbody = document.getElementById('winningTicketsTableBody');
  if (tbody) {
    if (!hasResult) {
      const msg = isFuture
        ? '⏳ งวดนี้ยังไม่ถึงวันออกรางวัล — ยังไม่สามารถแสดงผลตรวจรางวัลได้'
        : 'ยังไม่มีผลรางวัลสำหรับงวดนี้ (กดดึงผลกองสลากเมื่อออกรางวัลแล้ว)';
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);">${msg}</td></tr>`;
    } else if (tickets.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);">ไม่มีรายการที่ถูกรางวัลสำหรับเลขชุดนี้</td></tr>`;
    } else {
      tbody.innerHTML = tickets
        .map(t => {
          const is100 = t.payoutPercent === 100;
          return `
            <tr>
              <td>
                <div style="font-weight:700;color:var(--text-main);">👤 ${escapeHtml(t.customerName)}</div>
                <div class="text-muted" style="font-size:11.5px;">📌 รอบที่ ${t.roundNumber} (${formatThaiDateTime(t.createdAt)})</div>
              </td>
              <td>
                <code style="color:var(--primary);font-weight:700;">${escapeHtml(t.originalWrite)}</code>
                <div class="text-muted" style="font-size:11px;">คอลัมน์ ${t.col} • แถวที่ ${t.row}</div>
              </td>
              <td>
                <span class="number-pill" style="min-width:42px;font-size:13.5px;">${escapeHtml(t.winNumber)}</span>
                <span style="margin-left:6px;font-weight:600;">${escapeHtml(t.winType)}</span>
              </td>
              <td class="num-col" style="font-weight:700;">${t.betAmount.toLocaleString()} ฿</td>
              <td>
                ${
                  is100
                    ? `<span class="badge-100" title="ส่งก่อนอั้น จ่ายเต็ม 100%">100%</span>`
                    : `<span class="badge-50" title="ส่งหลังอั้น จ่าย ${t.payoutPercent}%">${t.payoutPercent}%</span>`
                }
              </td>
              <td class="num-col">×${t.effectiveRate.toLocaleString()}</td>
              <td class="num-col" style="color:var(--primary);font-weight:700;font-size:15px;">
                ${t.actualPrize.toLocaleString()} ฿
                ${
                  t.savedAmt > 0
                    ? `<div style="font-size:10.5px;color:var(--success);">(ประหยัดไป ${t.savedAmt.toLocaleString()}฿)</div>`
                    : ''
                }
              </td>
              <td style="text-align:right;">
                <button class="btn btn-outline btn-sm" onclick="jumpToSlipInspector('${escapeJsArg(t.slipId)}', ${Number(t.col) || 1}, ${Number(t.row) || 1})">
                  🔍 ดูในโพย
                </button>
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  const runnerWrap = document.getElementById('winnersByRunnerContainer');
  if (runnerWrap) {
    runnerWrap.innerHTML =
      runners.length === 0
        ? `<div class="text-muted" style="padding:12px;text-align:center;">ไม่มีเด็กโพยถูกรางวัล</div>`
        : runners
            .map(
              rw => `
          <div class="contributor-item" style="margin-bottom:8px;">
            <div>
              <strong style="color:var(--text-main);font-size:14.5px;">👤 ${escapeHtml(rw.customerName)}</strong>
              <div class="text-muted">ถูกรางวัลรวม ${rw.winCount} รายการ</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:11px;color:var(--text-muted);">ยอดจ่ายเงินรางวัลรวม</div>
              <strong style="font-family:var(--font-mono);font-size:17px;color:var(--primary);">${rw.totalPrize.toLocaleString()} ฿</strong>
            </div>
          </div>
        `
            )
            .join('');
  }

  const claimWrap = document.getElementById('dealerClaimsContainer');
  if (claimWrap) {
    claimWrap.innerHTML =
      claims.length === 0
        ? `<div class="text-muted" style="padding:12px;text-align:center;">ไม่มีเลขที่ส่งเจ้ามือตรงกับรางวัลในรอบนี้</div>`
        : claims
            .map(
              c => `
          <div class="contributor-item" style="margin-bottom:8px;">
            <div>
              <span class="badge-100">ใบส่งเจ้ามือ รอบที่ ${c.roundNumber}</span>
              <strong style="margin-left:6px;">เลข ${escapeHtml(c.number)} (${escapeHtml(c.matchType)})</strong>
              <div class="text-muted" style="margin-top:2px;">ส่งออกให้ ${escapeHtml(c.dealerName)}: ${c.sentAmount.toLocaleString()} ฿</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:11px;color:var(--text-muted);">เคลมเงินคืนจากเจ้ามือ</div>
              <strong style="font-family:var(--font-mono);font-size:16px;color:var(--success);">+${c.claimPrize.toLocaleString()} ฿</strong>
            </div>
          </div>
        `
            )
            .join('');
  }
}

function exportWinnersExcel() {
  const wc = appState.winnerCheck;
  const tickets = wc?.winningTickets || [];
  if (tickets.length === 0) {
    showToast('ไม่มีรายการผู้ถูกรางวัลให้ส่งออกครับ');
    return;
  }

  const win = wc.winningResult || {};
  const drawTitle = appState.currentDraw?.title || 'งวดวันที่ 16/11';
  const totalPrize = tickets.reduce((s, t) => s + (t.actualPrize || 0), 0);

  const rowsHtml = tickets
    .map(
      (t, idx) => `
      <tr>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${idx + 1}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${escapeHtml(sanitizeSpreadsheetCell(`${t.customerName} (รอบที่ ${Number(t.roundNumber) || 1})`))}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${escapeHtml(sanitizeSpreadsheetCell(`คอลัมน์ ${Number(t.col) || 1} แถว ${Number(t.row) || 1} (${t.originalWrite || ''})`))}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;font-weight:bold;mso-number-format:'\\@';">${escapeHtml(sanitizeSpreadsheetCell(t.winNumber))}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${escapeHtml(sanitizeSpreadsheetCell(t.winType))}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(t.betAmount) || 0}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${t.payoutPercent === 100 ? 'จ่ายเต็ม 100%' : `เลขอั้น ${Number(t.payoutPercent) || 0}%`}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(t.effectiveRate) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;background:#fef3c7;">${Number(t.actualPrize) || 0}</td>
      </tr>
    `
    )
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;">
        <tr>
          <td colspan="9" style="font-size:15pt;font-weight:bold;background:#1e293b;color:#ffffff;padding:10px;text-align:center;">
            สรุปรายชื่อผู้ถูกรางวัล — ${escapeHtml(sanitizeSpreadsheetCell(drawTitle))} (3 ตัวหัว: ${escapeHtml(win.threeHead || '-')} | 3 ตัวท้าย: ${escapeHtml(win.threeTop || '-')} | 2 ตัวบน: ${escapeHtml(win.twoTop || '-')} | 2 ตัวล่าง: ${escapeHtml(win.twoBottom || '-')})
          </td>
        </tr>
        <tr style="background:#334155;color:#ffffff;font-weight:bold;">
          <th style="border:1px solid #cbd5e1;padding:6px;">ลำดับ</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เด็กโพย & รอบบิล</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">จุดที่เขียนในโพย</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เลขที่ถูก</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ประเภทรางวัล</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">ยอดซื้อ (บาท)</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">สถานะอั้น</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เรทจ่าย</th>
          <th style="border:1px solid #cbd5e1;padding:6px;">เงินรางวัล (บาท)</th>
        </tr>
        ${rowsHtml}
        <tr style="background:#1e293b;color:#ffffff;font-weight:bold;">
          <td colspan="8" style="text-align:right;border:1px solid #cbd5e1;padding:8px;">รวมยอดเงินรางวัลที่ต้องจ่ายทั้งสิ้น:</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:8px;color:#fbbf24;">${totalPrize}</td>
        </tr>
      </table>
    </body>
    </html>
  `;

  downloadBlobFile(html, `สรุปผู้ถูกรางวัล_${drawTitle.replace(/\s+/g, '_')}.xls`, 'application/vnd.ms-excel;charset=utf-8');
  showToast('📊 ดาวน์โหลดไฟล์ Excel รายชื่อคนถูกรางวัลเรียบร้อย!');
}

// ============================================================================
// แท็บที่ 7: ตั้งค่าระบบ (แยกหมวดย่อย 6 หมวด) & พิมพ์กระดาษโพย 4×30
// ============================================================================
function switchSettingsSubTab(subTabId) {
  document.querySelectorAll('.settings-subpanel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.settings-subbtn, .subnav-btn').forEach(b => b.classList.remove('active'));

  const target = document.getElementById(subTabId);
  if (target) target.classList.add('active');

  const btn = document.querySelector(`[data-subtab="${subTabId}"]`);
  if (btn) btn.classList.add('active');

  const sheet = document.getElementById('printableSheet');
  if (sheet) {
    sheet.classList.toggle('show-preview', subTabId === 'sub-print');
  }
  if (subTabId === 'sub-storage') {
    loadStorageAndSecurityStats();
  }
}

function switchSettingsSubtab(subTabId) {
  return switchSettingsSubTab(subTabId);
}

let pendingNewUserAvatarDataUrl = '';
let pendingEditUserAvatarDataUrl = '';
let pendingEditUserRemoveAvatar = false;

function resizeAvatarFileToDataUrl(file, size = 256) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || '').startsWith('image/')) {
      reject(new Error('กรุณาเลือกไฟล์รูปภาพเท่านั้น'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ไฟล์รูปภาพเสียหายหรือไม่รองรับ'));
      img.onload = () => {
        const minSide = Math.min(img.width, img.height);
        const sx = Math.floor((img.width - minSide) / 2);
        const sy = Math.floor((img.height - minSide) / 2);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderUserAvatarHtml(user, sizeClass = 'user-avatar-md') {
  if (user?.avatarUrl) {
    return `<span class="user-avatar ${sizeClass}"><img src="${escapeHtml(user.avatarUrl)}" alt="${escapeHtml(user.displayName || user.username || '')}" /></span>`;
  }
  return `<span class="user-avatar ${sizeClass}">${user?.role === 'admin' ? '👑' : '👤'}</span>`;
}

async function handleNewUserAvatarSelect(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await resizeAvatarFileToDataUrl(file, 256);
    pendingNewUserAvatarDataUrl = dataUrl;
    const preview = document.getElementById('newUserAvatarPreview');
    if (preview) preview.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="preview" />`;
    document.getElementById('btnClearNewUserAvatar')?.classList.remove('hidden');
  } catch (err) {
    showToast(`❌ ${err.message}`);
  }
}

function clearNewUserAvatar() {
  pendingNewUserAvatarDataUrl = '';
  const input = document.getElementById('newUserAvatarFileInput');
  if (input) input.value = '';
  const preview = document.getElementById('newUserAvatarPreview');
  if (preview) preview.textContent = '👤';
  document.getElementById('btnClearNewUserAvatar')?.classList.add('hidden');
}

function openCreateUserModal() {
  const roleEl = document.getElementById('newRoleSelect');
  if (roleEl) roleEl.value = 'staff';
  setPermissionCheckboxes('create', 'staff', STAFF_PERM_PRESETS.ocr_staff);
  document.getElementById('createUserModalOverlay')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('newUsernameInput')?.focus(), 40);
}

function closeCreateUserModal() {
  document.getElementById('createUserModalOverlay')?.classList.add('hidden');
}

function openChangePasswordModal() {
  const curEl = document.getElementById('changeCurrentPasswordInput');
  const newEl = document.getElementById('changeNewPasswordInput');
  const confEl = document.getElementById('changeConfirmPasswordInput');
  if (curEl) curEl.value = '';
  if (newEl) newEl.value = '';
  if (confEl) confEl.value = '';
  document.getElementById('changePasswordModalOverlay')?.classList.remove('hidden');
  setTimeout(() => curEl?.focus(), 40);
}

function closeChangePasswordModal() {
  document.getElementById('changePasswordModalOverlay')?.classList.add('hidden');
}

async function addUserAccount() {
  const username = (document.getElementById('newUsernameInput')?.value || '').trim();
  const password = (document.getElementById('newPasswordInput')?.value || '').trim();
  const displayName = (document.getElementById('newDisplayNameInput')?.value || username).trim();
  const role = document.getElementById('newRoleSelect')?.value || 'staff';
  const phone = (document.getElementById('newUserPhoneInput')?.value || '').trim();
  const note = (document.getElementById('newUserNoteInput')?.value || '').trim();
  const allowedTabs = getSelectedPermissionTabs('create', role);

  if (!username) {
    showToast('กรุณาระบุชื่อผู้ใช้ (Username)');
    return;
  }
  if (password.length < 6) {
    showToast('กรุณาตั้งรหัสผ่านอย่างน้อย 6 ตัวอักษร');
    return;
  }
  if (role !== 'admin' && allowedTabs.length === 0) {
    showToast('กรุณาเลือกเมนูที่อนุญาตให้ผู้ใช้งานอย่างน้อย 1 เมนู');
    return;
  }

  const res = await fetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'add',
      username,
      password,
      displayName,
      role,
      allowedTabs,
      phone,
      note,
      avatarBase64: pendingNewUserAvatarDataUrl || ''
    })
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    showToast(`❌ ${data.error || 'ไม่สามารถเพิ่มบัญชีได้'}`);
    return;
  }

  document.getElementById('newUsernameInput').value = '';
  document.getElementById('newPasswordInput').value = '';
  document.getElementById('newDisplayNameInput').value = '';
  const phoneEl = document.getElementById('newUserPhoneInput');
  if (phoneEl) phoneEl.value = '';
  const noteEl = document.getElementById('newUserNoteInput');
  if (noteEl) noteEl.value = '';
  clearNewUserAvatar();
  closeCreateUserModal();
  await fetchAppState();
  showToast(`✅ เพิ่มบัญชีผู้ใช้งาน "${displayName}" (@${username}) เรียบร้อย`);
}

function openEditUserModal(userId) {
  const users = appState.users || [];
  const user =
    users.find(u => u.id === userId) ||
    (currentUser && currentUser.id === userId ? currentUser : null);
  if (!user) {
    showToast('❌ ไม่พบข้อมูลบัญชีผู้ใช้งาน');
    return;
  }

  pendingEditUserAvatarDataUrl = '';
  pendingEditUserRemoveAvatar = false;
  const fileEl = document.getElementById('editUserAvatarFileInput');
  if (fileEl) fileEl.value = '';

  document.getElementById('editUserIdInput').value = user.id || '';
  document.getElementById('editUserDisplayNameInput').value = user.displayName || '';
  document.getElementById('editUserUsernameInput').value = user.username || '';
  document.getElementById('editUserRoleSelect').value = user.role === 'admin' ? 'admin' : 'staff';
  document.getElementById('editUserPhoneInput').value = user.phone || '';
  document.getElementById('editUserNoteInput').value = user.note || '';
  document.getElementById('editUserPasswordInput').value = '';

  const previewEl = document.getElementById('editUserAvatarPreview');
  const removeBtn = document.getElementById('btnRemoveEditUserAvatar');
  if (previewEl) {
    if (user.avatarUrl) {
      previewEl.innerHTML = `<img src="${escapeHtml(user.avatarUrl)}" alt="${escapeHtml(user.displayName || user.username || '')}" />`;
    } else {
      previewEl.textContent = user.role === 'admin' ? '👑' : '👤';
    }
  }
  if (removeBtn) {
    removeBtn.classList.toggle('hidden', !user.avatarUrl);
  }

  const isAdmin = currentUser?.role === 'admin';
  const isPrimaryAdmin = user.username === 'admin';
  const adminCount = users.filter(x => x.role === 'admin').length;

  const usernameEl = document.getElementById('editUserUsernameInput');
  const usernameHintEl = document.getElementById('editUserUsernameHint');
  if (usernameEl) {
    usernameEl.disabled = !isAdmin || isPrimaryAdmin;
  }
  if (usernameHintEl) {
    usernameHintEl.textContent = isPrimaryAdmin ? '(บัญชีหลักเปลี่ยนไม่ได้)' : '';
  }

  const roleEl = document.getElementById('editUserRoleSelect');
  if (roleEl) {
    roleEl.disabled = !isAdmin || (user.role === 'admin' && adminCount <= 1);
  }

  const pwGroupEl = document.getElementById('editUserPasswordGroup');
  if (pwGroupEl) {
    pwGroupEl.classList.toggle('hidden', !isAdmin);
  }

  const permBoxEl = document.getElementById('editUserPermissionsBox');
  if (permBoxEl) {
    permBoxEl.classList.toggle('hidden', !isAdmin);
    if (isAdmin) {
      setPermissionCheckboxes(
        'edit',
        user.role === 'admin' ? 'admin' : 'staff',
        user.allowedTabs
      );
    }
  }

  const isSelfUser =
    currentUser &&
    (currentUser.id === user.id ||
      String(currentUser.username || '').toLowerCase() === String(user.username || '').toLowerCase());
  const selfPwBtn = document.getElementById('btnSelfChangePasswordInEdit');
  if (selfPwBtn) {
    selfPwBtn.classList.toggle('hidden', !isSelfUser);
  }
  const selfRevokeBtn = document.getElementById('btnSelfRevokeSessionsInEdit');
  if (selfRevokeBtn) {
    selfRevokeBtn.classList.toggle('hidden', !isSelfUser);
  }

  document.getElementById('editUserModalOverlay')?.classList.remove('hidden');
  setTimeout(() => document.getElementById('editUserDisplayNameInput')?.focus(), 50);
}

function closeEditUserModal() {
  document.getElementById('editUserModalOverlay')?.classList.add('hidden');
}

async function handleEditUserAvatarSelect(event) {
  const file = event?.target?.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await resizeAvatarFileToDataUrl(file, 256);
    pendingEditUserAvatarDataUrl = dataUrl;
    pendingEditUserRemoveAvatar = false;
    const previewEl = document.getElementById('editUserAvatarPreview');
    if (previewEl) previewEl.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="preview" />`;
    document.getElementById('btnRemoveEditUserAvatar')?.classList.remove('hidden');
  } catch (err) {
    showToast(`❌ ${err.message}`);
  }
}

function removeEditUserAvatar() {
  pendingEditUserAvatarDataUrl = '';
  pendingEditUserRemoveAvatar = true;
  const fileEl = document.getElementById('editUserAvatarFileInput');
  if (fileEl) fileEl.value = '';
  const roleVal = document.getElementById('editUserRoleSelect')?.value || 'staff';
  const previewEl = document.getElementById('editUserAvatarPreview');
  if (previewEl) previewEl.textContent = roleVal === 'admin' ? '👑' : '👤';
  document.getElementById('btnRemoveEditUserAvatar')?.classList.add('hidden');
}

async function submitEditUserAccount() {
  const id = (document.getElementById('editUserIdInput')?.value || '').trim();
  const displayName = (document.getElementById('editUserDisplayNameInput')?.value || '').trim();
  const username = (document.getElementById('editUserUsernameInput')?.value || '').trim();
  const role = document.getElementById('editUserRoleSelect')?.value || 'staff';
  const phone = (document.getElementById('editUserPhoneInput')?.value || '').trim();
  const note = (document.getElementById('editUserNoteInput')?.value || '').trim();
  const password = (document.getElementById('editUserPasswordInput')?.value || '').trim();
  const isAdminEditing = currentUser?.role === 'admin';
  const allowedTabs = isAdminEditing ? getSelectedPermissionTabs('edit', role) : undefined;

  if (!id) return;
  if (!displayName) {
    showToast('กรุณาระบุชื่อที่แสดงในระบบ');
    return;
  }
  if (!username) {
    showToast('กรุณาระบุชื่อผู้ใช้ (Username)');
    return;
  }
  if (isAdminEditing && role !== 'admin' && allowedTabs.length === 0) {
    showToast('กรุณาเลือกเมนูที่อนุญาตอย่างน้อย 1 เมนู');
    return;
  }
  if (password && password.length < 6) {
    showToast('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร');
    return;
  }

  const saveBtn = document.getElementById('btnSaveEditUser');
  if (saveBtn) saveBtn.disabled = true;
  try {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'edit',
        id,
        displayName,
        username,
        role,
        allowedTabs,
        phone,
        note,
        password: password || undefined,
        avatarBase64: pendingEditUserAvatarDataUrl || undefined,
        removeAvatar: pendingEditUserRemoveAvatar
      })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      showToast(`❌ ${data.error || 'ไม่สามารถบันทึกข้อมูลบัญชีได้'}`);
      return;
    }

    if (data.sessionUser) {
      currentUser = data.sessionUser;
      localStorage.setItem('lotto_user', JSON.stringify(currentUser));
      updateCurrentUserUi();
    }

    closeEditUserModal();
    await fetchAppState();
    showToast(`✅ บันทึกข้อมูลบัญชี "${displayName}" เรียบร้อย`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการบันทึกข้อมูล: ${err.message}`);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function submitChangePassword() {
  const currentPassword = (document.getElementById('changeCurrentPasswordInput')?.value || '').trim();
  const newPassword = (document.getElementById('changeNewPasswordInput')?.value || '').trim();
  const confirmPassword = (document.getElementById('changeConfirmPasswordInput')?.value || '').trim();

  if (!currentPassword) {
    showToast('กรุณากรอกรหัสผ่านปัจจุบัน');
    return;
  }
  if (newPassword.length < 6) {
    showToast('รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร');
    return;
  }
  if (newPassword !== confirmPassword) {
    showToast('❌ รหัสผ่านใหม่ทั้ง 2 ช่องไม่ตรงกัน');
    return;
  }

  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถเปลี่ยนรหัสผ่านได้'}`);
      return;
    }

    document.getElementById('changeCurrentPasswordInput').value = '';
    document.getElementById('changeNewPasswordInput').value = '';
    document.getElementById('changeConfirmPasswordInput').value = '';
    closeChangePasswordModal();
    await fetchAppState();
    showToast('🔑 เปลี่ยนรหัสผ่านใหม่เรียบร้อยแล้ว');
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาดในการเปลี่ยนรหัสผ่าน: ${err.message}`);
  }
}

async function removeUserAccount(userId) {
  if (!confirm('ยืนยันการลบบัญชีผู้ใช้งานนี้?')) return;
  const res = await fetch('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'remove', id: userId })
  });
  if (res.ok) {
    await fetchAppState();
    showToast('🗑️ ลบบัญชีผู้ใช้งานเรียบร้อย');
  }
}

function renderUsersAndAuditLogs() {
  const createUserBtn = document.getElementById('btnOpenCreateUserModal');
  if (createUserBtn) {
    createUserBtn.classList.toggle('hidden', currentUser?.role !== 'admin');
  }
  const usersWrap = document.getElementById('usersListContainer');
  if (usersWrap) {
    const users = appState.users || [];
    usersWrap.innerHTML = users
      .map(u => {
        const isCurrent = currentUser?.username === u.username;
        const canEdit = currentUser?.role === 'admin' || isCurrent;
        const metaParts = [];
        if (u.phone) metaParts.push(`📞 ${escapeHtml(u.phone)}`);
        if (u.note) metaParts.push(`📝 ${escapeHtml(u.note)}`);
        const permChipsHtml =
          u.role === 'admin'
            ? `<span class="user-perm-chip is-admin">✅ เข้าได้ทุกเมนู (8/8)</span>`
            : getAllowedTabsForUser(u)
                .map(tid => `<span class="user-perm-chip">${escapeHtml(MENU_TAB_LABELS[tid] || tid)}</span>`)
                .join('');
        return `
          <div class="contributor-item" style="margin-bottom:8px;border-color:${isCurrent ? 'var(--primary)' : 'var(--border)'};gap:12px;">
            <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
              ${renderUserAvatarHtml(u, 'user-avatar-md')}
              <div style="min-width:0;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size:14px;">${u.role === 'admin' ? '👑' : '👤'} ${escapeHtml(u.displayName)}</strong>
                  <span class="badge-100">@${escapeHtml(u.username)}</span>
                  ${isCurrent ? `<span class="badge-50">กำลังใช้งานอยู่</span>` : ''}
                </div>
                <div class="text-muted" style="font-size:11.5px;margin-top:2px;">
                  สิทธิ์: ${u.role === 'admin' ? 'เจ้าของระบบ (Admin)' : 'พนักงาน (Staff)'}
                </div>
                <div class="user-perm-chips">${permChipsHtml}</div>
                ${
                  metaParts.length
                    ? `<div class="text-muted" style="font-size:11.5px;margin-top:2px;word-break:break-word;">${metaParts.join(' • ')}</div>`
                    : ''
                }
              </div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;flex-wrap:wrap;">
              ${
                canEdit
                  ? `<button type="button" class="btn btn-outline btn-sm" onclick="openEditUserModal('${escapeJsArg(u.id)}')">✏️ แก้ไข</button>`
                  : ''
              }
              ${
                canEdit
                  ? `<button type="button" class="btn btn-ghost btn-sm" onclick="revokeUserSessions('${escapeJsArg(u.id)}', '${escapeJsArg(u.displayName || u.username)}', ${isCurrent})" title="บังคับออกจากระบบทุกเครื่องที่ค้างไว้">🚪 ออกทุกเครื่อง</button>`
                  : ''
              }
              ${
                currentUser?.role === 'admin' && u.username !== 'admin' && !isCurrent
                  ? `<button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger);" onclick="removeUserAccount('${escapeJsArg(u.id)}')">ลบ</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  const auditTbody = document.getElementById('auditLogsTableBody');
  if (auditTbody) {
    const logs = appState.auditLogs || [];
    if (logs.length === 0) {
      auditTbody.innerHTML = `<tr><td colspan="4" style="text-align:center;padding:24px;color:var(--text-muted);">ยังไม่มีประวัติการใช้งาน</td></tr>`;
    } else {
      auditTbody.innerHTML = logs
        .map(
          l => `
          <tr>
            <td style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted);">${formatThaiDateTime(l.timestamp)}</td>
            <td><strong style="color:var(--text-main);">👤 ${escapeHtml(l.actorName || l.actor || 'แอดมิน')}</strong></td>
            <td><span class="badge-100">${escapeHtml(l.actionType || 'ทำรายการ')}</span></td>
            <td style="white-space:normal;max-width:440px;">${escapeHtml(l.detail || '')}</td>
          </tr>
        `
        )
        .join('');
    }
  }
}

async function copyWebhookUrl() {
  const el = document.getElementById('webhookUrlDisplay');
  if (!el) return;
  try {
    await navigator.clipboard.writeText(el.value);
    showToast('📋 คัดลอกลิงก์ Webhook URL ลง Clipboard แล้ว');
  } catch {
    showToast('คัดลอกลิงก์เรียบร้อย');
  }
}

function buildPrintable4x30Template() {
  const table = document.getElementById('printTable4x30');
  if (!table) return;

  let html = `
    <thead>
      <tr>
        <th style="width:26px;">#</th>
        <th>3 ตัวท้ายที่ 1 (เลข)</th>
        <th>จำนวนเงิน</th>
        <th style="width:26px;">#</th>
        <th>3 ตัวท้ายที่ 1 (เลข)</th>
        <th>จำนวนเงิน</th>
        <th style="width:26px;">#</th>
        <th>3 ตัวท้ายที่ 1 (เลข)</th>
        <th>จำนวนเงิน</th>
        <th style="width:26px;">#</th>
        <th>3 ตัวท้ายที่ 1 (เลข)</th>
        <th>จำนวนเงิน</th>
      </tr>
    </thead>
    <tbody>
  `;

  for (let r = 1; r <= 30; r++) {
    html += `
      <tr>
        <td style="text-align:center;font-weight:700;">${r}</td><td></td><td></td>
        <td style="text-align:center;font-weight:700;">${r}</td><td></td><td></td>
        <td style="text-align:center;font-weight:700;">${r}</td><td></td><td></td>
        <td style="text-align:center;font-weight:700;">${r}</td><td></td><td></td>
      </tr>
    `;
  }

  html += `
      <tr>
        <td colspan="2" style="font-weight:700;">รวมคอลัมน์ 1</td><td></td>
        <td colspan="2" style="font-weight:700;">รวมคอลัมน์ 2</td><td></td>
        <td colspan="2" style="font-weight:700;">รวมคอลัมน์ 3</td><td></td>
        <td colspan="2" style="font-weight:700;">รวมคอลัมน์ 4</td><td></td>
      </tr>
    </tbody>
  `;
  table.innerHTML = html;
}

const MASKED_SECRET_SENTINEL = '••••••••••••••••••••••••';

function clearMaskedSecretOnFocus(el) {
  if (el && el.value === MASKED_SECRET_SENTINEL) {
    el.value = '';
  }
}

function restoreMaskedSecretOnBlur(el) {
  if (el && !el.value.trim() && el.dataset.hasSaved === '1') {
    el.value = MASKED_SECRET_SENTINEL;
  }
}

function populateSettingsForm() {
  const s = appState.settings || {};
  if (document.getElementById('settingOcrPriorityMode')) {
    document.getElementById('settingOcrPriorityMode').value = s.ocrPriorityMode || 'api_primary';
  }
  if (document.getElementById('settingOcrPipelineMode')) {
    document.getElementById('settingOcrPipelineMode').value = ['flash_only', 'fast_two_stage', 'pro_only'].includes(s.ocrPipelineMode)
      ? s.ocrPipelineMode
      : 'fast_two_stage';
  }
  if (document.getElementById('settingAiProviderMode')) {
    document.getElementById('settingAiProviderMode').value = ['gemini_primary', 'deepseek_to_gemini', 'deepseek_primary', 'balanced'].includes(s.aiProviderMode)
      ? s.aiProviderMode
      : 'gemini_primary';
  }
  if (document.getElementById('settingDeepseekModel')) {
    document.getElementById('settingDeepseekModel').value = s.deepseekModel || 'deepseek-flash';
  }
  if (document.getElementById('settingDeepseekBaseUrl')) {
    document.getElementById('settingDeepseekBaseUrl').value = s.deepseekBaseUrl || 'https://api.deepseek.com/v1';
  }
  if (document.getElementById('settingGeminiCreditBaseline')) {
    document.getElementById('settingGeminiCreditBaseline').value = s.geminiCreditBaselineThb > 0 ? s.geminiCreditBaselineThb : '';
  }
  if (document.getElementById('settingGeminiCreditRef')) {
    document.getElementById('settingGeminiCreditRef').value = s.geminiCreditRefThb || 1000;
  }
  const rawModel = s.geminiModel || 'gemini-3.1-pro-preview';
  document.getElementById('settingGeminiModel').value =
    rawModel === 'gemini-2.5-pro'
      ? 'gemini-3.1-pro-preview'
      : rawModel === 'gemini-2.5-flash'
        ? 'gemini-3-flash-preview'
        : rawModel;
  document.getElementById('settingPermMode').value = s.permutationMode || 'keep_raw';
  document.getElementById('settingCheck11').checked = s.checkMultiplesOf11 !== false;
  const rates = s.payoutRates || {};
  if (document.getElementById('settingRate3Straight')) {
    document.getElementById('settingRate3Straight').value = rates.threeStraight ?? 550;
    document.getElementById('settingRate3Toad').value = rates.threeToad ?? 110;
    if (document.getElementById('settingRate3FourTimes')) {
      document.getElementById('settingRate3FourTimes').value = rates.threeFourTimes ?? 125;
    }
    document.getElementById('settingRate2Top').value = rates.twoTop ?? 65;
    document.getElementById('settingRate2Bottom').value = rates.twoBottom ?? 65;
  }
  if (document.getElementById('settingDrawCutoffTime')) {
    document.getElementById('settingDrawCutoffTime').value = s.drawCutoffTime || '14:30';
    document.getElementById('settingNextDrawOpenTime').value = s.nextDrawOpenTime || '17:00';
    document.getElementById('settingAfterCutoffAction').value = s.afterCutoffAction || 'reject_until_open';
  }
  if (document.getElementById('settingAutoOpenNextDraw')) {
    document.getElementById('settingAutoOpenNextDraw').checked = s.autoOpenNextDraw !== false;
  }
  if (document.getElementById('settingAutoOpenDrawDaysAfter')) {
    document.getElementById('settingAutoOpenDrawDaysAfter').value =
      Number.isFinite(Number(s.autoOpenDrawDaysAfter)) ? s.autoOpenDrawDaysAfter : 2;
  }
  if (document.getElementById('settingExpectedBankReceiverName')) {
    document.getElementById('settingExpectedBankReceiverName').value = s.expectedBankReceiverName || '';
  }

  const secretFields = [
    {
      inputId: 'settingGeminiKey',
      badgeId: 'badgeGeminiKeyStatus',
      isSaved: Boolean(s.hasGeminiApiKey),
      savedPlaceholder: `บันทึกคีย์ไว้แล้ว (${s.geminiApiKeyMasked}) — พิมพ์ทับเพื่อเปลี่ยนคีย์ใหม่`,
      emptyPlaceholder: 'วางรหัส AIzaSy... ที่นี่'
    },
    {
      inputId: 'settingDeepseekKey',
      badgeId: 'badgeDeepseekKeyStatus',
      isSaved: Boolean(s.hasDeepseekApiKey),
      savedPlaceholder: `บันทึกคีย์ไว้แล้ว (${s.deepseekApiKeyMasked}) — พิมพ์ทับเพื่อเปลี่ยนคีย์ใหม่`,
      emptyPlaceholder: 'วางรหัส sk-... จาก platform.deepseek.com ที่นี่'
    },
    {
      inputId: 'settingLineToken',
      badgeId: 'badgeLineTokenStatus',
      isSaved: Boolean(s.hasLineToken),
      savedPlaceholder: 'บันทึก Channel Access Token ไว้แล้ว — พิมพ์ทับเพื่อเปลี่ยนใหม่',
      emptyPlaceholder: 'วาง Channel Access Token ของ LINE OA'
    },
    {
      inputId: 'settingLineSecret',
      badgeId: 'badgeLineSecretStatus',
      isSaved: Boolean(s.hasLineSecret),
      savedPlaceholder: 'บันทึก Channel Secret ไว้แล้ว — พิมพ์ทับเพื่อเปลี่ยนใหม่',
      emptyPlaceholder: 'วาง Channel Secret ของ LINE OA'
    }
  ];

  for (const cfg of secretFields) {
    const el = document.getElementById(cfg.inputId);
    const badge = document.getElementById(cfg.badgeId);
    if (el) {
      el.dataset.hasSaved = cfg.isSaved ? '1' : '0';
      el.value = cfg.isSaved ? MASKED_SECRET_SENTINEL : '';
      el.placeholder = cfg.isSaved ? cfg.savedPlaceholder : cfg.emptyPlaceholder;
    }
    if (badge) {
      if (cfg.isSaved) {
        badge.className = 'badge-100';
        badge.textContent = '✅ บันทึกแล้ว';
      } else {
        badge.className = 'hidden';
        badge.textContent = '';
      }
    }
  }
}

function isSubmittedRealSecret(val) {
  return Boolean(val && !val.includes('•') && !/^\*+$/.test(val));
}

async function saveSettingsFromForm() {
  const payload = {
    ocrPriorityMode: document.getElementById('settingOcrPriorityMode')?.value || 'api_primary',
    ocrPipelineMode: document.getElementById('settingOcrPipelineMode')?.value || 'fast_two_stage',
    aiProviderMode: document.getElementById('settingAiProviderMode')?.value || 'gemini_primary',
    deepseekModel: document.getElementById('settingDeepseekModel')?.value || 'deepseek-flash',
    deepseekBaseUrl: (document.getElementById('settingDeepseekBaseUrl')?.value || 'https://api.deepseek.com/v1').trim(),
    geminiCreditRefThb: Number(document.getElementById('settingGeminiCreditRef')?.value) || 1000,
    geminiModel: document.getElementById('settingGeminiModel').value,
    permutationMode: document.getElementById('settingPermMode').value,
    checkMultiplesOf11: document.getElementById('settingCheck11').checked,
    payoutRates: {
      threeStraight: Math.max(1, Number(document.getElementById('settingRate3Straight')?.value) || 550),
      threeToad: Math.max(1, Number(document.getElementById('settingRate3Toad')?.value) || 110),
      threeFourTimes: Math.max(1, Number(document.getElementById('settingRate3FourTimes')?.value) || 125),
      twoTop: Math.max(1, Number(document.getElementById('settingRate2Top')?.value) || 65),
      twoBottom: Math.max(1, Number(document.getElementById('settingRate2Bottom')?.value) || 65)
    },
    drawCutoffTime: document.getElementById('settingDrawCutoffTime')?.value || '14:30',
    nextDrawOpenTime: document.getElementById('settingNextDrawOpenTime')?.value || '17:00',
    afterCutoffAction: document.getElementById('settingAfterCutoffAction')?.value || 'reject_until_open',
    autoOpenNextDraw: document.getElementById('settingAutoOpenNextDraw')
      ? document.getElementById('settingAutoOpenNextDraw').checked
      : true,
    autoOpenDrawDaysAfter: (() => {
      const v = Math.round(Number(document.getElementById('settingAutoOpenDrawDaysAfter')?.value));
      return Number.isFinite(v) ? Math.max(0, Math.min(7, v)) : 2;
    })(),
    expectedBankReceiverName: document.getElementById('settingExpectedBankReceiverName')?.value?.trim() || ''
  };

  const newGeminiKey = document.getElementById('settingGeminiKey').value.trim();
  if (isSubmittedRealSecret(newGeminiKey)) payload.geminiApiKey = newGeminiKey;

  const newDeepseekKey = document.getElementById('settingDeepseekKey')?.value?.trim() || '';
  if (isSubmittedRealSecret(newDeepseekKey)) payload.deepseekApiKey = newDeepseekKey;

  const gmBaseStr = document.getElementById('settingGeminiCreditBaseline')?.value?.trim() || '';
  if (gmBaseStr !== '') payload.geminiCreditBaselineThb = Number(gmBaseStr);

  const newLineToken = document.getElementById('settingLineToken').value.trim();
  if (isSubmittedRealSecret(newLineToken)) payload.lineChannelAccessToken = newLineToken;

  const newLineSecret = document.getElementById('settingLineSecret').value.trim();
  if (isSubmittedRealSecret(newLineSecret)) payload.lineChannelSecret = newLineSecret;

  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถบันทึกการตั้งค่าได้')}`);
    return;
  }

  await fetchAppState();
  showToast('✅ บันทึกการตั้งค่าและคำนวณยอดรวมใหม่เรียบร้อยแล้ว');
}

async function resetDemoDatabase() {
  const res = await fetch('/api/reset', { method: 'POST' });
  if (!res.ok) {
    showToast(`❌ ${await readApiError(res, 'ไม่สามารถรีเซ็ตข้อมูลได้')}`);
    return;
  }
  selectedLayoffKeys.clear();
  customLayoffAmounts = {};
  selectedCustomerFilter = null;
  await fetchAppState();
  showToast('🔄 รีเซ็ตข้อมูลตัวอย่างเริ่มต้นเรียบร้อยแล้ว');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsArg(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\u0022')
    .replace(/&/g, '\\u0026')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}

function sanitizeSpreadsheetCell(val) {
  const s = String(val ?? '');
  const trimmedLeading = s.replace(/^[\s\uFEFF\xA0]+/, '');
  if (/^[=+\-@\t\r]/.test(trimmedLeading) || /^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}


// ============================================================================
// แท็บที่ 7: เคลียร์เงิน & ตรวจสลิปโอนเงินจากลูกค้า (Payment Settlement Dashboard)
// ============================================================================
let activePaymentFilter = 'all';
let manualPaySlipBase64 = '';

function setPaymentFilter(filter, btnEl) {
  activePaymentFilter = filter || 'all';
  document.querySelectorAll('[data-payfilter]').forEach(el => {
    el.classList.toggle('active', el.getAttribute('data-payfilter') === activePaymentFilter);
  });
  if (btnEl) btnEl.classList.add('active');
  renderPaymentsTab();
}

function getPaymentStatusBadgeHtml(status) {
  switch (status) {
    case 'settled':
      return `<span class="pay-status-badge settled">✅ เคลียร์ครบ</span>`;
    case 'partial':
      return `<span class="pay-status-badge partial">⏳ จ่ายบางส่วน</span>`;
    case 'pending_verify':
      return `<span class="pay-status-badge pending_verify">🕒 มีสลิปรอตรวจ</span>`;
    case 'payout_due':
      return `<span class="pay-status-badge payout_due">💸 เราต้องโอนคืน</span>`;
    default:
      return `<span class="pay-status-badge unpaid">🔴 ยังไม่จ่าย</span>`;
  }
}

function renderPaymentsTab() {
  const ps = appState.paymentSummary || {};
  const payments = appState.payments || [];
  const settlements = appState.runnerSettlements || [];
  const pendingAllByDraw = appState.pendingPaymentsByDraw || [];
  const otherUnpaid = appState.otherDrawsUnpaidSummary || [];

  const elNet = document.getElementById('payKpiNetDue');
  if (elNet) elNet.textContent = `${(ps.totalNetDue || 0).toLocaleString()} ฿`;
  const elNetSub = document.getElementById('payKpiNetDueSub');
  if (elNetSub) {
    elNetSub.textContent = ps.totalPayoutRefundDue > 0
      ? `หักรางวัลแล้ว (ต้องโอนคืนลูกสาย ${(ps.totalPayoutRefundDue || 0).toLocaleString()} ฿)`
      : `งวด: ${appState.currentDraw?.title || '-'}`;
  }

  const elPend = document.getElementById('payKpiPending');
  if (elPend) elPend.textContent = `${ps.pendingCountInDraw || 0} รายการ (${(ps.totalPendingAmount || 0).toLocaleString()} ฿)`;
  const elPendSub = document.getElementById('payKpiPendingSub');
  if (elPendSub) {
    elPendSub.textContent = `รวมสลิปรอตรวจทุกงวด ${ps.pendingCountAllDraws || 0} รายการ`;
  }

  const elConf = document.getElementById('payKpiConfirmed');
  if (elConf) elConf.textContent = `${(ps.totalConfirmedPaid || 0).toLocaleString()} ฿`;
  const elConfSub = document.getElementById('payKpiConfirmedSub');
  if (elConfSub) {
    elConfSub.textContent = `เคลียร์ยอดครบ ${ps.settledRunnersCount || 0} / ${ps.totalRunnersCount || 0} คน`;
  }

  const elRem = document.getElementById('payKpiRemaining');
  if (elRem) elRem.textContent = `${(ps.totalRemainingDue || 0).toLocaleString()} ฿`;
  const elRemSub = document.getElementById('payKpiRemainingSub');
  if (elRemSub) {
    elRemSub.textContent = ps.totalRemainingDue > 0
      ? 'ยอดค้างเก็บจากลูกค้าหลังหักสลิปที่ยืนยันแล้ว'
      : 'เก็บยอดค้างในงวดนี้ครบแล้ว 🎉';
  }

  // Cross-draw carryover / pending banner so users on a fresh draw see unpaid or pending slips in past draws
  const otherNotice = document.getElementById('payOtherDrawsNotice');
  if (otherNotice) {
    const otherPending = pendingAllByDraw.filter(d => d.drawId !== appState.currentDrawId);
    if (otherPending.length > 0 || otherUnpaid.length > 0) {
      otherNotice.classList.remove('hidden');
      const btns = [];
      for (const op of otherPending) {
        btns.push(
          `<button type="button" class="other-draw-pill-btn" onclick="onSwitchDraw('${escapeJsArg(op.drawId)}')">💳 ${escapeHtml(op.drawTitle)}: สลิปรอตรวจ ${op.count} ใบ (${op.totalAmount.toLocaleString()} ฿) ➔</button>`
        );
      }
      for (const ou of otherUnpaid) {
        if (otherPending.some(op => op.drawId === ou.drawId)) continue;
        btns.push(
          `<button type="button" class="other-draw-pill-btn" onclick="onSwitchDraw('${escapeJsArg(ou.drawId)}')">📅 ${escapeHtml(ou.drawTitle)}: ค้างรับ ${ou.totalRemainingDue.toLocaleString()} ฿ (${ou.runnersCount} คน) ➔</button>`
        );
      }
      otherNotice.innerHTML = `
        <div style="flex:1;min-width:220px;">
          <strong>📌 ข้อมูลค้างรับ / สลิปรอตรวจในงวดก่อน (เก็บประวัติครบทุกงวด):</strong>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">${btns.join('')}</div>
        </div>
      `;
    } else {
      otherNotice.classList.add('hidden');
      otherNotice.innerHTML = '';
    }
  }

  // Pending Slip Verification Queue
  const pendingWrap = document.getElementById('pendingPaymentsList');
  const pendingSlips = payments.filter(p => p.status === 'pending');
  if (pendingWrap) {
    if (pendingSlips.length === 0) {
      pendingWrap.innerHTML = `<div class="text-muted" style="padding:14px;text-align:center;">✅ ไม่มีสลิปโอนเงินรอตรวจในงวดนี้ (เมื่อลูกค้าส่งสลิปเข้า LINE ระบบจะเด้งมาคิวนี้ทันที)</div>`;
    } else {
      const drawsOptionsHtml = (appState.draws || [])
        .map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.title)}</option>`)
        .join('');
      pendingWrap.innerHTML = pendingSlips
        .map(p => {
          const warnTags = [];
          if (p.isDuplicateRef) warnTags.push(`<span class="pay-status-badge unpaid">⚠️ รหัสอ้างอิงซ้ำ!</span>`);
          if (p.receiverMismatch) warnTags.push(`<span class="pay-status-badge unpaid">⚠️ ชื่อผู้รับไม่ตรงบัญชีหลัก</span>`);
          const cardWarnCls = p.isDuplicateRef || p.receiverMismatch ? ' has-warning' : '';
          const thumbHtml = p.imageUrl
            ? `<img src="${escapeHtml(p.imageUrl)}" class="payment-slip-thumb" alt="สลิป" onclick="openPaymentSlipPreview('${escapeJsArg(p.imageUrl)}', '${escapeJsArg(`${p.customerName} • ${p.bankName || ''} ${(p.amount || 0).toLocaleString()} ฿`)}')" title="คลิกเพื่อดูรูปสลิปขนาดใหญ่" />`
            : `<div class="payment-slip-thumb" style="display:flex;align-items:center;justify-content:center;background:var(--bg-elevated);font-size:24px;">💳</div>`;
          const dateTimeStr = [p.transferDate, p.transferTime].filter(Boolean).join(' ') || formatThaiDateTime(p.createdAt);

          return `
            <div class="pending-payment-card${cardWarnCls}" data-payid="${escapeHtml(p.id)}">
              <div style="display:flex;gap:12px;align-items:flex-start;flex:1;min-width:250px;">
                ${thumbHtml}
                <div style="flex:1;min-width:0;">
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <strong style="font-size:15px;">👤 ${escapeHtml(p.customerName)}</strong>
                    ${p.bankName ? `<span class="badge-ai">🏦 ${escapeHtml(p.bankName)}</span>` : ''}
                    ${warnTags.join('')}
                  </div>
                  <div style="font-size:20px;font-weight:800;color:var(--primary);margin:2px 0;">
                    ${(Number(p.amount) || 0).toLocaleString()} บาท
                  </div>
                  <div class="payment-meta-grid">
                    <span>🕒 โอนเมื่อ: <strong>${escapeHtml(dateTimeStr)}</strong></span>
                    ${p.senderName ? `<span>จาก: <strong>${escapeHtml(p.senderName)}</strong></span>` : ''}
                    ${p.receiverName ? `<span>ไปยัง: <strong>${escapeHtml(p.receiverName)}</strong></span>` : ''}
                    ${p.refNo ? `<span>Ref: <code>${escapeHtml(p.refNo)}</code></span>` : ''}
                  </div>
                  ${p.note ? `<div class="text-muted" style="margin-top:4px;">📝 ${escapeHtml(p.note)}</div>` : ''}
                </div>
              </div>

              <div class="payment-confirm-controls">
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                  <div>
                    <label class="small-label">ยอดจริง (฿):</label>
                    <input type="number" id="payEditAmt_${escapeHtml(p.id)}" class="input" style="padding:5px 9px;font-size:13px;font-weight:700;" value="${Number(p.amount) || 0}" step="0.01" />
                  </div>
                  <div>
                    <label class="small-label">ผูกงวด:</label>
                    <select id="payEditDraw_${escapeHtml(p.id)}" class="input" style="padding:5px 8px;font-size:12px;">
                      ${drawsOptionsHtml}
                    </select>
                  </div>
                </div>
                <div style="display:flex;gap:6px;margin-top:2px;">
                  <button type="button" class="btn btn-success btn-sm" style="flex:1;" onclick="confirmPaymentSlip('${escapeJsArg(p.id)}')">✅ ยืนยันรับเงิน</button>
                  <button type="button" class="btn btn-outline btn-sm" style="color:var(--danger);" onclick="rejectPaymentSlip('${escapeJsArg(p.id)}')">❌ ปฏิเสธ</button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      pendingSlips.forEach(p => {
        const sel = document.getElementById(`payEditDraw_${p.id}`);
        if (sel) sel.value = p.drawId || appState.currentDrawId;
      });
    }
  }

  // Per-Runner Settlement Table
  const tbody = document.getElementById('runnerSettlementTableBody');
  if (tbody) {
    const q = (document.getElementById('paymentSearchInput')?.value || '').trim().toLowerCase();
    const filtered = settlements.filter(r => {
      if (q && !r.customerName.toLowerCase().includes(q)) return false;
      if (activePaymentFilter === 'unpaid') return r.remainingDue > 0.01;
      if (activePaymentFilter === 'pending_verify') return r.pendingCount > 0 || r.status === 'pending_verify';
      if (activePaymentFilter === 'settled') return r.status === 'settled';
      if (activePaymentFilter === 'payout_due') return r.remainingDue < -0.01;
      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--text-muted);">ไม่พบรายการลูกค้าในตัวกรองนี้ (ลองดูยอดค้างจากงวดก่อน หรือกด "+ บันทึกรับเงิน")</td></tr>`;
    } else {
      tbody.innerHTML = filtered
        .map(r => {
          const remText = r.remainingDue > 0.01
            ? `<strong style="color:var(--danger);">${r.remainingDue.toLocaleString()} ฿</strong>`
            : r.remainingDue < -0.01
              ? `<strong style="color:var(--info);">คืน ${Math.abs(r.remainingDue).toLocaleString()} ฿</strong>`
              : `<strong style="color:var(--success);">0 ฿</strong>`;
          const unappNote = r.unapprovedBet > 0
            ? `<div class="text-muted" style="font-size:10.5px;">(รอยืนยันโพยอีก ${r.unapprovedBet.toLocaleString()} ฿)</div>`
            : '';

          return `
            <tr>
              <td>
                <strong>👤 ${escapeHtml(r.customerName)}</strong>
                <div class="text-muted" style="font-size:10.5px;">${r.slipCount} บิล${r.confirmedCount > 0 ? ` • รับเงิน ${r.confirmedCount} ครั้ง` : ''}</div>
              </td>
              <td class="num-col">${r.approvedBet.toLocaleString()} ฿${unappNote}</td>
              <td class="num-col" style="color:var(--info);">${r.totalWinPrize > 0 ? `-${r.totalWinPrize.toLocaleString()} ฿` : '-'}</td>
              <td class="num-col"><strong>${r.netBalanceDue.toLocaleString()} ฿</strong></td>
              <td class="num-col" style="color:var(--success);font-weight:700;">${r.confirmedPaid.toLocaleString()} ฿</td>
              <td class="num-col" style="color:var(--warning);">${r.pendingPaid > 0 ? `${r.pendingPaid.toLocaleString()} ฿` : '-'}</td>
              <td class="num-col">${remText}</td>
              <td>${getPaymentStatusBadgeHtml(r.status)}</td>
              <td>
                <button type="button" class="btn btn-outline btn-sm" onclick="openManualPaymentModal('${escapeJsArg(r.customerName)}', '${r.remainingDue > 0 ? r.remainingDue : ''}')">💳 รับเงิน</button>
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  // Verified / Historical Slips List in This Draw
  const histWrap = document.getElementById('paymentHistoryList');
  if (histWrap) {
    const nonPending = payments.filter(p => p.status !== 'pending');
    if (nonPending.length === 0) {
      histWrap.innerHTML = `<div class="text-muted" style="padding:14px;text-align:center;">ยังไม่มีประวัติสลิปที่ยืนยันแล้วหรือปฏิเสธในงวดนี้</div>`;
    } else {
      histWrap.innerHTML = nonPending
        .map(p => {
          const badge = p.status === 'confirmed'
            ? `<span class="pay-status-badge settled">✅ ยืนยันแล้ว</span>`
            : `<span class="pay-status-badge unpaid">❌ ปฏิเสธ (${escapeHtml(p.rejectReason || '-')})</span>`;
          const thumb = p.imageUrl
            ? `<img src="${escapeHtml(p.imageUrl)}" class="payment-slip-thumb" style="width:46px;height:58px;" alt="สลิป" onclick="openPaymentSlipPreview('${escapeJsArg(p.imageUrl)}', '${escapeJsArg(`${p.customerName} • ${p.bankName || ''} ${(p.amount || 0).toLocaleString()} ฿`)}')" />`
            : `<div class="payment-slip-thumb" style="width:46px;height:58px;display:flex;align-items:center;justify-content:center;background:var(--bg-card);font-size:18px;">💵</div>`;

          return `
            <div class="payment-history-row">
              <div style="display:flex;align-items:center;gap:10px;min-width:220px;flex:1;">
                ${thumb}
                <div>
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <strong>👤 ${escapeHtml(p.customerName)}</strong>
                    ${badge}
                    ${p.bankName ? `<span class="badge-ai">${escapeHtml(p.bankName)}</span>` : ''}
                  </div>
                  <div class="text-muted" style="margin-top:2px;">
                    ${p.transferDate ? `${escapeHtml(p.transferDate)} ${escapeHtml(p.transferTime || '')}` : formatThaiDateTime(p.createdAt)}
                    ${p.refNo ? ` • Ref: <code>${escapeHtml(p.refNo)}</code>` : ''}
                    ${p.confirmedBy ? ` • ยืนยันโดย: ${escapeHtml(p.confirmedBy)}` : ''}
                    ${p.note ? ` • 📝 ${escapeHtml(p.note)}` : ''}
                  </div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:10px;">
                <strong style="font-size:17px;color:${p.status === 'confirmed' ? 'var(--success)' : 'var(--text-muted)'};${p.status === 'rejected' ? 'text-decoration:line-through;' : ''}">${(Number(p.amount) || 0).toLocaleString()} ฿</strong>
                <button type="button" class="btn btn-ghost btn-sm" style="color:var(--danger);" onclick="deletePaymentRecord('${escapeJsArg(p.id)}')" title="ลบรายการนี้">🗑️</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }
}

async function confirmPaymentSlip(paymentId) {
  const amtEl = document.getElementById(`payEditAmt_${paymentId}`);
  const drawEl = document.getElementById(`payEditDraw_${paymentId}`);
  const amount = amtEl ? Number(amtEl.value) : undefined;
  const drawId = drawEl ? drawEl.value : undefined;

  try {
    const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, drawId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถยืนยันสลิปได้'}`);
      return;
    }
    await fetchAppState(appState.currentDrawId);
    showToast(`✅ ยืนยันรับเงิน ${Number(data.payment?.amount || 0).toLocaleString()} บาท จาก "${data.payment?.customerName || ''}" เรียบร้อย!`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

async function rejectPaymentSlip(paymentId) {
  const reason = window.prompt('ระบุเหตุผลที่ปฏิเสธสลิปนี้ (เช่น สลิปซ้ำ / ยอดไม่เข้า):', 'ยอดเงินไม่เข้าบัญชี / สลิปซ้ำ');
  if (reason === null) return;
  try {
    const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถปฏิเสธสลิปได้'}`);
      return;
    }
    await fetchAppState(appState.currentDrawId);
    showToast('🚫 ปฏิเสธสลิปโอนเงินเรียบร้อยแล้ว');
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

async function deletePaymentRecord(paymentId) {
  if (!window.confirm('ต้องการลบรายการรับเงิน / สลิปนี้ใช่ไหมครับ?')) return;
  try {
    const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถลบรายการได้'}`);
      return;
    }
    await fetchAppState(appState.currentDrawId);
    showToast('🗑️ ลบรายการรับเงินเรียบร้อยแล้ว');
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

function openManualPaymentModal(customerName = '', suggestedAmount = '') {
  const overlay = document.getElementById('manualPaymentModalOverlay');
  if (!overlay) return;

  manualPaySlipBase64 = '';
  const custEl = document.getElementById('manualPayCustomerInput');
  const amtEl = document.getElementById('manualPayAmountInput');
  const refEl = document.getElementById('manualPayRefInput');
  const noteEl = document.getElementById('manualPayNoteInput');
  const dateEl = document.getElementById('manualPayDateInput');
  const drawSel = document.getElementById('manualPayDrawSelect');
  const fileEl = document.getElementById('manualPaySlipFileInput');
  const prevWrap = document.getElementById('manualPaySlipPreviewWrap');

  if (custEl) custEl.value = customerName || '';
  if (amtEl) amtEl.value = suggestedAmount ? String(suggestedAmount) : '';
  if (refEl) refEl.value = '';
  if (noteEl) noteEl.value = '';
  if (dateEl) dateEl.value = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
  if (fileEl) fileEl.value = '';
  if (prevWrap) prevWrap.classList.add('hidden');

  if (drawSel && Array.isArray(appState.draws)) {
    drawSel.innerHTML = appState.draws
      .map(d => `<option value="${escapeHtml(d.id)}" ${d.id === appState.currentDrawId ? 'selected' : ''}>${escapeHtml(d.title)}</option>`)
      .join('');
  }

  const chipsWrap = document.getElementById('manualPayQuickCustomerChips');
  if (chipsWrap) {
    const names = Array.from(new Set([
      ...(appState.customersInDraw || []).map(c => c.customerName),
      ...(appState.knownCustomers || [])
    ])).filter(n => n && n !== 'ทุกสาย (Global)').slice(0, 14);
    chipsWrap.innerHTML = names
      .map(n => `<button type="button" class="chip" style="padding:2px 8px;font-size:11px;" onclick="document.getElementById('manualPayCustomerInput').value='${escapeJsArg(n)}'">👤 ${escapeHtml(n)}</button>`)
      .join('');
  }

  overlay.classList.remove('hidden');
}

function closeManualPaymentModal() {
  const overlay = document.getElementById('manualPaymentModalOverlay');
  if (overlay) overlay.classList.add('hidden');
}

async function previewManualPaySlip(inputEl) {
  const file = inputEl?.files?.[0];
  if (!file) return;
  const rawBase64 = await fileToBase64(file);
  manualPaySlipBase64 = await compressImageDataUrl(rawBase64, 1600, 0.82);
  const wrap = document.getElementById('manualPaySlipPreviewWrap');
  const img = document.getElementById('manualPaySlipPreviewImg');
  if (img) img.src = manualPaySlipBase64;
  if (wrap) wrap.classList.remove('hidden');
}

async function submitManualPayment() {
  const customerName = document.getElementById('manualPayCustomerInput')?.value?.trim() || '';
  const drawId = document.getElementById('manualPayDrawSelect')?.value || appState.currentDrawId;
  const amount = Number(document.getElementById('manualPayAmountInput')?.value || 0);
  const bankName = document.getElementById('manualPayBankSelect')?.value || 'เงินสด';
  const refNo = document.getElementById('manualPayRefInput')?.value?.trim() || '';
  const transferDate = document.getElementById('manualPayDateInput')?.value || '';
  const note = document.getElementById('manualPayNoteInput')?.value?.trim() || '';

  if (!customerName) {
    showToast('⚠️ กรุณาระบุชื่อลูกค้า/เด็กโพย');
    return;
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    showToast('⚠️ กรุณาระบุจำนวนเงินมากกว่า 0 บาท');
    return;
  }

  try {
    const res = await fetch('/api/payments/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName,
        drawId,
        amount,
        bankName,
        refNo,
        transferDate,
        note,
        base64Image: manualPaySlipBase64
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถบันทึกรับเงินได้'}`);
      return;
    }
    closeManualPaymentModal();
    await fetchAppState(appState.currentDrawId);
    showToast(`✅ บันทึกรับเงิน ${amount.toLocaleString()} บาท จาก "${customerName}" เรียบร้อย!`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

function openPaymentSlipPreview(imageUrl, caption = '') {
  const overlay = document.getElementById('paymentSlipPreviewOverlay');
  const img = document.getElementById('paymentSlipPreviewImg');
  const cap = document.getElementById('paymentSlipPreviewCaption');
  if (!overlay || !img) return;
  img.src = imageUrl;
  if (cap) cap.textContent = caption || 'หลักฐานสลิปโอนเงิน';
  overlay.classList.remove('hidden');
}

function closePaymentSlipPreview() {
  const overlay = document.getElementById('paymentSlipPreviewOverlay');
  if (overlay) overlay.classList.add('hidden');
}

function exportPaymentsExcel() {
  const settlements = appState.runnerSettlements || [];
  if (settlements.length === 0) {
    showToast('ยังไม่มีข้อมูลเคลียร์เงินในงวดนี้ให้ส่งออกครับ');
    return;
  }
  const drawTitle = appState.currentDraw?.title || 'งวดปัจจุบัน';
  const rowsHtml = settlements
    .map(
      (r, idx) => `
      <tr>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${idx + 1}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${escapeHtml(sanitizeSpreadsheetCell(r.customerName))}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(r.approvedBet) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(r.totalWinPrize) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${Number(r.netBalanceDue) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(r.confirmedPaid) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(r.pendingPaid) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${Number(r.remainingDue) || 0}</td>
      </tr>`
    )
    .join('');

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="utf-8" /></head>
    <body>
      <h3>สรุปเคลียร์เงินรายคน — ${escapeHtml(sanitizeSpreadsheetCell(drawTitle))}</h3>
      <table border="1" cellspacing="0" cellpadding="4">
        <thead>
          <tr style="background:#f1f5f9;">
            <th>ลำดับ</th><th>ชื่อลูกค้า</th><th>ยอดซื้อ</th><th>หักถูกรางวัล</th><th>ยอดสุทธิ</th><th>โอนแล้ว</th><th>รอตรวจ</th><th>คงเหลือค้างจ่าย</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </body>
    </html>
  `;
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `settlement-${appState.currentDraw?.drawDate || 'draw'}.xls`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// =========================================================================
// 1. Real-Time Alert Sound + Browser Notification
// =========================================================================
let alertSoundEnabled = (() => {
  try {
    return localStorage.getItem('lotto_alert_sound_v1') !== '0';
  } catch {
    return true;
  }
})();
let sharedAlertAudioCtx = null;

function updateAlertSoundBtnUi() {
  const btn = document.getElementById('btnSoundAlertToggle');
  if (!btn) return;
  btn.textContent = alertSoundEnabled ? '🔔 เสียงเตือน' : '🔕 ปิดเสียง';
  btn.classList.toggle('is-muted', !alertSoundEnabled);
}

function playAlertChime(kind = 'line') {
  if (!alertSoundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAlertAudioCtx) sharedAlertAudioCtx = new AudioCtx();
    if (sharedAlertAudioCtx.state === 'suspended') {
      sharedAlertAudioCtx.resume().catch(() => {});
    }
    const ctx = sharedAlertAudioCtx;
    const now = ctx.currentTime;
    const freqs =
      kind === 'payment' ? [659.25, 880, 1046.5] : kind === 'ocr' ? [523.25, 783.99] : [587.33, 880];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.085);
      gain.gain.setValueAtTime(0.001, now + idx * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.085 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.24);
    });
  } catch {}
}

async function toggleRealtimeAlertSound() {
  alertSoundEnabled = !alertSoundEnabled;
  try {
    localStorage.setItem('lotto_alert_sound_v1', alertSoundEnabled ? '1' : '0');
  } catch {}
  updateAlertSoundBtnUi();
  if (alertSoundEnabled) {
    playAlertChime('payment');
    if ('Notification' in window && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {}
    }
    showToast('🔔 เปิดเสียงเตือน & แจ้งเตือนเบราว์เซอร์แล้ว');
  } else {
    showToast('🔕 ปิดเสียงเตือนชั่วคราวแล้ว');
  }
}

function triggerRealtimeNotification(title, body, kind = 'line', targetTab = '') {
  playAlertChime(kind);
  if (!alertSoundEnabled) return;
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    try {
      const n = new Notification(title, { body, tag: `lotto-${kind}` });
      n.onclick = () => {
        window.focus();
        if (targetTab && canAccessTab(targetTab)) switchTab(targetTab);
        n.close();
      };
    } catch {}
  }
}

// =========================================================================
// 2. Inspector Power-User Shortcuts & Batch Approve Clean Slips
// =========================================================================
function updateInspectorBatchCleanBtn() {
  const btn = document.getElementById('btnBatchApproveCleanSlips');
  if (!btn || !appState) return;
  const cleanSlips = (appState.slips || []).filter(
    s =>
      !s.isTrainingOnly &&
      !s.humanApproved &&
      !isPendingOcrSlip(s) &&
      (Number(s.reviewCount) || 0) === 0 &&
      Array.isArray(s.items) &&
      s.items.some(it => !it.isEmpty && !it.excluded && it.numText)
  );
  btn.classList.toggle('hidden', cleanSlips.length === 0);
  if (cleanSlips.length > 0) {
    btn.textContent = `⚡ อนุมัติด่วน 0 จุดเตือน (${cleanSlips.length} บิล)`;
  }
}

async function batchApproveCleanSlips() {
  const cleanSlips = (appState.slips || []).filter(
    s =>
      !s.isTrainingOnly &&
      !s.humanApproved &&
      !isPendingOcrSlip(s) &&
      (Number(s.reviewCount) || 0) === 0 &&
      Array.isArray(s.items) &&
      s.items.some(it => !it.isEmpty && !it.excluded && it.numText)
  );
  if (cleanSlips.length === 0) {
    showToast('ไม่มีบิลรอตรวจที่ 0 จุดเตือนในงวดนี้ครับ');
    return;
  }
  if (!confirm(`ยืนยันและนำเข้า Pool ทันที ${cleanSlips.length} บิล (เฉพาะบิลที่ AI อ่านผ่าน 100% ไม่มีจุดเตือน)?`)) {
    return;
  }
  try {
    const res = await fetch('/api/slips/batch-approve-clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drawId: appState.currentDrawId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถอนุมัติด่วนได้'}`);
      return;
    }
    await fetchAppState();
    showToast(`⚡ ยืนยันด่วน ${data.approvedCount || 0} บิลเข้า Pool เรียบร้อย!`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

function switchInspectorSlipByOffset(delta) {
  const poolSlips = (appState.slips || []).filter(s => !s.isTrainingOnly);
  if (poolSlips.length === 0) return;
  const idx = poolSlips.findIndex(s => s.id === currentInspectedSlipId);
  const nextIdx =
    idx === -1 ? 0 : (idx + delta + poolSlips.length) % poolSlips.length;
  const target = poolSlips[nextIdx];
  if (!target) return;
  currentInspectedSlipId = target.id;
  currentInspectorRunner = target.customerName || '';
  renderInspectorSelector();
  selectSlipForInspection(target.id);
}

function initInspectorKeyboardShortcuts() {
  document.addEventListener('keydown', e => {
    if (activeTabId !== 'tab-inspector') return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      saveAndVerifyCurrentSlip(true, true);
      return;
    }
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      switchInspectorSlipByOffset(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const target = e.target;
      if (target && target.classList && target.classList.contains('cell-input')) {
        e.preventDefault();
        const col = Number(target.getAttribute('data-col'));
        const row = Number(target.getAttribute('data-row'));
        const field = target.getAttribute('data-field');
        const nextEl = document.querySelector(
          `.cell-input[data-col="${col}"][data-row="${row + 1}"][data-field="${field}"]`
        );
        if (nextEl) {
          nextEl.focus();
          if (typeof nextEl.select === 'function') nextEl.select();
        }
      }
    }
  });
}

// =========================================================================
// 3. Client-Side Upload Image Compression (< 450KB untouched)
// =========================================================================
function compressImageDataUrl(dataUrl, maxDim = 1800, quality = 0.84) {
  return new Promise(resolve => {
    const raw = String(dataUrl || '');
    if (!raw.startsWith('data:image/') || raw.length < 620000) {
      return resolve(raw);
    }
    const img = new Image();
    img.onload = () => {
      try {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w <= maxDim && h <= maxDim && raw.length < 1300000) {
          return resolve(raw);
        }
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(compressed && compressed.length < raw.length ? compressed : raw);
      } catch {
        resolve(raw);
      }
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

// =========================================================================
// 4. Session Revocation & Security Lockout Controls
// =========================================================================
async function revokeUserSessions(userId, displayName, isSelf = false) {
  const msg = isSelf
    ? 'ต้องการบังคับออกจากระบบในเครื่องอื่นทั้งหมดของบัญชีนี้ (เครื่องที่ใช้อยู่นี้จะยังล็อกอินต่อได้)?'
    : `ต้องการบังคับออกจากระบบทุกเครื่องของบัญชี "${displayName}" ใช่ไหมครับ?`;
  if (!confirm(msg)) return;
  try {
    const res = await fetch('/api/users/revoke-sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, keepCurrent: isSelf })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถยกเลิก Session ได้'}`);
      return;
    }
    showToast(`🚪 บังคับออกจากระบบทุกเครื่องของ "${displayName}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

async function clearSecurityLockouts() {
  try {
    const res = await fetch('/api/admin/security/clear-lockouts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถปลดล็อกได้'}`);
      return;
    }
    showToast('🔓 ปลดล็อก IP และบัญชีที่ถูกกันชั่วคราวเรียบร้อยแล้ว');
    loadStorageAndSecurityStats();
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

// =========================================================================
// 5. Storage Dashboard, Orphan Cleanup, Archive Old Draws & Backup Download
// =========================================================================
function formatBytesReadable(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function loadStorageAndSecurityStats() {
  if (currentUser?.role !== 'admin') return;
  try {
    const res = await fetch('/api/admin/storage-stats');
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) return;

    const elDb = document.getElementById('statDbSize');
    const elDbSub = document.getElementById('statDbCounts');
    const elUp = document.getElementById('statUploadsInfo');
    const elUpSub = document.getElementById('statUploadsSub');
    const elOrph = document.getElementById('statOrphanInfo');
    const elArch = document.getElementById('statArchivableInfo');
    const elSec = document.getElementById('statSecuritySummary');

    if (elDb) elDb.textContent = formatBytesReadable(data.dbSizeBytes);
    if (elDbSub) elDbSub.textContent = `${data.totalDraws} งวด • ${data.totalSlips} บิล • ${data.totalPayments} สลิป`;
    if (elUp) elUp.textContent = `${data.uploadsCount || 0} ไฟล์`;
    if (elUpSub) elUpSub.textContent = `ใช้พื้นที่รวม ${formatBytesReadable(data.uploadsBytes)}`;
    if (elOrph) elOrph.textContent = `${data.orphanCount || 0} ไฟล์ (${formatBytesReadable(data.orphanBytes)})`;
    if (elArch) elArch.textContent = `${(data.archivableDraws || []).length} งวด`;
    if (elSec && data.security) {
      const s = data.security;
      elSec.textContent =
        `กันเดารหัสผิดเกิน ${s.maxIpAttempts} ครั้ง/${s.windowMinutes} นาที • ขณะนี้ถูกล็อก ${s.activeIpLockouts} IP / ${s.activeAccountLockouts} บัญชี`;
    }

    renderStorageDrawList(data.drawStorageList || []);
  } catch {}
}

function renderStorageDrawList(draws) {
  const box = document.getElementById('storageDrawListBody');
  if (!box) return;
  if (!draws.length) {
    box.innerHTML = '<div class="text-muted" style="font-size:12px;">ยังไม่มีข้อมูลงวดในระบบ</div>';
    return;
  }
  box.innerHTML = draws
    .map(d => {
      const titleSafe = escapeHtml(d.title || d.drawDate || d.id);
      const idAttr = escapeHtml(d.id);
      const currentBadge = d.isCurrent
        ? '<span style="font-size:10.5px;padding:2px 7px;border-radius:999px;background:rgba(59,130,246,0.18);color:#60a5fa;border:1px solid rgba(59,130,246,0.35);font-weight:700;">งวดปัจจุบัน</span>'
        : '';
      const imgSummary =
        d.imageSlipsCount > 0
          ? `<span style="font-weight:700;color:var(--text-main);">${d.imageSlipsCount} รูป</span> <span class="text-muted">(${formatBytesReadable(d.imageBytes)})</span>`
          : '<span class="text-muted">ไม่มีรูปค้าง (0 รูป)</span>';

      let actionHtml = '';
      if (d.isCurrent) {
        actionHtml = '<span class="text-muted" style="font-size:11.5px;padding:4px 8px;border-radius:8px;border:1px solid var(--border);">🔒 ใช้งานอยู่</span>';
      } else if (d.imageSlipsCount <= 0) {
        actionHtml = '<span style="font-size:11.5px;color:#22c55e;">✅ ล้างแล้ว</span>';
      } else {
        actionHtml = `<button type="button" class="btn btn-outline btn-sm" data-draw-id="${idAttr}" data-draw-title="${titleSafe}" data-img-count="${d.imageSlipsCount}" data-img-bytes="${d.imageBytes}" onclick="runArchiveSingleDraw(this)">🧹 ล้างรูปโพย</button>`;
      }

      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:var(--bg-card);border:1px solid var(--border);">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:13px;">${titleSafe}</strong>
          ${currentBadge}
          <span class="text-muted" style="font-size:11.5px;">• ${d.slipsCount} บิล</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span style="font-size:12px;">${imgSummary}</span>
          ${actionHtml}
        </div>
      </div>`;
    })
    .join('');
}

async function runArchiveSingleDraw(btn) {
  const drawId = btn?.dataset?.drawId;
  const drawTitle = btn?.dataset?.drawTitle || drawId;
  const imgCount = Number(btn?.dataset?.imgCount || 0);
  const imgBytes = Number(btn?.dataset?.imgBytes || 0);
  if (!drawId) return;
  if (
    !confirm(
      `ยืนยันล้างเฉพาะไฟล์รูปโพยของ "${drawTitle}" (${imgCount} รูป / ${formatBytesReadable(imgBytes)})?\n\n• ระบบจะสำรอง db.json ไว้ก่อนลบ\n• ตัวเลข ยอดเงิน สรุปถูกรางวัล และสลิปโอนเงินยังอยู่ครบ 100%`
    )
  ) {
    return;
  }
  btn.disabled = true;
  try {
    const res = await fetch('/api/admin/storage/archive-draw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drawId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ล้างรูปโพยไม่สำเร็จ'}`);
      btn.disabled = false;
      return;
    }
    showToast(
      `🧹 ล้างรูปโพยงวด "${data.drawTitle}" แล้ว ${data.freedFiles} รูป (คืนพื้นที่ ${formatBytesReadable(data.freedBytes)})`
    );
    await fetchAppState();
    loadStorageAndSecurityStats();
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
    btn.disabled = false;
  }
}

function downloadDbBackup() {
  window.location.href = '/api/admin/backup-db';
  showToast('💾 กำลังดาวน์โหลดไฟล์สำรองข้อมูล (.json)...');
}

async function runOrphanUploadsCleanup() {
  if (!confirm('ยืนยันลบไฟล์รูปภาพตกค้างที่ไม่มีโพยหรือสลิปใดอ้างอิงอยู่?')) return;
  try {
    const res = await fetch('/api/admin/storage/cleanup-orphans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ล้างไฟล์ไม่สำเร็จ'}`);
      return;
    }
    showToast(`🧹 ลบไฟล์รูปตกค้างแล้ว ${data.deletedCount} ไฟล์ (${formatBytesReadable(data.freedBytes)})`);
    loadStorageAndSecurityStats();
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

async function runArchiveOldDraws() {
  if (
    !confirm(
      'ระบบจะสำรอง db.json ไว้ก่อนแล้วลบรูปโพยกระดาษของงวดที่เก่ากว่า 60 วัน (ข้อมูลตัวเลข ยอดเงิน ถูกรางวัล และสลิปโอนยังคงอยู่ครบ 100%)\n\nยืนยันดำเนินการ?'
    )
  ) {
    return;
  }
  try {
    const res = await fetch('/api/admin/storage/archive-old-draws', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daysOld: 60 })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'จัดเก็บรูปงวดเก่าไม่สำเร็จ'}`);
      return;
    }
    showToast(
      `📦 จัดเก็บ ${data.archivedDrawsCount} งวดเก่า (${data.freedFiles} รูป, ประหยัด ${formatBytesReadable(data.freedBytes)}) เรียบร้อย!`
    );
    await fetchAppState();
    loadStorageAndSecurityStats();
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

// =========================================================================
// 6. Mobile Quick Mode (Pending Slips / Unpaid Runners / Quick Restricted)
// =========================================================================
let mobileQuickSection = 'pending_slips';

function openMobileQuickMode(section = 'pending_slips') {
  const canPay = canAccessTab('tab-payments');
  const canRest = canAccessTab('tab-restricted');
  if (section === 'pending_slips' && !canPay) section = canRest ? 'quick_restricted' : 'unpaid_runners';
  if (section === 'unpaid_runners' && !canPay) section = canRest ? 'quick_restricted' : 'pending_slips';
  if (section === 'quick_restricted' && !canRest) section = canPay ? 'pending_slips' : 'quick_restricted';

  mobileQuickSection = section;
  document.getElementById('mobileQuickOverlay')?.classList.remove('hidden');
  renderMobileQuickMode();
}

function closeMobileQuickMode() {
  document.getElementById('mobileQuickOverlay')?.classList.add('hidden');
}

function renderMobileQuickMode() {
  const bodyEl = document.getElementById('mobileQuickBody');
  const subEl = document.getElementById('mobileQuickDrawSubtitle');
  if (!bodyEl) return;

  const canPay = canAccessTab('tab-payments');
  const canRest = canAccessTab('tab-restricted');
  document.getElementById('mqTabPending')?.classList.toggle('hidden', !canPay);
  document.getElementById('mqTabUnpaid')?.classList.toggle('hidden', !canPay);
  document.getElementById('mqTabRestrict')?.classList.toggle('hidden', !canRest);

  document.getElementById('mqTabPending')?.classList.toggle('active', mobileQuickSection === 'pending_slips');
  document.getElementById('mqTabUnpaid')?.classList.toggle('active', mobileQuickSection === 'unpaid_runners');
  document.getElementById('mqTabRestrict')?.classList.toggle('active', mobileQuickSection === 'quick_restricted');

  if (subEl) {
    subEl.textContent = `งวดที่ดูอยู่: ${appState.currentDraw?.title || '-'}`;
  }

  if (mobileQuickSection === 'pending_slips') {
    const pendingInDraw = (appState.payments || []).filter(p => p.status === 'pending');
    const pendingOther = (appState.pendingPaymentsByDraw || []).filter(d => d.drawId !== appState.currentDrawId);
    let html = '';

    if (pendingOther.length > 0) {
      html += `<div class="mq-card" style="background:var(--tile-butter-bg);border-color:var(--tile-butter-border);">
        <div style="font-size:12px;font-weight:700;">💡 มีสลิปรอยืนยันในงวดอื่น (${pendingOther.reduce((s, d) => s + d.count, 0)} รายการ):</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${pendingOther
            .map(
              d =>
                `<button type="button" class="btn btn-outline btn-sm" onclick="onSwitchDraw('${escapeJsArg(d.drawId)}')">${escapeHtml(d.drawTitle)} (${d.count})</button>`
            )
            .join('')}
        </div>
      </div>`;
    }

    if (pendingInDraw.length === 0) {
      html += `<div class="mq-card" style="text-align:center;padding:24px;">✅ ไม่มีสลิปโอนเงินรอยืนยันในงวดนี้</div>`;
    } else {
      html += pendingInDraw
        .map(
          p => `
        <div class="mq-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong>👤 ${escapeHtml(p.customerName)}</strong>
            <strong style="color:var(--primary);font-size:18px;">${(Number(p.amount) || 0).toLocaleString()} ฿</strong>
          </div>
          <div class="text-muted" style="font-size:11.5px;">
            ${escapeHtml(p.bankName || 'ธนาคาร')} ${p.refNo ? `• Ref: ${escapeHtml(p.refNo)}` : ''}
          </div>
          ${
            p.imageUrl
              ? `<img src="${escapeHtml(p.imageUrl)}" class="mq-slip-thumb" alt="สลิปโอนเงิน" onclick="openPaymentSlipPreview('${escapeJsArg(p.imageUrl)}', '${escapeJsArg(p.customerName)}')" />`
              : ''
          }
          <div style="display:flex;align-items:center;gap:8px;">
            <label class="small-label" style="margin:0;white-space:nowrap;">ยอดโอนจริง:</label>
            <input type="number" step="0.01" id="mqAmt_${escapeHtml(p.id)}" class="input" value="${Number(p.amount) || 0}" style="font-weight:700;" />
          </div>
          <div class="mq-action-row">
            <button type="button" class="btn btn-success" onclick="mobileQuickConfirmPayment('${escapeJsArg(p.id)}', '${escapeJsArg(p.drawId)}')">✅ ยืนยันรับเงิน</button>
            <button type="button" class="btn btn-outline" style="color:var(--danger);" onclick="mobileQuickRejectPayment('${escapeJsArg(p.id)}')">❌ ปฏิเสธ</button>
          </div>
        </div>`
        )
        .join('');
    }
    bodyEl.innerHTML = html;
    return;
  }

  if (mobileQuickSection === 'unpaid_runners') {
    const runners = (appState.runnerSettlements || []).filter(r => Math.abs(r.remainingDue) > 0.01 || r.pendingCount > 0);
    if (runners.length === 0) {
      bodyEl.innerHTML = `<div class="mq-card" style="text-align:center;padding:24px;">✅ ทุกคนในงวดนี้เคลียร์ยอดครบเรียบร้อยแล้ว</div>`;
      return;
    }
    bodyEl.innerHTML = runners
      .map(
        r => `
      <div class="mq-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>👤 ${escapeHtml(r.customerName)}</strong>
          <strong style="font-size:16px;color:${r.remainingDue > 0 ? 'var(--danger)' : 'var(--info)'};">
            ${r.remainingDue > 0 ? `ค้าง ${r.remainingDue.toLocaleString()} ฿` : `โอนคืน ${Math.abs(r.remainingDue).toLocaleString()} ฿`}
          </strong>
        </div>
        <div class="text-muted" style="font-size:11.5px;">
          ซื้อ ${r.approvedBet.toLocaleString()} ฿ • ถูกรางวัล ${r.totalWinPrize.toLocaleString()} ฿ • โอนแล้ว ${r.confirmedPaid.toLocaleString()} ฿
        </div>
        <button type="button" class="btn btn-outline" style="width:100%;" onclick="closeMobileQuickMode(); switchTab('tab-payments'); openManualPaymentModal('${escapeJsArg(r.customerName)}', '${r.remainingDue > 0 ? r.remainingDue : ''}')">
          💳 บันทึกรับเงิน / เคลียร์ยอด
        </button>
      </div>`
      )
      .join('');
    return;
  }

  const restricted = appState.currentDraw?.restrictedNumbers || [];
  bodyEl.innerHTML = `
    <div class="mq-card">
      <div style="font-weight:700;font-size:13px;">⚡ ประกาศเลขอั้น 50% ด่วน (เริ่มตั้งแต่ตอนนี้)</div>
      <input type="text" id="mqRestrictInput" class="input" placeholder="พิมพ์เลขคั่นด้วยเว้นวรรค เช่น 21 583 09" />
      <select id="mqRestrictPct" class="input">
        <option value="50">🔒 จ่ายครึ่งเดียว (50%)</option>
        <option value="70">จ่าย 70%</option>
        <option value="0">⛔ ปิดรับ (0%)</option>
      </select>
      <button type="button" class="btn btn-primary" style="min-height:42px;" onclick="mobileQuickAddRestricted()">
        ⚡ บันทึกเลขอั้นเดี๋ยวนี้
      </button>
    </div>
    <div class="mq-card">
      <div style="font-weight:700;font-size:12.5px;">📋 เลขอั้นในงวดนี้ (${restricted.length} ชุด)</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${
          restricted.length > 0
            ? restricted
                .map(r =>
                  isRestrictionRuleExpired(r)
                    ? `<span class="badge-100">${escapeHtml(r.number)} (หมดอั้น)</span>`
                    : `<span class="badge-50">${escapeHtml(r.number)} (${r.payoutPercent}%)</span>`
                )
                .join('')
            : '<span class="text-muted" style="font-size:12px;">ยังไม่มีเลขอั้นในงวดนี้</span>'
        }
      </div>
    </div>
  `;
}

async function mobileQuickConfirmPayment(paymentId, drawId) {
  const amtEl = document.getElementById(`mqAmt_${paymentId}`);
  const amount = amtEl ? Number(amtEl.value) : undefined;
  try {
    const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, drawId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showToast(`❌ ${data.error || 'ไม่สามารถยืนยันสลิปได้'}`);
      return;
    }
    await fetchAppState(appState.currentDrawId);
    showToast(`✅ ยืนยันรับเงิน ${Number(data.payment?.amount || 0).toLocaleString()} บาทเรียบร้อย!`);
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

async function mobileQuickRejectPayment(paymentId) {
  await rejectPaymentSlip(paymentId);
}

async function mobileQuickAddRestricted() {
  const numbersText = document.getElementById('mqRestrictInput')?.value?.trim() || '';
  if (!numbersText) {
    showToast('กรุณาพิมพ์ตัวเลขที่ต้องการอั้นก่อนครับ');
    return;
  }
  const payoutPercent = Number(document.getElementById('mqRestrictPct')?.value ?? 50);
  try {
    const res = await fetch('/api/draws/restrictions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_batch',
        drawId: appState.currentDrawId,
        numbersText,
        payoutPercent,
        announcedAt: new Date().toISOString()
      })
    });
    if (!res.ok) {
      showToast(`❌ ${await readApiError(res, 'ไม่สามารถเพิ่มเลขอั้นได้')}`);
      return;
    }
    await fetchAppState();
    showToast('🔒 เพิ่มเลขอั้นด่วนเรียบร้อยแล้ว!');
  } catch (err) {
    showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`);
  }
}

function initUserGuidePlayer() {
  const vid = document.getElementById('userGuideVideo');
  if (!vid || vid.dataset.bound === '1') return;
  vid.dataset.bound = '1';
  vid.addEventListener('timeupdate', syncUserGuideActiveChapter);
  vid.addEventListener('seeked', syncUserGuideActiveChapter);
  syncUserGuideActiveChapter();
}

function seekUserGuideChapter(seconds) {
  const vid = document.getElementById('userGuideVideo');
  if (!vid) return;
  initUserGuidePlayer();
  vid.currentTime = Number(seconds) || 0;
  vid.play().catch(() => {});
  syncUserGuideActiveChapter();
  if (window.innerWidth <= 1024) {
    vid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function setUserGuideSpeed(rate, btnEl) {
  const vid = document.getElementById('userGuideVideo');
  if (vid) vid.playbackRate = Number(rate) || 1;
  document.querySelectorAll('.guide-speed-btn').forEach(btn => {
    btn.classList.toggle('active', btn === btnEl);
  });
}

function syncUserGuideActiveChapter() {
  const vid = document.getElementById('userGuideVideo');
  const items = Array.from(document.querySelectorAll('#guideChapterList .guide-chapter-item'));
  if (!vid || items.length === 0) return;
  const now = vid.currentTime || 0;
  let activeItem = items[0];
  for (const item of items) {
    const startSec = Number(item.dataset.start || 0);
    if (now + 0.25 >= startSec) {
      activeItem = item;
    }
  }
  items.forEach(item => item.classList.toggle('active', item === activeItem));
  const labelEl = document.getElementById('guideActiveChapterLabel');
  if (labelEl && activeItem?.dataset?.label) {
    labelEl.textContent = activeItem.dataset.label;
  }
}

// ============================================================================
// Reports Dashboard (#tab-reports) + Excel Exporters
// ============================================================================
let reportsSummaryData = null;
let reportsActiveSubTab = 'submissions';
let reportsDrawScope = '';

function downloadHtmlExcelFile(htmlContent, fileName) {
  const blob = new Blob(['\ufeff', htmlContent], { type: 'application/vnd.ms-excel;charset=utf-8' });
  triggerReliableBlobDownload(blob, fileName);
}

function buildSubmissionsExcelHtml({ title, slips, byCustomer }) {
  const safeCell = v => escapeHtml(sanitizeSpreadsheetCell(v));
  const custRows = (byCustomer || [])
    .map(
      (c, i) => `
      <tr>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${i + 1}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(c.customerName)}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(c.slipCount) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(c.verifiedCount) || 0}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(c.pendingCount) || 0}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${safeCell(c.firstSentAt ? formatThaiDateTime(c.firstSentAt) : '-')}</td>
        <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${safeCell(c.lastSentAt ? formatThaiDateTime(c.lastSentAt) : '-')}</td>
        <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${Number(c.totalMoney) || 0}</td>
      </tr>`
    )
    .join('');

  const detailRows = (slips || [])
    .map(
      (s, i) => {
        const stLabel = s.status === 'verified' ? 'ตรวจเสร็จแล้ว' : s.status === 'pending_ocr' ? 'รอ AI อ่าน' : 'รอตรวจ/ยืนยัน';
        return `
        <tr>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${i + 1}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${safeCell(s.drawTitle || '')}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(s.customerName)}</td>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">รอบ ${Number(s.roundNumber) || 1}</td>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${safeCell(s.createdAt ? formatThaiDateTime(s.createdAt) : '-')}</td>
          <td style="text-align:center;border:1px solid #cbd5e1;padding:6px;">${safeCell(stLabel)}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;">${Number(s.itemCount) || 0}</td>
          <td style="text-align:right;border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${Number(s.totalMoney) || 0}</td>
        </tr>`;
      }
    )
    .join('');

  const grandTotal = Math.round((slips || []).reduce((sum, s) => sum + (Number(s.totalMoney) || 0), 0) * 100) / 100;

  return `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;margin-bottom:18px;">
        <tr><td colspan="8" style="font-size:14pt;font-weight:bold;background:#1e293b;color:#fff;padding:10px;text-align:center;">${safeCell(title)} — สรุปรวมตามชื่อคนส่ง</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">ลำดับ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">ชื่อคนส่ง</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">จำนวนบิล</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ตรวจแล้ว</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">รอตรวจ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">ส่งใบแรก</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">ส่งใบล่าสุด</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดรวม (บาท)</td>
        </tr>
        ${custRows}
        <tr style="background:#fef3c7;font-weight:bold;">
          <td colspan="7" style="border:1px solid #cbd5e1;padding:7px;text-align:right;">รวมทั้งหมด (${(slips || []).length} บิล)</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${grandTotal}</td>
        </tr>
      </table>

      <table style="border-collapse:collapse;width:100%;">
        <tr><td colspan="8" style="font-size:14pt;font-weight:bold;background:#0f172a;color:#fff;padding:10px;text-align:center;">รายละเอียดการส่งรายบิลทั้งหมด</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">ลำดับ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">งวดหวย</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">ชื่อคนส่ง</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">รอบที่</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">วัน-เวลาที่ส่ง</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">สถานะ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">จำนวนแถว</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดเงิน (บาท)</td>
        </tr>
        ${detailRows}
      </table>
    </body></html>`;
}

function exportInspectorSlipsExcel() {
  const drawTitle = appState.currentDraw?.title || 'งวดปัจจุบัน';
  const filterCust = String(inspectorCustomerFilter || '').trim();
  const rawSlips = (appState.slips || []).filter(s => !s.isTrainingOnly && s.status !== 'cancelled');
  const filtered = filterCust ? rawSlips.filter(s => s.customerName === filterCust) : rawSlips;
  if (filtered.length === 0) {
    showToast('⚠️ ไม่มีบิลในงวดนี้สำหรับส่งออก');
    return;
  }

  const byCustMap = new Map();
  const slipRows = filtered
    .slice()
    .sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime())
    .map(s => {
      const isPending = isPendingOcrSlip(s);
      const isVerified = Boolean(s.humanApproved) && !isPending;
      const amt = Math.round((Number(s.totalMoney) || 0) * 100) / 100;
      const cname = String(s.customerName || 'ไม่ระบุชื่อ').trim();
      const ts = new Date(s.createdAt || 0).getTime();
      if (!byCustMap.has(cname)) {
        byCustMap.set(cname, { customerName: cname, slipCount: 0, verifiedCount: 0, pendingCount: 0, totalMoney: 0, firstSentAt: s.createdAt, lastSentAt: s.createdAt, firstMs: ts || Infinity, lastMs: ts || 0 });
      }
      const rec = byCustMap.get(cname);
      rec.slipCount += 1;
      if (isVerified) rec.verifiedCount += 1;
      else rec.pendingCount += 1;
      rec.totalMoney = Math.round((rec.totalMoney + amt) * 100) / 100;
      if (ts > 0 && ts < rec.firstMs) { rec.firstMs = ts; rec.firstSentAt = s.createdAt; }
      if (ts > 0 && ts > rec.lastMs) { rec.lastMs = ts; rec.lastSentAt = s.createdAt; }
      return {
        drawTitle,
        customerName: cname,
        roundNumber: Number(s.roundNumber) || 1,
        createdAt: s.createdAt || '',
        status: isPending ? 'pending_ocr' : (isVerified ? 'verified' : 'needs_review'),
        itemCount: (s.items || []).filter(it => !it.isEmpty && !it.excluded && it.baseNumber).length,
        totalMoney: amt
      };
    });

  const byCustomer = Array.from(byCustMap.values()).sort((a, b) => b.totalMoney - a.totalMoney);
  const label = filterCust ? `${drawTitle} (${filterCust})` : drawTitle;
  const html = buildSubmissionsExcelHtml({ title: `สรุปการส่งบิล — ${label}`, slips: slipRows, byCustomer });
  const safeName = label.replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_').slice(0, 50);
  downloadHtmlExcelFile(html, `สรุปส่งบิล_${safeName}.xls`);
  showToast(`📥 ส่งออกสรุปการส่งบิล (${slipRows.length} บิล) เรียบร้อย!`);
}

function switchReportsSubTab(subTab) {
  reportsActiveSubTab = subTab || 'submissions';
  document.getElementById('btnRepTabSubmissions')?.classList.toggle('active', reportsActiveSubTab === 'submissions');
  document.getElementById('btnRepTabPnl')?.classList.toggle('active', reportsActiveSubTab === 'pnl');
  document.getElementById('btnRepTabDealer')?.classList.toggle('active', reportsActiveSubTab === 'dealer');
  document.getElementById('btnRepTabAging')?.classList.toggle('active', reportsActiveSubTab === 'aging');

  document.getElementById('repPanelSubmissions')?.classList.toggle('hidden', reportsActiveSubTab !== 'submissions');
  document.getElementById('repPanelPnl')?.classList.toggle('hidden', reportsActiveSubTab !== 'pnl');
  document.getElementById('repPanelDealer')?.classList.toggle('hidden', reportsActiveSubTab !== 'dealer');
  document.getElementById('repPanelAging')?.classList.toggle('hidden', reportsActiveSubTab !== 'aging');
}

function onChangeReportsDrawScope(val) {
  reportsDrawScope = String(val || '').trim();
  loadReportsDashboard(true);
}

async function loadReportsDashboard(force = false) {
  if (!canAccessTab('tab-reports')) return;
  const targetScope = reportsDrawScope || appState.currentDrawId || '';
  if (!force && reportsSummaryData && reportsSummaryData.selectedDrawId === targetScope) {
    renderReportsDashboard();
    return;
  }
  const btn = document.getElementById('btnRefreshReports');
  if (btn) btn.disabled = true;
  try {
    const qs = targetScope ? `?drawId=${encodeURIComponent(targetScope)}` : '';
    const res = await fetch(`/api/reports/summary${qs}`);
    if (!res.ok) {
      showToast(`❌ ${await readApiError(res, 'โหลดข้อมูลรายงานไม่สำเร็จ')}`);
      return;
    }
    reportsSummaryData = await res.json();
    renderReportsDashboard();
  } catch (err) {
    showToast(`❌ โหลดรายงานไม่สำเร็จ: ${err?.message || 'เครือข่ายขัดข้อง'}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderReportsDashboard() {
  const data = reportsSummaryData;
  if (!data) return;

  const scopeSel = document.getElementById('reportsDrawScopeSelect');
  if (scopeSel) {
    const opts = [
      `<option value="all" ${data.selectedDrawId === 'all' ? 'selected' : ''}>📚 รวมทุกงวดทั้งหมด</option>`,
      ...(data.draws || []).map(
        d => `<option value="${escapeHtml(d.id)}" ${data.selectedDrawId === d.id ? 'selected' : ''}>📅 ${escapeHtml(d.title)}</option>`
      )
    ];
    scopeSel.innerHTML = opts.join('');
  }

  const subEl = document.getElementById('reportsSubtitleText');
  if (subEl) {
    subEl.textContent = `ขอบเขตข้อมูล: ${data.selectedDrawTitle || 'งวดปัจจุบัน'} • กด Export Excel ได้ทุกหมวด`;
  }

  const custFilterSel = document.getElementById('repSubmissionCustomerFilter');
  if (custFilterSel) {
    const prevVal = custFilterSel.value;
    const custs = (data.submissions?.byCustomer || []).map(c => c.customerName);
    custFilterSel.innerHTML = [
      `<option value="">ทุกคนทั้งหมด (${custs.length} คน)</option>`,
      ...custs.map(c => `<option value="${escapeHtml(c)}" ${c === prevVal ? 'selected' : ''}>👤 ${escapeHtml(c)}</option>`)
    ].join('');
  }

  renderReportsSubmissionsPanel();
  renderReportsPnlPanel();
  renderReportsDealerPanel();
  renderReportsAgingPanel();
  switchReportsSubTab(reportsActiveSubTab);
}

function renderReportsSubmissionsPanel() {
  const data = reportsSummaryData;
  if (!data?.submissions) return;
  const sub = data.submissions;
  const custFilter = document.getElementById('repSubmissionCustomerFilter')?.value || '';

  const filteredSlips = custFilter ? (sub.slips || []).filter(s => s.customerName === custFilter) : (sub.slips || []);
  const filteredByCust = custFilter ? (sub.byCustomer || []).filter(c => c.customerName === custFilter) : (sub.byCustomer || []);
  const totalAmt = Math.round(filteredSlips.reduce((s, r) => s + (Number(r.totalMoney) || 0), 0) * 100) / 100;

  const elSlips = document.getElementById('repSubKpiSlips');
  if (elSlips) elSlips.textContent = `${filteredSlips.length.toLocaleString()} บิล`;
  const elCusts = document.getElementById('repSubKpiCustomers');
  if (elCusts) elCusts.textContent = `จาก ${filteredByCust.length.toLocaleString()} คนส่ง`;
  const elTotal = document.getElementById('repSubKpiTotal');
  if (elTotal) elTotal.textContent = `${totalAmt.toLocaleString()} ฿`;
  const elScope = document.getElementById('repSubKpiScope');
  if (elScope) elScope.textContent = data.selectedDrawTitle || 'งวดปัจจุบัน';

  const buckets = sub.hourlyBuckets || [];
  let peakBucket = null;
  for (const b of buckets) {
    if (!peakBucket || b.count > peakBucket.count) peakBucket = b;
  }
  const elPeak = document.getElementById('repSubKpiPeak');
  if (elPeak) elPeak.textContent = peakBucket ? `${peakBucket.hour} น.` : '-';
  const elPeakSub = document.getElementById('repSubKpiPeakSub');
  if (elPeakSub) elPeakSub.textContent = peakBucket ? `${peakBucket.count} บิล (${peakBucket.totalMoney.toLocaleString()} ฿)` : 'ยังไม่มีข้อมูล';

  const topCust = filteredByCust[0] || null;
  const elTop = document.getElementById('repSubKpiTopCust');
  if (elTop) elTop.textContent = topCust ? topCust.customerName : '-';
  const elTopSub = document.getElementById('repSubKpiTopCustSub');
  if (elTopSub) elTopSub.textContent = topCust ? `${topCust.totalMoney.toLocaleString()} ฿ (${topCust.slipCount} บิล)` : '0 ฿';

  const chartEl = document.getElementById('repPeakTimeChart');
  if (chartEl) {
    if (buckets.length === 0) {
      chartEl.innerHTML = '<div class="text-muted" style="padding:18px;width:100%;text-align:center;">ยังไม่มีข้อมูลบิลในช่วงเวลานี้</div>';
    } else {
      const maxCount = Math.max(1, ...buckets.map(b => b.count));
      chartEl.innerHTML = buckets
        .map(b => {
          const hPct = Math.max(8, Math.round((b.count / maxCount) * 100));
          const isPeak = peakBucket && b.hour === peakBucket.hour;
          return `
            <div class="reports-bar-col" title="${escapeHtml(b.hour)} น. • ${b.count} บิล • ${b.totalMoney.toLocaleString()} ฿">
              <div class="reports-bar-val">${b.count}</div>
              <div class="reports-bar-track">
                <div class="reports-bar-fill ${isPeak ? 'is-peak' : ''}" style="height:${hPct}%;"></div>
              </div>
              <div class="reports-bar-lbl">${escapeHtml(b.hour)}</div>
            </div>`;
        })
        .join('');
    }
  }

  const custBody = document.getElementById('repSubByCustomerBody');
  if (custBody) {
    custBody.innerHTML = filteredByCust.length === 0
      ? '<tr><td colspan="7" class="text-muted" style="text-align:center;padding:18px;">ไม่มีข้อมูลการส่งโพย</td></tr>'
      : filteredByCust
          .map(
            c => `
            <tr>
              <td><strong>${escapeHtml(c.customerName)}</strong></td>
              <td class="num-col">${c.slipCount.toLocaleString()}</td>
              <td class="num-col" style="color:var(--success);">${c.verifiedCount.toLocaleString()}</td>
              <td class="num-col" style="color:${c.pendingCount > 0 ? 'var(--warning)' : 'var(--text-muted)'};">${c.pendingCount.toLocaleString()}</td>
              <td style="font-size:12px;">${escapeHtml(c.firstSentAt ? formatThaiDateTime(c.firstSentAt) : '-')}</td>
              <td style="font-size:12px;">${escapeHtml(c.lastSentAt ? formatThaiDateTime(c.lastSentAt) : '-')}</td>
              <td class="num-col" style="font-weight:700;color:var(--gold);">${c.totalMoney.toLocaleString()} ฿</td>
            </tr>`
          )
          .join('');
  }

  const cntTxt = document.getElementById('repSubDetailCountText');
  if (cntTxt) cntTxt.textContent = `แสดง ${filteredSlips.length.toLocaleString()} บิล • ยอดรวม ${totalAmt.toLocaleString()} ฿`;

  const detBody = document.getElementById('repSubDetailBody');
  if (detBody) {
    detBody.innerHTML = filteredSlips.length === 0
      ? '<tr><td colspan="7" class="text-muted" style="text-align:center;padding:18px;">ไม่มีรายการบิล</td></tr>'
      : filteredSlips
          .map(s => {
            const stBadge =
              s.status === 'verified'
                ? '<span class="badge-100">✅ ตรวจแล้ว</span>'
                : s.status === 'pending_ocr'
                  ? '<span class="badge-ai">🤖 รอ AI</span>'
                  : '<span class="badge-50">⏳ รอตรวจ</span>';
            return `
              <tr>
                <td style="font-size:12px;">${escapeHtml(s.drawTitle || '-')}</td>
                <td><strong>${escapeHtml(s.customerName)}</strong></td>
                <td class="num-col">รอบ ${s.roundNumber}</td>
                <td style="font-size:12px;">${escapeHtml(s.createdAt ? formatThaiDateTime(s.createdAt) : '-')}</td>
                <td>${stBadge}</td>
                <td class="num-col">${s.itemCount}</td>
                <td class="num-col" style="font-weight:700;">${s.totalMoney.toLocaleString()} ฿</td>
              </tr>`;
          })
          .join('');
  }
}

function renderReportsPnlPanel() {
  const pnl = reportsSummaryData?.pnl;
  if (!pnl) return;
  const t = pnl.totals || {};
  const list = pnl.draws || [];

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText('repPnlKpiSales', `${(t.totalSales || 0).toLocaleString()} ฿`);
  setText('repPnlKpiDraws', `จาก ${list.length} งวด (${(t.slipCount || 0).toLocaleString()} บิล)`);
  setText('repPnlKpiLayoff', `${(t.totalLayoffCost || 0).toLocaleString()} ฿`);
  setText('repPnlKpiRecovery', `เคลมคืน ${(t.totalDealerRecovery || 0).toLocaleString()} ฿`);
  setText('repPnlKpiPayout', `${(t.totalCustomerPayout || 0).toLocaleString()} ฿`);
  setText('repPnlKpiSaved50', `ประหยัดจากอั้น 50% ไป ${(t.totalSavedBy50Cutoff || 0).toLocaleString()} ฿`);

  const netEl = document.getElementById('repPnlKpiNet');
  if (netEl) {
    const nv = Number(t.netProfitOrLoss) || 0;
    netEl.textContent = `${nv >= 0 ? '+' : ''}${nv.toLocaleString()} ฿`;
    netEl.style.color = nv >= 0 ? 'var(--success)' : 'var(--danger)';
  }

  const tbody = document.getElementById('repPnlTableBody');
  if (tbody) {
    tbody.innerHTML = list.length === 0
      ? '<tr><td colspan="8" class="text-muted" style="text-align:center;padding:18px;">ยังไม่มีข้อมูลงวด</td></tr>'
      : list
          .map(d => {
            const netCls = d.netProfitOrLoss >= 0 ? 'color:var(--success);' : 'color:var(--danger);';
            return `
              <tr>
                <td><strong>${escapeHtml(d.title)}</strong> ${d.hasWinningResult ? '<span class="badge-100" style="font-size:10px;margin-left:4px;">ออกผลแล้ว</span>' : '<span class="badge-50" style="font-size:10px;margin-left:4px;">รอผล</span>'}</td>
                <td class="num-col">${d.slipCount.toLocaleString()}</td>
                <td class="num-col">${d.totalSales.toLocaleString()}</td>
                <td class="num-col">${d.totalLayoffCost.toLocaleString()}</td>
                <td class="num-col" style="color:var(--danger);">${d.totalCustomerPayout.toLocaleString()}</td>
                <td class="num-col" style="color:var(--info);">${d.totalDealerRecovery.toLocaleString()}</td>
                <td class="num-col" style="color:var(--success);">${d.totalSavedBy50Cutoff.toLocaleString()}</td>
                <td class="num-col" style="font-weight:700;${netCls}">${d.netProfitOrLoss >= 0 ? '+' : ''}${d.netProfitOrLoss.toLocaleString()} ฿</td>
              </tr>`;
          })
          .join('');
  }
}

function renderReportsDealerPanel() {
  const dc = reportsSummaryData?.dealerAndCategory;
  if (!dc) return;

  const dBody = document.getElementById('repDealerTableBody');
  if (dBody) {
    const dealers = dc.dealers || [];
    dBody.innerHTML = dealers.length === 0
      ? '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:18px;">ยังไม่มีรายการตัดยอดส่งเจ้ามือในช่วงที่เลือก</td></tr>'
      : dealers
          .map(d => {
            const netStyle = d.netWithDealer >= 0 ? 'color:var(--success);' : 'color:var(--danger);';
            return `
              <tr>
                <td><strong>${escapeHtml(d.dealerName)}</strong></td>
                <td class="num-col">${d.roundCount}</td>
                <td class="num-col">${d.itemCount.toLocaleString()}</td>
                <td class="num-col">${d.totalSent.toLocaleString()} ฿</td>
                <td class="num-col" style="color:var(--info);">${d.totalClaimRecovery.toLocaleString()} ฿</td>
                <td class="num-col" style="font-weight:700;${netStyle}">${d.netWithDealer >= 0 ? '+' : ''}${d.netWithDealer.toLocaleString()} ฿</td>
              </tr>`;
          })
          .join('');
  }

  const catSub = document.getElementById('repCategoryTotalSub');
  if (catSub) catSub.textContent = `รวมยอดรับทั้งหมด ${(dc.categoryTotal || 0).toLocaleString()} ฿`;

  const catEl = document.getElementById('repCategoryBars');
  if (catEl) {
    const cats = dc.categories || [];
    catEl.innerHTML = cats.length === 0
      ? '<div class="text-muted" style="padding:18px;text-align:center;">ยังไม่มีข้อมูลยอดรับในช่วงที่เลือก</div>'
      : cats
          .map(
            c => `
            <div class="reports-cat-item">
              <div class="reports-cat-head">
                <strong>${escapeHtml(c.label)}</strong>
                <span style="font-family:var(--font-mono);font-size:12.5px;">${c.amount.toLocaleString()} ฿ <span class="text-muted">(${c.pct}%)</span></span>
              </div>
              <div class="reports-cat-track">
                <div class="reports-cat-fill" style="width:${Math.max(2, Math.min(100, c.pct))}%;"></div>
              </div>
            </div>`
          )
          .join('');
  }
}

function renderReportsAgingPanel() {
  const ag = reportsSummaryData?.aging;
  if (!ag) return;
  const s = ag.summary || {};
  const list = ag.customers || [];

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText('repAgingKpiCollectible', `${(s.totalNetCollectible || 0).toLocaleString()} ฿`);
  setText('repAgingKpiPaid', `${(s.totalConfirmedPaid || 0).toLocaleString()} ฿`);
  setText('repAgingKpiRate', `เก็บเงินได้แล้ว ${s.collectionRatePct || 0}%`);
  setText('repAgingKpiRemaining', `${(s.totalRemainingDue || 0).toLocaleString()} ฿`);

  const tbody = document.getElementById('repAgingTableBody');
  if (tbody) {
    tbody.innerHTML = list.length === 0
      ? '<tr><td colspan="6" class="text-muted" style="text-align:center;padding:18px;">ไม่พบข้อมูลยอดค้างชำระ</td></tr>'
      : list
          .map(c => {
            const unpaidDraws = (c.drawDetails || []).filter(d => d.remainingDue > 0.01);
            const drawChips = unpaidDraws.length === 0
              ? '<span class="badge-100">✅ เคลียร์ครบแล้ว</span>'
              : unpaidDraws
                  .map(d => `<span class="badge-50" style="font-size:11px;margin:2px;">${escapeHtml(d.drawTitle)}: ${d.remainingDue.toLocaleString()}฿</span>`)
                  .join(' ');
            const remColor = c.remainingDueAll > 0.01 ? 'color:var(--danger);' : 'color:var(--success);';
            return `
              <tr>
                <td><strong>${escapeHtml(c.customerName)}</strong></td>
                <td class="num-col">${c.totalBetAll.toLocaleString()} ฿</td>
                <td class="num-col" style="color:var(--info);">${c.totalWinAll.toLocaleString()} ฿</td>
                <td class="num-col" style="color:var(--success);">${c.totalPaidAll.toLocaleString()} ฿</td>
                <td class="num-col" style="font-weight:700;${remColor}">${c.remainingDueAll.toLocaleString()} ฿</td>
                <td>${drawChips}</td>
              </tr>`;
          })
          .join('');
  }
}

function exportReportsSubmissionsExcel() {
  const data = reportsSummaryData;
  if (!data?.submissions) return showToast('⚠️ ยังไม่มีข้อมูลรายงาน');
  const custFilter = document.getElementById('repSubmissionCustomerFilter')?.value || '';
  const slips = custFilter ? data.submissions.slips.filter(s => s.customerName === custFilter) : data.submissions.slips;
  const byCustomer = custFilter ? data.submissions.byCustomer.filter(c => c.customerName === custFilter) : data.submissions.byCustomer;
  if (!slips.length) return showToast('⚠️ ไม่มีบิลสำหรับส่งออก');
  const label = custFilter ? `${data.selectedDrawTitle} (${custFilter})` : data.selectedDrawTitle;
  const html = buildSubmissionsExcelHtml({ title: `สรุปการส่งบิล — ${label}`, slips, byCustomer });
  const safeName = String(label || 'รายงาน').replace(/[^\u0E00-\u0E7Fa-zA-Z0-9_-]/g, '_').slice(0, 50);
  downloadHtmlExcelFile(html, `รายงานส่งบิล_${safeName}.xls`);
  showToast(`📥 ส่งออกรายงานการส่งบิล (${slips.length} บิล) เรียบร้อย!`);
}

function exportReportsPnlExcel() {
  const pnl = reportsSummaryData?.pnl;
  if (!pnl?.draws?.length) return showToast('⚠️ ไม่มีข้อมูลกำไร-ขาดทุนสำหรับส่งออก');
  const safeCell = v => escapeHtml(sanitizeSpreadsheetCell(v));
  const rowsHtml = pnl.draws
    .map(
      d => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(d.title)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.slipCount}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalSales}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalLayoffCost}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalCustomerPayout}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalDealerRecovery}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalSavedBy50Cutoff}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-weight:bold;">${d.netProfitOrLoss}</td>
      </tr>`
    )
    .join('');
  const t = pnl.totals || {};
  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;">
        <tr><td colspan="8" style="font-size:14pt;font-weight:bold;background:#1e293b;color:#fff;padding:10px;text-align:center;">รายงานสรุปกำไร-ขาดทุนรายงวด</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;">งวดหวย</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">จำนวนบิล</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดรับ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ส่งเจ้ามือ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">จ่ายถูก</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">เคลมคืน</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ประหยัดอั้น 50%</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">กำไร/ขาดทุนสุทธิ</td>
        </tr>
        ${rowsHtml}
        <tr style="background:#fef3c7;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:7px;">รวมสะสมทุกงวด</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.slipCount || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.totalSales || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.totalLayoffCost || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.totalCustomerPayout || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.totalDealerRecovery || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.totalSavedBy50Cutoff || 0}</td>
          <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${t.netProfitOrLoss || 0}</td>
        </tr>
      </table>
    </body></html>`;
  downloadHtmlExcelFile(html, 'รายงานกำไรขาดทุน_ทุกงวด.xls');
  showToast('📥 ส่งออกรายงานกำไร-ขาดทุนเรียบร้อย!');
}

function exportReportsDealerCategoryExcel() {
  const dc = reportsSummaryData?.dealerAndCategory;
  if (!dc) return showToast('⚠️ ยังไม่มีข้อมูลสำหรับส่งออก');
  const safeCell = v => escapeHtml(sanitizeSpreadsheetCell(v));
  const dRows = (dc.dealers || [])
    .map(
      d => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(d.dealerName)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.roundCount}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.itemCount}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalSent}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${d.totalClaimRecovery}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-weight:bold;">${d.netWithDealer}</td>
      </tr>`
    )
    .join('');
  const cRows = (dc.categories || [])
    .map(
      c => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(c.label)}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${c.amount}</td>
        <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${c.pct}%</td>
      </tr>`
    )
    .join('');
  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;margin-bottom:18px;">
        <tr><td colspan="6" style="font-size:14pt;font-weight:bold;background:#1e293b;color:#fff;padding:10px;text-align:center;">รายงานเจ้ามือใหญ่ — ${safeCell(reportsSummaryData?.selectedDrawTitle || '')}</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;">ชื่อเจ้ามือ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">จำนวนรอบ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">รายการ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดส่ง (บาท)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">เคลมคืน (บาท)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">สุทธิ (เคลม−ส่ง)</td>
        </tr>
        ${dRows}
      </table>
      <table style="border-collapse:collapse;width:100%;">
        <tr><td colspan="3" style="font-size:14pt;font-weight:bold;background:#0f172a;color:#fff;padding:10px;text-align:center;">สัดส่วนยอดรับตามประเภทเลข</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;">ประเภทเลข</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดรับ (บาท)</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">สัดส่วน</td>
        </tr>
        ${cRows}
      </table>
    </body></html>`;
  downloadHtmlExcelFile(html, 'รายงานเจ้ามือ_และประเภทเลข.xls');
  showToast('📥 ส่งออกรายงานเจ้ามือ & ประเภทเลขเรียบร้อย!');
}

function exportReportsAgingExcel() {
  const ag = reportsSummaryData?.aging;
  if (!ag?.customers?.length) return showToast('⚠️ ไม่มีข้อมูลค้างชำระสำหรับส่งออก');
  const safeCell = v => escapeHtml(sanitizeSpreadsheetCell(v));
  const rowsHtml = ag.customers
    .map(c => {
      const detailTxt = (c.drawDetails || [])
        .filter(d => d.remainingDue > 0.01)
        .map(d => `${d.drawTitle}: ${d.remainingDue}`)
        .join(', ');
      return `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;font-weight:bold;">${safeCell(c.customerName)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${c.totalBetAll}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${c.totalWinAll}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">${c.totalPaidAll}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;font-weight:bold;">${c.remainingDueAll}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${safeCell(detailTxt || 'เคลียร์ครบแล้ว')}</td>
        </tr>`;
    })
    .join('');
  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head><meta charset="UTF-8"></head>
    <body style="font-family:'Tahoma',sans-serif;">
      <table style="border-collapse:collapse;width:100%;">
        <tr><td colspan="6" style="font-size:14pt;font-weight:bold;background:#1e293b;color:#fff;padding:10px;text-align:center;">รายงานยอดค้างชำระรวมทุกงวด</td></tr>
        <tr style="background:#334155;color:#fff;font-weight:bold;">
          <td style="border:1px solid #cbd5e1;padding:6px;">ชื่อคนส่ง</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดซื้อรวม</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">ยอดถูกรวม</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">โอนยืนยันแล้ว</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:right;">คงค้างสุทธิ</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">งวดที่ยังค้าง</td>
        </tr>
        ${rowsHtml}
      </table>
    </body></html>`;
  downloadHtmlExcelFile(html, 'รายงานค้างชำระ_รวมทุกงวด.xls');
  showToast('📥 ส่งออกรายงานค้างชำระเรียบร้อย!');
}

// ============================================================================
// DeepSeek Credit Battery & AI Usage Widget (Admin-only)
// ============================================================================
let aiUsageStatsCache = null;
let aiUsageLastFetchAt = 0;

async function fetchAiUsageStats(forceRefresh = false) {
  if (!currentUser || currentUser.role !== 'admin') {
    document.getElementById('dsQuotaGaugeWrap')?.classList.add('hidden');
    document.getElementById('gmQuotaGaugeWrap')?.classList.add('hidden');
    document.getElementById('aiQueueDsUsageCard')?.classList.add('hidden');
    document.getElementById('settingsDsUsageCard')?.classList.add('hidden');
    return;
  }
  const now = Date.now();
  if (!forceRefresh && aiUsageStatsCache && now - aiUsageLastFetchAt < 60000) {
    renderAiUsageWidgets();
    return;
  }
  aiUsageLastFetchAt = now;
  try {
    const qs = new URLSearchParams();
    if (appState?.currentDrawId) qs.set('drawId', appState.currentDrawId);
    if (forceRefresh) qs.set('refresh', '1');
    const res = await fetch(`/api/ai/usage?${qs.toString()}`);
    if (!res.ok) return;
    const data = await res.json();
    if (!data?.ok) return;
    aiUsageStatsCache = data;
    renderAiUsageWidgets();
  } catch {}
}

function buildSingleRingHtml(label, gaugeObj) {
  const isEmpty = gaugeObj.level === 'empty' || !gaugeObj.isAvailable || Number(gaugeObj.pct) <= 0;
  const pct = isEmpty ? 0 : Math.max(1, Math.min(100, Number(gaugeObj.pct) || 0));
  const level = isEmpty ? 'empty' : (gaugeObj.level || 'high');
  const radius = 26;
  const circ = +(2 * Math.PI * radius).toFixed(2);
  const dashOffset = +(circ * (1 - pct / 100)).toFixed(2);
  return `
    <div style="display:flex;flex-direction:column;align-items:center;gap:2px;">
      <div class="ds-ring-wrap" title="${escapeHtml(label)} คงเหลือ ${isEmpty ? 'หมด (0%)' : `${pct}%`}">
        <svg class="ds-ring-svg" viewBox="0 0 64 64" aria-hidden="true">
          <circle class="ds-ring-bg" cx="32" cy="32" r="${radius}"></circle>
          <circle class="ds-ring-fg level-${level}" cx="32" cy="32" r="${radius}" stroke-dasharray="${circ}" stroke-dashoffset="${dashOffset}"></circle>
        </svg>
        <div class="ds-ring-text ${isEmpty ? 'is-empty' : ''}">
          <span>${isEmpty ? 'หมด' : `${pct}%`}</span>
        </div>
      </div>
      <span style="font-size:10.5px;font-weight:700;color:var(--text-muted);">${escapeHtml(label)}</span>
    </div>`;
}

function buildDeepSeekUsageCardHtml(data, compact = false) {
  const ds = data?.deepseek || {};
  const gm = data?.gemini || {};
  const drawU = data?.currentDrawUsage || {};
  const allU = data?.allTimeUsage || {};
  if (!ds.configured && !gm.configured) return '';

  const ringsHtml = [
    ds.configured ? buildSingleRingHtml('DeepSeek', ds) : '',
    gm.configured ? buildSingleRingHtml('Gemini', gm) : ''
  ].filter(Boolean).join('');

  const statusParts = [];
  if (ds.configured) {
    const dsEmpty = ds.level === 'empty' || !ds.isAvailable || ds.totalUsd <= 0;
    statusParts.push(`🐋 DeepSeek: <strong style="font-family:var(--font-mono);color:${dsEmpty ? 'var(--danger)' : 'var(--gold)'};">${dsEmpty ? 'หมด' : `${ds.pct}%`}</strong>`);
  }
  if (gm.configured) {
    const gmEmpty = gm.level === 'empty' || !gm.isAvailable || gm.pct <= 0;
    statusParts.push(`✨ Gemini: <strong style="font-family:var(--font-mono);color:${gmEmpty ? 'var(--danger)' : 'var(--info)'};">${gmEmpty ? 'หมด' : `${gm.pct}%`}</strong>`);
  }

  return `
    <div style="display:flex;align-items:center;gap:12px;flex-shrink:0;">
      ${ringsHtml}
    </div>
    <div class="ds-usage-info">
      <div class="ds-usage-title">
        <span>🔋 เครดิต AI คงเหลือ — ${statusParts.join(' • ')}</span>
      </div>
      <div class="ds-usage-stats">
        <span>งวดนี้: DeepSeek <strong>${drawU.deepseek?.slips || 0}</strong> ใบ • Gemini <strong>${drawU.gemini?.slips || 0}</strong> ใบ</span>
        ${!compact ? `<span>• สะสมทั้งหมด: DeepSeek <strong>${allU.deepseek?.slips || 0}</strong> ใบ • Gemini <strong>${allU.gemini?.slips || 0}</strong> ใบ</span>` : ''}
      </div>
    </div>
    <div class="ds-usage-actions">
      <button type="button" class="btn btn-outline btn-sm" onclick="event.stopPropagation(); fetchAiUsageStats(true)" title="รีเฟรชสถานะเครดิตล่าสุด">🔄 รีเฟรช</button>
    </div>
  `;
}

function renderMiniBatteryBar(wrapId, fillId, pctId, labelName, gaugeObj) {
  const wrap = document.getElementById(wrapId);
  if (!wrap) return;
  if (!gaugeObj?.configured) {
    wrap.classList.add('hidden');
    return;
  }
  const isEmpty = gaugeObj.level === 'empty' || !gaugeObj.isAvailable || Number(gaugeObj.pct) <= 0;
  const pct = isEmpty ? 0 : Math.max(1, Math.min(100, Number(gaugeObj.pct) || 0));
  const level = isEmpty ? 'empty' : (gaugeObj.level || 'high');
  wrap.classList.remove('hidden');
  wrap.classList.toggle('is-empty', isEmpty);
  wrap.title = isEmpty ? `${labelName} เครดิตหมดแล้ว (0%)` : `${labelName} เครดิตคงเหลือ ${pct}%`;
  const fillEl = document.getElementById(fillId);
  const pctEl = document.getElementById(pctId);
  if (fillEl) {
    fillEl.className = `ds-battery-fill level-${level}`;
    fillEl.style.width = `${pct}%`;
  }
  if (pctEl) {
    pctEl.textContent = isEmpty ? 'หมด' : `${pct}%`;
  }
}

function renderAiUsageWidgets() {
  const data = aiUsageStatsCache;
  const ds = data?.deepseek;
  const gm = data?.gemini;
  const queueCard = document.getElementById('aiQueueDsUsageCard');
  const settingsCard = document.getElementById('settingsDsUsageCard');

  if (!data || (!ds?.configured && !gm?.configured) || currentUser?.role !== 'admin') {
    document.getElementById('dsQuotaGaugeWrap')?.classList.add('hidden');
    document.getElementById('gmQuotaGaugeWrap')?.classList.add('hidden');
    queueCard?.classList.add('hidden');
    settingsCard?.classList.add('hidden');
    return;
  }

  renderMiniBatteryBar('dsQuotaGaugeWrap', 'dsMiniBatteryFill', 'dsMiniBatteryPct', 'DeepSeek', ds);
  renderMiniBatteryBar('gmQuotaGaugeWrap', 'gmMiniBatteryFill', 'gmMiniBatteryPct', 'Gemini', gm);

  if (queueCard) {
    queueCard.classList.remove('hidden');
    queueCard.innerHTML = buildDeepSeekUsageCardHtml(data, true);
  }
  if (settingsCard) {
    settingsCard.classList.remove('hidden');
    settingsCard.innerHTML = buildDeepSeekUsageCardHtml(data, false);
  }
}
