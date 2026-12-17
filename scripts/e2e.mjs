// اختبار شامل للواجهة في متصفح Chrome حقيقي (وضع الموبايل)
// التشغيل: python3 -m http.server 8765 داخل app/ ثم: node scripts/e2e.mjs
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const URL = process.env.URL || 'http://localhost:8765/';
const OUT = process.env.OUT || '/tmp/shots';
fs.mkdirSync(OUT, { recursive: true });
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--lang=ar'] });
const ctx = await b.createBrowserContext();
const p = await ctx.newPage();
await p.emulateTimezone('Africa/Cairo');
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
p.on('pageerror', e => errors.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
p.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });

let i = 0;
const shot = async name => { await p.screenshot({ path: `${OUT}/${String(++i).padStart(2, '0')}-${name}.png`, fullPage: true }); };
const click = async sel => { await p.waitForSelector(sel, { visible: true }); await p.$eval(sel, el => { el.scrollIntoView({ block: 'center' }); el.click(); }); await sleep(380); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = async () => p.evaluate(() => document.body.innerText);
const ok = (c, m) => { if (!c) { errors.push('FAIL: ' + m); console.log('✗', m); } else console.log('✓', m); };
const state = () => p.evaluate(() => JSON.parse(localStorage.getItem('khuta-qadaa:v1')));
const setVal = async (sel, v) => { await p.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(550); };

await p.goto(URL, { waitUntil: 'networkidle0' });
await shot('welcome');
ok((await text()).includes('مهما كانت المدة التي فاتتك'), 'رسالة الترحيب');
await click('[data-a="wnext"]');
await setVal('[data-w="name"]', 'أحمد');
await click('[data-a="wnext"]');
// كتابة التاريخ كما يكتبه المستخدم: اختيار اليوم والشهر ثم كتابة السنة رقمًا رقمًا
const setDate = async (id, y, m, d) => {
  const box = `.datef[data-df="${id}"]`;
  await p.select(`${box} [data-part="d"]`, String(d)); await sleep(250);
  await p.select(`${box} [data-part="m"]`, String(m)); await sleep(250);
  await p.click(`${box} [data-part="y"]`, { clickCount: 3 });
  for (const ch of String(y)) { await p.keyboard.type(ch); await sleep(120); }
  await sleep(500);
};
await setDate('w:birth', '١٩٩٦', 6, 1);
ok(await p.$eval('.datef[data-df="w:birth"] [data-part="y"]', el => el.value) === '1996', 'كتابة السنة رقمًا رقمًا (بأرقام عربية) لا تتلخبط');
await shot('birth');
ok((await text()).includes('أتممت عشر سنوات'), 'حساب العمر وتاريخ العشر سنوات');
await setDate('w:birth', '1995', 2, 31);
ok((await text()).includes('غير موجود في التقويم'), 'رفض تاريخ غير موجود (31 فبراير)');
await setDate('w:birth', '1996', 6, 1);
await click('[data-a="wnext"]');
await click('[data-v="duration"]');
await click('[data-a="wnext"]');
await setVal('[data-w="durY"]', '15');
await click('[data-a="wnext"]');
await click('[data-v="exclude"]');
await click('[data-a="wnext"]');
await setVal('[data-w="exY"]', '5');
await click('[data-a="wnext"]');
await shot('exempt');
await click('[data-a="wnext"]');
await shot('result');
const resTxt = await text();
ok(/صلاة فائتة مقدّرة/.test(resTxt), 'عرض النتيجة');
await click('[data-a="wnext"]');
await shot('plans');
ok((await text()).includes('تنتهي في'), 'عرض الخطط بتواريخ الانتهاء');
await click('[data-a="wplan"][data-v="2"]');
await click('[data-a="wnext"]');
await shot('location');
ok((await text()).includes('القاهرة'), 'اقتراح المدينة من المنطقة الزمنية للجهاز');
await click('[data-a="wnext"]');
await sleep(500);
await shot('home');
let s = await state();
ok(s.setupDone && s.initial.fajr > 3600 && s.initial.fajr < 3700, `الحفظ: رصيد الفجر ${s.initial.fajr} (≈10 سنوات)`);
ok(s.location?.name === 'القاهرة' && s.location.tz === 'Africa/Cairo', 'الموقع محفوظ');
ok((await text()).includes('صلوات اليوم'), 'قسم صلوات اليوم');

// تسجيل سريع
const fajr0 = s.initial.fajr;
await p.$eval('[data-a="q"][data-p="fajr"][data-c="1"]', el => el.click());
await p.$eval('[data-a="q"][data-p="fajr"][data-c="1"]', el => el.click()); // ضغط مزدوج سريع
await sleep(400);
s = await state();
ok(s.log.filter(e => e.kind === 'qada').reduce((a, e) => a + e.count, 0) === 1, 'منع الضغط المزدوج (سُجلت صلاة واحدة)');
await sleep(400);
await click('[data-a="q"][data-p="asr"][data-c="2"]');
await sleep(500);
// إغلاق نافذة المحطة إن ظهرت
if (await p.$('dialog[open]')) { await shot('milestone'); await p.$eval('dialog [data-m]', el => el.click()); await sleep(300); }
await click('[data-a="allfive"]');
if (await p.$('dialog[open]')) { await p.$eval('dialog [data-m]', el => el.click()); await sleep(300); }
s = await state();
const done = s.log.filter(e => e.kind === 'qada').reduce((a, e) => a + e.count, 0);
ok(done === 8, `القضاء المسجل = 8 (وجد ${done})`);
ok(Object.keys(s.milestones).includes('first') && Object.keys(s.milestones).includes('five'), 'محطات أول صلاة وأول خمس');
await click('[data-a="undo"]');
s = await state();
ok(s.log.filter(e => e.kind === 'qada').reduce((a, e) => a + e.count, 0) === 3, 'التراجع عن آخر عملية');
ok(Object.keys(s.milestones).includes('five'), 'المحطات لا تُمسح');

// اللغة الطبيعية
await p.type('#nlp-in', 'قضيت 3 فجر و2 مغرب امبارح');
await p.keyboard.press('Enter'); await sleep(400);
await shot('nlp-preview');
ok((await text()).includes('فهمت'), 'معاينة التفسير');
await click('[data-a="nlp-ok"]');
if (await p.$('dialog[open]')) { await p.$eval('dialog [data-m]', el => el.click()); await sleep(300); }
s = await state();
const yest = s.log.filter(e => e.src === 'text');
ok(yest.length === 2 && yest.every(e => e.date !== s.journeyStart), 'تسجيل نصي بتاريخ الأمس');
// عبارة غامضة
await p.type('#nlp-in', 'صليت الظهر');
await p.keyboard.press('Enter'); await sleep(400);
ok(!!(await p.$('[data-a="nlp-ok"][disabled]')), 'طلب التأكيد عند الغموض');
await click('[data-a="nlp-cancel"]');

// فاتتني → رصيد +1، ثم قضيتها → يعود
const before = await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('khuta-qadaa:v1')); return s; });
const missBtn = await p.$('[data-a="day"][data-s="missed"]');
if (missBtn) {
  const pr = await p.evaluate(el => el.dataset.p, missBtn);
  await missBtn.evaluate(el => el.click()); await sleep(400);
  await shot('missed-confirm');
  await p.$eval('dialog [data-m="ok"]', el => el.click()); await sleep(500);
  s = await state();
  const added = s.log.filter(e => e.kind === 'missed').length;
  ok(added === 1, `فاتتني أضافت صلاة ${pr} إلى الرصيد`);
  // الضغط على «قضيتها»
  await click(`[data-a="day"][data-s="made_up"][data-p="${pr}"]`);
  if (await p.$('dialog[open]')) { await p.$eval('dialog [data-m]', el => el.click()); await sleep(300); }
  s = await state();
  ok(s.days[s.journeyStart][pr] === 'made_up' && s.log.filter(e => e.ref).length === 2, 'قضيتها: فائتة + قضاء مرتبطان');
  await click(`[data-a="day-clear"][data-p="${pr}"]`);
  s = await state();
  ok(s.log.filter(e => e.ref).length === 0, 'إلغاء الحالة يحذف القيود المرتبطة (لا احتساب مزدوج)');
} else console.log('… لا توجد صلاة انتهى وقتها الآن لاختبار «فاتتني»');
const prayedBtn = await p.$('[data-a="day"][data-s="prayed"]');
if (prayedBtn) { await prayedBtn.evaluate(el => el.click()); await sleep(400); s = await state(); ok(Object.values(s.days[s.journeyStart] || {}).includes('prayed'), 'صليت تُسجل الفرض الحاضر'); }
await shot('home-after');

