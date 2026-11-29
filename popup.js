'use strict';

const PANEL_HOST = 'my.cloud.ir';
const PANEL_URL = 'https://my.cloud.ir';
const IS_WINDOW = new URLSearchParams(location.search).has('win');
if (IS_WINDOW) document.documentElement.classList.add('win');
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
  link: '<svg viewBox="0 0 24 24"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  cart: '<svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2.5 3h2.6l2.2 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.5L21.5 7H6"/></svg>',
  power: '<svg viewBox="0 0 24 24"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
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
          vmname: v.vmname || null,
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
      owner: {
        name: [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.legal && user.legal.company_name) || user.username || '',
        email: user.email || '',
        id: user.id || null,
        legal: user.user_type && user.user_type !== 'Actual',
      },
      vms: out.filter(Boolean),
    };
  } catch (e) {
    return { error: e.message === 'AUTH' ? 'AUTH' : 'NET', detail: String(e.message || e) };
  }
}

/* Page-world actions (self-contained, run inside the my.cloud.ir tab). */
async function pageTrafficPackages(vmId) {
  const token = localStorage.getItem('token');
  if (!token) return { error: 'NO_TOKEN' };
  try {
    const r = await fetch('https://bss.asiatech.cloud/api/v3/infrastructure/vcenter/vm/package/traffic_packages?vcenter_id=' + vmId,
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } });
    if (r.status === 401) return { error: 'AUTH' };
    const j = await r.json();
    return { packages: (j.response || []).filter((p) => p.is_active !== 0) };
  } catch (e) { return { error: 'NET', detail: String(e) }; }
}

async function pageBuyTraffic(vmId, trafficId) {
  const token = localStorage.getItem('token');
  if (!token) return { error: 'NO_TOKEN' };
  try {
    const r = await fetch('https://bss.asiatech.cloud/api/v3/infrastructure/vcenter/vm/package/buy_traffic_package', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ vcenter_id: vmId, traffic_id: trafficId }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: 'API', detail: (j.error && j.error.message) || ('HTTP ' + r.status) };
    return { ok: true, message: j.message || '' };
  } catch (e) { return { error: 'NET', detail: String(e) }; }
}

async function pagePowerOn(vmname) {
  const token = localStorage.getItem('token');
  if (!token) return { error: 'NO_TOKEN' };
  try {
    const r = await fetch('https://bss.asiatech.cloud/api/infrastructure/vcenter/vm/version-two/' + vmname + '/on', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: 'API', detail: (j.error && j.error.message) || ('HTTP ' + r.status) };
    return { ok: true };
  } catch (e) { return { error: 'NET', detail: String(e) }; }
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
      action = { level, icon: 'zap', text: `بسته‌ی ${p.label}` + (renewSoon ? ' + تمدید' : ''), packGb: p.gb };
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
    <div class="ops">
      <a class="op" href="${PANEL_URL}/datacenter/iaas/view/${x.id}" target="_blank" rel="noopener">${ICON.link}<span>صفحه‌ی سرور</span></a>
      ${x.payg ? '' : `<button type="button" class="op ${x.level !== 'ok' && x.action.icon === 'zap' ? 'hot' : ''}" data-op="buy" data-id="${x.id}">${ICON.cart}<span>خرید بسته‌ی ترافیک</span></button>`}
      ${x.off ? `<button type="button" class="op danger" data-op="power" data-id="${x.id}">${ICON.power}<span>روشن کردن</span></button>` : ''}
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
  state.data = data;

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
  if (data.owner && data.owner.name) {
    $('ownerName').textContent = data.owner.name;
    $('ownerMeta').textContent = [data.owner.email, data.owner.id ? 'شناسه ' + fa(data.owner.id).replace(/٬/g, '') : '', fa(data.vms.length) + ' سرور'].filter(Boolean).join(' · ');
    $('owner').hidden = false;
  }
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
  if (!IS_WINDOW) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try { if (tab && new URL(tab.url).hostname === PANEL_HOST) return tab; } catch (_) {}
  }
  // Any open panel tab works — the token lives in its localStorage.
  const tabs = await chrome.tabs.query({ url: 'https://my.cloud.ir/*' });
  return tabs.find((t) => t.active) || tabs[0] || null;
}

