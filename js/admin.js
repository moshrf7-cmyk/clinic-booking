/* لوحة العيادة: مواعيد اليوم، الحضور والغياب، ملفات المرضى — مباشرة على Firestore */

import { clinic } from './lib/config.js';
import { clinicNow, dayName, prettyDate, prettyTime } from './lib/time.js';
import { slotsForDate, isWorkingDay } from './lib/schedule.js';
import { validateBooking, appointmentView } from './lib/helpers.js';
import {
  appointmentsForDate,
  appointmentsForPatient,
  bookAppointment,
  patientsWithStats,
  setAppointmentStatus,
  sweepNoShows,
  updatePatient
} from './lib/db.js';

const $ = (selector) => document.querySelector(selector);

const SESSION_KEY = 'clinic_admin_session';
const ATTEMPTS_KEY = 'clinic_admin_attempts';
const SESSION_HOURS = 12;

const state = {
  settings: null,
  date: null,
  today: null,
  day: null,
  patients: [],
  currentPatientId: null
};

const STATUS_LABELS = {
  booked: 'محجوز',
  completed: 'حضر',
  no_show: 'لم يحضر',
  cancelled: 'ملغي'
};

function dateLabel(dateStr) {
  return prettyDate(dateStr);
}

function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(message, type) {
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

function modal(html, onMount) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = '<div class="modal">' + html + '</div>';
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  if (onMount) onMount(backdrop, close);
  return { backdrop, close };
}

// ---------- الدخول (فحص في المتصفح، مناسب لديمو) ----------

function sessionValid() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !data.expiresAt || data.expiresAt < Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      return false;
    }
    return true;
  } catch (err) {
    return false;
  }
}

function startSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ expiresAt: Date.now() + SESSION_HOURS * 3600 * 1000 }));
    localStorage.removeItem(ATTEMPTS_KEY);
  } catch (err) {
    /* متجاهل */
  }
}

function endSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch (err) {
    /* متجاهل */
  }
}

/** حد بسيط لمحاولات الدخول عشان كلمة السر ماتتخمّنش بسرعة */
function tooManyAttempts() {
  try {
    const raw = localStorage.getItem(ATTEMPTS_KEY);
    const now = Date.now();
    const record = raw ? JSON.parse(raw) : null;
    if (!record || now > record.resetAt) {
      localStorage.setItem(ATTEMPTS_KEY, JSON.stringify({ count: 1, resetAt: now + 10 * 60 * 1000 }));
      return false;
    }
    record.count += 1;
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(record));
    return record.count > 8;
  } catch (err) {
    return false;
  }
}

function boot() {
  $('#sideClinicName').textContent = clinic.clinicName;
  $('#sideDoctorName').textContent = clinic.doctorName;
  const specEl = $('#sideDoctorSpecialty');
  if (specEl) specEl.textContent = clinic.specialty || '';
  if (sessionValid()) {
    showApp();
  } else {
    $('#adminLogin').classList.remove('hidden');
    $('#adminPassword').focus();
  }
}

async function showApp() {
  $('#adminLogin').classList.add('hidden');
  $('#adminApp').classList.remove('hidden');
  const now = clinicNow();
  state.settings = clinic;
  state.today = now.date;
  state.date = now.date;
  try {
    await sweepNoShows(clinic, now);
    await loadDay(state.date);
  } catch (err) {
    toast(err.message, 'err');
  }
}

$('#adminLoginForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const errorBox = $('#adminLoginError');
  errorBox.classList.add('hidden');

  if (tooManyAttempts()) {
    errorBox.textContent = 'محاولات كتير غلط، استنى ١٠ دقايق وجرب تاني';
    errorBox.classList.remove('hidden');
    return;
  }

  if ($('#adminPassword').value !== clinic.adminPassword) {
    errorBox.textContent = 'كلمة السر غلط';
    errorBox.classList.remove('hidden');
    return;
  }

  startSession();
  $('#adminPassword').value = '';
  showApp();
});

$('#adminLogout').addEventListener('click', () => {
  endSession();
  location.reload();
});

// ---------- التنقل ----------