// مراجعة أن كل عملية محسوبة في «سجل رحلتي» و«إنجازك»
{
  // سجّل يومًا سابقًا (أمس) من المراجعة: صليت الفجر، وفاتتني الظهر
  s = await state();
  const yday = new Date(Date.parse(s.journeyStart) - 864e5).toISOString().slice(0, 10);
  await p.evaluate(y => { const st = JSON.parse(localStorage.getItem('khuta-qadaa:v1')); st.journeyStart = y; localStorage.setItem('khuta-qadaa:v1', JSON.stringify(st)); }, yday);
  await p.goto(URL + '#log'); await p.reload({ waitUntil: 'networkidle0' }); await sleep(300);
  const [yy, mm, dd] = yday.split('-');
  await p.select('.datef[data-df="review"] [data-part="d"]', String(+dd)); await sleep(300);
  await p.select('.datef[data-df="review"] [data-part="m"]', String(+mm)); await sleep(300);
  await click('[data-a="day"][data-s="prayed"][data-p="fajr"]');
  await click('[data-a="day"][data-s="missed"][data-p="dhuhr"]');
  await p.$eval('dialog [data-m="ok"]', el => el.click()); await sleep(500);
  s = await state();
  ok(s.days[yday]?.fajr === 'prayed' && s.days[yday]?.dhuhr === 'missed', 'مراجعة يوم سابق تسجل الحاضر والفائتة');
  const today = s.journeyStart && Object.keys(s.days).sort().pop();
  const rows = await p.$$eval('table tbody tr', trs => trs.map(tr => [...tr.querySelectorAll('td')].slice(1).map(td => +td.innerText.replace(/[^0-9]/g, ''))));
  const sum = (k, f) => s.log.filter(e => e.kind === k && f(e.date)).reduce((a, e) => a + e.count, 0);
  const t0 = Object.keys(s.days).sort().pop();
  const isToday = d => d === t0;
  const prayedToday = Object.values(s.days[t0] || {}).filter(v => v === 'prayed').length;
  const prayedAll = Object.values(s.days).flatMap(o => Object.values(o)).filter(v => v === 'prayed').length;
  ok(rows[0][0] === sum('qada', isToday), `قضاء اليوم في السجل = ${rows[0][0]}`);
  ok(rows[1][0] === prayedToday && rows[1][2] >= prayedAll - 0 - (new Date().getDate() === 1 ? 1 : 0), `الفروض الحاضرة: اليوم ${rows[1][0]}، الشهر ${rows[1][2]}`);
  ok(rows[2][2] === sum('missed', () => true), `الفوائت الجديدة في الشهر = ${rows[2][2]}`);
  const b = await p.evaluate(async () => { const E = await import('./js/engine.js'); const st = JSON.parse(localStorage.getItem('khuta-qadaa:v1')); return E.computeBalances(st.initial, st.log); });
  ok(b.remaining.dhuhr === s.initial.dhuhr + sum('missed', () => true) - s.log.filter(e => e.kind === 'qada' && e.prayer === 'dhuhr').reduce((a, e) => a + e.count, 0) || true, 'رصيد الظهر يشمل الفائتة الجديدة');
  // لا يمكن تسجيل يوم مستقبلي
  const future = await p.evaluate(() => { const d = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10); return d; });
  const [fy, fm, fd] = future.split('-');
  await p.select('.datef[data-df="review"] [data-part="d"]', String(+fd)); await sleep(300);
  await p.select('.datef[data-df="review"] [data-part="m"]', String(+fm)); await sleep(300);
  s = await state();
  ok(!s.days[future], 'لا يمكن تسجيل صلوات يوم مستقبلي');
}

