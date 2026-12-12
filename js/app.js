/* واجهة المريض: حجز ميعاد، عرض الحجوزات، إلغاء الحجز — كل البيانات مباشرة من Firestore */

import { clinic } from './lib/config.js';
import { clinicNow, dayName, prettyDate, ARABIC_MONTHS } from './lib/time.js';
import { availabilityForDate, upcomingDays } from './lib/schedule.js';
import { validateBooking, appointmentView, relativeDay, publicSettings, normalizePhone } from './lib/helpers.js';
import {
  appointmentsForDate,
  appointmentsBetween,
  appointmentsForPatient,
  bookedTimes,
  bookAppointment,
  cancelAppointment,
  getPatient,
  seedDemoIfEmpty,
  sweepNoShows
} from './lib/db.js';

const $ = (selector) => document.querySelector(selector);

const SESSION_KEY = 'clinic_patient_session';
const SESSION_HOURS = 12;

const state = {
  settings: null,
  days: [],
  selectedDate: null,
  selectedTime: null,
  patient: null,
  appointments: [],
  lastAppointment: null
};

// ---------- الجلسة (بدل الكوكي اللي كان على السيرفر) ----------

function saveSession(patient) {
  const payload = { phone: patient.phone, expiresAt: Date.now() + SESSION_HOURS * 3600 * 1000 };
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch (err) {
    /* التخزين مقفول في المتصفح؟ مش مشكلة، الجلسة هتضيع بس */
  }
}

function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !data.phone || data.expiresAt < Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return data;
  } catch (err) {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch (err) {
    /* متجاهل */
  }
}

// ---------- أدوات مساعدة ----------