async function runInPanel(func, args = []) {
  const tab = await activePanelTab();
  if (!tab) return { error: 'NO_TAB' };
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func, args });
    return (r && r.result) || { error: 'NET' };
  } catch (e) { return { error: 'NET', detail: String(e.message || e) }; }
}

function errText(res) {
  if (!res) return 'خطای نامشخص';
  return res.error === 'NO_TAB' ? 'تب پنل my.cloud.ir باز نیست.'
    : res.error === 'NO_TOKEN' ? 'در پنل وارد حساب نشده‌اید.'
    : res.error === 'AUTH' ? 'نشست پنل منقضی شده؛ صفحه را رفرش کنید و دوباره وارد شوید.'
    : res.detail || 'ارتباط با پنل ناموفق بود.';
}

/* ------------------------------------------------------------------ */
/* Sheet (confirm dialogs)                                            */
/* ------------------------------------------------------------------ */
function openSheet(html) {
  const sheet = $('sheet');
  $('sheetBody').innerHTML = html;
  sheet.hidden = false;
  void sheet.offsetHeight;
  sheet.classList.add('open');
}
function closeSheet() {
  const sheet = $('sheet');
  if (sheet.hidden) return;
  sheet.classList.remove('open');
  setTimeout(() => { if (!sheet.classList.contains('open')) sheet.hidden = true; }, 160);
}

let toastTimer;
function toast(text, isError) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('error', !!isError);
  t.hidden = false;
  void t.offsetHeight;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); setTimeout(() => { t.hidden = true; }, 200); }, 3800);
}

async function openBuy(x) {
  openSheet(`<div class="sheet-title">${ICON.cart}<span>خرید بسته‌ی ترافیک · ${escapeHTML(x.title)}</span></div>
    <div class="sheet-sub">در حال دریافت بسته‌ها…</div><div class="packs"><div class="sk sm"></div><div class="sk sm"></div><div class="sk sm"></div></div>`);
  const res = await runInPanel(pageTrafficPackages, [x.id]);
  if (!res || res.error) { $('sheetBody').querySelector('.sheet-sub').textContent = errText(res); $('sheetBody').querySelector('.packs').innerHTML = ''; return; }

  const wallet = (state.data && state.data.wallet) || 0;
  const packs = res.packages
    .map((p) => ({ id: p.id, gb: p.unit === 'TB' ? p.traffic * 1000 : p.traffic, toman: Math.round(p.price / 10), name: p.name }))
    .sort((a, b) => a.gb - b.gb);
  const suggested = x.action.packGb;
  let sel = (packs.find((p) => p.gb === suggested) || packs.find((p) => p.toman <= wallet) || packs[0] || {}).id;

  const renewNote = x.days != null && x.days <= 7
    ? `<div class="note warn">${ICON.alert}<span>${fa(x.days, 1)} روز تا تمدید مانده؛ ترافیک باقی‌مانده موقع تمدید صفر می‌شود. بسته‌ی بزرگ‌تر از نیاز نخرید.</span></div>` : '';
  const need = x.rate ? `مصرف حدود ${fmtGb(x.rate)} در روز · باقی‌مانده ${fmtGb(x.remain)}` : `باقی‌مانده ${fmtGb(x.remain)}`;

  const draw = () => {
    const p = packs.find((q) => q.id === sel);
    const enough = p && p.toman <= wallet;
    const lasts = p && x.rate ? ` · کافی برای حدود ${fa((p.gb + x.remain) / x.rate, 1)} روز` : '';
    $('sheetBody').innerHTML = `
      <div class="sheet-title">${ICON.cart}<span>خرید بسته‌ی ترافیک · ${escapeHTML(x.title)}</span></div>
      <div class="sheet-sub">${need}</div>
      ${renewNote}
      <div class="packs">${packs.map((q) => `
        <button type="button" class="pack ${q.id === sel ? 'sel' : ''} ${q.toman > wallet ? 'poor' : ''}" data-pack="${q.id}">
          <b>${fmtGb(q.gb)}</b><span>${fa(q.toman)} تومان</span><small>${fa(q.toman / q.gb)} ت/گیگ${q.gb === suggested ? ' · پیشنهادی' : ''}</small>
        </button>`).join('')}</div>
      <div class="sheet-sum">
        <div><span>کیف پول</span><b>${fa(wallet)} تومان</b></div>
        <div><span>بعد از خرید</span><b class="${enough ? '' : 'neg'}">${p ? fa(wallet - p.toman) : '—'} تومان</b></div>
      </div>
      ${enough ? '' : `<div class="note crit">${ICON.alert}<span>موجودی کیف پول کافی نیست؛ اول کیف پول را شارژ کنید.</span></div>`}
      <div class="sheet-actions">
        <button type="button" class="btn ghost-btn" data-close>انصراف</button>
        <button type="button" class="btn main-btn" id="confirmBuy" ${enough ? '' : 'disabled'}>پرداخت ${p ? fa(p.toman) : ''} تومان از کیف پول${lasts}</button>
      </div>`;
  };
  draw();

  $('sheetBody').onclick = async (e) => {
    const pb = e.target.closest('[data-pack]');
    if (pb) { sel = Number(pb.dataset.pack); draw(); return; }
    if (e.target.closest('#confirmBuy')) {
      const btn = $('confirmBuy');
      btn.disabled = true; btn.textContent = 'در حال خرید…';
      const r = await runInPanel(pageBuyTraffic, [x.id, sel]);
      if (r && r.ok) { closeSheet(); toast(r.message || 'بسته با موفقیت خریداری شد'); load(); }
      else { btn.disabled = false; draw(); toast(errText(r), true); }
    }
  };
}

