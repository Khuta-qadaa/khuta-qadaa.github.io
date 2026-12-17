// خُطى | رحلة القضاء — محرك الحساب
// دوال خالصة (بدون DOM) لتسهيل الاختبار. كل التواريخ بصيغة 'YYYY-MM-DD' (تاريخ تقويمي محلي).

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const PRAYER_NAMES = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
export const PRAYER_SHORT = { fajr: 'فجر', dhuhr: 'ظهر', asr: 'عصر', maghrib: 'مغرب', isha: 'عشاء' };

const DAY_MS = 86400000;
export const LUNAR_YEAR_DAYS = 354.367; // متوسط السنة القمرية

// ───────── التواريخ ─────────
export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export function dayNum(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}
export function fromDayNum(n) {
  const dt = new Date(n * DAY_MS);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}
export function addDays(s, n) { return fromDayNum(dayNum(s) + n); }
export function daysBetweenInclusive(a, b) { return Math.max(0, dayNum(b) - dayNum(a) + 1); }
export function cmpDate(a, b) { return dayNum(a) - dayNum(b); }

// إضافة أشهر مع مراعاة اختلاف أطوال الشهور (31 يناير + شهر = 28/29 فبراير)
export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export function addYears(s, n) { return addMonths(s, n * 12); }

// فرق تقويمي بالسنوات والأشهر والأيام (b >= a)
export function diffYMD(a, b) {
  if (cmpDate(b, a) < 0) return { years: 0, months: 0, days: 0 };
  let months = 0;
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  months = (by - ay) * 12 + (bm - am);
  if (cmpDate(addMonths(a, months), b) > 0) months--;
  const anchor = addMonths(a, months);
  return { years: Math.floor(months / 12), months: months % 12, days: dayNum(b) - dayNum(anchor) };
}
export function ageOn(birth, date) { return diffYMD(birth, date).years; }

// تاريخ تمام N سنة قمرية (تقريبي باستخدام متوسط طول السنة القمرية)
export function addLunarYears(s, n) { return addDays(s, Math.round(n * LUNAR_YEAR_DAYS)); }

// ───────── الحساب التاريخي للفوائت ─────────
// input = {
//   startDate, endDate,               // فترة الحساب (شاملة) — endDate افتراضيًا: أمس
//   direct: {fajr..isha} | null,      // إدخال مباشر للأعداد
//   excludeDays: n,                    // أيام كان ملتزمًا فيها (تُخصم)
//   exemptDays: n,                     // أيام لم تكن الصلاة واجبة فيها (حيض/نفاس/قبل الإسلام)
//   prayedPct: {fajr..isha} 0..100,    // نسبة ما كان يؤديه من كل صلاة في الأيام العادية
//   periods: [{from,to,pct:{..}}]      // فترات مختلفة من الالتزام (تتغلب على prayedPct، والفترة الأحدث في القائمة تتغلب عند التداخل)
// }
export function estimateMissed(input) {
  const out = { counts: zeroCounts(), totalDays: 0, effectiveDays: 0, overlaps: false, warnings: [] };
  if (input.direct) {
    for (const p of PRAYERS) out.counts[p] = clampInt(input.direct[p]);
    return out;
  }
  const { startDate, endDate } = input;
  if (!isValidDate(startDate) || !isValidDate(endDate) || cmpDate(startDate, endDate) > 0) {
    if (isValidDate(startDate) && isValidDate(endDate)) out.warnings.push('تاريخ البداية بعد نهاية فترة الحساب، فلا توجد أيام للحساب.');
    return out;
  }
  const D = daysBetweenInclusive(startDate, endDate);
  out.totalDays = D;
  const defPct = normPct(input.prayedPct);
  const periods = (input.periods || [])
    .filter(pr => isValidDate(pr.from) && isValidDate(pr.to) && cmpDate(pr.from, pr.to) <= 0)
    .map(pr => ({ a: Math.max(dayNum(pr.from), dayNum(startDate)), b: Math.min(dayNum(pr.to), dayNum(endDate)), pct: normPct(pr.pct) }))
    .filter(pr => pr.a <= pr.b);

  // مجموع "أيام الفوات" لكل صلاة قبل الخصم
  const missedRaw = zeroCounts();
  if (periods.length === 0) {
    for (const p of PRAYERS) missedRaw[p] = D * (1 - defPct[p] / 100);
  } else {
    // نقسم المدى عند حدود الفترات ثم نحدد الفترة الحاكمة لكل جزء (الأخيرة في القائمة تفوز)
    const s0 = dayNum(startDate), e0 = dayNum(endDate);
    const cuts = new Set([s0, e0 + 1]);
    for (const pr of periods) { cuts.add(pr.a); cuts.add(pr.b + 1); }
    const pts = [...cuts].sort((x, y) => x - y);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1] - 1;
      if (a > e0 || b < s0) continue;
      const len = b - a + 1;
      const covering = periods.filter(pr => pr.a <= a && pr.b >= b);
      if (covering.length > 1) out.overlaps = true;
      const pct = covering.length ? covering[covering.length - 1].pct : defPct;
      for (const p of PRAYERS) missedRaw[p] += len * (1 - pct[p] / 100);
    }
    if (out.overlaps) out.warnings.push('بعض الفترات متداخلة؛ اعتمدنا الفترة المضافة أخيرًا في الأيام المشتركة.');
  }
  // خصم أيام الالتزام وأيام عدم الوجوب بالتناسب
  const ex = clampInt(input.excludeDays) + clampInt(input.exemptDays);
  const effective = Math.max(0, D - ex);
  out.effectiveDays = effective;
  if (ex > D) out.warnings.push('الأيام المستبعدة أكثر من مدة الحساب، فأصبحت النتيجة صفرًا.');
  const ratio = D > 0 ? effective / D : 0;
  for (const p of PRAYERS) out.counts[p] = Math.max(0, Math.round(missedRaw[p] * ratio));
  return out;
}