document.querySelectorAll('.admin-nav-btn[data-admin-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.adminView;
    document.querySelectorAll('.admin-nav-btn[data-admin-view]').forEach((b) => b.classList.toggle('active', b === btn));
    $('#view-day').classList.toggle('hidden', view !== 'day');
    $('#view-patients').classList.toggle('hidden', view !== 'patients');
    if (view === 'patients') loadPatients();
  });
});

$('#prevDay').addEventListener('click', () => loadDay(addDays(state.date, -1)).catch((err) => toast(err.message, 'err')));
$('#nextDay').addEventListener('click', () => loadDay(addDays(state.date, 1)).catch((err) => toast(err.message, 'err')));
$('#todayBtn').addEventListener('click', () => loadDay(state.today).catch((err) => toast(err.message, 'err')));

// ---------- مواعيد اليوم ----------

async function loadDay(date) {
  state.date = date;
  const current = clinicNow();
  const allForDay = await appointmentsForDate(date);

  // الحجوزات الملغية مش بتظهر في الجدول (الميعاد بقى فاضي)، لكن بنعدها للإحصاء
  const appointments = allForDay
    .filter((a) => a.status !== 'cancelled')
    .map((a) => appointmentView(a));

  const stats = { total: appointments.length, booked: 0, completed: 0, no_show: 0, cancelled: 0 };
  allForDay.forEach((a) => {
    if (a.status === 'cancelled') stats.cancelled += 1;
    else if (stats[a.status] !== undefined) stats[a.status] += 1;
  });

  const working = isWorkingDay(date);
  const allSlots = working ? slotsForDate(date) : [];
  const taken = new Set(
    appointments.filter((a) => a.status === 'booked' || a.status === 'completed').map((a) => a.time)
  );
  stats.available = allSlots.filter((t) => !taken.has(t)).length;

  const data = {
    date,
    dayName: dayName(date),
    dateLabel: prettyDate(date),
    working,
    isToday: date === current.date,
    now: current.time,
    stats,
    appointments,
    freeSlots: allSlots.filter((t) => !taken.has(t)).map((t) => ({ time: t, label: prettyTime(t) }))
  };

  state.day = data;

  const label = dayName(date) + ' ' + dateLabel(date);
  $('#dayLabel').textContent = data.isToday ? label + ' (النهاردة)' : label;
  $('#statTotal').textContent = data.stats.total;
  $('#statBooked').textContent = data.stats.booked;
  $('#statCompleted').textContent = data.stats.completed;
  $('#statAvailable').textContent = data.stats.available;
  $('#tableHint').textContent = data.working ? 'عدد المواعيد الفاضية: ' + data.stats.available : 'العيادة إجازة في اليوم ده';

  renderTable(data);
}

function renderTable(data) {
  const wrap = $('#dayTableWrap');
  if (!data.working) {
    wrap.innerHTML = '<div class="card card-pad empty-state"><span class="emoji">🌙</span>العيادة إجازة في اليوم ده (الخميس والجمعة)</div>';
    return;
  }
  if (!data.appointments.length) {
    wrap.innerHTML =
      '<div class="card card-pad empty-state"><span class="emoji">🗓️</span>مفيش حجوزات في اليوم ده' +
      '<div style="margin-top: 12px"><button class="btn sm" id="emptyAddBtn" type="button">أضف حجز</button></div></div>';
    const btn = $('#emptyAddBtn');
    if (btn) btn.addEventListener('click', openAddBooking);
    return;
  }

  const rows = data.appointments
    .map((a) => {
      const actions = [];
      if (a.status === 'booked') {
        actions.push('<button class="btn soft sm" data-action="completed" data-id="' + a.id + '">حضر</button>');
        actions.push('<button class="btn outline sm" data-action="no_show" data-id="' + a.id + '">غائب</button>');
        actions.push('<button class="btn danger sm" data-action="cancelled" data-id="' + a.id + '">إلغاء</button>');
      } else {
        actions.push('<button class="btn ghost sm" data-action="booked" data-id="' + a.id + '">رجّع الحجز</button>');
      }
      const note = a.patientNote
        ? '<div style="font-size: 0.78rem; color: var(--muted); margin-top: 2px">' + escapeHtml(a.patientNote) + '</div>'
        : '';
      return (
        '<tr>' +
        '<td class="time-cell">' + a.timeLabel + '</td>' +
        '<td class="patient-cell"><div class="p-name">' + escapeHtml(a.patient ? a.patient.name : '—') + '</div>' +
        '<span class="p-phone">' + escapeHtml(a.patient ? a.patient.phone : '') + '</span>' + note + '</td>' +
        '<td class="code-cell">' + a.code + '</td>' +
        '<td><span class="badge ' + a.status + '">' + STATUS_LABELS[a.status] + '</span></td>' +
        '<td><div class="row-actions">' + actions.join('') + '</div></td>' +
        '</tr>'
      );
    })
    .join('');

  wrap.innerHTML =
    '<table class="appt-table"><thead><tr>' +
    '<th style="width: 110px">الميعاد</th><th>المريض</th><th style="width: 90px">رقم الحجز</th>' +
    '<th style="width: 100px">الحالة</th><th style="width: 220px">إجراءات</th>' +
    '</tr></thead><tbody>' + rows + '</tbody></table>';

  wrap.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => changeStatus(btn.dataset.id, btn.dataset.action));
  });
}