function toast(message, type) {
  const wrap = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .3s';
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

const STATUS_LABELS = {
  booked: 'محجوز',
  completed: 'تمت الزيارة',
  no_show: 'لم يحضر',
  cancelled: 'ملغي'
};

function dateLabel(dateStr) {
  const parts = dateStr.split('-').map(Number);
  return parts[2] + ' ' + ARABIC_MONTHS[parts[1] - 1];
}

function dayNumber(dateStr) {
  return Number(dateStr.split('-')[2]);
}

// ---------- التبديل بين الصفحات ----------

function showView(name) {
  ['book', 'my'].forEach((view) => {
    $('#view-' + view).classList.toggle('hidden', view !== name);
  });
  document.querySelectorAll('.nav-btn[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (name === 'my') loadMyBookings();
}

document.querySelectorAll('.nav-btn[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});

// ---------- خطوات الحجز ----------

function setStep(step) {
  $('#step-days').classList.toggle('hidden', step !== 1);
  $('#step-slots').classList.toggle('hidden', step !== 2);
  $('#step-form').classList.toggle('hidden', step !== 3);
  $('#step-done').classList.toggle('hidden', step !== 4);

  [1, 2, 3].forEach((n) => {
    const pill = $('#pill' + n);
    pill.classList.toggle('active', n === step);
    pill.classList.toggle('done', n < step);
  });
}

function loadSettings() {
  const settings = publicSettings(clinic, clinicNow());
  state.settings = settings;
  const setText = (sel, value) => {
    const el = $(sel);
    if (el) el.textContent = value || '';
  };

  document.title = 'حجز ميعاد - ' + settings.clinicName;
  setText('#brandName', settings.clinicName);
  setText('#footerName', settings.clinicName);
  setText('#footerBrandName', settings.clinicName);
  setText('#footerAddress', clinic.address);

  // الهيرو: اسم الدكتور الكامل، التخصص، والمؤهلات
  setText('#heroTitle', settings.doctorName);
  setText('#heroText', clinic.specialty);
  setText('#heroCredentials', clinic.credentials);
  setText('#aboutDoctor', settings.doctorName + '، ' + clinic.specialty + '. ' + clinic.credentials + '.');
  setText('#factHours', 'من ' + settings.workStartLabel + ' لـ ' + settings.workEndLabel);
  setText('#factAddress', clinic.address);
  setText('#factPhone', clinic.phones && clinic.phones.length ? clinic.phones[0] : '');

  setText('#chipHours', 'من ' + settings.workStartLabel + ' لـ ' + settings.workEndLabel);
  setText('#chipSlot', 'الكشف ' + settings.slotMinutes + ' دقيقة');
  setText(
    '#cardMeta',
    'الكشف ' + settings.slotMinutes + ' دقيقة · من ' + settings.workStartLabel + ' لـ ' + settings.workEndLabel
  );
  $('#daysHint').textContent = 'العيادة بتفتح كل يوم ما عدا الخميس والجمعة';

  // قيمة الكشف والدفع وسياسة الإلغاء
  setText('#feeValue', clinic.consultationFee + ' ' + clinic.currencyLabel);
  setText('#feeNote', clinic.paymentNote);
  setText('#chipFee', 'الكشف ' + clinic.consultationFee + ' ' + clinic.currencyLabel);
  setText('#chipPay', clinic.paymentNote);
  setText('#sumFee', clinic.consultationFee + ' ' + clinic.currencyLabel);
  setText('#sumPay', clinic.paymentNote);
  setText(
    '#noShowPolicy',
    'ولو الحجز فضل محجوز لحد الساعة ' + settings.noShowCutoffLabel + ' يوم الميعاد، بيتسجل «لم يحضر» تلقائيًا.'
  );
  setText('#clinicSpecialty', clinic.specialty);
  setText('#clinicCredentials', clinic.credentials);
  setText('#clinicAddress', clinic.address);
  const phonesEl = $('#clinicPhones');
  if (phonesEl && clinic.phones && clinic.phones.length) {
    phonesEl.innerHTML = '';
    clinic.phones.forEach((num, i) => {
      if (i) phonesEl.appendChild(document.createTextNode(' — '));
      const a = document.createElement('a');
      a.href = 'tel:' + num;
      a.textContent = num;
      phonesEl.appendChild(a);
    });
  }
}

async function loadDays() {
  const now = clinicNow();
  const appointments = await appointmentsBetween(now.date, addDaysSafe(now.date, clinic.daysAhead));
  const byDate = new Map();
  appointments.forEach((a) => {
    if (a.status !== 'booked' && a.status !== 'completed') return;
    if (!byDate.has(a.date)) byDate.set(a.date, new Set());
    byDate.get(a.date).add(a.time);
  });

  state.days = upcomingDays(clinic, now, (date) => byDate.get(date) || new Set()).map((day) => ({
    ...day,
    dayName: dayName(day.date),
    dateLabel: prettyDate(day.date),
    relative: relativeDay(day.date, now)
  }));
  renderDays();
}

function addDaysSafe(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function renderDays() {
  const strip = $('#daysStrip');
  strip.innerHTML = '';

  if (!state.days.length) {
    strip.innerHTML = '<div class="empty-state"><span class="emoji">📅</span>مفيش أيام متاحة للحجز حاليًا</div>';
    return;
  }

  state.days.forEach((day) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'day-chip' + (state.selectedDate === day.date ? ' selected' : '');
    btn.disabled = day.available === 0;
    btn.innerHTML =
      '<span class="d-name">' + day.dayName + '</span>' +
      '<span class="d-num">' + dayNumber(day.date) + '</span>' +
      '<span class="d-count">' +
      (day.available === 0 ? 'مكتمل' : day.available + ' ميعاد متاح') +
      '</span>';
    btn.addEventListener('click', () => selectDay(day.date));
    strip.appendChild(btn);
  });

  if (!state.days.some((d) => d.available > 0)) {
    const note = document.createElement('p');
    note.className = 'section-hint';
    note.style.marginTop = '6px';
    note.textContent = 'كل المواعيد محجوزة في الأيام الجاية. جرب تاني بكرة أو اتصل بالعيادة.';
    strip.appendChild(note);
  }
}

async function selectDay(date, options = {}) {
  state.selectedDate = date;
  state.selectedTime = null;
  renderDays();

  const appointments = await appointmentsForDate(date);
  const booked = bookedTimes(appointments);
  const now = clinicNow();
  const result = availabilityForDate(date, booked, clinic, now);

  $('#slotsHint').textContent = dayName(date) + ' ' + prettyDate(date);
  const grid = $('#slotsGrid');
  grid.innerHTML = '';

  const available = result.slots.filter((slot) => slot.available);
  let firstFreeBtn = null;
  if (!available.length) {
    grid.innerHTML = '<div class="empty-state"><span class="emoji">⏰</span>مفيش مواعيد فاضية في اليوم ده، اختار يوم تاني</div>';
  } else {
    result.slots.forEach((slot) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-btn';
      btn.textContent = slot.label || toLabel(slot.time);
      btn.disabled = !slot.available;
      if (slot.available && !firstFreeBtn) firstFreeBtn = btn;
      btn.addEventListener('click', () => selectSlot({ time: slot.time, label: btn.textContent }));
      grid.appendChild(btn);
    });
  }

  setStep(2);

  // أقرب ميعاد متاح: بنعلّم أول ميعاد فاضي عشان المريض يشوفه على طول
  if (options.highlightFirst && firstFreeBtn) {
    firstFreeBtn.classList.add('suggested');
    firstFreeBtn.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }
}

/** أقرب يوم فيه ميعاد فاضي، وبينقل المريض على طول لخطوة الميعاد */
function goNearestAvailable() {
  const note = $('#nearestNote');
  note.classList.add('hidden');

  if (!state.days.length) {
    note.textContent = 'لسه بنجيب المواعيد، استنى ثانية وجرب تاني.';
    note.classList.remove('hidden');
    return;
  }

  const day = state.days.find((d) => d.available > 0);
  if (!day) {
    note.textContent =
      'مفيش ميعاد فاضي في الأيام الجاية كلها. اتصل بالعيادة على ' + clinic.phones[0] + ' ونحجزلك بالتليفون.';
    note.classList.remove('hidden');
    return;
  }

  selectDay(day.date, { highlightFirst: true })
    .then(() => toast('أقرب ميعاد: ' + day.dayName + ' ' + dateLabel(day.date), 'ok'))
    .catch((err) => toast(err.message, 'err'));
}

$('#nearestBtn').addEventListener('click', goNearestAvailable);

function toLabel(time) {
  const [h, m] = time.split(':').map(Number);
  const period = h >= 12 ? 'م' : 'ص';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return hour + ':' + String(m).padStart(2, '0') + ' ' + period;
}

function selectSlot(slot) {
  state.selectedTime = slot.time;
  document.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.classList.toggle('selected', btn.textContent === slot.label);
  });

  $('#sumDate').textContent = dayName(state.selectedDate) + ' ' + dateLabel(state.selectedDate);
  $('#sumTime').textContent = slot.label;
  $('#sumSlot').textContent = state.settings.slotMinutes + ' دقيقة';

  if (state.patient) {
    $('#patientName').value = state.patient.name;
    $('#patientPhone').value = state.patient.phone;
    $('#patientName').readOnly = true;
    $('#patientPhone').readOnly = true;
  }

  // نسيب نبضة الاختيار تبان لحظة قبل الانتقال (من غير تأخير لو الحركة مقللة)
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (calm) {
    setStep(3);
  } else {
    const picked = slot.time;
    setTimeout(() => {
      if (state.selectedTime === picked && !$('#step-slots').classList.contains('hidden')) setStep(3);
    }, 300);
  }
}

