// DOM Elements — Top Bar & Auth
const healthBadge = document.getElementById('health-badge');
const userBar = document.getElementById('user-bar');
const userIdentity = document.getElementById('user-identity');
const userPlanBadge = document.getElementById('user-plan-badge');
const logoutBtn = document.getElementById('logout-btn');

const authSection = document.getElementById('auth-section');
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const loginIdentifier = document.getElementById('login-identifier');
const loginPassword = document.getElementById('login-password');
const loginSubmitBtn = document.getElementById('login-submit-btn');
const regUsername = document.getElementById('reg-username');
const regEmail = document.getElementById('reg-email');
const regPassword = document.getElementById('reg-password');
const regSubmitBtn = document.getElementById('reg-submit-btn');

// DOM Elements — Shortener & Quota
const shortenerSection = document.getElementById('shortener-section');
const proActivePill = document.getElementById('pro-active-pill');
const quotaPanel = document.getElementById('quota-panel');
const quotaPercent = document.getElementById('quota-percent');
const quotaBarFill = document.getElementById('quota-bar-fill');
const upgradeBtn = document.getElementById('upgrade-btn');
const upgradeBtnLabel = document.getElementById('upgrade-btn-label');

const form = document.getElementById('shorten-form');
const originalUrlInput = document.getElementById('original-url');
const customAliasInput = document.getElementById('custom-alias');
const toggleAliasBtn = document.getElementById('toggle-alias-btn');
const aliasDrawer = document.getElementById('alias-drawer');
const shortenBtn = document.getElementById('shorten-btn');

const resultBox = document.getElementById('result-box');
const resultShortUrl = document.getElementById('result-short-url');
const copyResultBtn = document.getElementById('copy-result-btn');
const inspectResultBtn = document.getElementById('inspect-result-btn');

// DOM Elements — Admin Dashboard
const adminDashboard = document.getElementById('admin-dashboard');
const linksList = document.getElementById('links-list');
const refreshLinksBtn = document.getElementById('refresh-links-btn');

const analyticsEmpty = document.getElementById('analytics-empty');
const analyticsContent = document.getElementById('analytics-content');
const statsCode = document.getElementById('stats-code');
const statsOriginal = document.getElementById('stats-original');
const statsTotal = document.getElementById('stats-total');
const dailyBars = document.getElementById('daily-bars');
const deviceList = document.getElementById('device-list');
const periodTabButtons = document.querySelectorAll('.period-tab');

// DOM Elements — Toast
const toast = document.getElementById('toast');
const toastTitle = document.getElementById('toast-title');
const toastMessage = document.getElementById('toast-message');
const toastClose = document.getElementById('toast-close');

const DEVICE_STORAGE_KEY = 'sl_device_id';
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

let currentUser = null;
let currentQuota = null;
let paymentConfig = null;
let activeShortCode = null;
let activePeriod = 'today';
let toastTimer = null;
let weeklyRefreshTimer = null;

function getStoredDeviceId() {
  try {
    return localStorage.getItem(DEVICE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function storeDeviceId(id) {
  if (!id) return;
  try {
    localStorage.setItem(DEVICE_STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
}

async function apiFetch(url, options = {}) {
  const headers = {
    ...(options.headers || {}),
  };
  const devId = getStoredDeviceId();
  if (devId) {
    headers['X-Device-Id'] = devId;
  }
  return fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });
}

function showToast(title, message, isError = false) {
  toastTitle.textContent = title;
  toastMessage.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 4500);
}

toastClose.addEventListener('click', () => {
  toast.classList.add('hidden');
});

// Auth Tabs Switching
tabLogin.addEventListener('click', () => {
  tabLogin.classList.add('active');
  tabLogin.setAttribute('aria-selected', 'true');
  tabRegister.classList.remove('active');
  tabRegister.setAttribute('aria-selected', 'false');
  loginForm.classList.remove('hidden');
  registerForm.classList.add('hidden');
});

tabRegister.addEventListener('click', () => {
  tabRegister.classList.add('active');
  tabRegister.setAttribute('aria-selected', 'true');
  tabLogin.classList.remove('active');
  tabLogin.setAttribute('aria-selected', 'false');
  registerForm.classList.remove('hidden');
  loginForm.classList.add('hidden');
});

toggleAliasBtn.addEventListener('click', () => {
  const isHidden = aliasDrawer.classList.toggle('hidden');
  toggleAliasBtn.setAttribute('aria-expanded', String(!isHidden));
  if (!isHidden) {
    customAliasInput.focus();
  }
});

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('All set.', 'Link copied.');
  } catch {
    showToast('Copy failed', 'Please copy the link manually.', true);
  }
}

