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
  appointments: []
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
  document.title = 'حجز ميعاد - ' + settings.clinicName;
  $('#brandName').textContent = settings.clinicName;
  $('#footerName').textContent = settings.clinicName;
  $('#heroTitle').textContent = 'احجز ميعادك في ' + settings.clinicName;
  $('#heroText').textContent = 'اختار اليوم والميعاد اللي يناسبك، وحجزك هيتسجل باسمك في ثواني.';
  $('#chipHours').textContent = 'من ' + settings.workStartLabel + ' لـ ' + settings.workEndLabel;
  $('#chipSlot').textContent = 'الكشف ' + settings.slotMinutes + ' دقيقة';
  $('#daysHint').textContent = 'العيادة بتفتح كل يوم ما عدا الخميس والجمعة';

  const setText = (sel, value) => {
    const el = $(sel);
    if (el) el.textContent = value || '';
  };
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

async function selectDay(date) {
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
  if (!available.length) {
    grid.innerHTML = '<div class="empty-state"><span class="emoji">⏰</span>مفيش مواعيد فاضية في اليوم ده، اختار يوم تاني</div>';
  } else {
    result.slots.forEach((slot) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slot-btn';
      btn.textContent = slot.label || toLabel(slot.time);
      btn.disabled = !slot.available;
      btn.addEventListener('click', () => selectSlot({ time: slot.time, label: btn.textContent }));
      grid.appendChild(btn);
    });
  }

  setStep(2);
}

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

  setStep(3);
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
  $('#doneCode').textContent = appointment.code;
  $('#doneCodeRow').textContent = appointment.code;
  $('#doneName').textContent = appointment.patient ? appointment.patient.name : '';
  $('#doneDate').textContent = appointment.dayName + ' ' + appointment.dateLabel;
  $('#doneTime').textContent = appointment.timeLabel;
  setStep(4);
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
