/* لوحة العيادة: مواعيد اليوم، الحضور والغياب، ملفات المرضى */
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);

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

  const ARABIC_DAYS = ['الأحد', 'الاتنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const ARABIC_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  function dayName(dateStr) {
    return ARABIC_DAYS[new Date(dateStr + 'T00:00:00Z').getUTCDay()];
  }

  function dateLabel(dateStr) {
    const p = dateStr.split('-').map(Number);
    return p[2] + ' ' + ARABIC_MONTHS[p[1] - 1] + ' ' + p[0];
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

  async function api(path, options) {
    const config = Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {});
    const response = await fetch('/api/admin' + path, config);
    let data = {};
    try {
      data = await response.json();
    } catch (err) {
      data = {};
    }
    if (!response.ok) {
      const error = new Error(data.error || 'حصل خطأ، جرب تاني');
      error.status = response.status;
      throw error;
    }
    return data;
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

  // ---------- الدخول ----------

  async function boot() {
    const session = await fetch('/api/admin/session').then((r) => r.json());
    $('#sideClinicName').textContent = session.clinicName || 'العيادة';
    $('#sideDoctorName').textContent = session.doctorName || '';
    if (session.loggedIn) {
      showApp();
    } else {
      $('#adminLogin').classList.remove('hidden');
      $('#adminPassword').focus();
    }
  }

  async function showApp() {
    $('#adminLogin').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    const settings = await fetch('/api/settings').then((r) => r.json());
    state.settings = settings;
    state.today = settings.today;
    state.date = settings.today;
    await loadDay(state.date);
  }

  $('#adminLoginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const errorBox = $('#adminLoginError');
    errorBox.classList.add('hidden');
    try {
      await api('/login', {
        method: 'POST',
        body: JSON.stringify({ password: $('#adminPassword').value })
      });
      await showApp();
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.classList.remove('hidden');
    }
  });

  $('#adminLogout').addEventListener('click', async () => {
    await api('/logout', { method: 'POST' }).catch(() => {});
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

  $('#prevDay').addEventListener('click', () => loadDay(addDays(state.date, -1)));
  $('#nextDay').addEventListener('click', () => loadDay(addDays(state.date, 1)));
  $('#todayBtn').addEventListener('click', () => loadDay(state.today));

  // ---------- مواعيد اليوم ----------

  async function loadDay(date) {
    state.date = date;
    const data = await api('/day?date=' + encodeURIComponent(date));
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
            await api('/appointments/' + id, { method: 'PATCH', body: JSON.stringify({ status }) });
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
            await api('/appointments/' + id, {
              method: 'PATCH',
              body: JSON.stringify({ status: 'completed', visitNote: backdrop.querySelector('#visitNote').value })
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

  async function openAddBooking() {
    let freeSlots = [];
    try {
      const data = await api('/day?date=' + encodeURIComponent(state.date));
      freeSlots = data.freeSlots;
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
            const data = await api('/day?date=' + encodeURIComponent(dateInput.value));
            timeSelect.innerHTML = data.freeSlots.length
              ? data.freeSlots.map((s) => '<option value="' + s.time + '">' + s.label + '</option>').join('')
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
            await api('/appointments', {
              method: 'POST',
              body: JSON.stringify({
                date: dateInput.value,
                time: timeSelect.value,
                name: backdrop.querySelector('#addName').value,
                phone: backdrop.querySelector('#addPhone').value,
                note: backdrop.querySelector('#addNote').value
              })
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
    const q = $('#patientSearch').value.trim();
    try {
      const data = await api('/patients?q=' + encodeURIComponent(q));
      state.patients = data.patients;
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
        const initial = escapeHtml(p.name.trim().charAt(0));
        const meta = 'زيارات: ' + p.visitsCount + (p.lastVisitLabel ? ' • آخر زيارة: ' + p.lastVisitLabel : '');
        const next = (p.nextBooking ? '<span class="badge soon">حجز قادم</span>' : '') +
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
    const data = await api('/patients/' + id);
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
      '<div class="drawer-head"><div class="avatar" style="width: 48px; height: 48px">' + escapeHtml(patient.name.trim().charAt(0)) + '</div>' +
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
        await api('/patients/' + patient.id, {
          method: 'PATCH',
          body: JSON.stringify({ notes: backdrop.querySelector('#patientNotes').value })
        });
        toast('تم حفظ الملاحظات', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  }

  boot();
})();