async function checkHealth() {
  try {
    const res = await fetch('/health');
    const data = await res.json();
    if (res.ok && data.database === 'connected') {
      healthBadge.className = 'health-pill connected';
      healthBadge.querySelector('.health-text').textContent = 'Supabase Connected';
    } else {
      healthBadge.className = 'health-pill disconnected';
      healthBadge.querySelector('.health-text').textContent = 'DB Disconnected';
    }
  } catch {
    healthBadge.className = 'health-pill disconnected';
    healthBadge.querySelector('.health-text').textContent = 'Offline';
  }
}

function formatRupiah(amount) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

async function loadPaymentConfig() {
  try {
    const res = await apiFetch('/api/payments/config');
    if (!res.ok) return;
    paymentConfig = await res.json();

    if (paymentConfig.price) {
      upgradeBtnLabel.textContent = `Langganan Lifetime (${formatRupiah(paymentConfig.price)})`;
    }

    if (paymentConfig.configured && paymentConfig.client_key && !document.getElementById('midtrans-snap-js')) {
      const script = document.createElement('script');
      script.id = 'midtrans-snap-js';
      script.src = paymentConfig.snap_js_url;
      script.setAttribute('data-client-key', paymentConfig.client_key);
      document.head.appendChild(script);
    }
  } catch {
    // non-fatal
  }
}

function renderSessionState() {
  if (!currentUser) {
    userBar.classList.add('hidden');
    authSection.classList.remove('hidden');
    shortenerSection.classList.add('hidden');
    adminDashboard.classList.add('hidden');
    resultBox.classList.add('hidden');
    if (weeklyRefreshTimer) {
      clearInterval(weeklyRefreshTimer);
      weeklyRefreshTimer = null;
    }
    return;
  }

  authSection.classList.add('hidden');
  shortenerSection.classList.remove('hidden');
  userBar.classList.remove('hidden');
  userIdentity.textContent = `@${currentUser.username}`;

  const isAdmin = currentUser.role === 'admin';
  const isPro = Boolean(currentUser.is_subscribed);

  if (isAdmin) {
    userPlanBadge.className = 'plan-pill admin';
    userPlanBadge.textContent = 'ADMIN';
    proActivePill.classList.add('hidden');
    quotaPanel.classList.add('hidden');
    inspectResultBtn.classList.remove('hidden');
    adminDashboard.classList.remove('hidden');
    shortenBtn.disabled = false;

    loadLinks();
    if (!weeklyRefreshTimer) {
      weeklyRefreshTimer = setInterval(loadLinks, ONE_WEEK_MS);
    }
  } else {
    adminDashboard.classList.add('hidden');
    inspectResultBtn.classList.add('hidden');
    if (weeklyRefreshTimer) {
      clearInterval(weeklyRefreshTimer);
      weeklyRefreshTimer = null;
    }

    if (isPro) {
      userPlanBadge.className = 'plan-pill pro';
      userPlanBadge.textContent = 'LIFETIME PRO';
      proActivePill.classList.remove('hidden');
      quotaPanel.classList.add('hidden');
      shortenBtn.disabled = false;
    } else {
      const used = currentQuota ? currentQuota.used : 0;
      const limit = currentQuota ? currentQuota.limit : 2;
      const pct = Math.min(100, Math.round((used / limit) * 100));

      userPlanBadge.className = 'plan-pill';
      userPlanBadge.textContent = `FREE · ${used}/${limit}`;
      proActivePill.classList.add('hidden');
      quotaPanel.classList.remove('hidden');
      quotaPercent.textContent = `${used} OF ${limit} USED`;
      quotaBarFill.style.width = `${pct}%`;

      shortenBtn.disabled = used >= limit;
    }
  }
}

async function fetchSession() {
  try {
    const res = await apiFetch('/api/auth/me');
    if (!res.ok) return;
    const data = await res.json();
    if (data.device_id) storeDeviceId(data.device_id);
    currentUser = data.authenticated ? data.user : null;
    currentQuota = data.quota || null;
    renderSessionState();
  } catch {
    // offline or DB disconnected
  }
}

// Login Handler
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const identifier = loginIdentifier.value.trim();
  const password = loginPassword.value;

  if (!identifier || !password) {
    showToast('Data belum lengkap', 'Masukkan username/email dan password.', true);
    return;
  }

  loginSubmitBtn.disabled = true;
  try {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast('Gagal login', data.message || 'Periksa kembali akun kamu.', true);
      return;
    }

    if (data.device_id) storeDeviceId(data.device_id);
    currentUser = data.user;
    currentQuota = data.quota;
    loginPassword.value = '';
    renderSessionState();
    showToast('Selamat datang!', `Login sebagai @${data.user.username}.`);
  } catch {
    showToast('Network error', 'Gagal menghubungi server.', true);
  } finally {
    loginSubmitBtn.disabled = false;
  }
});

