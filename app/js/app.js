// خُطى | رحلة القضاء — الواجهة
import * as E from './engine.js';
import { PRAYERS, PRAYER_NAMES, PRAYER_SHORT } from './engine.js';
import * as S from './store.js';
import { parseEntry } from './nlp.js';
import { CITIES, METHODS, dayTimes, dateInTz, formatTime, deviceTz, isValidTz } from './times.js';
import { DAILY_MESSAGES, WELCOME_BACK, GREETING, INTRO, SHARIA_HTML } from './content.js';

// ═════════ الحالة ═════════
let state = S.load();
let route = 'home';
let wiz = null;            // حالة معالج الإعداد
let undoStack = [];        // آخر العمليات للتراجع
let qdate = null;          // تاريخ التسجيل السريع (null = اليوم)
let nlpPending = null;     // نتيجة تفسير بانتظار التأكيد
let reviewDate = null;     // اليوم المعروض في مراجعة الأيام
let logLimit = 60;
let welcomeBack = false;
let showQdate = false;   // إظهار خانة تغيير تاريخ الأداء

const $app = document.getElementById('app');
const $tabs = document.getElementById('tabs');
const $dlg = document.getElementById('dlg');

// ═════════ أدوات ═════════
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// أرقام إنجليزية (0-9) لوضوحها لكل المستخدمين، مع نصوص عربية
const LOC = 'ar-EG-u-nu-latn';
const nf = new Intl.NumberFormat(LOC);
const n = x => nf.format(x);
// نسبة مئوية واضحة حتى مع الأرقام الصغيرة: 0.02٪ بدل 0٪
function pct(x) {
  const v = Math.max(0, x) * 100;
  if (v === 0) return `${n(0)}٪`;
  if (v < 0.01) return `أقل من ${new Intl.NumberFormat(LOC).format(0.01)}٪`;
  const digits = v < 1 ? 2 : v < 10 ? 1 : 0;
  return `${new Intl.NumberFormat(LOC, { maximumFractionDigits: digits }).format(v)}٪`;
}
function fmtDate(s, opts = {}) {
  if (!E.isValidDate(s)) return '—';
  const [y, m, d] = s.split('-').map(Number);
  return new Intl.DateTimeFormat(LOC, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC', ...opts }).format(new Date(Date.UTC(y, m - 1, d)));
}
function fmtDay(s) {
  const t = today();
  if (s === t) return 'اليوم';
  if (s === E.addDays(t, -1)) return 'أمس';
  return fmtDate(s, { weekday: 'long' });
}
// صيغ العدد العربية: [مفرد، مثنى، جمع (3-10)، مفرد منصوب (11+)]
function arCount(x, [one, two, few, many]) {
  if (x === 0) return `${n(0)} ${few}`;
  if (x === 1) return one;
  if (x === 2) return two;
  if (x >= 3 && x <= 10) return `${n(x)} ${few}`;
  return `${n(x)} ${many}`;
}
const YEARS = ['سنة', 'سنتين', 'سنوات', 'سنة'];
const MONTHS = ['شهر', 'شهرين', 'أشهر', 'شهرًا'];
const DAYS = ['يوم', 'يومين', 'أيام', 'يومًا'];
const PRAYERS_W = ['صلاة', 'صلاتين', 'صلوات', 'صلاة'];
// المدة حتى نهاية يوم «to» (شاملًا اليوم الأخير)
function durText(from, to) {
  const d = E.diffYMD(from, E.addDays(to, 1));
  const parts = [];
  if (d.years) parts.push(arCount(d.years, YEARS));
  if (d.months) parts.push(arCount(d.months, MONTHS));
  if (!d.years && d.days) parts.push(arCount(d.days, DAYS));
  return parts.length ? parts.join(' و') : 'اليوم';
}

function tz() { return state?.location?.tz && isValidTz(state.location.tz) ? state.location.tz : deviceTz(); }
function today() { return dateInTz(new Date(), tz()); }
function balances() { return E.computeBalances(state.initial, state.log); }

let saveTimer = null;
function persist() {
  try { S.save(state); }
  catch (e) { toast('تعذّر الحفظ في المتصفح. يُنصح بتنزيل نسخة احتياطية الآن.'); }
}
function commit() { persist(); checkMilestones(); render(); }

// منع الضغط المزدوج
let lockUntil = 0;
function guard() { const t = Date.now(); if (t < lockUntil) return false; lockUntil = t + 350; return true; }

// ═════════ الإشعارات والحوار ═════════
let toastTimer;
function toast(msg, undoable = false) {
  const root = document.getElementById('toast-root');
  root.innerHTML = `<div class="toast" role="status"><span>${esc(msg)}</span>${undoable ? '<button class="linkbtn" data-a="undo">تراجع</button>' : ''}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { root.innerHTML = ''; }, undoable ? 7000 : 4000);
}
function modal(html, onAction) {
  $dlg.innerHTML = `<div class="dlg">${html}</div>`;
  $dlg._on = onAction;
  if (!$dlg.open) $dlg.showModal();
}
function closeModal() { if ($dlg.open) $dlg.close(); $dlg._on = null; }
function confirmBox(title, body, okLabel = 'تأكيد', danger = false) {
  return new Promise(res => {
    modal(`<h2>${title}</h2><div>${body}</div><div class="btn-row" style="margin-top:16px">
      <button class="btn ${danger ? 'danger' : ''}" data-m="ok">${okLabel}</button>
      <button class="btn ghost" data-m="cancel">إلغاء</button></div>`, a => { closeModal(); res(a === 'ok'); });
    $dlg.addEventListener('close', () => res(false), { once: true });
  });
}
$dlg.addEventListener('click', e => {
  const b = e.target.closest('[data-m]');
  if (b && $dlg._on) $dlg._on(b.dataset.m, b, $dlg);
  else if (e.target === $dlg) closeModal();
});

// ═════════ خانة التاريخ (يوم / شهر / سنة) ═════════
// بديل لخانة التاريخ الأصلية في المتصفح: أسهل في الكتابة ولا تتلخبط أثناء الكتابة.
const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const dfRaw = {}; // ما كتبه المستخدم في خانات التاريخ (حتى لو لم يكتمل أو كان غير صحيح)
function dateField(id, value, { label = 'التاريخ', name = '', disabled = false } = {}) {
  let [y, m, d] = E.isValidDate(value) ? value.split('-').map(Number) : ['', '', ''];
  if (!E.isValidDate(value) && dfRaw[id]) ({ y, m, d } = dfRaw[id]);
  const dis = disabled ? 'disabled' : '';
  return `<div class="datef" data-df="${esc(id)}" role="group" aria-label="${esc(label)}">
    <select class="inp" data-part="d" aria-label="اليوم" ${dis}><option value="">اليوم</option>${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${d === i + 1 ? 'selected' : ''}>${n(i + 1)}</option>`).join('')}</select>
    <select class="inp" data-part="m" aria-label="الشهر" ${dis}><option value="">الشهر</option>${MONTH_NAMES.map((mn, i) => `<option value="${i + 1}" ${m === i + 1 ? 'selected' : ''}>${mn}</option>`).join('')}</select>
    <input class="inp" data-part="y" aria-label="السنة" inputmode="numeric" maxlength="4" placeholder="السنة" value="${y || ''}" autocomplete="off" ${dis}>
    <input type="hidden" id="${esc(id)}" ${name ? `name="${esc(name)}"` : ''} value="${E.isValidDate(value) ? value : ''}">
  </div>`;
}
const toAscii = v => String(v).replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/[۰-۹]/g, c => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/\D/g, '');
function readDateField(box) {
  const d = box.querySelector('[data-part="d"]').value, m = box.querySelector('[data-part="m"]').value;
  const yEl = box.querySelector('[data-part="y"]');
  const y = toAscii(yEl.value);
  if (yEl.value !== y) yEl.value = y;
  dfRaw[box.dataset.df] = { d: +d || '', m: +m || '', y: y ? +y : '' };
  if (!d || !m || y.length !== 4) return '';
  const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return E.isValidDate(s) ? s : 'invalid';
}
function onDateField(el, ev) {
  const box = el.closest('.datef'); if (!box) return false;
  const id = box.dataset.df, part = el.dataset.part;
  // أثناء كتابة السنة لا نعيد رسم الشاشة إلا عند اكتمال 4 أرقام
  if (part === 'y' && ev.type === 'input' && toAscii(el.value).length < 4) { readDateField(box); return true; }
  const v = readDateField(box);
  box.querySelector('input[type=hidden]').value = v === 'invalid' ? '' : v;
  const val = v === 'invalid' ? 'invalid' : v;
  let rerender = false;
  if (id.startsWith('w:')) {
    if (!wiz) return true;
    const k = id.slice(2);
    const cur = k.split('.').reduce((o, x) => o?.[x], wiz.d);
    if (cur !== val) { setPath(wiz.d, k, val); rerender = true; }
  } else if (id === 'qdate') {
    if (E.isValidDate(val)) { qdate = E.cmpDate(val, today()) <= 0 ? val : null; if (E.cmpDate(val, today()) > 0) toast('لا يمكن اختيار تاريخ في المستقبل.'); rerender = true; }
  } else if (id === 'review') {
    if (E.isValidDate(val)) {
      if (E.cmpDate(val, today()) > 0) toast('لا يمكن اختيار يوم في المستقبل.');
      else if (E.cmpDate(val, state.journeyStart) < 0) toast('هذا اليوم قبل بداية رحلتك، وهو داخل في التقدير الأولي.');
      else reviewDate = val;
      rerender = true;
    }
  }
  if (rerender) {
    render();
    const nb = $app.querySelector(`.datef[data-df="${CSS.escape(id)}"] [data-part="${part}"]`);
    if (nb) { nb.focus(); if (part === 'y') { try { nb.setSelectionRange(nb.value.length, nb.value.length); } catch { /* */ } } }
  }
  return true;
}

// ═════════ الشعار والأيقونات ═════════
const LOGO = `<svg viewBox="0 0 100 130" aria-hidden="true"><path d="M16 124V56a34 34 0 0 1 68 0v68" fill="none" stroke="#B85C38" stroke-width="9" stroke-linecap="round"/>
<circle cx="60" cy="108" r="6" fill="#3F4E5C"/><circle cx="42" cy="92" r="6" fill="#3F4E5C"/><circle cx="58" cy="76" r="6" fill="#3F4E5C"/><circle cx="43" cy="60" r="6" fill="#3F4E5C"/><circle cx="54" cy="42" r="7" fill="#D9A441"/></svg>`;
const ICONS = {
  home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
  log: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7M9 7h4"/>',
  plan: '<circle cx="6" cy="18" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="18" cy="6" r="2"/><path d="M7.5 16.5 10.5 13.5M13.5 10.5l3-3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
};
const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`;

function header(sub = 'رحلة القضاء') {
  return `<header class="top"><a class="brand" href="#home" aria-label="خُطى — الرئيسية">${LOGO}<span><span class="word">خُطى</span><span class="sub">${sub}</span></span></a>
  <div class="date">${fmtDay(today()) === 'اليوم' ? fmtDate(today(), { weekday: 'long' }) : ''}</div></header>`;
}

// ═════════ التوجيه ═════════
function setRoute() {
  const h = (location.hash || '#home').slice(1);
  route = ['home', 'log', 'plan', 'settings', 'sharia'].includes(h) ? h : 'home';
}
window.addEventListener('hashchange', () => { setRoute(); render(); window.scrollTo(0, 0); });

function render() {
  if (!state || !state.setupDone) { $tabs.hidden = true; renderWizard(); return; }
  if (wiz) { $tabs.hidden = true; renderWizard(); return; }
  document.body.classList.toggle('large', state.settings.fontScale > 1);
  $tabs.hidden = false;
  const tabs = [['home', 'الرئيسية'], ['log', 'سجل رحلتي'], ['plan', 'خطتي'], ['settings', 'الإعدادات']];
  $tabs.innerHTML = `<div class="in">${tabs.map(([k, l]) => `<a href="#${k}" ${route === k || (route === 'sharia' && k === 'plan') ? 'aria-current="page"' : ''}>${icon(k)}<span>${l}</span></a>`).join('')}</div>`;
  const views = { home: viewHome, log: viewLog, plan: viewPlan, settings: viewSettings, sharia: viewSharia };
  $app.innerHTML = views[route]();
}

// ═════════ حالة صلوات اليوم ═════════
const STATUS = {
  notYet: { t: 'لم يحن وقتها', c: 'line' },
  now: { t: 'حان وقتها', c: 'gold' },
  prayed: { t: 'صليت', c: 'olive' },
  missed: { t: 'فاتتني', c: 'tc' },
  made_up: { t: 'قضيتها', c: 'slate' },
  unrecorded: { t: 'غير مسجلة', c: 'line' },
  exempt: { t: 'غير واجبة في هذه الفترة', c: 'line' },
};
function timesFor(date) { return state.location ? dayTimes(state.location, date) : null; }
function prayerState(date, p, times, now = new Date()) {
  const rec = state.days?.[date]?.[p];
  const t = times?.[p];
  const isToday = date === today();
  const started = !isToday || !t || now >= t.start;
  const ended = !isToday || (t ? now >= t.end : null); // null = غير معروف (لا يوجد موقع)
  let status = rec || (isToday && t ? (now < t.start ? 'notYet' : now < t.end ? 'now' : 'unrecorded') : 'unrecorded');
  return { rec, status, started, ended, t };
}
function refKey(date, p) { return `${date}:${p}`; }

// تعيين حالة صلاة حاضرة — مع الحفاظ على صحة الأرصدة ومنع الاحتساب المزدوج
function setDayStatus(date, p, status) {
  if (E.cmpDate(date, today()) > 0) { toast('لا يمكن تسجيل صلاة لم يأتِ يومها.'); return false; }
  if (state.journeyStart && E.cmpDate(date, state.journeyStart) < 0) { toast('هذا اليوم قبل بداية رحلتك، وهو داخل في التقدير الأولي.'); return false; }
  const ref = refKey(date, p);
  const prevLog = state.log, prevDays = JSON.parse(JSON.stringify(state.days));
  let log = state.log.filter(e => e.ref !== ref);
  const add = kind => log.push({ id: S.uid(), kind, prayer: p, count: 1, date, ts: Date.now(), src: 'daily', ref });
  if (status === 'missed') add('missed');
  if (status === 'made_up') { add('missed'); add('qada'); }
  if (!E.validateLog(state.initial, log)) {
    toast('لا يمكن هذا التغيير لأن رصيد هذه الصلاة سيصبح أقل من صفر. احذف تسجيل القضاء المرتبط أولًا من «سجل رحلتي».');
    return false;
  }
  state.log = log;
  state.days[date] = { ...(state.days[date] || {}) };
  if (status) state.days[date][p] = status; else delete state.days[date][p];
  if (!Object.keys(state.days[date]).length) delete state.days[date];
  undoStack.push({ log: prevLog, days: prevDays });
  return true;
}

// ═════════ تسجيل القضاء ═════════
function addQada(items, date, src = 'quick') {
  const b = balances();
  const entries = [];
  const skipped = [];
  for (const { prayer, count } of items) {
    const c = Math.min(E.clampInt(count), Math.max(0, b.remaining[prayer] - entries.filter(e => e.prayer === prayer).reduce((s, e) => s + e.count, 0)));
    if (c > 0) entries.push({ id: S.uid(), kind: 'qada', prayer, count: c, date, ts: Date.now(), src });
    if (c < E.clampInt(count)) skipped.push(prayer);
  }
  if (!entries.length) { toast('لا يوجد رصيد متبقٍ من هذه الصلاة.'); return false; }
  undoStack.push({ log: state.log, days: state.days });
  state.log = [...state.log, ...entries];
  const tot = entries.reduce((s, e) => s + e.count, 0);
  let msg = `تقبّل الله. سُجّلت ${arCount(tot, PRAYERS_W)} قضاء`;
  if (skipped.length) msg += ` (تجاوزنا ما يزيد عن رصيد ${skipped.map(p => PRAYER_NAMES[p]).join('، ')})`;
  commit();
  toast(msg + '.', true);
  return true;
}
function undo() {
  const last = undoStack.pop();
  if (!last) { toast('لا توجد عملية للتراجع عنها.'); return; }
  state.log = last.log; state.days = last.days;
  persist(); render(); toast('تم التراجع عن آخر عملية.');
}

// ═════════ المحطات ═════════
function checkMilestones() {
  const b = balances();
  const reached = E.newlyReached(b, state.milestones);
  if (!reached.length) return;
  for (const m of reached) state.milestones[m.id] = today();
  persist();
  const m = reached[reached.length - 1];
  setTimeout(() => modal(`<div class="hero" style="padding:6px 0"><svg class="arch" viewBox="0 0 100 130" style="width:70px;height:90px">${LOGO.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>
    <h2>${esc(m.title)}</h2><p class="msg">${esc(m.msg)}</p></div>
    <button class="btn block" data-m="ok">أكمل رحلتي</button>`, () => closeModal()), 300);
}

// ═════════ الرئيسية ═════════
function viewHome() {
  const t = today();
  const b = balances();
  const done = E.doneOn(state.log, t);
  const remBeforeToday = {}; for (const p of PRAYERS) remBeforeToday[p] = b.remaining[p] + done[p];
  const goal = E.todayGoal(state.plan, remBeforeToday, done);
  const proj = E.projectFinish(state.plan, b.remaining, done, t);
  const week = E.sumRange(state.log, 'qada', E.weekStart(t), t);
  const name = state.profile.name ? `، ${esc(state.profile.name)}` : '';
  const msg = DAILY_MESSAGES[E.dayNum(t) % DAILY_MESSAGES.length];
  let html = header();

  if (welcomeBack) html += `<div class="banner slate"><span>${WELCOME_BACK}</span></div>`;
  html += backupBanner();
  html += `<p class="msg" style="margin:6px 2px 0">مرحبًا${name}. ${GREETING}</p>`;

  // صلوات اليوم
  html += todayPrayersCard(t);

  // هدف القضاء اليومي
  const qd = qdate || t;
  html += `<section class="card" aria-labelledby="goal-h">
    <div class="card-h"><h2 id="goal-h">قضاء اليوم</h2><span class="pill gold">${esc(E.planLabel(state.plan))}</span></div>`;
  if (b.totalTarget === 0 && b.totalDone === 0) {
    html += `<p class="muted">لا يوجد رصيد فوائت مسجل حاليًا. إذا فاتتك صلاة، سجّلها من «صلوات اليوم» وستظهر هنا.</p>`;
  } else if (b.totalRemaining <= 0) {
    html += `<p class="msg">أتممت القضاء المقدّر بفضل الله. نسأل الله القبول. حافظ على صلواتك الحاضرة، وإن فاتتك صلاة فسجّلها لتقضيها.</p>`;
  } else {
    const cnt = x => x === 1 ? 'صلاة واحدة' : x === 2 ? 'صلاتين' : arCount(x, PRAYERS_W);
    html += goal.target > 0 && goal.done >= goal.target
      ? `<p class="msg" style="margin-bottom:6px">أتممت هدف اليوم بفضل الله ✓ قضيت <b class="accent">${cnt(goal.done)}</b>${goal.done > goal.target ? ` والهدف ${cnt(goal.target)}` : ''}.</p>`
      : `<p class="msg" style="margin-bottom:6px">أنجزت اليوم <b class="accent">${n(goal.done)}</b> من ${cnt(goal.target)} قضاء.</p>`;
    html += `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${goal.target}" aria-valuenow="${goal.done}" aria-label="تقدم قضاء اليوم"><span style="width:${(goal.ratio * 100).toFixed(1)}%"></span></div>`;
  }
  if (b.totalRemaining > 0) {
    html += `<div class="row" style="margin:12px 0 8px;justify-content:space-between">
      <span class="small muted">تاريخ الأداء: <b>${esc(fmtDay(qd))}</b></span>
      <span>${qd !== t ? '<button class="linkbtn small" data-a="qdate-today">اليوم</button>' : ''}<button class="linkbtn small" data-a="qdate-toggle">${showQdate ? 'إخفاء' : 'تغيير التاريخ'}</button></span>
      </div>${showQdate ? dateField('qdate', qd, { label: 'تاريخ الأداء' }) : ''}
    <div class="quick">${PRAYERS.map(p => `<div class="q ${b.remaining[p] <= 0 ? 'zero' : ''}">
      <span class="nm">${PRAYER_NAMES[p]}<span class="rm">${b.remaining[p] > 0 ? 'المتبقي ' + n(b.remaining[p]) : 'لا يوجد رصيد'}${done[p] ? ' · اليوم ' + n(done[p]) : ''}</span></span>
      <button class="btn xs" data-a="q" data-p="${p}" data-c="1" ${b.remaining[p] <= 0 ? 'disabled' : ''} aria-label="قضيت ${PRAYER_NAMES[p]} واحدة">+1</button>
      <button class="btn xs slate" data-a="q" data-p="${p}" data-c="2" ${b.remaining[p] < 2 ? 'disabled' : ''} aria-label="قضيت ${PRAYER_NAMES[p]} مرتين">+2</button>
      <button class="btn xs ghost" data-a="qcustom" data-p="${p}" ${b.remaining[p] <= 0 ? 'disabled' : ''} aria-label="عدد مخصص من ${PRAYER_NAMES[p]}">عدد</button>
    </div>`).join('')}</div>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn olive" data-a="allfive">قضيت الصلوات الخمس</button>
      <button class="btn ghost sm" data-a="undo" ${undoStack.length ? '' : 'disabled'}>تراجع عن آخر عملية</button>
    </div>`;
  }
  html += nlpBox();
  html += `</section>`;

  // إنجازك
  html += `<section class="card" aria-labelledby="ach-h"><h2 id="ach-h">إنجازك</h2>
    <div class="stats">
      <div class="stat hl"><b>${n(b.totalDone)}</b><span>صلاة قضيتها</span></div>
      <div class="stat"><b>${n(goal.done)}</b><span>إنجاز اليوم</span></div>
      <div class="stat"><b>${n(week)}</b><span>إنجاز الأسبوع</span></div>
      <div class="stat"><b>${pct(b.progress)}</b><span>من رحلتك</span></div>
    </div>${milestonesRow()}</section>`;

  // رحلتك
  html += journeyCard(b, proj);

  // رسالتك اليوم
  html += `<section class="card soft"><h3>رسالتك اليوم</h3><p class="msg" style="margin:0">${esc(msg)}</p></section>`;
  return html;
}

