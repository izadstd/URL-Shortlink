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

const healthBadge = document.getElementById('health-badge');
const linksList = document.getElementById('links-list');
const refreshLinksBtn = document.getElementById('refresh-links-btn');

const analyticsEmpty = document.getElementById('analytics-empty');
const analyticsContent = document.getElementById('analytics-content');
const statsCode = document.getElementById('stats-code');
const statsOriginal = document.getElementById('stats-original');
const statsTotal = document.getElementById('stats-total');
const dailyBars = document.getElementById('daily-bars');
const deviceList = document.getElementById('device-list');
const tabButtons = document.querySelectorAll('.tab-btn');

const toast = document.getElementById('toast');
const toastTitle = document.getElementById('toast-title');
const toastMessage = document.getElementById('toast-message');
const toastClose = document.getElementById('toast-close');

let activeShortCode = null;
let activePeriod = 'today';
let toastTimer = null;

function showToast(title, message, isError = false) {
  toastTitle.textContent = title;
  toastMessage.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 4000);
}

toastClose.addEventListener('click', () => {
  toast.classList.add('hidden');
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

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const original_url = originalUrlInput.value.trim();
  const custom_alias = customAliasInput.value.trim();

  if (!original_url) {
    showToast('Missing URL', 'Please enter a valid URL.', true);
    return;
  }

  shortenBtn.disabled = true;
  try {
    const res = await fetch('/api/shorten', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        original_url,
        ...(custom_alias ? { custom_alias } : {}),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      showToast('Could not shorten', data.message || 'Validation error.', true);
      return;
    }

    resultShortUrl.href = data.short_url;
    resultShortUrl.textContent = data.short_url;
    resultBox.classList.remove('hidden');

    copyResultBtn.onclick = () => copyToClipboard(data.short_url);
    inspectResultBtn.onclick = () => loadStats(data.short_code, activePeriod);

    originalUrlInput.value = '';
    customAliasInput.value = '';

    showToast('All set.', 'Short link created.');
    await Promise.all([loadLinks(), loadStats(data.short_code, activePeriod)]);
  } catch {
    showToast('Network error', 'Failed to reach server.', true);
  } finally {
    shortenBtn.disabled = false;
  }
});

async function loadLinks() {
  try {
    const res = await fetch('/api/links');
    if (!res.ok) throw new Error('Failed');
    const data = await res.json();

    if (!data.links || data.links.length === 0) {
      linksList.innerHTML = '<p class="empty-sub">No links yet. Create your first short link above.</p>';
      return;
    }

    linksList.innerHTML = '';
    for (const link of data.links) {
      const item = document.createElement('div');
      item.className = 'link-item';

      const main = document.createElement('div');
      main.className = 'link-item-main';

      const anchor = document.createElement('a');
      anchor.className = 'link-item-short';
      anchor.href = link.short_url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = `/${link.short_code}`;

      const orig = document.createElement('div');
      orig.className = 'link-item-orig';
      orig.textContent = link.original_url;
      orig.title = link.original_url;

      main.append(anchor, orig);

      const actions = document.createElement('div');
      actions.className = 'link-item-actions';

      const badge = document.createElement('span');
      badge.className = 'click-badge';
      badge.textContent = `${link.total_clicks} clicks`;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-secondary';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => copyToClipboard(link.short_url));

      const statsBtn = document.createElement('button');
      statsBtn.type = 'button';
      statsBtn.className = 'btn-secondary';
      statsBtn.textContent = 'Stats';
      statsBtn.addEventListener('click', () => loadStats(link.short_code, activePeriod));

      actions.append(badge, copyBtn, statsBtn);
      item.append(main, actions);
      linksList.appendChild(item);
    }
  } catch {
    linksList.innerHTML = '<p class="empty-sub">Connect Supabase database to view recent links.</p>';
  }
}

async function loadStats(shortCode, period = 'today') {
  activeShortCode = shortCode;
  activePeriod = period;

  try {
    const res = await fetch(`/api/stats/${encodeURIComponent(shortCode)}?period=${period}`);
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

    // Daily bars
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

    // Device breakdown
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

tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    tabButtons.forEach((b) => {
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

checkHealth();
loadLinks();