// Register Handler
registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = regUsername.value.trim();
  const email = regEmail.value.trim();
  const password = regPassword.value;

  if (!username || !email || !password) {
    showToast('Data belum lengkap', 'Isi username, email, dan password.', true);
    return;
  }

  regSubmitBtn.disabled = true;
  try {
    const res = await apiFetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast('Gagal mendaftar', data.message || 'Periksa kembali data kamu.', true);
      return;
    }

    if (data.device_id) storeDeviceId(data.device_id);
    currentUser = data.user;
    currentQuota = data.quota;
    regPassword.value = '';
    renderSessionState();
    showToast('Akun dibuat!', `Selamat datang, @${data.user.username}.`);
  } catch {
    showToast('Network error', 'Gagal menghubungi server.', true);
  } finally {
    regSubmitBtn.disabled = false;
  }
});

// Logout Handler
logoutBtn.addEventListener('click', async () => {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
  currentUser = null;
  renderSessionState();
  showToast('Logged out.', 'Sampai jumpa kembali.');
});

// Shorten Handler
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const original_url = originalUrlInput.value.trim();
  const custom_alias = customAliasInput.value.trim();

  if (!original_url) {
    showToast('Missing URL', 'Masukkan URL tujuan yang valid.', true);
    return;
  }

  shortenBtn.disabled = true;
  try {
    const res = await apiFetch('/api/shorten', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_url,
        ...(custom_alias ? { custom_alias } : {}),
      }),
    });

    const data = await res.json();
    if (data.quota) {
      currentQuota = data.quota;
      renderSessionState();
    }

    if (!res.ok) {
      showToast('Tidak dapat memendekkan', data.message || 'Terjadi kesalahan.', true);
      return;
    }

    resultShortUrl.href = data.short_url;
    resultShortUrl.textContent = data.short_url;
    resultBox.classList.remove('hidden');

    copyResultBtn.onclick = () => copyToClipboard(data.short_url);
    inspectResultBtn.onclick = () => loadStats(data.short_code, activePeriod);

    originalUrlInput.value = '';
    customAliasInput.value = '';

    showToast('All set.', 'Short link berhasil dibuat.');
    if (currentUser && currentUser.role === 'admin') {
      await Promise.all([loadLinks(), loadStats(data.short_code, activePeriod)]);
    }
  } catch {
    showToast('Network error', 'Gagal menghubungi server.', true);
  } finally {
    if (currentUser && (currentUser.role === 'admin' || currentUser.is_subscribed)) {
      shortenBtn.disabled = false;
    } else if (currentQuota) {
      shortenBtn.disabled = currentQuota.used >= currentQuota.limit;
    }
  }
});

// Midtrans Upgrade Handler
async function verifyOrderPayment(orderId) {
  try {
    const res = await apiFetch(`/api/payments/verify/${encodeURIComponent(orderId)}`, {
      method: 'POST',
    });
    const data = await res.json();
    if (res.ok && data.is_subscribed) {
      await fetchSession();
      showToast('Pembayaran Berhasil!', 'Akun kamu sekarang Lifetime Unlimited.');
    } else {
      showToast('Menunggu Konfirmasi', `Status pembayaran: ${data.transaction_status || 'pending'}.`);
    }
  } catch {
    showToast('Verifikasi tertunda', 'Silakan refresh halaman setelah pembayaran selesai.');
  }
}