function journeyCard(b, proj) {
  const dots = 20;
  const doneDots = Math.round(b.progress * dots);
  return `<section class="card" aria-labelledby="j-h"><div class="card-h"><h2 id="j-h">رحلتك</h2><a class="linkbtn small" href="#plan">تعديل الخطة</a></div>
    <div class="path" aria-label="نسبة التقدم ${pct(b.progress)}">${Array.from({ length: dots }, (_, i) => `<i class="${i < doneDots ? 'done' : ''} ${i === dots - 1 ? 'last' : ''}"></i>`).join('')}</div>
    <p class="small muted" style="margin-top:4px">قطعت ${pct(b.progress)} من الطريق</p>
    <div class="counts" style="margin:10px 0">${PRAYERS.map(p => `<div><b>${n(Math.max(0, b.remaining[p]))}</b><span>${PRAYER_SHORT[p]}</span></div>`).join('')}</div>
    ${proj && !proj.done ? `<p style="margin:0">التاريخ المتوقع للانتهاء: <b class="accent">${fmtDate(proj.finishDate)}</b> <span class="muted small">(بعد ${durText(today(), proj.finishDate)} بإذن الله)</span></p>` : ''}
    ${proj?.done && b.totalTarget > 0 ? '<p class="msg">اكتمل القضاء المقدّر. الحمد لله.</p>' : ''}
  </section>`;
}