function openPower(x) {
  openSheet(`
    <div class="sheet-title">${ICON.power}<span>روشن کردن ${escapeHTML(x.title)}</span></div>
    <div class="sheet-sub">سرور الان خاموش است. اگر به‌خاطر تمام شدن ترافیک یا اعتبار خاموش شده، اول بسته یا تمدید را بخرید وگرنه دوباره خاموش می‌شود.</div>
    <div class="sheet-actions">
      <button type="button" class="btn ghost-btn" data-close>انصراف</button>
      <button type="button" class="btn main-btn" id="confirmPower">روشن کن</button>
    </div>`);
  $('sheetBody').onclick = async (e) => {
    if (!e.target.closest('#confirmPower')) return;
    const btn = $('confirmPower');
    btn.disabled = true; btn.textContent = 'در حال روشن کردن…';
    const r = await runInPanel(pagePowerOn, [x.vmname]);
    if (r && r.ok) { closeSheet(); toast('دستور روشن شدن ارسال شد'); setTimeout(load, 4000); }
    else { btn.disabled = false; btn.textContent = 'روشن کن'; toast(errText(r), true); }
  };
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
      showNotice(`برای داده‌ی تازه یک تب <a href="https://my.cloud.ir/dashboard" target="_blank">my.cloud.ir</a> باز و لاگین داشته باشید.`);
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
$('list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-op]');
  if (!b) return;
  const x = state.items.find((i) => String(i.id) === b.dataset.id);
  if (!x) return;
  if (b.dataset.op === 'buy') openBuy(x);
  if (b.dataset.op === 'power') openPower(x);
});
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet') || e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
$('openWindow').addEventListener('click', () => {
  chrome.windows.create({ url: chrome.runtime.getURL('popup.html?win=1'), type: 'popup', width: 900, height: 920 });
  if (!IS_WINDOW) window.close();
});
if (IS_WINDOW) $('openWindow').hidden = true;
load();
