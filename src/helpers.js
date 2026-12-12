'use strict';

const { dayName, prettyDate, prettyTime, isDateString, isTimeString, diffDays, toMinutes } = require('./time');
const { slotsForDate, isBookableDate, isFutureSlot } = require('./schedule');

/** توحيد رقم الموبايل: 01012345678 أو +201012345678 أو 00201012345678 */
function normalizePhone(raw) {
  let phone = String(raw || '').replace(/[\s\-()]/g, '');
  if (phone.startsWith('+20')) phone = '0' + phone.slice(3);
  else if (phone.startsWith('0020')) phone = '0' + phone.slice(4);
  else if (phone.startsWith('20') && phone.length === 12) phone = '0' + phone.slice(2);
  return phone;
}

function isValidEgyptianMobile(phone) {
  return /^01[0125]\d{8}$/.test(phone);
}

/** فحص بيانات الحجز وترجيع رسالة خطأ عربي واضحة */
function validateBooking(body, settings, now) {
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

  return { ok: errors.length === 0, errors, value: { name, phone, date, time, note: String(body.note || '').trim().slice(0, 300) } };
}

/** شكل الموعد اللي بيرجع للواجهة */
function appointmentView(appointment, patient) {
  return {
    id: appointment.id,
    code: appointment.code,
    date: appointment.date,
    time: appointment.time,
    status: appointment.status,
    source: appointment.source,
    patientNote: appointment.patientNote,
    visitNote: appointment.visitNote,
    createdAt: appointment.createdAt,
    dayName: dayName(appointment.date),
    dateLabel: prettyDate(appointment.date),
    timeLabel: prettyTime(appointment.time),
    endTimeLabel: prettyTime(endTime(appointment.time, 25)),
    patient: patient
      ? { id: patient.id, name: patient.name, phone: patient.phone }
      : undefined
  };
}

function endTime(time, minutes) {
  const total = toMinutes(time) + minutes;
  return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

function relativeDay(dateStr, now) {
  const offset = diffDays(now.date, dateStr);
  if (offset === 0) return 'النهاردة';
  if (offset === 1) return 'بكرة';
  if (offset === -1) return 'إمبارح';
  return dayName(dateStr);
}

module.exports = {
  normalizePhone,
  isValidEgyptianMobile,
  validateBooking,
  appointmentView,
  relativeDay,
  endTime
};
