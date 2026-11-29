'use strict';

const PANEL_HOST = 'my.cloud.ir';
const PAYG_PRICE = 1250;          // toman per GB on pay-as-you-go servers
const WALLET_CRIT = 3_000_000;    // toman
const WALLET_WARN = 6_000_000;
const HISTORY_DAYS = 7;

// Traffic packages sold by Asiatech (GB, toman).
const PACKS = [
  { gb: 100, label: '۱۰۰ گیگ' },
  { gb: 200, label: '۲۰۰ گیگ' },
  { gb: 1000, label: '۱ ترا' },
  { gb: 3000, label: '۳ ترا' },
  { gb: 5000, label: '۵ ترا' },
];

const $ = (id) => document.getElementById(id);
const fa = (n, d = 0) => Number(n).toLocaleString('fa-IR', { maximumFractionDigits: d, minimumFractionDigits: 0 });

const ICON = {
  server: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  zap: '<svg viewBox="0 0 24 24"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="m10.3 3.9-8.4 14.5A2 2 0 0 0 3.6 21h16.8a2 2 0 0 0 1.7-2.6L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};

/* ------------------------------------------------------------------ */
/* Runs inside the my.cloud.ir tab (page world): token + API calls.   */
/* Must be self-contained — it is serialized by chrome.scripting.     */
/* ------------------------------------------------------------------ */
async function collectFromPanel() {
  const token = localStorage.getItem('token');
  if (!token) return { error: 'NO_TOKEN' };
  const B = 'https://bss.asiatech.cloud/api';
  const H = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  const get = async (p) => {
    const r = await fetch(B + p, { headers: H });
    if (r.status === 401) throw new Error('AUTH');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  };
  let tokenExp = null;
  try { tokenExp = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch (_) {}

  try {
    const [me, list] = await Promise.all([get('/users/auth/me'), get('/v3/infrastructure/vcenter/vm?projects=')]);
    const user = (me && me.data && me.data.data && me.data.data[0]) || {};
    const vms = (list && list.response) || [];
    const out = new Array(vms.length);
    let next = 0;
    const worker = async () => {
      while (next < vms.length) {
        const idx = next++;
        const v = vms[idx];
        let pkg = v.package || {};
        if (!('expire_time' in pkg)) {
          try {
            const d = await get('/v3/infrastructure/vcenter/vm/' + v.id);
            pkg = (d && d.data && d.data.data && d.data.data[0] && d.data.data[0].package) || pkg;
          } catch (_) {}
        }
        let rec = null;
        try {
          const t = await get('/v3/infrastructure/vcenter/vm/resources/traffic/' + v.id);
          rec = t && t.response && t.response[0] && t.response[0].received;
        } catch (_) {}
        out[idx] = {
          id: v.id,
          title: v.vmtitle || v.name,
          ip: Array.isArray(v.ip) ? v.ip.find((x) => x.includes('.')) || v.ip[0] : v.ip,
          power: v.power_state,
          plan: pkg.title || v.package_instance_name || '',
          expire: pkg.expire_time || null,
          used: rec ? Number(rec.used) : null,
          total: rec ? Number(rec.total) : null,
          remain: rec ? Number(rec.remain) : null,
        };
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return {
      at: Date.now(),
      tokenExp,
      wallet: Math.round(Number(user.wallet_balance || user['wallet-balance'] || 0) / 10),
      vms: out.filter(Boolean),
    };
  } catch (e) {
    return { error: e.message === 'AUTH' ? 'AUTH' : 'NET', detail: String(e.message || e) };
  }
}

/* ------------------------------------------------------------------ */
/* Storage: last snapshot + short history to estimate GB/day.         */
/* ------------------------------------------------------------------ */
const store = {
  get: (k) => new Promise((r) => chrome.storage.local.get(k, (o) => r(o[k]))),
  set: (k, v) => new Promise((r) => chrome.storage.local.set({ [k]: v }, r)),
};

async function saveSnapshot(data) {
  const hist = (await store.get('history')) || {};
  const cutoff = Date.now() - HISTORY_DAYS * 864e5;
  for (const v of data.vms) {
    if (v.used == null) continue;
    const arr = (hist[v.id] || []).filter((p) => p.t >= cutoff);
    const last = arr[arr.length - 1];
    // Keep at most one point per 30 min so frequent opens don't flood storage.
    if (!last || data.at - last.t > 30 * 60e3) arr.push({ t: data.at, used: v.used });
    else arr[arr.length - 1] = { t: data.at, used: v.used };
    hist[v.id] = arr.slice(-60);
  }
  await store.set('history', hist);
  await store.set('last', data);
  return hist;
}

// GB per day from the history, ignoring counter resets (renewals).
function rateFor(points) {
  if (!points || points.length < 2) return null;
  let gb = 0, ms = 0;
  for (let i = 1; i < points.length; i++) {
    const d = points[i].used - points[i - 1].used;
    const dt = points[i].t - points[i - 1].t;
    if (d < 0 || dt <= 0) continue;     // reset after renewal
    gb += d; ms += dt;
  }
  if (ms < 2 * 3600e3) return null;     // need at least 2 h of data
  return gb / (ms / 864e5);
}

/* ------------------------------------------------------------------ */
/* Classification                                                     */
/* ------------------------------------------------------------------ */
function parseLocal(s) {
  if (!s) return null;
  const d = new Date(s.replace(' ', 'T'));
  return isNaN(d) ? null : d;
}

function pickPack(needGb) {
  for (const p of PACKS) if (needGb <= p.gb) return p;
  return PACKS[PACKS.length - 1];
}

function analyse(v, hist) {
  const now = Date.now();
  const exp = parseLocal(v.expire);
  const days = exp ? (exp - now) / 864e5 : null;
  const payg = !v.total;
  let rate = rateFor(hist[v.id]);
  // No history yet: monthly servers reset their counter at each 30-day renewal,
  // so used ÷ days since renewal is a fair average for the current cycle.
  if (rate == null && !payg && days != null) {
    const elapsed = 30 - days;
    if (elapsed >= 0.5 && v.used > 0) rate = v.used / elapsed;
  }
  const off = v.power && v.power !== 'POWERED_ON';
  const pct = payg ? null : Math.max(0, Math.min(1, v.remain / v.total));
  const hoursLeft = !payg && rate ? (v.remain / rate) * 24 : null;

  let level = 'ok';
  const reasons = [];
  let action = { level: 'ok', icon: 'check', text: 'نیازی نیست' };

  if (off) { level = 'crit'; reasons.push('خاموش'); }

  if (!payg) {
    const lowAbs = rate ? v.remain < rate * 1 : v.remain < 150;
    if (lowAbs || pct < 0.05) level = 'crit';
    else if ((hoursLeft != null && hoursLeft < 72) || pct < 0.15) level = level === 'crit' ? 'crit' : 'warn';
  }
  if (days != null) {
    if (days <= 2) level = 'crit';
    else if (days <= 5 && level !== 'crit') level = 'warn';
  }

  // Suggested action.
  const renewSoon = days != null && days <= 5;
  if (!payg && level !== 'ok') {
    let needGb;
    // Cover up to a week (or until renewal, which resets the counter and loses leftovers).
    if (rate && days != null) needGb = Math.max(0, rate * Math.min(days, 7) - v.remain);
    else if (rate) needGb = rate * 5;
    else needGb = 1000;
    if (renewSoon && hoursLeft != null && hoursLeft / 24 >= days) {
      action = { level, icon: 'cal', text: 'فقط تمدید زمانی' };
    } else if (needGb > 0) {
      const p = pickPack(needGb);
      action = { level, icon: 'zap', text: `بسته‌ی ${p.label}` + (renewSoon ? ' + تمدید' : '') };
    } else if (renewSoon) {
      action = { level, icon: 'cal', text: 'تمدید زمانی' };
    }
  } else if (renewSoon) {
    action = { level, icon: 'cal', text: 'تمدید زمانی' };
  }
  if (off) action = { level: 'crit', icon: 'alert', text: 'سرور خاموش است' };

  return { ...v, payg, rate, days, pct, hoursLeft, level, action, off };
}

function fmtGb(gb) {
  if (gb == null) return '—';
  if (gb >= 1000) return fa(gb / 1000, 1) + ' ترا';
  return fa(gb) + ' گیگ';
}

function fmtEta(h) {
  if (h == null) return null;
  if (h < 1) return 'کمتر از ۱ ساعت';
  if (h < 48) return `حدود ${fa(h)} ساعت`;
  return `حدود ${fa(h / 24)} روز`;
}

function timeAgo(t) {
  const m = Math.round((Date.now() - t) / 60e3);
  if (m < 1) return 'همین الان';
  if (m < 60) return `${fa(m)} دقیقه پیش`;
  const h = Math.round(m / 60);
  if (h < 48) return `${fa(h)} ساعت پیش`;
  return `${fa(Math.round(h / 24))} روز پیش`;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                          */
/* ------------------------------------------------------------------ */
let state = { items: [], filter: 'all' };
const ORDER = { crit: 0, warn: 1, ok: 2 };

function rowHTML(x) {
  const pctTxt = x.payg ? '' : `${fa(x.pct * 100)}٪`;
  const eta = fmtEta(x.hoursLeft);
  const etaCls = x.hoursLeft != null && x.hoursLeft < 24 ? 'crit' : x.hoursLeft != null && x.hoursLeft < 72 ? 'warn' : '';
  const daysCls = x.days == null ? '' : x.days <= 2 ? 'crit' : x.days <= 5 ? 'warn' : '';
  const rateTxt = x.rate != null ? `مصرف ${fmtGb(x.rate)} در روز` : 'سرعت مصرف: پس از چند بار باز کردن';

  const traffic = x.payg
    ? `<div class="line"><span>بر اساس مصرف</span><strong>${fmtGb(x.used)}</strong></div>
       <div class="bar payg"><i></i></div>
       <div class="foot-line"><span>${x.rate != null ? `حدود ${fa((x.rate * PAYG_PRICE) / 1e6, 1)} میلیون تومان در روز` : 'هزینه از کیف پول'}</span><span>${x.rate != null ? fmtGb(x.rate) + ' در روز' : ''}</span></div>`
    : `<div class="line"><span>باقی‌مانده <strong>${fmtGb(x.remain)}</strong> از ${fmtGb(x.total)}</span><span>${pctTxt}</span></div>
       <div class="bar init"><i style="--p:${x.pct.toFixed(4)}"></i></div>
       <div class="foot-line"><span>${rateTxt}</span><span class="eta ${etaCls}">${eta ? 'تا اتمام: ' + eta : ''}</span></div>`;

  const daysTxt = x.days == null ? 'بدون تاریخ انقضا' : x.days < 0 ? '<b>منقضی شده</b>' : `<b>${fa(x.days, x.days < 3 ? 1 : 0)}</b> روز تا تمدید`;

  return `
  <article class="row ${x.level} enter" data-id="${x.id}">
    <div class="who">
      <div class="name">${ICON.server}<span>${escapeHTML(x.title)}</span></div>
      <div class="meta">
        <span class="ip">${escapeHTML(x.ip || '')}</span>
        <span class="badge">${escapeHTML(x.plan)}</span>
        ${x.off ? '<span class="badge off">خاموش</span>' : ''}
      </div>
    </div>
    <div class="traffic">${traffic}</div>
    <div class="side">
      <div class="days ${daysCls}">${ICON.cal}<span>${daysTxt}</span></div>
      <div class="action ${x.action.level}">${ICON[x.action.icon]}<span>${x.action.text}</span></div>
    </div>
  </article>`;
}

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderList(animate) {
  const items = state.items.filter((x) =>
    state.filter === 'all' ? true :
    state.filter === 'action' ? x.level !== 'ok' :
    state.filter === 'quota' ? !x.payg : x.payg);
  const list = $('list');
  if (!items.length) { list.innerHTML = '<div class="empty">موردی برای نمایش نیست</div>'; return; }
  list.innerHTML = items.map(rowHTML).join('');
  const rows = list.querySelectorAll('.row');
  if (!animate) {
    rows.forEach((r) => { r.classList.remove('enter'); r.querySelector('.bar.init')?.classList.remove('init'); });
    return;
  }
  void list.offsetHeight; // commit the start state so the transition runs
  rows.forEach((r, i) => {
    r.style.transitionDelay = `${Math.min(i, 10) * 30}ms`;
    r.classList.remove('enter');
    r.querySelector('.bar.init')?.classList.remove('init');
  });
}

function render(data, hist, opts = {}) {
  const items = data.vms.map((v) => analyse(v, hist))
    .sort((a, b) => ORDER[a.level] - ORDER[b.level] || (a.hoursLeft ?? 1e9) - (b.hoursLeft ?? 1e9) || (a.days ?? 1e9) - (b.days ?? 1e9));
  state.items = items;

  const crit = items.filter((x) => x.level === 'crit').length;
  const warn = items.filter((x) => x.level === 'warn').length;
  $('cCrit').textContent = fa(crit);
  $('cWarn').textContent = fa(warn);
  $('cOk').textContent = fa(items.length - crit - warn);
  $('tAll').textContent = fa(items.length);
  $('tAction').textContent = fa(crit + warn);
  $('tQuota').textContent = fa(items.filter((x) => !x.payg).length);
  $('tPayg').textContent = fa(items.filter((x) => x.payg).length);

  // Wallet: pay-as-you-go burn estimate.
  $('wallet').textContent = fa(data.wallet);
  const paygRate = items.filter((x) => x.payg && x.rate != null).reduce((s, x) => s + x.rate, 0);
  const burn = paygRate * PAYG_PRICE;
  const wCard = $('walletCard');
  wCard.classList.remove('crit', 'warn');
  let hint = 'برای تخمین مدت، افزونه را چند ساعت بعد دوباره باز کنید';
  if (burn > 0) {
    const d = data.wallet / burn;
    hint = `سرورهای بر اساس مصرف روزی حدود ${fa(burn / 1e6, 1)} میلیون · کافی برای ${d < 1 ? fa(d * 24) + ' ساعت' : fa(d, 1) + ' روز'}`;
    if (d < 1.5) wCard.classList.add('crit'); else if (d < 3) wCard.classList.add('warn');
  }
  if (data.wallet < WALLET_CRIT) { wCard.classList.add('crit'); if (burn <= 0) hint = 'موجودی کم است؛ خطر قطع شبکه‌ی همه‌ی سرورها'; }
  else if (data.wallet < WALLET_WARN && !wCard.classList.contains('crit')) wCard.classList.add('warn');
  $('walletHint').textContent = hint;

  $('updated').textContent = (opts.cached ? 'آخرین داده‌ی ذخیره‌شده · ' : 'به‌روز شده · ') + timeAgo(data.at);
  if (data.tokenExp) {
    const left = data.tokenExp - Date.now();
    $('tokenInfo').textContent = left > 0 ? `اعتبار ورود تا ${fa(Math.max(0, left / 3600e3))} ساعت دیگر` : 'نشست پنل منقضی شده';
  }

  $('summary').hidden = false;
  $('tabs').hidden = false;
  renderList(opts.animate);
}

function showNotice(html, isError) {
  const n = $('notice');
  n.innerHTML = html;
  n.classList.toggle('error', !!isError);
  n.hidden = false;
}

function showSkeleton() {
  $('list').innerHTML = Array.from({ length: 6 }, () => '<div class="sk"></div>').join('');
}

/* ------------------------------------------------------------------ */
/* Tabs                                                               */
/* ------------------------------------------------------------------ */
function setupTabs() {
  const tabs = [...document.querySelectorAll('.tab')];
  tabs.forEach((t, i) => t.addEventListener('click', () => {
    tabs.forEach((x) => x.classList.toggle('active', x === t));
    $('tabIndicator').style.transform = `translateX(${-i * 100}%)`;
    state.filter = t.dataset.filter;
    renderList(false);
  }));
}

/* ------------------------------------------------------------------ */
/* Main                                                               */
/* ------------------------------------------------------------------ */
async function activePanelTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try { if (tab && new URL(tab.url).hostname === PANEL_HOST) return tab; } catch (_) {}
  return null;
}

async function load() {
  const btn = $('refresh');
  btn.disabled = true; btn.classList.add('spinning');
  $('notice').hidden = true;

  const cached = await store.get('last');
  const tab = await activePanelTab();

  if (!tab) {
    if (cached) {
      render(cached, (await store.get('history')) || {}, { cached: true, animate: true });
      showNotice(`برای داده‌ی تازه، این افزونه را روی تب <a href="https://my.cloud.ir/dashboard" target="_blank">my.cloud.ir</a> باز کنید.`);
    } else {
      $('list').innerHTML = '';
      $('updated').textContent = 'داده‌ای موجود نیست';
      showNotice(`ابتدا وارد <a href="https://my.cloud.ir/dashboard" target="_blank">پنل ابرآسیاتک</a> شوید و افزونه را همان‌جا باز کنید.`, true);
    }
    btn.disabled = false; btn.classList.remove('spinning');
    return;
  }

  if (cached) render(cached, (await store.get('history')) || {}, { cached: true, animate: false });
  else showSkeleton();
  $('updated').textContent = 'در حال دریافت از پنل…';

  let res;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: collectFromPanel });
    res = r && r.result;
  } catch (e) {
    res = { error: 'NET', detail: String(e.message || e) };
  }

  if (!res || res.error) {
    const msg = res && res.error === 'NO_TOKEN' ? 'در این تب وارد حساب نشده‌اید. ابتدا وارد پنل شوید.'
      : res && res.error === 'AUTH' ? 'نشست پنل منقضی شده است. صفحه را رفرش کنید و دوباره وارد شوید.'
      : 'دریافت اطلاعات ناموفق بود. اتصال را بررسی کنید و دوباره تلاش کنید.';
    showNotice(msg, true);
    if (cached) $('updated').textContent = 'آخرین داده‌ی ذخیره‌شده · ' + timeAgo(cached.at);
    else $('list').innerHTML = '';
  } else {
    const hist = await saveSnapshot(res);
    render(res, hist, { animate: !cached });
  }
  btn.disabled = false; btn.classList.remove('spinning');
}

setupTabs();
$('refresh').addEventListener('click', load);
load();