async function changeStatus(id, status) {
  if (status === 'completed') {
    return markCompleted(id);
  }
  const labels = { no_show: 'تسجيل غياب المريض؟', cancelled: 'إلغاء الحجز؟', booked: 'إرجاع الحجز لحالته الأولى؟' };
  modal(
    '<h3>' + labels[status] + '</h3><p>التغيير هيظهر فورًا في جدول اليوم.</p>' +
      '<div class="modal-actions"><button class="btn" id="mOk" type="button">تأكيد</button>' +
      '<button class="btn outline" id="mNo" type="button">رجوع</button></div>',
    (backdrop, close) => {
      backdrop.querySelector('#mNo').addEventListener('click', close);
      backdrop.querySelector('#mOk').addEventListener('click', async () => {
        try {
          await setAppointmentStatus(id, status);
          close();
          toast('تم التحديث', 'ok');
          await loadDay(state.date);
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    }
  );
}

function markCompleted(id) {
  modal(
    '<h3>تسجيل حضور المريض</h3><p>تقدر تكتب ملاحظة عن الزيارة، وهتظهر في ملف المريض.</p>' +
      '<div class="field"><label for="visitNote">ملاحظات الزيارة (اختياري)</label>' +
      '<textarea class="textarea" id="visitNote" placeholder="التشخيص، العلاج، أو أي ملاحظة"></textarea></div>' +
      '<div class="modal-actions"><button class="btn" id="mOk" type="button">تم الحضور</button>' +
      '<button class="btn outline" id="mNo" type="button">رجوع</button></div>',
    (backdrop, close) => {
      backdrop.querySelector('#mNo').addEventListener('click', close);
      backdrop.querySelector('#mOk').addEventListener('click', async () => {
        try {
          await setAppointmentStatus(id, 'completed', {
            visitNote: backdrop.querySelector('#visitNote').value
          });
          close();
          toast('تم تسجيل الحضور', 'ok');
          await loadDay(state.date);
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    }
  );
}

// ---------- حجز جديد من العيادة (حجز بالتليفون) ----------

$('#addBookingBtn').addEventListener('click', openAddBooking);

async function freeSlotsFor(date) {
  const appointments = await appointmentsForDate(date);
  if (!isWorkingDay(date)) return [];
  const taken = new Set(
    appointments
      .filter((a) => a.status === 'booked' || a.status === 'completed')
      .map((a) => a.time)
  );
  return slotsForDate(date)
    .filter((t) => !taken.has(t))
    .map((t) => ({ time: t, label: prettyTime(t) }));
}

async function openAddBooking() {
  let freeSlots = [];
  try {
    freeSlots = await freeSlotsFor(state.date);
  } catch (err) {
    toast(err.message, 'err');
    return;
  }

  const options = freeSlots
    .map((slot) => '<option value="' + slot.time + '">' + slot.label + '</option>')
    .join('');

  modal(
    '<h3>حجز ميعاد جديد</h3><p>للحجوزات اللي بتيجي بالتليفون. المواعيد المعروضة فاضية في اليوم المختار.</p>' +
      '<div class="field"><label for="addDate">اليوم</label>' +
      '<input class="input" id="addDate" type="date" value="' + state.date + '" /></div>' +
      '<div class="field"><label for="addTime">الميعاد</label>' +
      '<select class="select" id="addTime">' + (options || '<option value="">مفيش مواعيد فاضية</option>') + '</select></div>' +
      '<div class="field"><label for="addName">اسم المريض</label>' +
      '<input class="input" id="addName" type="text" placeholder="الاسم بالكامل" /></div>' +
      '<div class="field"><label for="addPhone">رقم الموبايل</label>' +
      '<input class="input" id="addPhone" type="tel" inputmode="numeric" placeholder="01xxxxxxxxx" /></div>' +
      '<div class="field"><label for="addNote">ملاحظة (اختياري)</label>' +
      '<input class="input" id="addNote" type="text" /></div>' +
      '<p class="field-error hidden" id="addError"></p>' +
      '<div class="modal-actions"><button class="btn" id="mOk" type="button">حجز</button>' +
      '<button class="btn outline" id="mNo" type="button">إلغاء</button></div>',
    (backdrop, close) => {
      const dateInput = backdrop.querySelector('#addDate');
      const timeSelect = backdrop.querySelector('#addTime');

      dateInput.addEventListener('change', async () => {
        try {
          const slots = await freeSlotsFor(dateInput.value);
          timeSelect.innerHTML = slots.length
            ? slots.map((s) => '<option value="' + s.time + '">' + s.label + '</option>').join('')
            : '<option value="">مفيش مواعيد فاضية</option>';
        } catch (err) {
          toast(err.message, 'err');
        }
      });

      backdrop.querySelector('#mNo').addEventListener('click', close);
      backdrop.querySelector('#mOk').addEventListener('click', async () => {
        const errorBox = backdrop.querySelector('#addError');
        errorBox.classList.add('hidden');
        try {
          const body = {
            date: dateInput.value,
            time: timeSelect.value,
            name: backdrop.querySelector('#addName').value,
            phone: backdrop.querySelector('#addPhone').value,
            note: backdrop.querySelector('#addNote').value
          };
          const check = validateBooking(body, clinic, clinicNow());
          if (!check.ok) throw new Error(check.errors[0]);

          await bookAppointment({
            name: check.value.name,
            phone: check.value.phone,
            date: check.value.date,
            time: check.value.time,
            note: check.value.note,
            source: 'phone'
          });
          close();
          toast('تم إضافة الحجز', 'ok');
          await loadDay(state.date);
        } catch (err) {
          errorBox.textContent = err.message;
          errorBox.classList.remove('hidden');
        }
      });
    }
  );
}

// ---------- المرضى ----------

let searchTimer = null;
$('#patientSearch').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadPatients, 250);
});

async function loadPatients() {
  const q = $('#patientSearch').value.trim().toLowerCase();
  try {
    const all = await patientsWithStats(clinicNow().date);
    state.patients = q
      ? all.filter((p) => p.name.toLowerCase().includes(q) || String(p.phone).includes(q))
      : all;
    renderPatients();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderPatients() {
  const list = $('#patientsList');
  if (!state.patients.length) {
    list.innerHTML = '<div class="card card-pad empty-state"><span class="emoji">🔍</span>مفيش نتايج</div>';
    return;
  }
  list.innerHTML = state.patients
    .map((p) => {
      const initial = escapeHtml(String(p.name).trim().charAt(0));
      const meta = 'زيارات: ' + p.visitsCount + (p.lastVisitLabel ? ' • آخر زيارة: ' + p.lastVisitLabel : '');
      const next =
        (p.nextBooking ? '<span class="badge soon">حجز قادم</span>' : '') +
        '<div style="margin-top: 4px">' + escapeHtml(p.phone) + '</div>';
      return (
        '<div class="patient-row" data-patient="' + p.id + '">' +
        '<div class="avatar">' + initial + '</div>' +
        '<div class="pr-main"><div class="pr-name">' + escapeHtml(p.name) + '</div>' +
        '<div class="pr-meta">' + meta + '</div></div>' +
        '<div class="pr-side">' + next + '</div>' +
        '</div>'
      );
    })
    .join('');

  list.querySelectorAll('.patient-row').forEach((row) => {
    row.addEventListener('click', () => openPatient(row.dataset.patient));
  });
}

async function openPatient(id) {
  state.currentPatientId = id;
  let data;
  try {
    const [appointmentsRaw, patients] = await Promise.all([
      appointmentsForPatient(id),
      patientsWithStats(clinicNow().date)
    ]);
    const patient = patients.find((p) => p.id === id);
    if (!patient) throw new Error('المريض مش موجود');

    const appointments = appointmentsRaw.slice().reverse().map((a) => appointmentView(a));
    const visits = appointments.filter((a) => a.status === 'completed');
    data = {
      patient: { id: patient.id, name: patient.name, phone: patient.phone, notes: patient.notes || '', createdAt: patient.createdAt },
      stats: {
        total: appointments.length,
        visits: visits.length,
        noShows: appointments.filter((a) => a.status === 'no_show').length,
        cancelled: appointments.filter((a) => a.status === 'cancelled').length,
        upcoming: appointments.filter((a) => a.status === 'booked').length
      },
      appointments
    };
  } catch (err) {
    toast(err.message, 'err');
    return;
  }

  const patient = data.patient;

  const historyHtml = data.appointments.length
    ? data.appointments
        .map((a) => {
          const note = a.visitNote ? '<div class="hi-note">' + escapeHtml(a.visitNote) + '</div>' : '';
          return (
            '<div class="history-item">' +
            '<div class="hi-top"><span class="hi-date">' + a.dateLabel + ' - ' + a.timeLabel + '</span>' +
            '<span class="badge ' + a.status + '">' + STATUS_LABELS[a.status] + '</span>' +
            '<span style="font-size: 0.75rem; color: var(--muted)">' + a.code + '</span></div>' +
            (a.patientNote ? '<div class="hi-note">شكوى: ' + escapeHtml(a.patientNote) + '</div>' : '') +
            note +
            '</div>'
          );
        })
        .join('')
    : '<div class="empty-state" style="padding: 16px">مفيش زيارات مسجلة</div>';

  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.innerHTML =
    '<div class="drawer">' +
    '<div class="drawer-head"><div class="avatar" style="width: 48px; height: 48px">' + escapeHtml(String(patient.name).trim().charAt(0)) + '</div>' +
    '<div><h2>' + escapeHtml(patient.name) + '</h2>' +
    '<div style="font-size: 0.85rem; color: var(--muted)">' + escapeHtml(patient.phone) + '</div></div>' +
    '<button class="btn ghost sm close-btn" id="closeDrawer" type="button">إغلاق</button></div>' +

    '<div class="info-grid">' +
    '<div class="info-box"><div class="ib-k">عدد الزيارات</div><div class="ib-v">' + data.stats.visits + '</div></div>' +
    '<div class="info-box"><div class="ib-k">غياب</div><div class="ib-v">' + data.stats.noShows + '</div></div>' +
    '<div class="info-box"><div class="ib-k">حجوزات قادمة</div><div class="ib-v">' + data.stats.upcoming + '</div></div>' +
    '<div class="info-box"><div class="ib-k">إجمالي الحجوزات</div><div class="ib-v">' + data.stats.total + '</div></div>' +
    '</div>' +

    '<div class="drawer-section"><h3>ملاحظات عن المريض</h3>' +
    '<textarea class="textarea" id="patientNotes" placeholder="حساسية، أمراض مزمنة، أي ملاحظة مهمة">' + escapeHtml(patient.notes) + '</textarea>' +
    '<div style="margin-top: 8px"><button class="btn soft sm" id="saveNotes" type="button">حفظ الملاحظات</button></div></div>' +

    '<div class="drawer-section"><h3>تاريخ الزيارات</h3>' + historyHtml + '</div>' +
    '</div>';

  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.querySelector('#closeDrawer').addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  backdrop.querySelector('#saveNotes').addEventListener('click', async () => {
    try {
      await updatePatient(patient.id, { notes: backdrop.querySelector('#patientNotes').value });
      toast('تم حفظ الملاحظات', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
}

boot();