// ---------- تأكيد الحجز ----------

$('#bookingForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorBox = $('#formError');
  const confirmBtn = $('#confirmBtn');
  errorBox.classList.add('hidden');

  const body = {
    name: $('#patientName').value.trim(),
    phone: $('#patientPhone').value.trim(),
    note: $('#patientNote').value.trim(),
    date: state.selectedDate,
    time: state.selectedTime
  };

  confirmBtn.disabled = true;
  confirmBtn.textContent = 'بيتسجل...';
  try {
    // نفس فحوصات السيرفر، بس في المتصفح
    const check = validateBooking(body, clinic, clinicNow());
    if (!check.ok) {
      const error = new Error(check.errors[0]);
      error.status = 400;
      throw error;
    }

    const result = await bookAppointment({
      name: check.value.name,
      phone: check.value.phone,
      date: check.value.date,
      time: check.value.time,
      note: check.value.note,
      source: 'online'
    });

    state.patient = result.patient;
    saveSession(result.patient);
    showSuccess(appointmentView(result.appointment));
    await loadDays();
  } catch (err) {
    errorBox.textContent = err.message || 'حصل خطأ، جرب تاني';
    errorBox.classList.remove('hidden');
    // لو الميعاد اتحجز في نفس اللحظة، نرجعه يختار تاني
    if (err.code === 'slot-taken' || err.status === 409) {
      setTimeout(() => selectDay(state.selectedDate), 900);
    }
  } finally {
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'تأكيد الحجز';
  }
});