upgradeBtn.addEventListener('click', async () => {
  upgradeBtn.disabled = true;
  try {
    const res = await apiFetch('/api/payments/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = await res.json();

    if (!res.ok) {
      showToast('Midtrans Info', data.message || 'Gagal memulai pembayaran.', true);
      return;
    }

    if (window.snap && data.snap_token) {
      window.snap.pay(data.snap_token, {
        onSuccess: () => verifyOrderPayment(data.order_id),
        onPending: () => verifyOrderPayment(data.order_id),
        onError: () => showToast('Pembayaran gagal', 'Silakan coba kembali.', true),
        onClose: () => showToast('Popup ditutup', 'Pembayaran belum diselesaikan.'),
      });
    } else if (data.redirect_url) {
      window.open(data.redirect_url, '_blank', 'noopener');
      showToast('Halaman Midtrans dibuka', 'Selesaikan pembayaran di tab baru.');
    }
  } catch {
    showToast('Network error', 'Gagal memulai checkout Midtrans.', true);
  } finally {
    upgradeBtn.disabled = false;
  }
});

// Admin: Load Recent Links (Last 7 Days)
async function loadLinks() {
  if (!currentUser || currentUser.role !== 'admin') return;

  try {
    const res = await apiFetch('/api/links');
    if (!res.ok) throw new Error('Failed');
    const data = await res.json();

    if (!data.links || data.links.length === 0) {
      linksList.innerHTML = '<p class="empty-sub">Belum ada short link dalam 7 hari terakhir.</p>';
      return;
    }

    linksList.innerHTML = '';
    for (const link of data.links) {
      const item = document.createElement('div');
      item.className = 'link-item';

      const main = document.createElement('div');
      main.className = 'link-item-main';

      const topRow = document.createElement('div');
      topRow.className = 'link-item-top';

      const anchor = document.createElement('a');
      anchor.className = 'link-item-short';
      anchor.href = link.short_url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = `/${link.short_code}`;

      topRow.appendChild(anchor);
      if (link.created_by) {
        const ownerTag = document.createElement('span');
        ownerTag.className = 'link-owner-tag';
        ownerTag.textContent = `· by @${link.created_by}`;
        topRow.appendChild(ownerTag);
      }

      const orig = document.createElement('div');
      orig.className = 'link-item-orig';
      orig.textContent = link.original_url;
      orig.title = link.original_url;

      main.append(topRow, orig);

      const actions = document.createElement('div');
      actions.className = 'link-item-actions';

      const badge = document.createElement('span');
      badge.className = 'click-badge';
      badge.textContent = `${link.total_clicks} clicks`;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-secondary btn-compact';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => copyToClipboard(link.short_url));

      const statsBtn = document.createElement('button');
      statsBtn.type = 'button';
      statsBtn.className = 'btn-secondary btn-compact';
      statsBtn.textContent = 'Stats';
      statsBtn.addEventListener('click', () => loadStats(link.short_code, activePeriod));

      actions.append(badge, copyBtn, statsBtn);
      item.append(main, actions);
      linksList.appendChild(item);
    }
  } catch {
    linksList.innerHTML = '<p class="empty-sub">Gagal memuat daftar link mingguan.</p>';
  }
}

// Admin: Load Click Analytics
async function loadStats(shortCode, period = 'today') {
  if (!currentUser || currentUser.role !== 'admin') return;

  activeShortCode = shortCode;
  activePeriod = period;

  try {
    const res = await apiFetch(`/api/stats/${encodeURIComponent(shortCode)}?period=${period}`);
    if (!res.ok) {
      const err = await res.json();
      showToast('Stats unavailable', err.message || 'Could not load stats.', true);
      return;
    }

    const data = await res.json();
    analyticsEmpty.classList.add('hidden');
    analyticsContent.classList.remove('hidden');

    statsCode.textContent = `/${data.short_code}`;
    statsOriginal.textContent = data.original_url;
    statsTotal.textContent = String(data.total_clicks);

    dailyBars.innerHTML = '';
    if (!data.daily_clicks || data.daily_clicks.length === 0) {
      dailyBars.innerHTML = '<p class="empty-sub">No clicks recorded in this period.</p>';
    } else {
      const maxClicks = Math.max(...data.daily_clicks.map((d) => d.clicks), 1);
      for (const day of data.daily_clicks) {
        const row = document.createElement('div');
        row.className = 'bar-row';

        const dateEl = document.createElement('span');
        dateEl.className = 'bar-date';
        dateEl.textContent = day.date;

        const track = document.createElement('div');
        track.className = 'bar-track';

        const fill = document.createElement('div');
        fill.className = 'bar-fill';
        fill.style.width = `${Math.round((day.clicks / maxClicks) * 100)}%`;
        track.appendChild(fill);

        const countEl = document.createElement('span');
        countEl.className = 'bar-count';
        countEl.textContent = String(day.clicks);

        row.append(dateEl, track, countEl);
        dailyBars.appendChild(row);
      }
    }

    deviceList.innerHTML = '';
    if (!data.devices || data.devices.length === 0) {
      deviceList.innerHTML = '<p class="empty-sub">No device data yet.</p>';
    } else {
      for (const dev of data.devices) {
        const pill = document.createElement('span');
        pill.className = 'device-pill';
        pill.innerHTML = `${dev.device} <strong>${dev.clicks}</strong>`;
        deviceList.appendChild(pill);
      }
    }
  } catch {
    showToast('Error', 'Failed to load analytics.', true);
  }
}

periodTabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    periodTabButtons.forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');

    activePeriod = btn.dataset.period;
    if (activeShortCode) {
      loadStats(activeShortCode, activePeriod);
    }
  });
});

refreshLinksBtn.addEventListener('click', loadLinks);

// Initialize
checkHealth();
loadPaymentConfig();
fetchSession();