export function durationToDays(years = 0, months = 0, days = 0, refEnd) {
  // تحويل مدة (سنوات/أشهر/أيام) إلى عدد أيام تقويمي ينتهي عند refEnd
  const y = clampInt(years), m = clampInt(months), d = clampInt(days);
  if (refEnd && isValidDate(refEnd)) {
    const endPlus = addDays(refEnd, 1);
    const start = addDays(addMonths(endPlus, -(y * 12 + m)), -d);
    return dayNum(endPlus) - dayNum(start);
  }
  return Math.round(y * 365.2425 + m * 30.436875 + d);
}
export function startFromDuration(endDate, years = 0, months = 0, days = 0) {
  return addDays(addMonths(addDays(endDate, 1), -(clampInt(years) * 12 + clampInt(months))), -clampInt(days));
}

// ───────── الأرصدة ─────────
// state.initial: {fajr..isha}، state.log: [{id, kind:'qada'|'missed', prayer, count, date, ...}]
export function computeBalances(initial, log) {
  const added = zeroCounts(), done = zeroCounts();
  for (const e of log || []) {
    if (!PRAYERS.includes(e.prayer)) continue;
    const c = clampInt(e.count);
    if (e.kind === 'missed') added[e.prayer] += c;
    else if (e.kind === 'qada') done[e.prayer] += c;
  }
  const remaining = zeroCounts(), target = zeroCounts();
  for (const p of PRAYERS) {
    target[p] = clampInt(initial?.[p]) + added[p];
    remaining[p] = target[p] - done[p];
  }
  const sum = o => PRAYERS.reduce((s, p) => s + o[p], 0);
  return {
    added, done, remaining, target,
    totalRemaining: sum(remaining), totalDone: sum(done), totalTarget: sum(target), totalAdded: sum(added),
    negative: PRAYERS.some(p => remaining[p] < 0),
    progress: sum(target) > 0 ? Math.min(1, sum(done) / sum(target)) : 0,
  };
}

// هل يبقى الرصيد غير سالب بعد تعديل السجل؟
export function validateLog(initial, log) {
  const b = computeBalances(initial, log);
  return !b.negative;
}

export function doneOn(log, date) {
  const c = zeroCounts();
  for (const e of log || []) if (e.kind === 'qada' && e.date === date && PRAYERS.includes(e.prayer)) c[e.prayer] += clampInt(e.count);
  return c;
}
export function sumRange(log, kind, from, to) {
  let s = 0; const a = dayNum(from), b = dayNum(to);
  for (const e of log || []) if (e.kind === kind && isValidDate(e.date)) { const n = dayNum(e.date); if (n >= a && n <= b) s += clampInt(e.count); }
  return s;
}
// بداية الأسبوع (السبت)
export function weekStart(date) {
  const n = dayNum(date); const dow = new Date(n * DAY_MS).getUTCDay(); // 0=الأحد .. 6=السبت
  const back = (dow + 1) % 7;
  return fromDayNum(n - back);
}
export function monthStart(date) { return date.slice(0, 8) + '01'; }

// ───────── الخطط ─────────
// plan = {type:'perFard', k} — k صلاة قضاء من نفس النوع مع كل فرض حاضر
//      | {type:'daily', n}   — n صلاة قضاء يوميًا موزعة على الأنواع
export const PRESET_PLANS = [
  { id: 'd1', type: 'daily', n: 1, label: 'صلاة قضاء واحدة يوميًا' },
  { id: 'f1', type: 'perFard', k: 1, label: 'صلاة قضاء مع كل فرض حاضر' },
  { id: 'f2', type: 'perFard', k: 2, label: 'صلاتا قضاء مع كل فرض حاضر' },
  { id: 'f3', type: 'perFard', k: 3, label: 'ثلاث صلوات قضاء مع كل فرض حاضر' },
  { id: 'f4', type: 'perFard', k: 4, label: 'أربع صلوات قضاء مع كل فرض حاضر' },
  { id: 'f5', type: 'perFard', k: 5, label: 'خمس صلوات قضاء مع كل فرض حاضر' },
];
export function planDailyTotal(plan) { return plan?.type === 'perFard' ? 5 * clampInt(plan.k) : clampInt(plan?.n); }
export function planLabel(plan) {
  if (!plan) return '—';
  const pre = PRESET_PLANS.find(p => p.type === plan.type && (plan.type === 'perFard' ? p.k === plan.k : p.n === plan.n));
  if (pre) return pre.label;
  return plan.type === 'perFard' ? `${plan.k} صلوات قضاء مع كل فرض حاضر` : `${plan.n} صلوات قضاء يوميًا`;
}

