/* فحص البيانات + شكل المواعيد اللي بيرجع للواجهة */

import { clinic } from './config.js';
import { dayName, prettyDate, prettyTime, isDateString, isTimeString, diffDays, toMinutes } from './time.js';
import { slotsForDate, isBookableDate, isFutureSlot } from './schedule.js';

/** توحيد رقم الموبايل: 01012345678 أو +201012345678 أو 00201012345678 */
export function normalizePhone(raw) {
  let phone = String(raw || '').replace(/[\s\-()]/g, '');
  if (phone.startsWith('+20')) phone = '0' + phone.slice(3);
  else if (phone.startsWith('0020')) phone = '0' + phone.slice(4);
  else if (phone.startsWith('20') && phone.length === 12) phone = '0' + phone.slice(2);
  return phone;
}

export function isValidEgyptianMobile(phone) {
  return /^01[0125]\d{8}$/.test(phone);
}

/** فحص بيانات الحجز وترجيع رسالة خطأ عربي واضحة */
export function validateBooking(body, settings, now) {
  const errors = [];
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');
  const phone = normalizePhone(body.phone);
  const date = String(body.date || '').trim();
  const time = String(body.time || '').trim();

  if (name.length < 3) errors.push('اكتب اسم المريض كامل (٣ حروف على الأقل)');
  if (name.length > 60) errors.push('الاسم طويل جدًا');
  if (!isValidEgyptianMobile(phone)) errors.push('رقم الموبايل مش صحيح، لازم يبدأ بـ 010 أو 011 أو 012 أو 015 ويكون ١١ رقم');
  if (!isDateString(date)) errors.push('اختار يوم صحيح للحجز');
  if (!isTimeString(time)) errors.push('اختار ميعاد صحيح');

  if (errors.length === 0) {
    if (!isBookableDate(date, settings, now)) {
      errors.push('اليوم ده مش متاح للحجز (إجازة أو بعيد عن النهاردة)');
    } else if (!slotsForDate(date, settings).includes(time)) {
      errors.push('الميعاد ده مش من مواعيد العيادة');
    } else if (!isFutureSlot(date, time, settings, now)) {
      errors.push('الميعاد ده عدّى، اختار ميعاد تاني');
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    value: { name, phone, date, time, note: String(body.note || '').trim().slice(0, 300) }
  };
}

function endTime(time, minutes) {
  const total = toMinutes(time) + minutes;
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

/** شكل الموعد اللي بيرجع للواجهة */
export function appointmentView(appointment, settings = clinic) {
  const patient = appointment.patientId
    ? {
        id: appointment.patientId,
        name: appointment.patientName || '',
        phone: appointment.patientPhone || appointment.patientId
      }
    : undefined;

  return {
    id: appointment.id,
    code: appointment.code,
    date: appointment.date,
    time: appointment.time,
    status: appointment.status,
    source: appointment.source,
    patientNote: appointment.patientNote || '',
    visitNote: appointment.visitNote || '',
    createdAt: appointment.createdAt,
    dayName: dayName(appointment.date),
    dateLabel: prettyDate(appointment.date),
    timeLabel: prettyTime(appointment.time),
    endTimeLabel: prettyTime(endTime(appointment.time, settings.slotMinutes)),
    patient
  };
}

export function relativeDay(dateStr, now) {
  const offset = diffDays(now.date, dateStr);
  if (offset === 0) return 'النهاردة';
  if (offset === 1) return 'بكرة';
  if (offset === -1) return 'إمبارح';
  return dayName(dateStr);
}

/** الإعدادات العامة اللي الواجهة محتاجاها (كانت بتيجي من /api/settings) */
export function publicSettings(settings = clinic, now = null) {
  const current = now || { date: '', time: '' };
  return {
    clinicName: settings.clinicName,
    doctorName: settings.doctorName,
    workStart: settings.workStart,
    workEnd: settings.workEnd,
    workStartLabel: prettyTime(settings.workStart),
    workEndLabel: prettyTime(settings.workEnd),
    slotMinutes: settings.slotMinutes,
    closedWeekdays: settings.closedWeekdays,
    daysAhead: settings.daysAhead,
    noShowCutoffLabel: prettyTime(settings.noShowCutoff),
    today: current.date,
    now: current.time,
    dayName: current.date ? dayName(current.date) : '',
    dateLabel: current.date ? prettyDate(current.date) : ''
  };
}

// كود قصير للمريض يقدر يقوله في التليفون (بدون حروف متشابهة)
export function bookingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i += 1) code += alphabet[bytes[i] % alphabet.length];
  return code;
}

export function newId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return prefix + '_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