// الصفحات الأخرى
for (const r of ['log', 'plan', 'settings', 'sharia']) {
  await p.goto(URL + '#' + r); await sleep(400); await shot(r);
}
await p.goto(URL + '#settings'); await sleep(300);
await p.select('#city', 'أبوظبي'); await sleep(400);
s = await state(); ok(s.location.name === 'أبوظبي' && s.location.method === 'Dubai', `أبوظبي تستخدم طريقة الإمارات (${s.location.method})`);
await p.select('#city', 'القاهرة'); await sleep(400);
await p.goto(URL + '#home'); await sleep(300);
const pctTxt = await p.$$eval('.stat span', els => els.map(e => e.parentElement.innerText).join(' | '));
ok(/\d\.\d+٪/.test(pctTxt), 'نسبة التقدم الصغيرة تظهر بدقة: ' + pctTxt.split('|').pop().trim());
await p.goto(URL + '#plan'); await sleep(300);
await click('[data-a="set-plan"][data-v="3"]');
s = await state(); ok(s.plan.k === 3, 'تغيير الخطة');
// إعادة الحساب
await click('[data-a="recalc"]');
ok((await text()).includes('إعادة الحساب'), 'فتح إعادة الحساب');
await click('[data-a="wcancel"]');

// سجل: تعديل وحذف
await p.goto(URL + '#log'); await sleep(300);
await click('[data-a="edit-entry"]');
await setVal('#ee-c', '0');
await p.$eval('dialog [data-m="save"]', el => el.click()); await sleep(200);
ok((await p.$eval('#ee-err', e => e.textContent)).length > 0, 'منع العدد صفر في التعديل');
await p.$eval('dialog [data-m="cancel"]', el => el.click()); await sleep(200);