function milestonesRow() {
  const got = E.MILESTONES.filter(m => state.milestones[m.id]);
  if (!got.length) return '<p class="small muted" style="margin:10px 0 0">أول محطة في رحلتك: أول صلاة قضاء.</p>';
  return `<div class="milestones" style="margin-top:12px">${got.map(m => `<span class="pill tc" title="${fmtDate(state.milestones[m.id])}">${esc(m.title)}</span>`).join('')}</div>`;
}

function backupBanner() {
  const s = state.settings;
  if (!s.backupEveryDays || state.log.length === 0) return '';
  const last = s.lastBackup || state.journeyStart;
  if (!E.isValidDate(last) || E.dayNum(today()) - E.dayNum(last) < s.backupEveryDays) return '';
  return `<div class="banner"><span>احفظ نسخة احتياطية من رحلتك حتى لا تفقد تقدمك.</span>
    <span class="btn-row"><button class="btn sm slate" data-a="export">تنزيل نسخة</button><button class="linkbtn" data-a="snooze-backup">لاحقًا</button></span></div>`;
}

function todayPrayersCard(t) {
  const times = timesFor(t);
  const now = new Date();
  const loc = state.location;
  let html = `<section class="card" aria-labelledby="tp-h"><div class="card-h"><h2 id="tp-h">صلوات اليوم</h2>
    ${loc ? `<button class="linkbtn small" data-a="goto-loc">${esc(loc.name)}</button>` : ''}</div>`;
  if (!loc) html += `<div class="banner"><span>اختر مدينتك أو اسمح بتحديد موقعك لعرض مواقيت الصلاة الصحيحة لمكانك.</span><button class="btn sm slate" data-a="goto-loc">تحديد الموقع</button></div>`;
  html += `<div class="prayers">${PRAYERS.map(p => prayerRow(t, p, times, now)).join('')}</div>`;
  html += `<p class="small muted" style="margin:10px 0 0">«صليت» تسجل الفرض الحاضر ولا تؤثر على رصيد القضاء. «فاتتني» تضيف صلاة واحدة إلى رصيدك بعد تأكيدك. <a href="#log">مراجعة الأيام السابقة</a></p></section>`;
  return html;
}