// يحسب عدد الأيام المتبقية (بدءًا من اليوم) وتاريخ الانتهاء، مع احتساب ما أُنجز اليوم.
export function projectFinish(plan, remaining, doneToday, today) {
  const rem = {}; for (const p of PRAYERS) rem[p] = Math.max(0, clampInt(remaining[p]));
  const total = PRAYERS.reduce((s, p) => s + rem[p], 0);
  if (total === 0) return { days: 0, finishDate: today, done: true, dailyTotal: planDailyTotal(plan) };
  let days = 0;
  if (plan?.type === 'perFard') {
    const k = clampInt(plan.k); if (k <= 0) return null;
    for (const p of PRAYERS) {
      if (rem[p] === 0) continue;
      const capToday = Math.max(0, k - clampInt(doneToday?.[p]));
      const d = rem[p] <= capToday ? 1 : 1 + Math.ceil((rem[p] - capToday) / k);
      days = Math.max(days, d);
    }
  } else {
    const n = clampInt(plan?.n); if (n <= 0) return null;
    const doneTot = PRAYERS.reduce((s, p) => s + clampInt(doneToday?.[p]), 0);
    const capToday = Math.max(0, n - doneTot);
    days = total <= capToday ? 1 : 1 + Math.ceil((total - capToday) / n);
  }
  return { days, finishDate: addDays(today, days - 1), done: false, dailyTotal: planDailyTotal(plan) };
}

// هدف اليوم: كم المطلوب وكم أُنجز
export function todayGoal(plan, remainingBeforeToday, doneToday) {
  const done = PRAYERS.reduce((s, p) => s + clampInt(doneToday?.[p]), 0);
  let target = 0;
  if (plan?.type === 'perFard') {
    const k = clampInt(plan.k);
    // لا نطلب أكثر من المتاح في رصيد كل صلاة
    for (const p of PRAYERS) target += Math.min(k, Math.max(0, clampInt(remainingBeforeToday[p])));
  } else {
    const tot = PRAYERS.reduce((s, p) => s + Math.max(0, clampInt(remainingBeforeToday[p])), 0);
    target = Math.min(clampInt(plan?.n), tot);
  }
  return { done, target, ratio: target > 0 ? Math.min(1, done / target) : (done > 0 ? 1 : 0) };
}

// ───────── محطات الإنجاز ─────────
export const MILESTONES = [
  { id: 'first', test: b => b.totalDone >= 1, title: 'أول صلاة قضاء', msg: 'بدأت الطريق بخطوتك الأولى. تقبّل الله منك.' },
  { id: 'five', test: b => b.totalDone >= 5, title: 'أول خمس صلوات', msg: 'خمس خطوات على الطريق. واصل بهدوء.' },
  { id: 'week', test: b => b.totalDone >= 35, title: 'قضاء ما يعادل أسبوعًا', msg: 'قضيت ما يعادل صلوات أسبوع كامل.' },
  { id: 'h100', test: b => b.totalDone >= 100, title: 'قضاء 100 صلاة', msg: 'بفضل الله، قضيت 100 صلاة منذ بداية رحلتك.' },
  { id: 'h500', test: b => b.totalDone >= 500, title: 'قضاء 500 صلاة', msg: 'بفضل الله، قضيت 500 صلاة منذ بداية رحلتك.' },
  { id: 'p25', test: b => b.totalTarget > 0 && b.totalDone / b.totalTarget >= 0.25, title: 'ربع الرحلة', msg: 'وصلت إلى ربع رحلتك. ما أجمل الاستمرار!' },
  { id: 'p50', test: b => b.totalTarget > 0 && b.totalDone / b.totalTarget >= 0.5, title: 'منتصف الرحلة', msg: 'وصلت إلى منتصف الطريق. ما بقي أقل مما مضى.' },
  { id: 'p100', test: b => b.totalTarget > 0 && b.totalRemaining <= 0 && b.totalDone > 0, title: 'إتمام القضاء المقدّر', msg: 'أتممت القضاء المقدّر بفضل الله. نسأل الله القبول، وحافظ على صلواتك الحاضرة.' },
];
export function newlyReached(balances, achieved) {
  return MILESTONES.filter(m => !achieved?.[m.id] && m.test(balances));
}

// ───────── أدوات ─────────
export function zeroCounts() { return { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }; }
export function clampInt(v) { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; }
function normPct(pct) {
  const o = {}; for (const p of PRAYERS) { const v = Number(pct?.[p]); o[p] = Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0; }
  return o;
}