function showSuccess(appointment) {
  state.lastAppointment = appointment;
  $('#doneCode').textContent = appointment.code;
  $('#doneCodeRow').textContent = appointment.code;
  $('#doneName').textContent = appointment.patient ? appointment.patient.name : '';
  $('#doneDate').textContent = appointment.dayName + ' ' + appointment.dateLabel;
  $('#doneTime').textContent = appointment.timeLabel;
  setStep(4);
  // نجيب شاشة النجاح قدام عين المريض عشان يشوف التأكيد
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('#step-done').scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
}

$('#bookAnother').addEventListener('click', () => {
  state.selectedTime = null;
  $('#patientNote').value = '';
  $('#formError').classList.add('hidden');
  setStep(1);
  loadDays().catch((err) => toast(err.message, 'err'));
});

$('#goMyBookings').addEventListener('click', () => showView('my'));
$('#backToDays').addEventListener('click', () => {
  setStep(1);
  loadDays().catch((err) => toast(err.message, 'err'));
});
$('#backToSlots').addEventListener('click', () => {
  if (state.selectedDate) selectDay(state.selectedDate).catch((err) => toast(err.message, 'err'));
  else setStep(1);
});
$('#newBookingBtn').addEventListener('click', () => {
  setStep(1);
  showView('book');
});

// ---------- إضافة الميعاد للتقويم (.ics من غير سيرفر) ----------

const pad2 = (n) => String(n).padStart(2, '0');

/** وقت العيادة المحلي ← لحظة UTC (عشان فروق التوقيت والصيفي تتحسب صح) */
function clinicTimeToUtc(dateStr, timeStr, timezone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const target = Date.UTC(y, m - 1, d, hh, mm);
  let ts = target;
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || clinic.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(ts));
    const get = (type) => Number(parts.find((p) => p.type === type).value);
    const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    const offset = wall - ts; // فرق التوقيت (UTC+2 شتا / UTC+3 صيف) في اللحظة دي
    if (offset === 0) break;
    ts = target - offset;
  }
  return ts;
}

function icsStamp(ms) {
  const d = new Date(ms);
  return (
    d.getUTCFullYear() +
    pad2(d.getUTCMonth() + 1) +
    pad2(d.getUTCDate()) +
    'T' +
    pad2(d.getUTCHours()) +
    pad2(d.getUTCMinutes()) +
    pad2(d.getUTCSeconds()) +
    'Z'
  );
}

