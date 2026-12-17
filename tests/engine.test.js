import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../app/js/engine.js';
import { parseEntry } from '../app/js/nlp.js';

const T = '2026-12-17';

test('التواريخ: السنوات الكبيسة وأطوال الشهور', () => {
  assert.equal(E.daysBetweenInclusive('2024-02-28', '2024-03-01'), 3); // 2024 كبيسة
  assert.equal(E.daysBetweenInclusive('2023-02-28', '2023-03-01'), 2);
  assert.equal(E.addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(E.addMonths('2023-01-31', 1), '2023-02-28');
  assert.equal(E.addYears('2024-02-29', 1), '2025-02-28');
  assert.equal(E.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(E.isValidDate('2023-02-29'), false);
  assert.equal(E.isValidDate('2024-02-29'), true);
  assert.deepEqual(E.diffYMD('2000-02-29', '2026-12-17'), { years: 26, months: 9, days: 18 });
  assert.equal(E.ageOn('2000-12-18', T), 25);
  assert.equal(E.ageOn('2000-12-17', T), 26);
});

test('بداية الأسبوع يوم السبت', () => {
  assert.equal(E.weekStart('2026-12-17'), '2026-12-12'); // الخميس → السبت السابق
  assert.equal(E.weekStart('2026-12-12'), '2026-12-12');
});

test('حساب كل الصلوات في الفترة', () => {
  const r = E.estimateMissed({ startDate: '2016-12-17', endDate: '2026-12-16' });
  const days = E.daysBetweenInclusive('2016-12-17', '2026-12-16');
  assert.equal(days, 3652);
  for (const p of E.PRAYERS) assert.equal(r.counts[p], 3652);
});

test('مثال المستخدم: 15 سنة صلّى منها 5 → تُحسب 10', () => {
  const end = '2026-12-16';
  const start = E.startFromDuration(end, 15);
  const excl = E.durationToDays(5, 0, 0);
  const r = E.estimateMissed({ startDate: start, endDate: end, excludeDays: excl });
  const total15 = E.daysBetweenInclusive(start, end);
  assert.equal(r.counts.fajr, total15 - excl);
  assert.ok(Math.abs(r.counts.fajr - 3652) <= 2);
});

test('صلوات يحافظ عليها دون غيرها + نسب متقطعة', () => {
  const r = E.estimateMissed({ startDate: '2026-01-01', endDate: '2026-01-10', prayedPct: { fajr: 0, dhuhr: 100, asr: 50, maghrib: 100, isha: 0 } });
  assert.deepEqual(r.counts, { fajr: 10, dhuhr: 0, asr: 5, maghrib: 0, isha: 10 });
});

test('أيام عدم الوجوب تُخصم', () => {
  const r = E.estimateMissed({ startDate: '2026-01-01', endDate: '2026-01-30', exemptDays: 6 });
  assert.equal(r.counts.isha, 24);
});

test('فترات متداخلة: الأحدث في القائمة يفوز ويُنبّه', () => {
  const all100 = { fajr: 100, dhuhr: 100, asr: 100, maghrib: 100, isha: 100 };
  const half = { fajr: 50, dhuhr: 50, asr: 50, maghrib: 50, isha: 50 };
  const r = E.estimateMissed({
    startDate: '2026-01-01', endDate: '2026-01-20',
    periods: [{ from: '2026-01-01', to: '2026-01-10', pct: all100 }, { from: '2026-01-06', to: '2026-01-15', pct: half }],
  });
  // 1-5: 0 فوات، 6-15: 10 أيام × 50% = 5، 16-20: 5 أيام × 100% فوات
  assert.equal(r.counts.fajr, 10);
  assert.equal(r.overlaps, true);
});

test('الإدخال المباشر ومنع السالب', () => {
  const r = E.estimateMissed({ direct: { fajr: 10, dhuhr: -5, asr: 'x', maghrib: 3.7, isha: 0 } });
  assert.deepEqual(r.counts, { fajr: 10, dhuhr: 0, asr: 0, maghrib: 3, isha: 0 });
});

test('بداية بعد النهاية → صفر', () => {
  const r = E.estimateMissed({ startDate: T, endDate: '2026-12-16' });
  assert.equal(r.counts.fajr, 0);
});

test('الأرصدة: فائتة جديدة ثم قضاؤها (مثال 1200 العصر)', () => {
  const init = { fajr: 0, dhuhr: 0, asr: 1200, maghrib: 0, isha: 0 };
  let log = [];
  assert.equal(E.computeBalances(init, log).remaining.asr, 1200);
  log.push({ id: 'a', kind: 'missed', prayer: 'asr', count: 1, date: T });
  assert.equal(E.computeBalances(init, log).remaining.asr, 1201);
  log.push({ id: 'b', kind: 'qada', prayer: 'asr', count: 1, date: T });
  assert.equal(E.computeBalances(init, log).remaining.asr, 1200);
  // حذف الفائتة بعد قضاء ما يساوي الرصيد كله يجعل الرصيد سالبًا → مرفوض
  const init0 = E.zeroCounts();
  const l2 = [{ kind: 'missed', prayer: 'asr', count: 1, date: T }, { kind: 'qada', prayer: 'asr', count: 1, date: T }];
  assert.equal(E.validateLog(init0, l2), true);
  assert.equal(E.validateLog(init0, l2.slice(1)), false);
});

test('توقع الانتهاء — مع كل فرض', () => {
  const rem = { fajr: 3652, dhuhr: 3652, asr: 3652, maghrib: 3652, isha: 3652 };
  const r1 = E.projectFinish({ type: 'perFard', k: 1 }, rem, E.zeroCounts(), T);
  assert.equal(r1.days, 3652);
  assert.equal(r1.finishDate, E.addDays(T, 3651));
  const r2 = E.projectFinish({ type: 'perFard', k: 2 }, rem, E.zeroCounts(), T);
  assert.equal(r2.days, 1826);
  // أرصدة مختلفة: الأكبر يحدد المدة
  const r3 = E.projectFinish({ type: 'perFard', k: 3 }, { fajr: 10, dhuhr: 1, asr: 0, maghrib: 0, isha: 0 }, E.zeroCounts(), T);
  assert.equal(r3.days, 4);
  // ما أُنجز اليوم يُحتسب
  const r4 = E.projectFinish({ type: 'perFard', k: 3 }, { fajr: 3, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }, { fajr: 3 }, T);
  assert.equal(r4.days, 2);
});

test('توقع الانتهاء — يومي وصفر', () => {
  const r = E.projectFinish({ type: 'daily', n: 1 }, { fajr: 2, dhuhr: 1, asr: 0, maghrib: 0, isha: 0 }, E.zeroCounts(), T);
  assert.equal(r.days, 3);
  const z = E.projectFinish({ type: 'daily', n: 1 }, E.zeroCounts(), E.zeroCounts(), T);
  assert.equal(z.done, true);
  assert.equal(E.projectFinish({ type: 'daily', n: 0 }, { fajr: 1 }, {}, T), null);
});

test('هدف اليوم لا يتجاوز الرصيد', () => {
  const g = E.todayGoal({ type: 'perFard', k: 2 }, { fajr: 1, dhuhr: 5, asr: 0, maghrib: 5, isha: 5 }, { fajr: 1 });
  assert.equal(g.target, 7); assert.equal(g.done, 1);
});

test('المحطات', () => {
  const b = E.computeBalances({ fajr: 10, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }, [{ kind: 'qada', prayer: 'fajr', count: 5, date: T }]);
  const ids = E.newlyReached(b, {}).map(m => m.id);
  assert.deepEqual(ids, ['first', 'five', 'p25', 'p50']);
  assert.deepEqual(E.newlyReached(b, { first: T, five: T, p25: T, p50: T }), []);
});

// ───────── اللغة الطبيعية ─────────
const P = s => parseEntry(s, T);
test('NLP: قضيت صلاة ظهر اليوم', () => {
  const r = P('قضيت صلاة ظهر اليوم');
  assert.equal(r.op, 'qada'); assert.deepEqual(r.items, [{ prayer: 'dhuhr', count: 1 }]); assert.equal(r.date, T);
});
test('NLP: صليت صلاتين عصر بتاريخ 17 ديسمبر 2026', () => {
  const r = P('صليت صلاتين عصر بتاريخ 17 ديسمبر 2026');
  assert.equal(r.op, 'ambiguous'); assert.deepEqual(r.items, [{ prayer: 'asr', count: 2 }]); assert.equal(r.date, '2026-12-17');
});
test('NLP: قضيت 3 فجر و2 مغرب', () => {
  const r = P('قضيت 3 فجر و2 مغرب');
  assert.equal(r.op, 'qada'); assert.deepEqual(r.items, [{ prayer: 'fajr', count: 3 }, { prayer: 'maghrib', count: 2 }]);
});
test('NLP: صليت خمس صلوات عشاء أمس', () => {
  const r = P('صليت خمس صلوات عشاء أمس');
  assert.deepEqual(r.items, [{ prayer: 'isha', count: 5 }]); assert.equal(r.date, '2026-12-16'); assert.equal(r.op, 'ambiguous');
});
test('NLP: قضيت ضهرين امبارح', () => {
  const r = P('قضيت ضهرين امبارح');
  assert.equal(r.op, 'qada'); assert.deepEqual(r.items, [{ prayer: 'dhuhr', count: 2 }]); assert.equal(r.date, '2026-12-16');
});
test('NLP: فاتتني صلاة الفجر اليوم', () => {
  const r = P('فاتتني صلاة الفجر اليوم');
  assert.equal(r.op, 'missed'); assert.deepEqual(r.items, [{ prayer: 'fajr', count: 1 }]);
});
test('NLP: صيغ متنوعة', () => {
  assert.deepEqual(P('قضيت العشاءين').items, [{ prayer: 'isha', count: 2 }]);
  assert.deepEqual(P('قضيت الصلوات الخمس').items.length, 5);
  assert.equal(P('قضيت فجر ٣').items[0].count, 3);
  assert.equal(P('قضيت عصر اول امبارح').date, '2026-12-15');
  assert.equal(P('قضيت مغرب 5/12').date, '2026-12-05');
  assert.equal(P('قضيت مغرب 20/12').date, '2025-12-20'); // بدون سنة وفي المستقبل → السنة الماضية
  assert.ok(P('قضيت فجر 2027-01-01').errors.length > 0); // تاريخ مستقبلي
  assert.equal(P('صليت الظهر').op, 'ambiguous');
  assert.ok(P('قضيت حاجة').errors.length > 0);
  assert.equal(P('مصليتش العصر امبارح').op, 'missed');
});
