'use strict';

const express = require('express');
const { clinicNow, dayName, prettyDate, prettyTime } = require('./time');
const { slotsForDate, isWorkingDay } = require('./schedule');
const { validateBooking, appointmentView, normalizePhone, isValidEgyptianMobile } = require('./helpers');
const auth = require('./auth');

const STATUSES = ['booked', 'completed', 'no_show', 'cancelled'];

module.exports = function adminRoutes(store, settings) {
  const router = express.Router();
  const now = () => clinicNow(settings.timezone);

  // ---------- الدخول ----------

  router.post('/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (auth.tooManyAttempts(ip)) {
      return res.status(429).json({ error: 'محاولات كتير غلط، استنى ١٠ دقايق وجرب تاني' });
    }
    const password = (req.body && req.body.password) || '';
    if (!auth.passwordMatches(password, settings.adminPassword)) {
      return res.status(401).json({ error: 'كلمة السر غلط' });
    }
    auth.resetAttempts(ip);
    const token = auth.createSession({ role: 'admin' });
    auth.setCookie(res, 'admin_sid', token, 12 * 3600);
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => {
    const cookies = auth.parseCookies(req.headers.cookie);
    auth.destroySession(cookies.admin_sid);
    auth.clearCookie(res, 'admin_sid');
    res.json({ ok: true });
  });

  router.get('/session', (req, res) => {
    const session = auth.adminSession(req);
    res.json({ loggedIn: Boolean(session), clinicName: settings.clinicName, doctorName: settings.doctorName });
  });

  // كل اللي تحت هنا محتاج تسجيل دخول
  router.use((req, res, next) => {
    if (!auth.adminSession(req)) return res.status(401).json({ error: 'محتاج تسجل دخول' });
    next();
  });

  // ---------- مواعيد يوم ----------

  router.get('/day', (req, res) => {
    const current = now();
    const date = String(req.query.date || current.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'تاريخ غير صحيح' });

    // الحجوزات الملغية مش بتظهر في جدول اليوم (الميعاد بقى فاضي)، لكن بنعدها للإحصاء
    const allForDay = store.appointmentsForDate(date);
    const appointments = allForDay
      .filter((a) => a.status !== 'cancelled')
      .map((a) => {
        const patient = store.findPatientById(a.patientId);
        return appointmentView(a, patient);
      });

    const stats = { total: appointments.length, booked: 0, completed: 0, no_show: 0, cancelled: 0 };
    allForDay.forEach((a) => {
      if (a.status === 'cancelled') stats.cancelled += 1;
      else if (stats[a.status] !== undefined) stats[a.status] += 1;
    });

    const working = isWorkingDay(date, settings);
    const allSlots = working ? slotsForDate(date, settings) : [];
    const taken = new Set(appointments.filter((a) => a.status === 'booked' || a.status === 'completed').map((a) => a.time));
    stats.available = allSlots.filter((t) => !taken.has(t)).length;

    res.json({
      date,
      dayName: dayName(date),
      dateLabel: prettyDate(date),
      working,
      isToday: date === current.date,
      now: current.time,
      stats,
      appointments,
      freeSlots: allSlots
        .filter((t) => !taken.has(t))
        .map((t) => ({ time: t, label: prettyTime(t) }))
    });
  });

  // ---------- حجز يدوي (حجز بالتليفون) ----------

  router.post('/appointments', (req, res) => {
    const current = now();
    const check = validateBooking(req.body || {}, settings, current);
    if (!check.ok) return res.status(400).json({ error: check.errors[0], errors: check.errors });

    const { name, phone, date, time, note } = check.value;
    if (store.findActiveAppointment(date, time)) {
      return res.status(409).json({ error: 'الميعاد ده محجوز بالفعل' });
    }

    let patient = store.findPatientByPhone(phone);
    if (!patient) patient = store.createPatient({ name, phone });

    const appointment = store.createAppointment({
      patientId: patient.id,
      date,
      time,
      patientNote: note,
      source: 'phone'
    });

    res.status(201).json({ appointment: appointmentView(appointment, patient) });
  });

  // ---------- تغيير حالة موعد ----------

  router.patch('/appointments/:id', (req, res) => {
    const appointment = store.findAppointmentById(req.params.id);
    if (!appointment) return res.status(404).json({ error: 'الحجز مش موجود' });

    const changes = {};
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'حالة غير معروفة' });
      if (req.body.status === 'booked') {
        // إرجاع الحجز لحالته لازم يتأكد إن الميعاد لسه فاضي
        const other = store.findActiveAppointment(appointment.date, appointment.time);
        if (other && other.id !== appointment.id) {
          return res.status(409).json({ error: 'الميعاد ده محجوز لحد تاني' });
        }
      }
      changes.status = req.body.status;
      changes.closedBy = 'admin';
    }
    if (req.body.visitNote !== undefined) {
      changes.visitNote = String(req.body.visitNote).slice(0, 1000);
    }
    if (req.body.patientNote !== undefined) {
      changes.patientNote = String(req.body.patientNote).slice(0, 300);
    }
    if (Object.keys(changes).length === 0) return res.status(400).json({ error: 'مفيش تغييرات' });

    const updated = store.updateAppointment(appointment.id, changes);
    const patient = store.findPatientById(updated.patientId);
    res.json({ appointment: appointmentView(updated, patient) });
  });

  // ---------- المرضى ----------

  router.get('/patients', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const current = now();

    const list = store
      .patients()
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.phone.includes(q))
      .map((p) => {
        const appointments = store.appointmentsForPatient(p.id);
        const visits = appointments.filter((a) => a.status === 'completed');
        const upcoming = appointments.filter((a) => a.status === 'booked' && a.date >= current.date);
        return {
          id: p.id,
          name: p.name,
          phone: p.phone,
          createdAt: p.createdAt,
          visitsCount: visits.length,
          lastVisit: visits.length ? visits[visits.length - 1].date : null,
          lastVisitLabel: visits.length ? prettyDate(visits[visits.length - 1].date) : '',
          nextBooking: upcoming.length
            ? { date: upcoming[0].date, time: upcoming[0].time, label: `${prettyDate(upcoming[0].date)} - ${prettyTime(upcoming[0].time)}` }
            : null
        };
      })
      .sort((a, b) => {
        // اللي عنده زيارة قريبة الأول، وبعدين الأحدث تسجيلًا
        const byVisit = (b.lastVisit || '').localeCompare(a.lastVisit || '');
        return byVisit !== 0 ? byVisit : b.createdAt.localeCompare(a.createdAt);
      });

    res.json({ count: list.length, patients: list });
  });

  router.get('/patients/:id', (req, res) => {
    const patient = store.findPatientById(req.params.id);
    if (!patient) return res.status(404).json({ error: 'المريض مش موجود' });

    const appointments = store.appointmentsForPatient(patient.id).slice().reverse().map((a) => appointmentView(a, patient));
    const visits = appointments.filter((a) => a.status === 'completed');

    res.json({
      patient: {
        id: patient.id,
        name: patient.name,
        phone: patient.phone,
        notes: patient.notes || '',
        createdAt: patient.createdAt
      },
      stats: {
        total: appointments.length,
        visits: visits.length,
        noShows: appointments.filter((a) => a.status === 'no_show').length,
        cancelled: appointments.filter((a) => a.status === 'cancelled').length,
        upcoming: appointments.filter((a) => a.status === 'booked').length
      },
      appointments
    });
  });

  router.patch('/patients/:id', (req, res) => {
    const patient = store.findPatientById(req.params.id);
    if (!patient) return res.status(404).json({ error: 'المريض مش موجود' });

    const changes = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 3) return res.status(400).json({ error: 'الاسم قصير جدًا' });
      changes.name = name;
    }
    if (req.body.phone !== undefined) {
      const phone = normalizePhone(req.body.phone);
      if (!isValidEgyptianMobile(phone)) return res.status(400).json({ error: 'رقم الموبايل مش صحيح' });
      const existing = store.findPatientByPhone(phone);
      if (existing && existing.id !== patient.id) return res.status(409).json({ error: 'الرقم ده مسجل لمريض تاني' });
      changes.phone = phone;
    }
    if (req.body.notes !== undefined) changes.notes = String(req.body.notes).slice(0, 2000);
    if (Object.keys(changes).length === 0) return res.status(400).json({ error: 'مفيش تغييرات' });

    const updated = store.updatePatient(patient.id, changes);
    res.json({ patient: { id: updated.id, name: updated.name, phone: updated.phone, notes: updated.notes } });
  });

  return router;
};