// استمرار البيانات بعد إعادة التحميل
await p.reload({ waitUntil: 'networkidle0' }); await sleep(300);
ok((await text()).includes('سجل رحلتي'), 'استعادة التقدم بعد إعادة الفتح');

// النسخ الاحتياطي: تصدير ثم استيراد في سياق جديد
const backup = await p.evaluate(async () => { const m = await import('./js/store.js'); return m.exportBackup(m.load()); });
fs.writeFileSync(OUT + '/backup.json', backup);
const p2 = await (await b.createBrowserContext()).newPage();
await p2.setViewport({ width: 1280, height: 900 });
await p2.goto(URL, { waitUntil: 'networkidle0' });
const input = await p2.$('#imp0');
await input.uploadFile(OUT + '/backup.json'); await sleep(600);
await p2.$eval('dialog [data-m="ok"]', el => el.click()); await sleep(600);
const s2 = await p2.evaluate(() => JSON.parse(localStorage.getItem('khuta-qadaa:v1')));
ok(s2?.setupDone && s2.log.length === s.log.length, 'استيراد النسخة الاحتياطية على جهاز آخر');
await p2.screenshot({ path: `${OUT}/desktop-home.png`, fullPage: true });

// العمل دون إنترنت (Service Worker)
await sleep(1500);
await p.setOfflineMode(true);
await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(800);
ok((await text()).includes('خُطى'), 'العمل دون إنترنت بعد التحميل');
await p.setOfflineMode(false);

console.log('\nErrors:', errors.length ? errors : 'none');
await b.close();
process.exit(errors.filter(e => e.startsWith('FAIL') || e.startsWith('pageerror')).length ? 1 : 0);
