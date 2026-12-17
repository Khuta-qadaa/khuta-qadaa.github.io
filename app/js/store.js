// التخزين المحلي — كل البيانات تبقى على جهاز المستخدم فقط.
// البنية مفصولة هنا لتسهيل إضافة تسجيل الدخول والمزامنة مستقبلًا (استبدال load/save بمزوّد آخر).
import { PRAYERS, isValidDate, clampInt, zeroCounts } from './engine.js';

const KEY = 'khuta-qadaa:v1';
const PREV_KEY = 'khuta-qadaa:v1:prev'; // نسخة سابقة احتياطية داخل المتصفح
export const SCHEMA = 1;

export function emptyState() {
  return {
    schema: SCHEMA,
    createdAt: new Date().toISOString(),
    profile: { name: '', birthDate: '' },
    setupDone: false,
    journeyStart: '',          // أول يوم في متابعة الصلوات الحاضرة (يوم الإعداد)
    assumptions: null,          // مدخلات الحساب التاريخي
    initial: zeroCounts(),      // التقدير الأولي لكل صلاة
    plan: { type: 'perFard', k: 1 },
    location: null,             // {name, lat, lng, tz, method, madhab, adjust}
    days: {},                   // { 'YYYY-MM-DD': { fajr: 'prayed'|'missed'|'made_up'|'exempt' } }
    log: [],                    // [{id, kind:'qada'|'missed', prayer, count, date, ts, src, ref?}]
    milestones: {},             // { id: 'YYYY-MM-DD' }
    settings: { backupEveryDays: 14, lastBackup: '', lastOpen: '', fontScale: 1 },
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return migrate(JSON.parse(raw));
  } catch (e) {
    try { const prev = localStorage.getItem(PREV_KEY); if (prev) return migrate(JSON.parse(prev)); } catch { /* */ }
    return null;
  }
}

let lastSaved = null;
export function save(state) {
  const json = JSON.stringify(state);
  if (lastSaved && lastSaved !== json) { try { localStorage.setItem(PREV_KEY, lastSaved); } catch { /* */ } }
  localStorage.setItem(KEY, json);
  lastSaved = json;
}

export function clearAll() {
  localStorage.removeItem(KEY); localStorage.removeItem(PREV_KEY); lastSaved = null;
}

export async function requestPersist() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch { /* */ }
  return false;
}

// ───── النسخ الاحتياطي ─────
export function exportBackup(state) {
  return JSON.stringify({ app: 'khuta-qadaa', schema: SCHEMA, exportedAt: new Date().toISOString(), data: state }, null, 1);
}

export function parseBackup(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('الملف ليس نسخة احتياطية صالحة.'); }
  if (!obj || obj.app !== 'khuta-qadaa' || !obj.data) throw new Error('هذا الملف لا يخص أداة خُطى | رحلة القضاء.');
  if (obj.schema > SCHEMA) throw new Error('هذه النسخة من إصدار أحدث من الأداة. حدّث الصفحة ثم حاول مرة أخرى.');
  return migrate(obj.data);
}

// تنظيف وترحيل البيانات للتأكد من سلامتها
export function migrate(s) {
  const base = emptyState();
  if (!s || typeof s !== 'object') throw new Error('بيانات غير صالحة');
  const out = { ...base, ...s, schema: SCHEMA };
  out.profile = { ...base.profile, ...(s.profile || {}) };
  out.settings = { ...base.settings, ...(s.settings || {}) };
  out.initial = zeroCounts();
  for (const p of PRAYERS) out.initial[p] = clampInt(s.initial?.[p]);
  out.log = Array.isArray(s.log) ? s.log.filter(e => e && PRAYERS.includes(e.prayer) && (e.kind === 'qada' || e.kind === 'missed') && isValidDate(e.date) && clampInt(e.count) > 0)
    .map(e => ({ ...e, count: clampInt(e.count), id: e.id || uid() })) : [];
  out.days = s.days && typeof s.days === 'object' ? s.days : {};
  out.milestones = s.milestones && typeof s.milestones === 'object' ? s.milestones : {};
  if (!out.plan || !['perFard', 'daily'].includes(out.plan.type)) out.plan = base.plan;
  return out;
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
