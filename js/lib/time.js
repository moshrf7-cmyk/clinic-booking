/* أدوات التاريخ والوقت — كل الحسابات بتوقيت العيادة مش توقيت المتصفح. */

import { clinic } from './config.js';

export function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

export function toHHMM(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

/** الوقت الحالي في توقيت العيادة */
export function clinicNow(timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone || clinic.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());

  const get = (type) => parts.find((p) => p.type === type).value;
  const date = get('year') + '-' + get('month') + '-' + get('day');
  const time = get('hour') + ':' + get('minute');
  return { date, time, minutes: toMinutes(time) };
}

/** رقم اليوم في الأسبوع لتاريخ مكتوب YYYY-MM-DD (0 = الأحد) */
export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** فرق الأيام بين تاريخين */
export function diffDays(fromDate, toDate) {
  const a = new Date(fromDate + 'T00:00:00Z').getTime();
  const b = new Date(toDate + 'T00:00:00Z').getTime();
  return Math.round((b - a) / 86400000);
}

export const ARABIC_DAYS = ['الأحد', 'الاتنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const ARABIC_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

export function dayName(dateStr) {
  return ARABIC_DAYS[weekdayOf(dateStr)];
}

export function prettyDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return d + ' ' + ARABIC_MONTHS[m - 1] + ' ' + y;
}

export function prettyTime(hhmm) {
  let [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'م' : 'ص';
  h = h % 12 === 0 ? 12 : h % 12;
  return h + ':' + String(m).padStart(2, '0') + ' ' + period;
}

export function isDateString(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isTimeString(value) {
  return typeof value === 'string' && /^\d{2}:\d{2}$/.test(value);
}
