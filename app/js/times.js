// مواقيت الصلاة — تُحسب محليًا على الجهاز بمكتبة Adhan (مفتوحة المصدر، مستخدمة على نطاق واسع)
// وفق طرق الحساب المعتمدة (الهيئة المصرية العامة للمساحة، أم القرى، رابطة العالم الإسلامي...).
// لا تُرسل أي بيانات إلى خوادم خارجية.
import { Coordinates, CalculationMethod, PrayerTimes, Madhab, HighLatitudeRule } from '../vendor/adhan.js';
import { addDays } from './engine.js';

export const METHODS = {
  Egyptian: 'الهيئة المصرية العامة للمساحة',
  UmmAlQura: 'أم القرى (السعودية)',
  MuslimWorldLeague: 'رابطة العالم الإسلامي',
  Dubai: 'دبي (الإمارات)',
  Kuwait: 'الكويت',
  Qatar: 'قطر',
  Karachi: 'جامعة العلوم الإسلامية بكراتشي',
  Turkey: 'رئاسة الشؤون الدينية التركية',
  Singapore: 'سنغافورة / ماليزيا / إندونيسيا',
  NorthAmerica: 'الجمعية الإسلامية لأمريكا الشمالية (ISNA)',
  MoonsightingCommittee: 'لجنة رؤية الهلال (أوروبا)',
};

// [الاسم، الدولة، خط العرض، خط الطول، المنطقة الزمنية، طريقة الحساب الافتراضية]
const C = (name, country, lat, lng, tz, method) => ({ name, country, lat, lng, tz, method });
export const CITIES = [
  C('القاهرة', 'مصر', 30.0444, 31.2357, 'Africa/Cairo', 'Egyptian'),
  C('الجيزة', 'مصر', 30.0131, 31.2089, 'Africa/Cairo', 'Egyptian'),
  C('الإسكندرية', 'مصر', 31.2001, 29.9187, 'Africa/Cairo', 'Egyptian'),
  C('المنصورة', 'مصر', 31.0409, 31.3785, 'Africa/Cairo', 'Egyptian'),
  C('طنطا', 'مصر', 30.7865, 31.0004, 'Africa/Cairo', 'Egyptian'),
  C('الزقازيق', 'مصر', 30.5877, 31.5020, 'Africa/Cairo', 'Egyptian'),
  C('دمنهور', 'مصر', 31.0341, 30.4682, 'Africa/Cairo', 'Egyptian'),
  C('كفر الشيخ', 'مصر', 31.1107, 30.9388, 'Africa/Cairo', 'Egyptian'),
  C('بورسعيد', 'مصر', 31.2653, 32.3019, 'Africa/Cairo', 'Egyptian'),
  C('الإسماعيلية', 'مصر', 30.5965, 32.2715, 'Africa/Cairo', 'Egyptian'),
  C('السويس', 'مصر', 29.9668, 32.5498, 'Africa/Cairo', 'Egyptian'),
  C('الفيوم', 'مصر', 29.3084, 30.8428, 'Africa/Cairo', 'Egyptian'),
  C('بني سويف', 'مصر', 29.0661, 31.0994, 'Africa/Cairo', 'Egyptian'),
  C('المنيا', 'مصر', 28.1099, 30.7503, 'Africa/Cairo', 'Egyptian'),
  C('أسيوط', 'مصر', 27.1809, 31.1837, 'Africa/Cairo', 'Egyptian'),
  C('سوهاج', 'مصر', 26.5591, 31.6957, 'Africa/Cairo', 'Egyptian'),
  C('قنا', 'مصر', 26.1551, 32.7160, 'Africa/Cairo', 'Egyptian'),
  C('الأقصر', 'مصر', 25.6872, 32.6396, 'Africa/Cairo', 'Egyptian'),
  C('أسوان', 'مصر', 24.0889, 32.8998, 'Africa/Cairo', 'Egyptian'),
  C('الغردقة', 'مصر', 27.2579, 33.8116, 'Africa/Cairo', 'Egyptian'),
  C('مكة المكرمة', 'السعودية', 21.3891, 39.8579, 'Asia/Riyadh', 'UmmAlQura'),
  C('المدينة المنورة', 'السعودية', 24.4672, 39.6112, 'Asia/Riyadh', 'UmmAlQura'),
  C('الرياض', 'السعودية', 24.7136, 46.6753, 'Asia/Riyadh', 'UmmAlQura'),
  C('جدة', 'السعودية', 21.4858, 39.1925, 'Asia/Riyadh', 'UmmAlQura'),
  C('الدمام', 'السعودية', 26.4207, 50.0888, 'Asia/Riyadh', 'UmmAlQura'),
  C('دبي', 'الإمارات', 25.2048, 55.2708, 'Asia/Dubai', 'Dubai'),
  C('أبوظبي', 'الإمارات', 24.4539, 54.3773, 'Asia/Dubai', 'Dubai'),
  C('الشارقة', 'الإمارات', 25.3463, 55.4209, 'Asia/Dubai', 'Dubai'),
  C('الكويت', 'الكويت', 29.3759, 47.9774, 'Asia/Kuwait', 'Kuwait'),
  C('الدوحة', 'قطر', 25.2854, 51.5310, 'Asia/Qatar', 'Qatar'),
  C('المنامة', 'البحرين', 26.2285, 50.5860, 'Asia/Bahrain', 'MuslimWorldLeague'),
  C('مسقط', 'عُمان', 23.5880, 58.3829, 'Asia/Muscat', 'MuslimWorldLeague'),
  C('عمّان', 'الأردن', 31.9454, 35.9284, 'Asia/Amman', 'MuslimWorldLeague'),
  C('القدس', 'فلسطين', 31.7683, 35.2137, 'Asia/Hebron', 'MuslimWorldLeague'),
  C('غزة', 'فلسطين', 31.5017, 34.4668, 'Asia/Gaza', 'MuslimWorldLeague'),
  C('بيروت', 'لبنان', 33.8938, 35.5018, 'Asia/Beirut', 'MuslimWorldLeague'),
  C('دمشق', 'سوريا', 33.5138, 36.2765, 'Asia/Damascus', 'MuslimWorldLeague'),
  C('بغداد', 'العراق', 33.3152, 44.3661, 'Asia/Baghdad', 'MuslimWorldLeague'),
  C('صنعاء', 'اليمن', 15.3694, 44.1910, 'Asia/Aden', 'MuslimWorldLeague'),
  C('الخرطوم', 'السودان', 15.5007, 32.5599, 'Africa/Khartoum', 'Egyptian'),
  C('طرابلس', 'ليبيا', 32.8872, 13.1913, 'Africa/Tripoli', 'Egyptian'),
  C('تونس', 'تونس', 36.8065, 10.1815, 'Africa/Tunis', 'MuslimWorldLeague'),
  C('الجزائر', 'الجزائر', 36.7538, 3.0588, 'Africa/Algiers', 'MuslimWorldLeague'),
  C('الدار البيضاء', 'المغرب', 33.5731, -7.5898, 'Africa/Casablanca', 'MuslimWorldLeague'),
  C('الرباط', 'المغرب', 34.0209, -6.8416, 'Africa/Casablanca', 'MuslimWorldLeague'),
  C('نواكشوط', 'موريتانيا', 18.0735, -15.9582, 'Africa/Nouakchott', 'MuslimWorldLeague'),
  C('إسطنبول', 'تركيا', 41.0082, 28.9784, 'Europe/Istanbul', 'Turkey'),
  C('لندن', 'المملكة المتحدة', 51.5074, -0.1278, 'Europe/London', 'MoonsightingCommittee'),
  C('باريس', 'فرنسا', 48.8566, 2.3522, 'Europe/Paris', 'MoonsightingCommittee'),
  C('برلين', 'ألمانيا', 52.5200, 13.4050, 'Europe/Berlin', 'MoonsightingCommittee'),
  C('أمستردام', 'هولندا', 52.3676, 4.9041, 'Europe/Amsterdam', 'MoonsightingCommittee'),
  C('نيويورك', 'الولايات المتحدة', 40.7128, -74.0060, 'America/New_York', 'NorthAmerica'),
  C('تورنتو', 'كندا', 43.6532, -79.3832, 'America/Toronto', 'NorthAmerica'),
  C('كوالالمبور', 'ماليزيا', 3.1390, 101.6869, 'Asia/Kuala_Lumpur', 'Singapore'),
  C('جاكرتا', 'إندونيسيا', -6.2088, 106.8456, 'Asia/Jakarta', 'Singapore'),
  C('كراتشي', 'باكستان', 24.8607, 67.0011, 'Asia/Karachi', 'Karachi'),
];

