'use strict';

const express = require('express');
const { clinicNow, dayName, prettyDate, prettyTime } = require('./time');
const { availabilityForDate, upcomingDays, isWorkingDay } = require('./schedule');
const { validateBooking, appointmentView, relativeDay, normalizePhone, isValidEgyptianMobile } = require('./helpers');
const auth = require('./auth');

module.exports = function publicRoutes(store, settings) {
  const router = express.Router();
  const now = () => clinicNow(settings.timezone);

  // الإعدادات العامة اللي الواجهة محتاجاها
  router.get('/settings', (req, res) => {
    const current = now();
    res.json({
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
      dayName: dayName(current.date),
      dateLabel: prettyDate(current.date)
    });
  });

  // الأيام الجاية للحجز
  router.get('/days', (req, res) => {
    const current = now();
    const bookedByDate = (date) => {
      const set = new Set();
      store.appointmentsForDate(date).forEach((a) => {
        if (a.status === 'booked' || a.status === 'completed') set.add(a.time);
      });
      return set;
    };
    const days = upcomingDays(settings, current, bookedByDate).map((day) => ({
      ...day,
      dayName: dayName(day.date),
      dateLabel: prettyDate(day.date),
      relative: relativeDay(day.date, current)
    }));
    res.json({ today: current.date, days });
  });

  // مواعيد يوم معين
  router.get('/slots', (req, res) => {
    const date = String(req.query.date || '');
    const current = now();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'اختار يوم صحيح' });
    }
    const booked = new Set();
    store.appointmentsForDate(date).forEach((a) => {
      if (a.status === 'booked' || a.status === 'completed') booked.add(a.time);
    });
    const result = availabilityForDate(date, booked, settings, current);
    if (!isWorkingDay(date, settings)) {
      return res.json({ date, working: false, slots: [], message: 'العيادة إجازة في اليوم ده' });
    }
    res.json({
      date,
      working: true,
      dayName: dayName(date),
      dateLabel: prettyDate(date),
      slots: result.slots.map((slot) => ({ time: slot.time, label: prettyTime(slot.time), available: slot.available }))
    });
  });

  // دخول المريض برقم الموبايل
  router.post('/auth/login', (req, res) => {
    const phone = normalizePhone(req.body && req.body.phone);
    if (!isValidEgyptianMobile(phone)) {
      return res.status(400).json({ error: 'اكتب رقم موبايل صحيح' });
    }
    const patient = store.findPatientByPhone(phone);
    if (!patient) {
      return res.status(404).json({ error: 'مفيش حجز بالرقم ده. احجز ميعاد الأول.' });
    }
    const token = auth.createSession({ role: 'patient', patientId: patient.id });
    auth.setCookie(res, 'sid', token, 12 * 3600);
    res.json({ patient: { id: patient.id, name: patient.name, phone: patient.phone } });
  });

  router.post('/auth/logout', (req, res) => {
    const cookies = auth.parseCookies(req.headers.cookie);
    auth.destroySession(cookies.sid);
    auth.clearCookie(res, 'sid');
    res.json({ ok: true });
  });

  // بيانات المريض الحالي وحجوزاته
  router.get('/me', (req, res) => {
    const session = auth.patientSession(req);
    if (!session) return res.json({ patient: null, appointments: [] });
    const patient = store.findPatientById(session.patientId);
    if (!patient) return res.json({ patient: null, appointments: [] });

    const current = now();
    const appointments = store.appointmentsForPatient(patient.id).map((a) => ({
      ...appointmentView(a, patient),
      relative: relativeDay(a.date, current),
      canCancel: a.status === 'booked'
    }));
    res.json({
      patient: { id: patient.id, name: patient.name, phone: patient.phone },
      appointments
    });
  });

  // حجز ميعاد
  router.post('/appointments', (req, res) => {
    const current = now();
    const session = auth.patientSession(req);
    let body = req.body || {};

    // المريض المسجل بيحجز لنفسه، فمش محتاجين ناخد منه الاسم والرقم تاني
    let patient = session ? store.findPatientById(session.patientId) : null;
    if (patient) {
      body = { ...body, name: patient.name, phone: patient.phone };
    }

    const check = validateBooking(body, settings, current);
    if (!check.ok) return res.status(400).json({ error: check.errors[0], errors: check.errors });

    const { name, phone, date, time, note } = check.value;

    // أهم سطر في المشروع: منع الحجز المزدوج.
    // الفحص والكتابة بيحصلوا في نفس اللحظة من غير أي انتظار في النص،
    // فمستحيل طلبين ياخدوا نفس الميعاد.
    if (store.findActiveAppointment(date, time)) {
      return res.status(409).json({ error: 'الميعاد ده اتحجز للأسف، اختار ميعاد تاني' });
    }

    if (!patient) {
      patient = store.findPatientByPhone(phone);
      if (!patient) patient = store.createPatient({ name, phone });
    }

    const appointment = store.createAppointment({
      patientId: patient.id,
      date,
      time,
      patientNote: note,
      source: 'online'
    });

    if (!session) {
      const token = auth.createSession({ role: 'patient', patientId: patient.id });
      auth.setCookie(res, 'sid', token, 12 * 3600);
    }

    res.status(201).json({
      appointment: appointmentView(appointment, patient),
      patient: { id: patient.id, name: patient.name, phone: patient.phone }
    });
  });

  // إلغاء حجز بواسطة المريض
  router.post('/appointments/:id/cancel', (req, res) => {
    const session = auth.patientSession(req);
    if (!session) return res.status(401).json({ error: 'محتاج تسجل دخول الأول' });

    const appointment = store.findAppointmentById(req.params.id);
    if (!appointment || appointment.patientId !== session.patientId) {
      return res.status(404).json({ error: 'الحجز مش موجود' });
    }
    if (appointment.status !== 'booked') {
      return res.status(400).json({ error: 'الحجز ده مش ممكن يتلغي' });
    }

    const updated = store.updateAppointment(appointment.id, {
      status: 'cancelled',
      closedBy: 'patient'
    });
    const patient = store.findPatientById(appointment.patientId);
    res.json({ appointment: appointmentView(updated, patient) });
  });

  return router;
};
