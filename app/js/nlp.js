// خُطى — تفسير عبارات التسجيل بالعربية الفصحى والعامية (محليًا بالكامل، بدون أي خدمة خارجية)
import { PRAYERS, addDays, isValidDate, cmpDate } from './engine.js';

export function normalize(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // التشكيل والتطويل
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
    .replace(/[،,؛;.!؟?()"«»]/g, ' ')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

const PRAYER_WORDS = {
  fajr: ['فجر', 'صبح'],
  dhuhr: ['ظهر', 'ضهر', 'زهر', 'دهر'],
  asr: ['عصر', 'عسر'],
  maghrib: ['مغرب'],
  isha: ['عشا', 'عشاه', 'عشي'],
};
const NUM_WORDS = {
  'واحد': 1, 'واحده': 1, 'وحده': 1, 'صلاه': 1, 'فرض': 1,
  'اثنين': 2, 'اثنان': 2, 'اتنين': 2, 'اثنتين': 2, 'ثنتين': 2, 'صلاتين': 2, 'صلاتان': 2, 'فرضين': 2, 'مرتين': 2,
  'ثلاث': 3, 'ثلاثه': 3, 'تلات': 3, 'تلاته': 3, 'تلت': 3,
  'اربع': 4, 'اربعه': 4,
  'خمس': 5, 'خمسه': 5, 'ست': 6, 'سته': 6, 'سبع': 7, 'سبعه': 7,
  'ثمان': 8, 'ثماني': 8, 'ثمانيه': 8, 'تمن': 8, 'تمانيه': 8, 'تمان': 8,
  'تسع': 9, 'تسعه': 9, 'عشر': 10, 'عشره': 10,
  'عشرين': 20, 'ثلاثين': 30, 'تلاتين': 30, 'اربعين': 40, 'خمسين': 50, 'مايه': 100, 'ميه': 100, 'مية': 100,
};
const MONTHS = {
  'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'مايو': 5, 'يونيو': 6, 'يونيه': 6, 'يوليو': 7, 'يوليه': 7,
  'اغسطس': 8, 'سبتمبر': 9, 'اكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12,
  'كانون الثاني': 1, 'شباط': 2, 'اذار': 3, 'نيسان': 4, 'ايار': 5, 'حزيران': 6, 'تموز': 7, 'اب': 8,
  'ايلول': 9, 'تشرين الاول': 10, 'تشرين الثاني': 11, 'كانون الاول': 12,
  'جانفي': 1, 'فيفري': 2, 'افريل': 4, 'ماي': 5, 'جوان': 6, 'جويليه': 7, 'اوت': 8,
};

const PREFIXES = ['وبال', 'وال', 'بال', 'فال', 'لل', 'ال', 'و', 'ب', 'ف'];
function stripPrefix(t) {
  for (const p of PREFIXES) if (t.startsWith(p) && t.length - p.length >= 3) return t.slice(p.length);
  return t;
}
// يعيد {prayer, dual} أو null
function matchPrayer(tok) {
  const cands = [tok, stripPrefix(tok)];
  for (const c of cands) {
    for (const p of PRAYERS) {
      for (const w of PRAYER_WORDS[p]) {
        if (c === w) return { prayer: p, dual: false };
        if (c === w + 'ين' || c === w + 'يين' || c === w + 'ان' || c === w + 'اين' || c === w + 'تين') return { prayer: p, dual: true };
      }
    }
  }
  return null;
}
function matchNumber(tok) {
  if (/^\d{1,4}$/.test(tok)) return Number(tok);
  const t = NUM_WORDS[tok] ?? NUM_WORDS[stripPrefix(tok)];
  return t ?? null;
}

const MISSED_RE = /(فاتتني|فاتني|فاتتنى|فاتت|فات |ضاعت|ضاعت علي|ضيعت|نمت عن|نسيت|مصليتش|ماصليتش|مصلتش|ما صليت|ما صليتش|لم اصل|لم اصلي|ملحقتش|ما لحقت|ملحقتهاش)/;
const QADA_RE = /(قضيت|قضيتها|قضيتهم|قضينا|اقضي|اقضيت|قضا|قاضي|قضاه|قضاءا|بقضي|خلصت قضا)/;
const PRAYED_RE = /(صليت|صليته|صليتها|صلينا|اديت|ادين|أديت|ادينا)/;
const ALL_FIVE_RE = /(الخمس صلوات|الصلوات الخمس|الخمس فروض|الفروض الخمس|الخمسه فروض|الخمس فرائض|يوم كامل|كل الصلوات|كل الفروض|الخمسه)/;

function parseDate(text, today) {
  let t = ' ' + text + ' ';
  let date = null, err = null;
  const take = (re, fn) => { const m = t.match(re); if (m && !date) { const r = fn(m); if (r) { date = r; t = t.replace(m[0], ' '); } } };
  // ISO 2026-12-17
  take(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/, m => mk(+m[1], +m[2], +m[3]));
  // 17/12/2026 أو 17-12-2026
  take(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/, m => mk(fixYear(+m[3]), +m[2], +m[1]));
  // 17 ديسمبر 2026 / 17 ديسمبر
  if (!date) {
    for (const [name, mon] of Object.entries(MONTHS).sort((a, b) => b[0].length - a[0].length)) {
      const re = new RegExp(`(\\d{1,2})\\s*(?:من\\s*)?(?:شهر\\s*)?${name}(?:\\s*(?:سنه|عام)?\\s*(\\d{4}))?(?=\\s)`);
      const m = t.match(re);
      if (m) {
        let y = m[2] ? +m[2] : +today.slice(0, 4);
        let d = mk(y, mon, +m[1]);
        if (d && !m[2] && cmpDate(d, today) > 0) d = mk(y - 1, mon, +m[1]);
        if (d) { date = d; t = t.replace(m[0], ' '); }
        else err = 'التاريخ غير صحيح';
        break;
      }
    }
  }
  // 17/12 بدون سنة
  take(/(?:^|\s)(\d{1,2})\/(\d{1,2})(?=\s)/, m => { let d = mk(+today.slice(0, 4), +m[2], +m[1]); if (d && cmpDate(d, today) > 0) d = mk(+today.slice(0, 4) - 1, +m[2], +m[1]); return d; });
  take(/(?<=\s)(اول امبارح|اول امس|اول البارح|قبل امبارح|قبل امس)(?=\s)/, () => addDays(today, -2));
  take(/(?<=\s)(امبارح|مبارح|امس|البارحه|بارح)(?=\s)/, () => addDays(today, -1));
  take(/(?<=\s)(النهارده|النهارد|انهارده|اليوم|هذا اليوم|الليله دي)(?=\s)/, () => today);
  take(/من\s+(\d{1,3})\s+(يوم|ايام)/, m => addDays(today, -Number(m[1])));
  take(/من\s+يومين/, () => addDays(today, -2));
  return { date, rest: t, err };
}
function fixYear(y) { return y < 100 ? 2000 + y : y; }
function mk(y, m, d) {
  const s = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isValidDate(s) ? s : null;
}

// النتيجة: { op: 'qada'|'missed'|'prayed'|'ambiguous'|null, items:[{prayer,count}], date, dateExplicit, errors:[], question? }
export function parseEntry(input, today) {
  const errors = [];
  const norm = normalize(input);
  if (!norm) return { op: null, items: [], date: today, errors: ['اكتب ما قضيته أو ما فاتك، مثل: قضيت 3 فجر و2 مغرب'] };
  const { date: pd, rest, err } = parseDate(norm, today);
  if (err) errors.push(err);
  const date = pd || today;
  if (cmpDate(date, today) > 0) errors.push('لا يمكن تسجيل صلاة في تاريخ مستقبلي.');

  // العملية
  let op = null;
  if (MISSED_RE.test(' ' + rest + ' ')) op = 'missed';
  else if (QADA_RE.test(rest)) op = 'qada';
  else if (PRAYED_RE.test(rest)) op = 'prayed';

  // الصلوات والأعداد
  const items = [];
  const toks = rest.split(' ').filter(Boolean);
  let pending = null;
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i].replace(/^و(?=\d)/, '');
    const pm = matchPrayer(tok);
    if (pm) {
      let count = pending ?? (pm.dual ? 2 : 1);
      // رقم بعد اسم الصلاة: "فجر 3" (إن لم يتبعه اسم صلاة أخرى)
      if (pending == null && !pm.dual) {
        const nx = toks[i + 1] != null ? matchNumber(toks[i + 1]) : null;
        const nx2 = toks[i + 2] != null ? matchPrayer(toks[i + 2]) : null;
        if (nx != null && /^\d+$/.test(toks[i + 1]) && !nx2) { count = nx; i++; }
      }
      items.push({ prayer: pm.prayer, count });
      pending = null;
      continue;
    }
    const n = matchNumber(tok);
    if (n != null) {
      // "صلاتين" بعد رقم لا تغيّر العدد: "3 صلوات"، و"صلاة" وحدها = 1 ما لم يسبقها رقم
      if ((tok === 'صلاه' || tok === 'فرض') && pending != null) continue;
      if ((tok === 'صلاتين' || tok === 'فرضين') && pending != null) continue;
      pending = n;
    }
  }
  // "الصلوات الخمس" بدون أسماء صلوات
  if (items.length === 0 && ALL_FIVE_RE.test(rest)) {
    for (const p of PRAYERS) items.push({ prayer: p, count: 1 });
  }
  // دمج المكرر
  const merged = [];
  for (const it of items) {
    const ex = merged.find(m => m.prayer === it.prayer);
    if (ex) ex.count += it.count; else merged.push({ ...it });
  }
  for (const m of merged) if (m.count <= 0 || m.count > 500) errors.push('العدد غير منطقي، راجعه من فضلك.');
  if (merged.length === 0) errors.push('لم أتعرف على اسم الصلاة. جرّب مثلًا: قضيت ظهرين امبارح');

  let question = null;
  if (!op) {
    op = 'ambiguous';
    question = 'هل هذه صلاة قضاء، أم صلاة فاتتك وتريد إضافتها إلى الرصيد؟';
  } else if (op === 'prayed') {
    const multi = merged.length > 1 || merged.some(m => m.count > 1);
    if (multi) {
      // لا يمكن أداء الفرض الحاضر نفسه أكثر من مرة في اليوم، فالأرجح أنها قضاء — مع ذلك نطلب التأكيد
      op = 'ambiguous'; question = 'يبدو أنها صلوات قضاء. هل نسجلها قضاءً؟';
    } else {
      op = 'ambiguous'; question = 'هل صليتها في وقتها (فرض حاضر)، أم صليتها قضاءً من الرصيد؟';
    }
  }
  return { op, items: merged, date, dateExplicit: !!pd, errors, question };
}