export function deviceTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}
export function isValidTz(tz) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

// التاريخ التقويمي الحالي في منطقة زمنية معينة
export function dateInTz(instant, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(instant);
  const g = t => parts.find(p => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export function formatTime(instant, tz) {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(instant);
}

// يحسب مواقيت يوم تقويمي (YYYY-MM-DD) في موقع معين، مع بداية ونهاية وقت كل صلاة.
// نهاية الوقت: الفجر حتى الشروق، الظهر حتى العصر، العصر حتى المغرب، المغرب حتى العشاء، العشاء حتى فجر اليوم التالي.
export function dayTimes(loc, date) {
  if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return null;
  const params = (CalculationMethod[loc.method] || CalculationMethod.Egyptian)();
  params.madhab = loc.madhab === 'hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  if (Math.abs(loc.lat) > 48) params.highLatitudeRule = HighLatitudeRule.recommended(new Coordinates(loc.lat, loc.lng));
  if (loc.adjust) params.adjustments = { ...params.adjustments, ...loc.adjust };
  const coords = new Coordinates(loc.lat, loc.lng);
  const mk = d => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 12); };
  const pt = new PrayerTimes(coords, mk(date), params);
  const next = new PrayerTimes(coords, mk(addDays(date, 1)), params);
  const ok = [pt.fajr, pt.sunrise, pt.dhuhr, pt.asr, pt.maghrib, pt.isha, next.fajr].every(d => d instanceof Date && !isNaN(d));
  if (!ok) return null;
  return {
    fajr: { start: pt.fajr, end: pt.sunrise },
    sunrise: pt.sunrise,
    dhuhr: { start: pt.dhuhr, end: pt.asr },
    asr: { start: pt.asr, end: pt.maghrib },
    maghrib: { start: pt.maghrib, end: pt.isha },
    isha: { start: pt.isha, end: next.fajr },
  };
}