function prayerRow(date, p, times, now) {
  const st = prayerState(date, p, times, now);
  const s = STATUS[st.status];
  const tm = st.t ? formatTime(st.t.start, tz()) : '';
  let acts = '';
  if (st.rec) {
    acts = `<button class="btn sm ghost" data-a="day-clear" data-d="${date}" data-p="${p}">تغيير</button>`;
    if (st.rec === 'missed') acts = `<button class="btn sm slate" data-a="day" data-s="made_up" data-d="${date}" data-p="${p}">قضيتها</button>` + acts;
  } else if (st.status === 'notYet') {
    acts = '';
  } else {
    acts = `<button class="btn sm olive" data-a="day" data-s="prayed" data-d="${date}" data-p="${p}">صليت</button>`;
    if (st.ended !== false) acts += `<button class="btn sm" data-a="day" data-s="missed" data-d="${date}" data-p="${p}">فاتتني</button>`;
    acts += `<button class="btn sm ghost more" data-a="day-more" data-d="${date}" data-p="${p}" aria-label="خيارات أخرى" title="خيارات أخرى">⋯</button>`;
  }
  return `<div class="pr ${st.status === 'now' ? 'current' : ''}">
    <div><span class="nm">${PRAYER_NAMES[p]}</span>${tm ? `<span class="tm">${tm}</span>` : ''}</div>
    <span class="pill ${s.c}">${s.t}</span>
    ${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
}

// ═════════ التسجيل باللغة الطبيعية ═════════
function nlpBox() {
  let html = `<form data-f="nlp" style="margin-top:16px" autocomplete="off">
    <label class="f" for="nlp-in">أو اكتب ما صليته بكلماتك</label>
    <div class="row"><input id="nlp-in" class="inp grow" name="q" placeholder="مثال: قضيت 3 فجر و2 مغرب امبارح" enterkeyhint="done">
    <button class="btn slate" type="submit">تسجيل</button></div>
    <p class="hint">يمكنك الكتابة بالفصحى أو العامية: «قضيت ضهرين امبارح»، «فاتتني صلاة الفجر اليوم».</p></form>`;
  if (nlpPending) html += nlpPreview(nlpPending);
  return html;
}
function nlpPreview(r) {
  const ops = { qada: 'قضاء من الرصيد', prayed: 'فرض حاضر صليته في وقته', missed: 'صلاة فاتتني (تُضاف إلى الرصيد)' };
  const items = r.items.map(it => `${PRAYER_NAMES[it.prayer]} × ${n(it.count)}`).join('، ');
  let html = `<div class="card soft" style="margin:12px 0 0" role="region" aria-label="تأكيد التسجيل">`;
  if (r.errors.length) {
    html += `<p class="err">${r.errors.map(esc).join('<br>')}</p><button class="btn ghost sm" data-a="nlp-cancel">حسنًا</button></div>`;
    return html;
  }
  html += `<p style="margin:0 0 6px"><b>فهمت:</b> ${items} — ${esc(fmtDay(r.date))}</p>`;
  if (r.question) html += `<p class="muted" style="margin:0 0 8px">${esc(r.question)}</p>`;
  const choices = r.op === 'ambiguous' ? ['qada', 'prayed', 'missed'] : [r.op];
  const sel = r.chosen || (r.op === 'ambiguous' ? null : r.op);
  html += `<div class="seg" role="group" aria-label="نوع العملية">${choices.map(o => `<button type="button" data-a="nlp-op" data-o="${o}" aria-pressed="${sel === o}">${ops[o]}</button>`).join('')}</div>`;
  html += `<div class="btn-row" style="margin-top:12px"><button class="btn" data-a="nlp-ok" ${sel ? '' : 'disabled'}>تأكيد التسجيل</button><button class="btn ghost" data-a="nlp-cancel">إلغاء</button></div></div>`;
  return html;
}
function applyNlp() {
  const r = nlpPending; const op = r.chosen || r.op;
  const t = today();
  if (op === 'qada') {
    if (addQada(r.items, r.date, 'text')) { nlpPending = null; render(); }
    return;
  }
  // فرض حاضر أو فائتة: تُسجل كحالة يوم (صلاة واحدة لكل نوع في اليوم)
  if (r.items.some(i => i.count > 1)) { toast('لكل صلاة حاضرة فرض واحد في اليوم. إن كانت قضاءً فاختر «قضاء من الرصيد».'); return; }
  if (state.journeyStart && E.cmpDate(r.date, state.journeyStart) < 0) { toast('هذا التاريخ قبل بداية رحلتك، وهو داخل في التقدير الأولي. يمكنك تعديل التقدير من «خطتي».'); return; }
  const times = timesFor(r.date);
  for (const it of r.items) {
    const st = prayerState(r.date, it.prayer, times);
    if (!st.started) { toast(`لم يدخل وقت ${PRAYER_NAMES[it.prayer]} بعد.`); return; }
    if (op === 'missed' && st.ended === false) { toast(`وقت ${PRAYER_NAMES[it.prayer]} لم ينتهِ بعد، ما زال بإمكانك أن تصليها.`); return; }
  }
  const stack = undoStack.length;
  for (const it of r.items) if (!setDayStatus(r.date, it.prayer, op)) { while (undoStack.length > stack) { const u = undoStack.pop(); state.log = u.log; state.days = u.days; } return; }
  // دمج خطوات التراجع في خطوة واحدة
  const first = undoStack[stack]; undoStack.length = stack; undoStack.push(first);
  nlpPending = null;
  commit();
  toast(op === 'missed' ? 'أُضيفت إلى رصيد الفوائت. يمكنك قضاؤها متى استطعت.' : 'تقبّل الله منك.', true);
}

// ═════════ سجل رحلتي ═════════
function viewLog() {
  const t = today();
  const rd = reviewDate || t;
  let html = header('سجل رحلتي') + `<h1>سجل رحلتي</h1>`;
  const ranges = [['اليوم', t, t], ['هذا الأسبوع', E.weekStart(t), t], ['هذا الشهر', E.monthStart(t), t]];
  const prayedCount = (a, b) => { let c = 0; for (const [d, v] of Object.entries(state.days)) if (E.isValidDate(d) && E.cmpDate(d, a) >= 0 && E.cmpDate(d, b) <= 0) c += Object.values(v).filter(x => x === 'prayed').length; return c; };
  html += `<section class="card"><h2>ملخص الإنجاز</h2>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;text-align:center">
    <thead><tr><th></th>${ranges.map(r => `<th class="small">${r[0]}</th>`).join('')}</tr></thead><tbody>
    <tr><td class="small" style="text-align:right">صلوات قضاء</td>${ranges.map(r => `<td><b>${n(E.sumRange(state.log, 'qada', r[1], r[2]))}</b></td>`).join('')}</tr>
    <tr><td class="small" style="text-align:right">فروض حاضرة سجّلت أنك صليتها</td>${ranges.map(r => `<td><b>${n(prayedCount(r[1], r[2]))}</b></td>`).join('')}</tr>
    <tr><td class="small" style="text-align:right">فوائت جديدة</td>${ranges.map(r => `<td><b>${n(E.sumRange(state.log, 'missed', r[1], r[2]))}</b></td>`).join('')}</tr>
    </tbody></table></div><p class="hint">الفروض الحاضرة تُحسب عندما تضغط «صليت» بجوار الصلاة في «صلوات اليوم» أو في مراجعة الأيام.</p></section>`;

  // مراجعة يوم سابق
  html += `<section class="card"><div class="card-h"><h2>مراجعة صلوات يوم</h2></div>
    ${dateField('review', rd, { label: 'اختر اليوم' })}
    <p class="small muted" style="margin:6px 0 10px">${esc(fmtDay(rd))}. عدم التسجيل لا يعني أن الصلاة فاتتك.</p>
    <div class="prayers">${PRAYERS.map(p => prayerRow(rd, p, timesFor(rd), new Date())).join('')}</div></section>`;

  // العمليات
  const entries = [...state.log].sort((a, b) => E.cmpDate(b.date, a.date) || (b.ts || 0) - (a.ts || 0));
  html += `<section class="card"><h2>العمليات المسجلة</h2>`;
  if (!entries.length) html += '<p class="muted">لم تسجل أي عملية بعد. أول خطوة تبدأ من الرئيسية.</p>';
  let lastDay = '';
  for (const e of entries.slice(0, logLimit)) {
    if (e.date !== lastDay) { html += `<div class="day-h">${esc(fmtDay(e.date))}</div>`; lastDay = e.date; }
    const kind = e.kind === 'qada' ? '<span class="pill slate">قضاء</span>' : '<span class="pill tc">فائتة جديدة</span>';
    html += `<div class="entry"><div>${kind} <b>${PRAYER_NAMES[e.prayer]} × ${n(e.count)}</b>${e.src === 'daily' ? ' <span class="small muted">(من صلوات اليوم)</span>' : ''}</div>
      <div class="row" style="gap:4px"><button class="btn xs ghost" data-a="edit-entry" data-id="${e.id}">تعديل</button><button class="btn xs ghost" data-a="del-entry" data-id="${e.id}" aria-label="حذف">حذف</button></div></div>`;
  }
  if (entries.length > logLimit) html += `<button class="btn ghost block" style="margin-top:10px" data-a="more-log">عرض المزيد</button>`;
  html += `</section>`;
  return html;
}

function editEntry(id) {
  const e = state.log.find(x => x.id === id); if (!e) return;
  const linked = !!e.ref;
  modal(`<h2>تعديل العملية</h2>
    ${linked ? '<p class="small muted">هذه العملية مرتبطة بحالة صلاة حاضرة. لتغييرها، عدّل حالة الصلاة من «مراجعة صلوات يوم».</p>' : ''}
    <label class="f">الصلاة</label><select class="inp" id="ee-p" ${linked ? 'disabled' : ''}>${PRAYERS.map(p => `<option value="${p}" ${p === e.prayer ? 'selected' : ''}>${PRAYER_NAMES[p]}</option>`).join('')}</select>
    <label class="f">العدد</label><input class="inp num" id="ee-c" type="number" inputmode="numeric" min="1" max="500" value="${e.count}" ${linked ? 'disabled' : ''}>
    <label class="f">التاريخ</label>${dateField('ee-d', e.date, { label: 'التاريخ', disabled: linked })}
    <p class="err" id="ee-err"></p>
    <div class="btn-row"><button class="btn" data-m="save" ${linked ? 'disabled' : ''}>حفظ</button><button class="btn ghost" data-m="cancel">إلغاء</button></div>`,
  (a, _b, d) => {
    if (a !== 'save') return closeModal();
    const p = d.querySelector('#ee-p').value, c = E.clampInt(d.querySelector('#ee-c').value), dt = d.querySelector('#ee-d').value;
    const err = d.querySelector('#ee-err');
    if (!c) { err.textContent = 'أدخل عددًا صحيحًا أكبر من صفر.'; return; }
    if (!E.isValidDate(dt) || E.cmpDate(dt, today()) > 0) { err.textContent = 'التاريخ غير صحيح أو في المستقبل.'; return; }
    const log = state.log.map(x => x.id === id ? { ...x, prayer: p, count: c, date: dt } : x);
    if (!E.validateLog(state.initial, log)) { err.textContent = 'هذا التعديل سيجعل الرصيد أقل من صفر.'; return; }
    undoStack.push({ log: state.log, days: state.days });
    state.log = log; closeModal(); commit(); toast('تم حفظ التعديل.', true);
  });
}
async function delEntry(id) {
  const e = state.log.find(x => x.id === id); if (!e) return;
  if (e.ref) {
    const [d, p] = e.ref.split(':');
    if (!await confirmBox('حذف العملية', `هذه العملية مرتبطة بحالة صلاة ${PRAYER_NAMES[p]} يوم ${esc(fmtDay(d))}. سيتم إلغاء تسجيل حالة هذه الصلاة. هل تريد المتابعة؟`, 'حذف')) return;
    if (setDayStatus(d, p, null)) { commit(); toast('تم الحذف.', true); }
    return;
  }
  if (!await confirmBox('حذف العملية', `حذف ${PRAYER_NAMES[e.prayer]} × ${n(e.count)} (${e.kind === 'qada' ? 'قضاء' : 'فائتة'})؟`, 'حذف')) return;
  const log = state.log.filter(x => x.id !== id);
  if (!E.validateLog(state.initial, log)) { toast('لا يمكن الحذف لأن الرصيد سيصبح أقل من صفر.'); return; }
  undoStack.push({ log: state.log, days: state.days });
  state.log = log; commit(); toast('تم الحذف.', true);
}

// ═════════ خطتي ═════════
function viewPlan() {
  const t = today();
  const b = balances();
  const done = E.doneOn(state.log, t);
  const birth = state.profile.birthDate;
  let html = header('خطتي') + `<h1>خطتي</h1>`;
  html += `<p class="muted">اختر الخطة التي تقدر على الاستمرار عليها. يمكنك تغييرها في أي وقت دون أن تفقد شيئًا من تقدمك.</p>`;
  if (b.totalRemaining <= 0) html += `<div class="card soft"><p class="msg" style="margin:0">لا يوجد رصيد متبقٍ حاليًا. الحمد لله.</p></div>`;
  html += `<div class="choices" role="radiogroup" aria-label="خطط القضاء">`;
  for (const pl of E.PRESET_PLANS) html += planOption(pl, b, done, t, birth);
  const cur = state.plan;
  const isCustom = !E.PRESET_PLANS.some(p => p.type === cur.type && (cur.type === 'perFard' ? p.k === cur.k : p.n === cur.n));
  if (isCustom) html += planOption({ ...cur, label: E.planLabel(cur) + ' (مخصصة)' }, b, done, t, birth);
  html += `</div>`;
  html += `<details class="fold" ${isCustom ? 'open' : ''}><summary>خطة مخصصة</summary>
    <form data-f="custom-plan"><div class="row"><select class="inp grow" name="type"><option value="perFard">صلوات قضاء مع كل فرض حاضر</option><option value="daily">صلوات قضاء يوميًا (إجمالي)</option></select>
    <input class="inp num" name="v" type="number" inputmode="numeric" min="1" max="100" value="${cur.type === 'perFard' ? cur.k : cur.n}" aria-label="العدد"></div>
    <button class="btn slate block" style="margin-top:10px">اعتماد الخطة المخصصة</button></form></details>`;

  // التقدير الأولي
  const a = state.assumptions;
  html += `<section class="card"><div class="card-h"><h2>التقدير الأولي</h2></div>
    <div class="counts">${PRAYERS.map(p => `<div><b>${n(state.initial[p])}</b><span>${PRAYER_SHORT[p]}</span></div>`).join('')}</div>
    <p class="small muted" style="margin:8px 0">الإجمالي: ${n(PRAYERS.reduce((s, p) => s + state.initial[p], 0))} صلاة. أُضيف بعدها ${n(b.totalAdded)} من صلوات اليوم، وقضيت ${n(b.totalDone)}.</p>
    ${a?.lines?.length ? `<p style="margin:10px 0 0"><b>الافتراضات التي بُني عليها الحساب:</b></p><ul class="assume">${a.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
    <div class="btn-row" style="margin-top:12px"><button class="btn ghost sm" data-a="recalc">إعادة الحساب</button><button class="btn ghost sm" data-a="edit-initial">تعديل الأعداد يدويًا</button></div></section>`;
  html += `<a class="card soft" href="#sharia" style="display:block;text-decoration:none"><h3 style="margin:0">الأساس الشرعي للأداة ←</h3><p class="small muted" style="margin:4px 0 0">الأحكام التي بُنيت عليها الأداة ومصادرها</p></a>`;
  return html;
}
function planOption(pl, b, done, t, birth) {
  const proj = E.projectFinish(pl, b.remaining, done, t);
  const sel = state.plan.type === pl.type && (pl.type === 'perFard' ? state.plan.k === pl.k : state.plan.n === pl.n);
  let d = '';
  if (proj && !proj.done) {
    d = `${arCount(E.planDailyTotal(pl), PRAYERS_W)} يوميًا · تنتهي في <b>${fmtDate(proj.finishDate)}</b> (بعد ${durText(t, proj.finishDate)})`;
    if (E.isValidDate(birth)) d += ` · عمرك حينها ${arCount(E.ageOn(birth, proj.finishDate), YEARS)}`;
  } else if (proj?.done) d = 'لا يوجد رصيد متبقٍ';
  return `<button class="plan" role="radio" aria-checked="${sel}" data-a="set-plan" data-type="${pl.type}" data-v="${pl.type === 'perFard' ? pl.k : pl.n}">
    <span class="t">${esc(pl.label)}</span>${sel ? '<span class="pill tc">خطتي الحالية</span>' : '<span></span>'}<span class="d">${d}</span></button>`;
}
function editInitial() {
  modal(`<h2>تعديل التقدير الأولي</h2><p class="small muted">عدّل عدد الصلوات الفائتة المقدّرة قبل بداية رحلتك. لن يتأثر سجل ما قضيته.</p>
    ${PRAYERS.map(p => `<div class="row" style="margin:6px 0"><label class="grow" for="ei-${p}">${PRAYER_NAMES[p]}</label><input class="inp num" id="ei-${p}" type="number" inputmode="numeric" min="0" value="${state.initial[p]}"></div>`).join('')}
    <p class="err" id="ei-err"></p><div class="btn-row"><button class="btn" data-m="save">حفظ</button><button class="btn ghost" data-m="cancel">إلغاء</button></div>`,
  (a, _b, d) => {
    if (a !== 'save') return closeModal();
    const init = {}; for (const p of PRAYERS) init[p] = E.clampInt(d.querySelector('#ei-' + p).value);
    if (!E.validateLog(init, state.log)) { d.querySelector('#ei-err').textContent = 'لا يمكن أن يكون التقدير أقل مما قضيته بالفعل من هذه الصلاة.'; return; }
    state.initial = init;
    state.assumptions = { ...(state.assumptions || {}), lines: [...(state.assumptions?.lines || []).filter(l => !l.startsWith('عُدّلت')), `عُدّلت الأعداد يدويًا في ${fmtDate(today())}.`] };
    closeModal(); commit(); toast('تم تحديث التقدير الأولي.');
  });
}

// ═════════ الأساس الشرعي ═════════
function viewSharia() {
  return header('الأساس الشرعي') + `<a href="#plan" class="linkbtn">→ رجوع إلى خطتي</a><h1>الأساس الشرعي للأداة</h1><section class="card">${SHARIA_HTML}</section>`;
}

// ═════════ الإعدادات ═════════
function viewSettings() {
  const s = state.settings, loc = state.location;
  let html = header('الإعدادات') + `<h1>الإعدادات</h1>`;
  html += `<section class="card"><h2>بياناتك</h2><form data-f="profile">
    <label class="f" for="pf-name">الاسم أو الاسم المستعار (اختياري)</label><input id="pf-name" class="inp" name="name" value="${esc(state.profile.name)}" maxlength="40">
    <label class="f">تاريخ الميلاد (اختياري)</label>${dateField('pf-birth', state.profile.birthDate, { label: 'تاريخ الميلاد', name: 'birth' })}
    <p class="hint">يُستخدم لحساب عمرك المتوقع عند الانتهاء فقط.</p>
    <button class="btn slate" style="margin-top:10px">حفظ</button></form></section>`;

  html += `<section class="card" id="loc"><h2>الموقع ومواقيت الصلاة</h2>
    <p>${loc ? `الموقع الحالي: <b>${esc(loc.name)}</b> · ${esc(METHODS[loc.method] || '')}` : 'لم يُحدد موقع بعد.'}</p>
    ${locationPicker(loc)}
    ${loc ? `<label class="f" for="st-method">طريقة الحساب</label><select id="st-method" class="inp" data-a="set-method">${Object.entries(METHODS).map(([k, v]) => `<option value="${k}" ${loc.method === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label class="f" for="st-madhab">وقت العصر</label><select id="st-madhab" class="inp" data-a="set-madhab"><option value="shafi" ${loc.madhab !== 'hanafi' ? 'selected' : ''}>الجمهور (ظل الشيء مثله)</option><option value="hanafi" ${loc.madhab === 'hanafi' ? 'selected' : ''}>الحنفية (ظل الشيء مثلاه)</option></select>
    <p class="hint">المواقيت تُحسب على جهازك فلكيًا. إذا وجدت فرقًا بسيطًا عن تقويم مسجدك، اختر طريقة الحساب المعتمدة في بلدك.</p>` : ''}
  </section>`;

  html += `<section class="card"><h2>النسخ الاحتياطي ونقل التقدم</h2>
    <p class="small">بياناتك محفوظة على هذا الجهاز وفي هذا المتصفح فقط. إذا مسحت بيانات المتصفح أو فقدت جهازك، فقد تفقد تقدمك ما لم تحتفظ بنسخة احتياطية.</p>
    <p class="small muted">آخر نسخة احتياطية: ${s.lastBackup ? fmtDate(s.lastBackup) : 'لم تُحفظ بعد'}</p>
    <div class="btn-row"><button class="btn slate" data-a="export">تنزيل نسخة احتياطية</button>
    <label class="btn ghost" for="imp" tabindex="0">استيراد نسخة احتياطية</label><input id="imp" type="file" accept=".json,application/json" data-a="import" hidden></div>
    <p class="hint">للنقل إلى جهاز آخر: نزّل النسخة هنا، ثم افتح الأداة على الجهاز الآخر واختر «استيراد نسخة احتياطية».</p>
    <label class="f" for="bk-every">التذكير بعمل نسخة احتياطية</label>
    <select id="bk-every" class="inp" data-a="backup-every">${[[0, 'بدون تذكير'], [7, 'كل أسبوع'], [14, 'كل أسبوعين'], [30, 'كل شهر']].map(([v, l]) => `<option value="${v}" ${s.backupEveryDays === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
  </section>`;

  html += `<section class="card"><h2>العرض</h2><div class="seg" role="group" aria-label="حجم الخط">
    <button data-a="font" data-v="1" aria-pressed="${s.fontScale <= 1}">خط عادي</button><button data-a="font" data-v="1.15" aria-pressed="${s.fontScale > 1}">خط كبير</button></div></section>`;

  html += `<section class="card"><h2>إضافة الأداة إلى الشاشة الرئيسية</h2>
    <p class="small"><b>أندرويد (Chrome):</b> افتح قائمة المتصفح ⋮ ثم «إضافة إلى الشاشة الرئيسية» أو «تثبيت التطبيق».</p>
    <p class="small"><b>آيفون (Safari):</b> اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية». ننصح بذلك على آيفون لأن Safari قد يحذف بيانات المواقع غير المستخدمة لفترة طويلة.</p>
    <button class="btn ghost sm" data-a="share-link">مشاركة رابط الأداة</button></section>`;

  html += `<section class="card"><h2>الخصوصية</h2>
    <p class="small">لا نجمع أي بيانات. لا توجد حسابات ولا إعلانات ولا أدوات تتبع. كل ما تسجله يبقى على جهازك، والمواقيت تُحسب على جهازك دون إرسال موقعك لأي جهة.</p>
    <a href="#sharia" class="linkbtn">الأساس الشرعي للأداة</a></section>`;

  html += `<section class="card"><h2>حذف البيانات</h2><p class="small">سيُحذف كل شيء من هذا الجهاز نهائيًا: التقدير والسجل والإنجازات.</p>
    <button class="btn danger" data-a="wipe">حذف كل البيانات</button></section>`;
  html += `<p class="small muted" style="text-align:center">خُطى | رحلة القضاء · كل صلاة خطوة، وكل خطوة تقرّبك.</p>`;
  return html;
}

function locationPicker(loc) {
  const groups = {};
  for (const c of CITIES) (groups[c.country] ||= []).push(c);
  return `<div class="btn-row" style="margin:8px 0"><button class="btn slate" data-a="geo">استخدم موقعي الحالي</button></div>
    <label class="f" for="city">أو اختر مدينتك</label>
    <select id="city" class="inp" data-a="city"><option value="">— اختر المدينة —</option>
    ${Object.entries(groups).map(([g, cs]) => `<optgroup label="${g}">${cs.map(c => `<option value="${c.name}" ${loc?.name === c.name ? 'selected' : ''}>${c.name}</option>`).join('')}</optgroup>`).join('')}</select>
    <p class="hint">إذن الموقع يُستخدم لحساب المواقيت على جهازك فقط.</p>`;
}

function haversine(a, b) {
  const R = 6371, toR = x => x * Math.PI / 180;
  const dLat = toR(b.lat - a.lat), dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function cityLoc(c) { return { name: c.name, lat: c.lat, lng: c.lng, tz: c.tz, method: c.method, madhab: state?.location?.madhab || 'shafi' }; }
function guessCityByTz() {
  const dtz = deviceTz();
  return CITIES.find(c => c.tz === dtz) || null;
}
function useGeo(after) {
  if (!navigator.geolocation) { toast('المتصفح لا يدعم تحديد الموقع. اختر مدينتك من القائمة.'); return; }
  toast('جارٍ تحديد موقعك…');
  navigator.geolocation.getCurrentPosition(pos => {
    const p = { lat: +pos.coords.latitude.toFixed(4), lng: +pos.coords.longitude.toFixed(4) };
    let near = null, dist = Infinity;
    for (const c of CITIES) { const d = haversine(p, c); if (d < dist) { dist = d; near = c; } }
    const method = near && dist < 800 ? near.method : 'MuslimWorldLeague';
    const loc = { name: near && dist < 60 ? `موقعي (قرب ${near.name})` : 'موقعي الحالي', lat: p.lat, lng: p.lng, tz: deviceTz(), method, madhab: state?.location?.madhab || 'shafi' };
    after(loc);
  }, () => toast('لم نتمكن من تحديد موقعك. اختر مدينتك من القائمة.'), { enableHighAccuracy: false, timeout: 15000, maximumAge: 3600000 });
}

// ═════════ النسخ الاحتياطي ═════════
async function doExport() {
  const json = S.exportBackup(state);
  const name = `khuta-qadaa-backup-${today()}.json`;
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  state.settings.lastBackup = today(); persist(); render();
  toast('تم تنزيل النسخة الاحتياطية. احتفظ بها في مكان آمن.');
}
async function doImport(file) {
  try {
    const text = await file.text();
    const data = S.parseBackup(text);
    const b = E.computeBalances(data.initial, data.log);
    const ok = await confirmBox('استيراد نسخة احتياطية', `ستحل هذه النسخة محل البيانات الحالية على هذا الجهاز.<br>تحتوي على: ${n(b.totalDone)} صلاة قضاء مسجلة، والمتبقي ${n(b.totalRemaining)}.`, 'استيراد');
    if (!ok) return;
    state = data; S.save(state); undoStack = []; wiz = null;
    location.hash = '#home'; render(); toast('تمت استعادة رحلتك بنجاح.');
  } catch (e) { toast(e.message || 'تعذّر قراءة الملف.'); }
}

// ═════════ معالج الإعداد ═════════
function startWizard(mode = 'new') {
  const end = mode === 'recalc' && state?.assumptions?.calcEnd ? state.assumptions.calcEnd : E.addDays(today(), -1);
  wiz = {
    mode, step: mode === 'recalc' ? 'birth' : 'welcome', hist: [],
    d: {
      name: state?.profile?.name || '', birth: state?.profile?.birthDate || '', calcEnd: end,
      basis: '', bulughAge: '', bulughMode: 'lunar15', bulughDate: '', customDate: '', durY: '', durM: '',
      direct: E.zeroCounts(), directMode: 'each', directTotal: '',
      commit: 'all', exY: '', exM: '', exD: '', pctAll: 50, pct: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
      periods: [], exempt: 'no', exMonthly: '', exOther: '', exIslamY: '', exIslamM: '',
      plan: state?.plan || { type: 'perFard', k: 1 }, loc: state?.location || null,
    },
  };
  render();
}
const STEP_ORDER = ['welcome', 'name', 'birth', 'basis', 'basisDetail', 'commit', 'commitDetail', 'exempt', 'result', 'plan', 'location'];
function nextStep(cur) {
  const d = wiz.d; const i = STEP_ORDER.indexOf(cur);
  for (let j = i + 1; j < STEP_ORDER.length; j++) {
    const s = STEP_ORDER[j];
    if (s === 'basisDetail' && d.basis === 'age10') continue;
    if ((s === 'commit' || s === 'commitDetail' || s === 'exempt') && d.basis === 'direct') continue;
    if (s === 'commitDetail' && d.commit === 'all') continue;
    if ((s === 'plan' || s === 'location') && wiz.mode === 'recalc') continue;
    return s;
  }
  return null;
}
function wizStartDate() {
  const d = wiz.d;
  if (d.basis === 'bulugh') {
    if (d.bulughMode === 'date') return d.bulughDate;
    if (!E.isValidDate(d.birth)) return '';
    if (d.bulughMode === 'age') return E.addYears(d.birth, E.clampInt(d.bulughAge));
    return E.addLunarYears(d.birth, 15);
  }
  if (d.basis === 'age10') return E.isValidDate(d.birth) ? E.addYears(d.birth, 10) : '';
  if (d.basis === 'custom') return d.customDate;
  if (d.basis === 'duration') return E.startFromDuration(d.calcEnd, d.durY, d.durM);
  return '';
}
function wizCompute() {
  const d = wiz.d;
  const lines = [];
  if (d.basis === 'direct') {
    let direct = { ...d.direct };
    if (d.directMode === 'total') { const t = E.clampInt(d.directTotal); const each = Math.floor(t / 5), r = t % 5; PRAYERS.forEach((p, i) => direct[p] = each + (i < r ? 1 : 0)); }
    lines.push('أدخلت عدد الصلوات الفائتة مباشرة.');
    const res = E.estimateMissed({ direct });
    return { ...res, lines, start: '', end: d.calcEnd };
  }
  const start = wizStartDate();
  const end = d.calcEnd;
  const basisTxt = { bulugh: 'تاريخ البلوغ', age10: 'تمام عشر سنوات (احتياطًا)', custom: 'تاريخ حددته', duration: 'مدة حددتها' }[d.basis];
  lines.push(`بداية الحساب: ${fmtDate(start)} (${basisTxt}).`);
  lines.push(`نهاية الحساب: ${fmtDate(end)} (آخر يوم مكتمل قبل بداية رحلتك).`);
  let excludeDays = 0, prayedPct = E.zeroCounts(), periods = [];
  if (d.commit === 'exclude') { excludeDays = E.durationToDays(d.exY, d.exM, d.exD); lines.push(`استُبعدت مدة كنت ملتزمًا فيها: ${n(excludeDays)} يومًا تقريبًا.`); }
  if (d.commit === 'intermittent') { for (const p of PRAYERS) prayedPct[p] = +d.pctAll; lines.push(`كنت تصلي تقريبًا ${n(+d.pctAll)}٪ من الصلوات.`); }
  if (d.commit === 'perPrayer') { prayedPct = { ...d.pct }; lines.push('نسبة محافظتك على كل صلاة: ' + PRAYERS.map(p => `${PRAYER_SHORT[p]} ${n(+d.pct[p])}٪`).join('، ') + '.'); }
  if (d.commit === 'periods') {
    periods = d.periods.map(pr => ({ from: pr.from, to: pr.to, pct: Object.fromEntries(PRAYERS.map(p => [p, +pr.pct])) }));
    lines.push(`قسّمت المدة إلى ${n(periods.length)} فترات بنسب التزام مختلفة، وما خارجها اعتُبر فائتًا.`);
  }
  if (d.commit === 'all') lines.push('احتُسبت جميع الصلوات في هذه الفترة.');
  let exemptDays = 0;
  if (d.exempt === 'yes') {
    const D = E.isValidDate(start) ? E.daysBetweenInclusive(start, end) : 0;
    const islamDays = E.durationToDays(d.exIslamY, d.exIslamM, 0);
    const monthly = Math.min(15, E.clampInt(d.exMonthly));
    exemptDays = islamDays + E.clampInt(d.exOther) + Math.round(monthly * Math.max(0, D - islamDays) / 30.436875);
    lines.push(`استُبعدت أيام لم تكن الصلاة واجبة فيها: ${n(exemptDays)} يومًا تقريبًا.`);
  }
  const res = E.estimateMissed({ startDate: start, endDate: end, excludeDays, exemptDays, prayedPct, periods });
  if (res.totalDays) lines.splice(2, 0, `مدة الحساب: ${n(res.totalDays)} يومًا.`);
  return { ...res, lines: [...lines, ...res.warnings], start, end };
}

function wizStepsDots() {
  const all = ['name', 'birth', 'basis', 'commit', 'exempt', 'result', 'plan', 'location'];
  const cur = wiz.step.replace('Detail', '');
  const idx = all.indexOf(cur === 'basisDetail' ? 'basis' : cur);
  return `<div class="steps" aria-hidden="true">${all.map((_, i) => `<i class="${i < idx ? 'on' : ''} ${i === idx ? 'cur' : ''}"></i>`).join('')}</div>`;
}
function choice(name, val, cur, t, d) {
  return `<button type="button" class="choice" role="radio" aria-checked="${cur === val}" data-a="wset" data-k="${name}" data-v="${val}"><span class="dot"></span><span><span class="t">${t}</span>${d ? `<span class="d">${d}</span>` : ''}</span></button>`;
}
function numIn(k, v, label, max = 100) {
  return `<label class="small" style="display:inline-flex;flex-direction:column;gap:4px">${label}<input class="inp num" type="number" inputmode="numeric" min="0" max="${max}" data-w="${k}" value="${esc(v)}"></label>`;
}
function pctSel(k, v) {
  return `<select class="inp" data-w="${k}" style="max-width:220px">${[[0, 'لم أكن أصليها'], [25, 'نادرًا (25٪)'], [50, 'أحيانًا (50٪)'], [75, 'غالبًا (75٪)'], [100, 'دائمًا (100٪)']].map(([x, l]) => `<option value="${x}" ${+v === x ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}

function renderWizard() {
  if (!wiz) startWizard('new');
  const d = wiz.d, t = today();
  let body = '', nextLabel = 'التالي', canNext = true, err = '';
  switch (wiz.step) {
    case 'welcome':
      $app.innerHTML = `<div class="wiz"><div class="hero"><svg class="arch" viewBox="0 0 100 130">${LOGO.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg>
        <div class="word">خُطى</div><div class="tag">رحلة القضاء · كل صلاة خطوة، وكل خطوة تقرّبك.</div>
        <p class="intro">${INTRO}</p>
        <button class="btn block" data-a="wnext" style="max-width:360px;margin:0 auto">ابدأ رحلتك</button>
        <p class="small muted" style="margin-top:14px">مجانية، بدون حساب، وبياناتك تبقى على جهازك.</p>
        <button class="linkbtn small" data-a="import-start">عندي نسخة احتياطية</button><input id="imp0" type="file" accept=".json,application/json" data-a="import" hidden></div></div>`;
      return;
    case 'name':
      body = `<h2>بماذا تحب أن نناديك؟</h2><p class="muted">اختياري، ويظهر في رسالة الترحيب فقط.</p>
        <input class="inp" data-w="name" value="${esc(d.name)}" placeholder="الاسم أو الاسم المستعار" maxlength="40">`;
      nextLabel = d.name ? 'التالي' : 'تخطّي';
      break;
    case 'birth': {
      body = `<h2>تاريخ ميلادك</h2><p class="muted">يساعدنا على حساب تاريخ بداية التكليف. اكتب التاريخ الميلادي.</p>
        ${dateField('w:birth', d.birth, { label: 'تاريخ الميلاد' })}`;
      if (E.isValidDate(d.birth) && E.cmpDate(d.birth, t) <= 0) {
        body += `<div class="card soft" style="margin-top:12px"><p style="margin:0">عمرك الآن: <b>${arCount(E.ageOn(d.birth, t), YEARS)}</b></p>
          <p style="margin:0">أتممت عشر سنوات في: <b>${fmtDate(E.addYears(d.birth, 10))}</b></p>
          <p style="margin:0">أتممت خمس عشرة سنة هجرية تقريبًا في: <b>${fmtDate(E.addLunarYears(d.birth, 15))}</b></p>
          <p class="small muted" style="margin:6px 0 0">تاريخ اليوم: ${fmtDate(t)}</p></div>`;
      } else if (d.birth === 'invalid') { err = 'هذا التاريخ غير موجود في التقويم، راجع اليوم والشهر.'; canNext = false; }
      else if (d.birth) { err = 'تاريخ الميلاد لا يمكن أن يكون بعد اليوم.'; canNext = false; }
      body += `<button class="linkbtn small" data-a="wset" data-k="birth" data-v="" style="margin-top:8px">لا أريد إدخال تاريخ الميلاد</button>`;
      nextLabel = d.birth ? 'التالي' : 'متابعة بدون تاريخ الميلاد';
      if (E.isValidDate(d.birth) && E.cmpDate(d.birth, '1900-01-01') < 0) { err = 'راجع سنة الميلاد.'; canNext = false; }
      break;
    }
    case 'basis': {
      const hasBirth = E.isValidDate(d.birth);
      body = `<h2>من أي تاريخ تريد أن نحسب؟</h2><div class="choices" role="radiogroup">
        ${hasBirth ? choice('basis', 'bulugh', d.basis, 'من تاريخ البلوغ الشرعي', 'وهو الأصل في وجوب الصلاة.') : ''}
        ${hasBirth ? choice('basis', 'age10', d.basis, `من تمام عشر سنوات (احتياطًا) — ${fmtDate(E.addYears(d.birth, 10))}`, 'ليست واجبة قبل البلوغ، لكن بعض الناس يختارها احتياطًا.') : ''}
        ${choice('basis', 'custom', d.basis, 'من تاريخ آخر أحدده', '')}
        ${choice('basis', 'duration', d.basis, 'عدد سنوات أو أشهر معينة', 'مثل: آخر 10 سنوات.')}
        ${choice('basis', 'direct', d.basis, 'أعرف عدد الصلوات الفائتة', 'أدخل العدد مباشرة.')}</div>
        <a class="linkbtn small" href="#sharia" data-a="peek-sharia">ما الفرق بين البلوغ وعشر سنوات؟</a>`;
      canNext = !!d.basis;
      break;
    }
    case 'basisDetail':
      if (d.basis === 'bulugh') {
        body = `<h2>تاريخ البلوغ</h2><p class="muted small">البلوغ يُعرف بعلاماته الطبيعية. فإن لم تعرف وقته، فقول جمهور الفقهاء أنه يكون بتمام خمس عشرة سنة.</p>
          <div class="choices" role="radiogroup">
          ${choice('bulughMode', 'lunar15', d.bulughMode, 'لا أعرف بدقة: احسب من تمام 15 سنة هجرية', E.isValidDate(d.birth) ? fmtDate(E.addLunarYears(d.birth, 15)) : '')}
          ${choice('bulughMode', 'age', d.bulughMode, 'أعرف سني تقريبًا عند البلوغ', '')}
          ${choice('bulughMode', 'date', d.bulughMode, 'أعرف التاريخ', '')}</div>`;
        if (d.bulughMode === 'age') body += `<div class="row">${numIn('bulughAge', d.bulughAge, 'السن بالسنوات', 25)}</div>`;
        if (d.bulughMode === 'date') body += `${dateField('w:bulughDate', d.bulughDate, { label: 'تاريخ البلوغ' })}`;
        if (d.bulughMode === 'age' && !(E.clampInt(d.bulughAge) >= 8 && E.clampInt(d.bulughAge) <= 25)) { canNext = false; if (d.bulughAge !== '') err = 'أدخل سنًا بين 8 و25.'; }
        if (d.bulughMode === 'date' && !E.isValidDate(d.bulughDate)) canNext = false;
      } else if (d.basis === 'custom') {
        body = `<h2>من أي تاريخ نبدأ؟</h2>${dateField('w:customDate', d.customDate, { label: 'تاريخ البداية' })}`;
        canNext = E.isValidDate(d.customDate);
      } else if (d.basis === 'duration') {
        body = `<h2>كم المدة التي تريد حسابها؟</h2><p class="muted small">تنتهي المدة بنهاية يوم أمس.</p><div class="row">${numIn('durY', d.durY, 'سنوات', 90)}${numIn('durM', d.durM, 'أشهر', 11)}</div>`;
        canNext = E.clampInt(d.durY) + E.clampInt(d.durM) > 0;
      } else if (d.basis === 'direct') {
        body = `<h2>عدد الصلوات الفائتة</h2><div class="seg" role="group"><button data-a="wset" data-k="directMode" data-v="each" aria-pressed="${d.directMode === 'each'}">لكل صلاة</button><button data-a="wset" data-k="directMode" data-v="total" aria-pressed="${d.directMode === 'total'}">إجمالي</button></div>`;
        if (d.directMode === 'each') body += PRAYERS.map(p => `<div class="row" style="margin:8px 0"><span class="grow">${PRAYER_NAMES[p]}</span><input class="inp num" type="number" inputmode="numeric" min="0" data-w="direct.${p}" value="${d.direct[p] || ''}" aria-label="${PRAYER_NAMES[p]}"></div>`).join('');
        else body += `<div class="row" style="margin-top:10px">${numIn('directTotal', d.directTotal, 'إجمالي الصلوات', 200000)}</div><p class="hint">سيُوزّع العدد بالتساوي على الصلوات الخمس.</p>`;
      }
      if (['bulugh', 'custom', 'duration'].includes(d.basis) && canNext) {
        const s = wizStartDate();
        if (E.isValidDate(s)) {
          if (E.cmpDate(s, d.calcEnd) > 0) { err = 'تاريخ البداية بعد يوم أمس، فلا توجد أيام سابقة للحساب.'; canNext = false; }
          else if (E.isValidDate(d.birth) && E.cmpDate(s, d.birth) < 0) { err = 'تاريخ البداية قبل تاريخ الميلاد.'; canNext = false; }
          else body += `<p class="small muted" style="margin-top:10px">سنحسب من ${fmtDate(s)} حتى ${fmtDate(d.calcEnd)}.</p>`;
        }
      }
      break;
    case 'commit':
      body = `<h2>كيف كانت محافظتك على الصلاة في هذه الفترة؟</h2><p class="muted small">أجب بما يغلب على ظنك، ويمكنك تعديل التقدير لاحقًا.</p><div class="choices" role="radiogroup">
        ${choice('commit', 'all', d.commit, 'لم أكن أصلي طوال هذه الفترة', 'نحسب جميع الصلوات.')}
        ${choice('commit', 'exclude', d.commit, 'كنت ملتزمًا مدة معينة', 'مثل: صليت 5 سنوات من الـ 15.')}
        ${choice('commit', 'intermittent', d.commit, 'كنت أصلي بشكل متقطع', 'نقدّر نسبة ما كنت تصليه.')}
        ${choice('commit', 'perPrayer', d.commit, 'كنت أحافظ على صلوات معينة دون غيرها', 'مثل: أصلي المغرب دائمًا والفجر نادرًا.')}
        ${choice('commit', 'periods', d.commit, 'مرت حياتي بفترات مختلفة من الالتزام', 'خيار متقدم: حدد فترات بتواريخها.')}</div>`;
      break;
    case 'commitDetail':
      if (d.commit === 'exclude') {
        body = `<h2>كم المدة التي كنت ملتزمًا فيها؟</h2><div class="row">${numIn('exY', d.exY, 'سنوات', 90)}${numIn('exM', d.exM, 'أشهر', 11)}${numIn('exD', d.exD, 'أيام', 31)}</div>`;
        canNext = E.clampInt(d.exY) + E.clampInt(d.exM) + E.clampInt(d.exD) > 0;
      } else if (d.commit === 'intermittent') {
        body = `<h2>كم كنت تصلي تقريبًا؟</h2><p class="muted small">من كل 10 صلوات، كم كنت تصلي في المتوسط؟</p>
          <input type="range" min="0" max="90" step="10" data-w="pctAll" value="${d.pctAll}" style="width:100%" aria-label="النسبة">
          <p class="msg" style="text-align:center">${n(+d.pctAll / 10)} من كل 10 صلوات (${n(+d.pctAll)}٪)</p>`;
      } else if (d.commit === 'perPrayer') {
        body = `<h2>محافظتك على كل صلاة</h2>${PRAYERS.map(p => `<div class="row" style="margin:8px 0;justify-content:space-between"><span><b>${PRAYER_NAMES[p]}</b></span>${pctSel('pct.' + p, d.pct[p])}</div>`).join('')}`;
      } else if (d.commit === 'periods') {
        const s = wizStartDate() || '';
        body = `<h2>فترات الالتزام</h2><p class="muted small">أضف الفترات التي كنت تصلي فيها كليًا أو جزئيًا. الأيام خارج هذه الفترات تُحسب فائتة.</p>`;
        d.periods.forEach((pr, i) => {
          body += `<div class="card soft" style="margin:8px 0;padding:12px"><div class="row"><div class="grow small">من${dateField(`w:periods.${i}.from`, pr.from, { label: 'بداية الفترة' })}</div>
            <div class="grow small">إلى${dateField(`w:periods.${i}.to`, pr.to, { label: 'نهاية الفترة' })}</div></div>
            <div class="row" style="margin-top:6px;justify-content:space-between">${pctSel(`periods.${i}.pct`, pr.pct)}<button class="linkbtn" data-a="wdel-period" data-i="${i}">حذف</button></div></div>`;
        });
        body += `<button class="btn ghost sm" data-a="wadd-period">+ إضافة فترة</button>`;
        const bad = d.periods.some(pr => !E.isValidDate(pr.from) || !E.isValidDate(pr.to) || E.cmpDate(pr.from, pr.to) > 0);
        if (bad) { canNext = false; err = 'تأكد أن لكل فترة تاريخ بداية ونهاية، وأن البداية قبل النهاية.'; }
        if (!d.periods.length) canNext = false;
      }
      break;
    case 'exempt':
      body = `<h2>هل مرت عليك أيام لم تكن الصلاة واجبة عليك فيها؟</h2>
        <p class="muted small">مثل أيام الحيض والنفاس، أو الفترة التي سبقت دخولك في الإسلام. هذه الأيام لا تُقضى صلواتها، فنستبعدها من الحساب. يكفي تقدير تقريبي.</p>
        <div class="choices" role="radiogroup">${choice('exempt', 'no', d.exempt, 'لا', '')}${choice('exempt', 'yes', d.exempt, 'نعم، أريد استبعاد بعض الأيام', '')}</div>`;
      if (d.exempt === 'yes') body += `<div class="row">${numIn('exMonthly', d.exMonthly, 'متوسط أيام متكررة كل شهر', 15)}${numIn('exOther', d.exOther, 'أيام أخرى إجمالًا', 99999)}</div>
        <p class="small" style="margin:12px 0 4px"><b>مدة ما قبل الإسلام (إن وجدت):</b></p><div class="row">${numIn('exIslamY', d.exIslamY, 'سنوات', 90)}${numIn('exIslamM', d.exIslamM, 'أشهر', 11)}</div>`;
      break;
    case 'result': {
      const r = wizCompute(); wiz.result = r;
      const total = PRAYERS.reduce((s, p) => s + r.counts[p], 0);
      body = `<h2>تقديرك</h2><div class="result-total"><div class="big">${n(total)}</div><div class="muted">صلاة فائتة مقدّرة</div></div>
        <div class="counts">${PRAYERS.map(p => `<div><b>${n(r.counts[p])}</b><span>${PRAYER_SHORT[p]}</span></div>`).join('')}</div>
        <p class="msg" style="margin-top:14px">لا تنشغل بكبر الرقم. هو تقدير تقريبي، والطريق يُقطع خطوة خطوة. ما يهم أن تبدأ وتستمر.</p>
        <details class="fold"><summary>الافتراضات التي بُني عليها الحساب</summary><ul class="assume">${r.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul><p class="small muted">يمكنك تعديلها لاحقًا من «خطتي».</p></details>
        <p class="small muted">هذا الحساب تقديري ولا يمثل فتوى شخصية. <a href="#sharia" data-a="peek-sharia">الأساس الشرعي</a></p>`;
      if (wiz.mode === 'recalc') {
        nextLabel = 'اعتماد التقدير الجديد';
        if (!E.validateLog(r.counts, state.log)) { err = 'التقدير الجديد أقل مما قضيته بالفعل من بعض الصلوات. راجع المدخلات.'; canNext = false; }
      } else nextLabel = 'اختر خطتك';
      break;
    }
    case 'plan': {
      const r = wiz.result;
      body = `<h2>اختر خطتك</h2><p class="muted small">اختر ما تقدر على الاستمرار عليه. يمكنك التغيير في أي وقت.</p><div class="choices" role="radiogroup">`;
      for (const pl of E.PRESET_PLANS) {
        const proj = E.projectFinish(pl, r.counts, E.zeroCounts(), t);
        const sel = d.plan.type === pl.type && (pl.type === 'perFard' ? d.plan.k === pl.k : d.plan.n === pl.n);
        let desc = proj && !proj.done ? `تنتهي في ${fmtDate(proj.finishDate)} (بعد ${durText(t, proj.finishDate)})` : 'لا يوجد رصيد';
        if (proj && !proj.done && E.isValidDate(d.birth)) desc += ` · عمرك حينها ${arCount(E.ageOn(d.birth, proj.finishDate), YEARS)}`;
        body += `<button type="button" class="choice" role="radio" aria-checked="${sel}" data-a="wplan" data-type="${pl.type}" data-v="${pl.type === 'perFard' ? pl.k : pl.n}"><span class="dot"></span><span><span class="t">${pl.label}</span><span class="d">${desc}</span></span></button>`;
      }
      body += `</div><p class="small muted">الخطة المخصصة متاحة لاحقًا من «خطتي».</p>`;
      break;
    }
    case 'location': {
      const guess = guessCityByTz();
      if (!d.loc && guess) d.loc = cityLoc(guess);
      body = `<h2>مواقيت الصلاة في مكانك</h2><p class="muted small">لنعرض لك «صلوات اليوم» بمواقيت مدينتك.</p>
        ${d.loc ? `<div class="card soft" style="margin:8px 0"><b>${esc(d.loc.name)}</b> · ${esc(METHODS[d.loc.method])}</div>` : ''}
        ${locationPicker(d.loc)}`;
      nextLabel = 'ابدأ رحلتي';
      break;
    }
  }
  const back = wiz.hist.length ? `<button class="btn ghost" data-a="wback">رجوع</button>` : (wiz.mode === 'recalc' ? `<button class="btn ghost" data-a="wcancel">إلغاء</button>` : '');
  $app.innerHTML = `<div class="wiz">${header(wiz.mode === 'recalc' ? 'إعادة الحساب' : 'رحلة القضاء')}${wizStepsDots()}<section class="card">${body}
    ${err ? `<p class="err" role="alert" style="margin-top:10px">${esc(err)}</p>` : ''}
    <div class="btn-row" style="margin-top:18px">${back}<button class="btn" data-a="wnext" ${canNext ? '' : 'disabled'}>${nextLabel}</button></div></section></div>`;
}

function wizNext() {
  const nx = nextStep(wiz.step);
  if (wiz.step === 'result' && !wiz.result) return;
  if (!nx) return finishWizard();
  wiz.hist.push(wiz.step); wiz.step = nx; render(); window.scrollTo(0, 0);
  const f = $app.querySelector('input:not([type=hidden]),select'); if (f && wiz.step === 'name') f.focus();
}
function finishWizard() {
  const d = wiz.d, r = wiz.result;
  if (!r) return;
  const assumptions = { basis: d.basis, start: r.start, calcEnd: d.calcEnd, lines: r.lines, input: JSON.parse(JSON.stringify({ ...d, loc: undefined, plan: undefined })) };
  if (wiz.mode === 'recalc') {
    state.initial = { ...r.counts }; state.assumptions = assumptions;
    if (E.isValidDate(d.birth)) state.profile.birthDate = d.birth;
    wiz = null; location.hash = '#plan'; commit(); toast('تم تحديث التقدير. لم يتأثر سجل ما قضيته.');
    return;
  }
  state = S.emptyState();
  state.profile = { name: d.name.trim(), birthDate: E.isValidDate(d.birth) ? d.birth : '' };
  state.initial = { ...r.counts };
  state.assumptions = assumptions;
  state.plan = d.plan;
  state.location = d.loc;
  state.journeyStart = today();
  state.setupDone = true;
  state.settings.lastOpen = today();
  state.settings.lastBackup = '';
  wiz = null; undoStack = [];
  S.save(state); S.requestPersist();
  location.hash = '#home'; render();
}

function setPath(obj, path, val) {
  const ks = path.split('.'); let o = obj;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks[ks.length - 1]] = val;
}

// ═════════ الأحداث ═════════
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-a]');
  if (!el || el.closest('dialog')) return;
  const a = el.dataset.a;
  if (['INPUT', 'SELECT'].includes(el.tagName) && el.type !== 'button') return; // تُعالج عبر change
  // معالج الإعداد
  if (a === 'wnext') { e.preventDefault(); return wizNext(); }
  if (a === 'wback') { wiz.step = wiz.hist.pop(); wiz.result = null; return render(); }
  if (a === 'wcancel') { wiz = null; return render(); }
  if (a === 'wset') { e.preventDefault(); setPath(wiz.d, el.dataset.k, el.dataset.v); return render(); }
  if (a === 'wplan') { wiz.d.plan = el.dataset.type === 'perFard' ? { type: 'perFard', k: +el.dataset.v } : { type: 'daily', n: +el.dataset.v }; return render(); }
  if (a === 'wadd-period') { const s = wizStartDate(); wiz.d.periods.push({ from: E.isValidDate(s) ? s : '', to: wiz.d.calcEnd, pct: 100 }); return render(); }
  if (a === 'wdel-period') { wiz.d.periods.splice(+el.dataset.i, 1); return render(); }
  if (a === 'peek-sharia') { e.preventDefault(); return modal(`<div style="max-height:70vh;overflow:auto">${SHARIA_HTML}</div><button class="btn block" data-m="ok" style="margin-top:12px">إغلاق</button>`, () => closeModal()); }
  if (a === 'import-start') return document.getElementById('imp0').click();
  if (a === 'geo') {
    return useGeo(loc => {
      if (wiz) { wiz.d.loc = loc; render(); }
      else { state.location = loc; commit(); }
      toast('تم تحديد موقعك: ' + loc.name);
    });
  }
  if (!state?.setupDone) return;

  if (!guard()) return;
  switch (a) {
    case 'q': {
      const p = el.dataset.p, c = +el.dataset.c;
      return addQada([{ prayer: p, count: c }], qdate || today());
    }
    case 'qcustom': {
      const p = el.dataset.p; const rem = balances().remaining[p];
      return modal(`<h2>قضاء ${PRAYER_NAMES[p]}</h2><label class="f" for="qc">العدد (المتبقي ${n(rem)})</label>
        <input id="qc" class="inp num" type="number" inputmode="numeric" min="1" max="${rem}" value="3"><p class="err" id="qc-err"></p>
        <div class="btn-row"><button class="btn" data-m="ok">تسجيل</button><button class="btn ghost" data-m="cancel">إلغاء</button></div>`, (m, _b, d) => {
        if (m !== 'ok') return closeModal();
        const c = E.clampInt(d.querySelector('#qc').value);
        if (!c) { d.querySelector('#qc-err').textContent = 'أدخل عددًا صحيحًا.'; return; }
        if (c > rem) { d.querySelector('#qc-err').textContent = `العدد أكبر من المتبقي (${n(rem)}).`; return; }
        closeModal(); addQada([{ prayer: p, count: c }], qdate || today());
      });
    }
    case 'allfive': {
      const b = balances();
      const items = PRAYERS.filter(p => b.remaining[p] > 0).map(p => ({ prayer: p, count: 1 }));
      if (!items.length) return toast('لا يوجد رصيد متبقٍ.');
      return addQada(items, qdate || today());
    }
    case 'undo': return undo();
    case 'qdate-toggle': showQdate = !showQdate; return render();
    case 'qdate-today': qdate = null; showQdate = false; return render();
    case 'day': {
      const { d, p, s } = el.dataset;
      if (s === 'missed') {
        const st = prayerState(d, p, timesFor(d));
        const extra = st.ended === null ? '<p class="small muted">لم تحدد موقعك، فتأكد أن وقت الصلاة قد انتهى.</p>' : '';
        if (!await confirmBox('فاتتك الصلاة؟', `ستُضاف صلاة ${PRAYER_NAMES[p]} واحدة إلى رصيد الفوائت لتقضيها لاحقًا.${extra}`, 'نعم، أضفها')) return;
      }
      if (setDayStatus(d, p, s)) { commit(); toast(s === 'prayed' ? 'تقبّل الله منك.' : s === 'missed' ? 'أُضيفت إلى رصيدك. لا بأس، المهم أن تكمل.' : 'تقبّل الله. قضيتها.', true); }
      return;
    }
    case 'day-clear': { const { d, p } = el.dataset; if (setDayStatus(d, p, null)) { commit(); toast('أُلغي التسجيل.', true); } return; }
    case 'day-more': {
      const { d, p } = el.dataset;
      return modal(`<h2>${PRAYER_NAMES[p]} — ${esc(fmtDay(d))}</h2><p class="small muted">اختر «غير واجبة» إذا لم تكن الصلاة واجبة عليك في هذا الوقت (مثل أيام الحيض أو النفاس). لن تُضاف إلى الرصيد.</p>
        <div class="btn-row"><button class="btn slate" data-m="exempt">غير واجبة في هذه الفترة</button><button class="btn ghost" data-m="cancel">إلغاء</button></div>`, m => {
        closeModal(); if (m === 'exempt' && setDayStatus(d, p, 'exempt')) { commit(); toast('تم التسجيل.', true); }
      });
    }
    case 'nlp-op': nlpPending.chosen = el.dataset.o; return render();
    case 'nlp-ok': return applyNlp();
    case 'nlp-cancel': nlpPending = null; return render();
    case 'goto-loc': location.hash = '#settings'; setTimeout(() => document.getElementById('loc')?.scrollIntoView(), 50); return;
    case 'export': return doExport();
    case 'snooze-backup': state.settings.lastBackup = today(); persist(); return render();
    case 'set-plan': state.plan = el.dataset.type === 'perFard' ? { type: 'perFard', k: +el.dataset.v } : { type: 'daily', n: +el.dataset.v }; commit(); return toast('تم تغيير خطتك. تقدمك محفوظ كما هو.');
    case 'recalc': return startWizard('recalc');
    case 'edit-initial': return editInitial();
    case 'edit-entry': return editEntry(el.dataset.id);
    case 'del-entry': return delEntry(el.dataset.id);
    case 'more-log': logLimit += 100; return render();
    case 'font': state.settings.fontScale = +el.dataset.v; return commit();
    case 'share-link': {
      const url = location.href.split('#')[0];
      if (navigator.share) { try { await navigator.share({ title: 'خُطى | رحلة القضاء', text: 'أداة مجانية لحساب ومتابعة قضاء الصلوات الفائتة.', url }); } catch { /* */ } }
      else { try { await navigator.clipboard.writeText(url); toast('تم نسخ الرابط.'); } catch { toast(url); } }
      return;
    }
    case 'wipe': {
      if (!await confirmBox('حذف كل البيانات', 'هل أنت متأكد؟ لا يمكن التراجع عن هذا. ننصحك بتنزيل نسخة احتياطية أولًا.', 'نعم، احذف كل شيء', true)) return;
      if (!await confirmBox('تأكيد أخير', 'سيتم حذف رحلتك بالكامل من هذا الجهاز الآن.', 'حذف نهائي', true)) return;
      S.clearAll(); state = null; wiz = null; undoStack = []; location.hash = ''; startWizard('new'); return;
    }
  }
});

document.addEventListener('input', e => {
  const el = e.target;
  if (el.closest?.('.datef')) { if (!el.closest('dialog') && !el.closest('form')) onDateField(el, e); else { const box = el.closest('.datef'); const v = readDateField(box); box.querySelector('input[type=hidden]').value = v === 'invalid' ? '' : v; } return; }
  if (wiz && el.dataset.w) {
    const k = el.dataset.w;
    let v = el.value;
    if (k.startsWith('direct.')) v = E.clampInt(v);
    setPath(wiz.d, k, v);
    if (el.type === 'range') { const p = el.parentElement.querySelector('.msg'); if (p) p.textContent = `${n(+v / 10)} من كل 10 صلوات (${n(+v)}٪)`; return; }
    // تحديث بدون فقدان التركيز: نعيد الرسم عند تغيّر ما يؤثر في الشاشة
    clearTimeout(el._t);
    el._t = setTimeout(() => { const pos = el.selectionStart; const id = k; render(); const ne = $app.querySelector(`[data-w="${CSS.escape(id)}"]`); if (ne) { ne.focus(); try { if (pos != null && ne.type !== 'date' && ne.type !== 'number') ne.setSelectionRange(pos, pos); } catch { /* */ } } }, el.type === 'date' ? 0 : 450);
  }
});
document.addEventListener('change', async e => {
  const el = e.target; const a = el.dataset.a;
  if (el.closest?.('.datef')) { if (!el.closest('dialog') && !el.closest('form')) onDateField(el, e); else { const box = el.closest('.datef'); const v = readDateField(box); box.querySelector('input[type=hidden]').value = v === 'invalid' ? '' : v; } return; }
  if (wiz && el.dataset.w && el.tagName === 'SELECT') { setPath(wiz.d, el.dataset.w, el.value); return render(); }
  if (a === 'import' && el.files?.[0]) { await doImport(el.files[0]); el.value = ''; return; }
  if (a === 'city') {
    const c = CITIES.find(x => x.name === el.value); if (!c) return;
    if (wiz) { wiz.d.loc = cityLoc(c); return render(); }
    state.location = cityLoc(c); commit(); return toast('تم اختيار ' + c.name);
  }
  if (!state?.setupDone) return;
  if (a === 'qdate') { qdate = E.isValidDate(el.value) && E.cmpDate(el.value, today()) <= 0 ? el.value : null; return render(); }
  if (a === 'review-date') { reviewDate = E.isValidDate(el.value) && E.cmpDate(el.value, today()) <= 0 && E.cmpDate(el.value, state.journeyStart) >= 0 ? el.value : null; return render(); }
  if (a === 'set-method') { state.location = { ...state.location, method: el.value }; return commit(); }
  if (a === 'set-madhab') { state.location = { ...state.location, madhab: el.value }; return commit(); }
  if (a === 'backup-every') { state.settings.backupEveryDays = +el.value; return commit(); }
});
document.addEventListener('submit', e => {
  const f = e.target; e.preventDefault();
  if (f.dataset.f === 'nlp') {
    const q = f.q.value.trim(); if (!q) return;
    nlpPending = parseEntry(q, today());
    render();
    if (!nlpPending.errors.length) document.querySelector('[data-a="nlp-ok"]:not([disabled]), [data-a="nlp-op"]')?.focus();
    return;
  }
  if (f.dataset.f === 'profile') {
    const b = f.birth.value;
    state.profile = { name: f.name.value.trim().slice(0, 40), birthDate: E.isValidDate(b) && E.cmpDate(b, today()) <= 0 ? b : '' };
    commit(); return toast('تم الحفظ.');
  }
  if (f.dataset.f === 'custom-plan') {
    const v = E.clampInt(f.v.value);
    if (!v || v > 100) return toast('أدخل عددًا بين 1 و100.');
    state.plan = f.type.value === 'perFard' ? { type: 'perFard', k: v } : { type: 'daily', n: v };
    commit(); return toast('تم اعتماد خطتك المخصصة.');
  }
});
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('label.btn[for]')) { e.preventDefault(); document.getElementById(e.target.htmlFor)?.click(); }
});

// ═════════ التشغيل ═════════
function boot() {
  setRoute();
  if (state?.setupDone) {
    const last = state.settings.lastOpen;
    if (E.isValidDate(last) && E.dayNum(today()) - E.dayNum(last) >= 3) welcomeBack = true;
    state.settings.lastOpen = today();
    persist();
  }
  render();
  // تحديث حالة الصلوات كل دقيقة (بدون مقاطعة الكتابة)
  setInterval(() => {
    if (!state?.setupDone || wiz || $dlg.open) return;
    const ae = document.activeElement;
    if (ae && ['INPUT', 'SELECT', 'TEXTAREA'].includes(ae.tagName)) return;
    if (route === 'home' || route === 'log') render();
  }, 60000);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();