/** تقسيم السطر على 75 بايت حسب RFC 5545 (من غير ما نكسر حرف عربي) */
function foldIcsLine(line) {
  const encoder = new TextEncoder();
  const chunks = [];
  let current = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > limit) {
      chunks.push(current);
      current = '';
      bytes = 0;
      limit = 74; // سطر المتابعة بيبدأ بمسافة، والمسافة بتحسب
    }
    current += ch;
    bytes += size;
  }
  chunks.push(current);
  return chunks.join('\r\n ');
}

const icsText = (value) =>
  String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');

/** ملف التقويم: الموعد بتوقيت العيادة + اسم العيادة والعنوان والتليفون */
function buildIcs(appointment) {
  const start = clinicTimeToUtc(appointment.date, appointment.time, clinic.timezone);
  const end = start + clinic.slotMinutes * 60000;
  const description = [
    clinic.doctorName,
    'الموعد: ' + appointment.dayName + ' ' + appointment.dateLabel + ' - ' + appointment.timeLabel,
    'رقم الحجز: ' + appointment.code,
    'للاستفسار: ' + clinic.phones.join(' - ')
  ].join('\n');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//clinic-booking//patient appointment//AR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + appointment.code + '-' + appointment.date.replace(/-/g, '') + '@clinic-booking',
    'DTSTAMP:' + icsStamp(Date.now()),
    'DTSTART:' + icsStamp(start),
    'DTEND:' + icsStamp(end),
    'SUMMARY:' + icsText('كشف في ' + clinic.clinicName),
    'LOCATION:' + icsText(clinic.address),
    'DESCRIPTION:' + icsText(description),
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'ACTION:DISPLAY',
    'DESCRIPTION:' + icsText('تذكير: كشف في ' + clinic.clinicName),
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/**
 * التحميل: آيفون بيفتح ملف التقويم على طول من data: URI،
 * وأندرويد/الكمبيوتر بينزّلوا ملف .ics ويتفتح في التقويم.
 */
function saveIcs(ics, filename) {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if (isIOS) {
    const link = document.createElement('a');
    link.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return 'ios';
  }

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'download';
}

$('#addToCalendar').addEventListener('click', () => {
  const appointment = state.lastAppointment;
  if (!appointment) return;
  const ics = buildIcs(appointment);
  const filename = 'clinic-' + appointment.date + '-' + appointment.time.replace(':', '') + '.ics';
  if (saveIcs(ics, filename) === 'download') {
    toast('ملف التقويم نزل في التحميلات، افتحه وهيضيف الميعاد', 'ok');
  }
});

// ---------- تسجيل دخول المريض ----------

async function loadMe() {
  const session = readSession();
  if (!session) {
    state.patient = null;
    state.appointments = [];
    return false;
  }

  const patient = await getPatient(session.phone);
  if (!patient) {
    clearSession();
    state.patient = null;
    state.appointments = [];
    return false;
  }

  const appointments = await appointmentsForPatient(patient.phone);
  const now = clinicNow();
  state.patient = { id: patient.id, name: patient.name, phone: patient.phone };
  state.appointments = appointments
    .map((a) => ({
      ...appointmentView(a),
      relative: relativeDay(a.date, now),
      canCancel: a.status === 'booked'
    }))
    .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  return true;
}

async function loadMyBookings() {
  let loggedIn = false;
  try {
    loggedIn = await loadMe();
  } catch (err) {
    toast(err.message, 'err');
  }
  $('#myLogin').classList.toggle('hidden', loggedIn);
  $('#myBookings').classList.toggle('hidden', !loggedIn);
  if (!loggedIn) return;

  $('#myTitle').textContent = 'حجوزات ' + state.patient.name;
  $('#mySubtitle').textContent = 'رقم الموبايل: ' + state.patient.phone;
  renderMyBookings();
}

function renderMyBookings() {
  const list = $('#myList');
  list.innerHTML = '';

  const upcoming = state.appointments.filter((a) => a.status === 'booked');
  const past = state.appointments.filter((a) => a.status !== 'booked');

  if (!state.appointments.length) {
    list.innerHTML = '<div class="card card-pad empty-state"><span class="emoji">🗓️</span>مفيش حجوزات لحد دلوقتي</div>';
    return;
  }

  if (upcoming.length) {
    list.insertAdjacentHTML('beforeend', '<h2 class="section-title" style="margin-top: 6px">الحجوزات الجاية</h2>');
    upcoming.forEach((appointment) => list.appendChild(bookingCard(appointment, true)));
  }

  if (past.length) {
    list.insertAdjacentHTML('beforeend', '<h2 class="section-title" style="margin-top: 14px">حجوزات قديمة</h2>');
    past.forEach((appointment) => list.appendChild(bookingCard(appointment, false)));
  }
}

function bookingCard(appointment, isUpcoming) {
  const item = document.createElement('div');
  item.className = 'booking-item';
  item.innerHTML =
    '<div class="booking-date">' +
    '<span class="bd-day">' + dayName(appointment.date) + '</span>' +
    '<span class="bd-num">' + dayNumber(appointment.date) + '</span>' +
    '<span class="bd-time">' + appointment.timeLabel + '</span>' +
    '</div>' +
    '<div class="booking-body">' +
    '<div class="bt">' + appointment.dateLabel + ' - ' + appointment.timeLabel + '</div>' +
    '<div class="bs">رقم الحجز: ' + appointment.code + (appointment.patientNote ? ' • ' + appointment.patientNote : '') + '</div>' +
    '</div>' +
    '<div class="booking-actions">' +
    '<span class="badge ' + appointment.status + '">' + STATUS_LABELS[appointment.status] + '</span>' +
    (isUpcoming && appointment.canCancel
      ? '<button class="btn danger sm" type="button">إلغاء الحجز</button>'
      : '') +
    '</div>';

  const cancelBtn = item.querySelector('button');
  if (cancelBtn) cancelBtn.addEventListener('click', () => confirmCancel(appointment));
  return item;
}

function confirmCancel(appointment) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML =
    '<div class="modal">' +
    '<h3>تلغي الحجز؟</h3>' +
    '<p>حجزك يوم ' + appointment.dateLabel + ' الساعة ' + appointment.timeLabel + ' هيتلغي، والميعاد هيتفضى لحد تاني.</p>' +
    '<div class="modal-actions">' +
    '<button class="btn danger" id="yesCancel" type="button">أيوه، الغي الحجز</button>' +
    '<button class="btn outline" id="noCancel" type="button">لا، سيبها</button>' +
    '</div></div>';
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.querySelector('#noCancel').addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  backdrop.querySelector('#yesCancel').addEventListener('click', async () => {
    try {
      await cancelAppointment(appointment.id, state.patient.phone);
      toast('تم إلغاء الحجز', 'ok');
      close();
      await loadMyBookings();
      await loadDays();
    } catch (err) {
      toast(err.message, 'err');
    }
  });
}

$('#loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const errorBox = $('#loginError');
  errorBox.classList.add('hidden');
  const phone = normalizePhone($('#loginPhone').value.trim());

  try {
    if (!/^01[0125]\d{8}$/.test(phone)) throw new Error('اكتب رقم موبايل صحيح');
    const patient = await getPatient(phone);
    if (!patient) throw new Error('مفيش حجز بالرقم ده. احجز ميعاد الأول.');
    saveSession(patient);
    await loadMyBookings();
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  }
});

$('#logoutBtn').addEventListener('click', async () => {
  clearSession();
  state.patient = null;
  state.appointments = [];
  await loadMyBookings();
  toast('تم تسجيل الخروج');
});

// ---------- البداية ----------

async function init() {
  try {
    loadSettings();
    await seedDemoIfEmpty();
    await sweepNoShows();
    await loadDays();
    await loadMe();
  } catch (err) {
    toast(err.message || 'مش قادر أوصل بقاعدة البيانات، جرب تحدّث الصفحة', 'err');
  }
}

init();
