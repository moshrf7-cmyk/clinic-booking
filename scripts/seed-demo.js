'use strict';

/**
 * بيانات تجريبية للعرض (اختياري).
 * التشغيل: npm run seed:demo
 * ملاحظة: بيضيف مرضى ومواعيد وهمية على البيانات الموجودة، من غير ما يمسح حاجة.
 */

const path = require('path');

require('../src/env').loadEnv();

const settings = require('../src/config');
const { Store } = require('../src/store');
const { clinicNow, addDays } = require('../src/time');
const { slotsForDate, isWorkingDay } = require('../src/schedule');

const store = new Store(settings.dataDir);
const now = clinicNow(settings.timezone);

const people = [
  { name: 'محمود عبد الرحمن', phone: '01001234567' },
  { name: 'هدى سيد إبراهيم', phone: '01112345678' },
  { name: 'أحمد فتحي محمد', phone: '01223456789' },
  { name: 'نورهان مصطفى', phone: '01534567890' },
  { name: 'عمرو حسن علي', phone: '01045678901' },
  { name: 'سلمى خالد', phone: '01156789012' }
];

function ensurePatient(person) {
  return store.findPatientByPhone(person.phone) || store.createPatient(person);
}

function freeSlot(date, preferredIndex) {
  if (!isWorkingDay(date, settings)) return null;
  const slots = slotsForDate(date, settings);
  const ordered = slots.slice(preferredIndex).concat(slots.slice(0, preferredIndex));
  return ordered.find((time) => !store.findActiveAppointment(date, time)) || null;
}

const todayPlan = [
  { person: people[0], status: 'completed', note: 'التهاب في المعدة - روشتة ٧ أيام', start: 0 },
  { person: people[1], status: 'completed', note: 'متابعة ضغط، الحالة مستقرة', start: 2 },
  { person: people[2], status: 'booked', start: 5 },
  { person: people[3], status: 'booked', start: 8 },
  { person: people[4], status: 'no_show', start: 10 }
];

let added = 0;
todayPlan.forEach((plan) => {
  const time = freeSlot(now.date, plan.start);
  if (!time) return;
  const patient = ensurePatient(plan.person);
  const appointment = store.createAppointment({ patientId: patient.id, date: now.date, time, source: 'phone' });
  store.updateAppointment(appointment.id, {
    status: plan.status,
    visitNote: plan.note || '',
    closedBy: plan.status === 'booked' ? undefined : 'admin'
  });
  added += 1;
});

const pastDate = addDays(now.date, -7);
const pastTime = freeSlot(pastDate, 3);
if (pastTime) {
  const patient = ensurePatient(people[0]);
  const appointment = store.createAppointment({ patientId: patient.id, date: pastDate, time: pastTime, source: 'phone' });
  store.updateAppointment(appointment.id, { status: 'completed', visitNote: 'أول زيارة - تحاليل ومراجعة بعد أسبوع', closedBy: 'admin' });
  added += 1;
}

const tomorrow = addDays(now.date, 1);
const tomorrowTime = freeSlot(tomorrow, 4);
if (tomorrowTime) {
  const patient = ensurePatient(people[5]);
  store.createAppointment({ patientId: patient.id, date: tomorrow, time: tomorrowTime, patientNote: 'صداع متكرر' });
  added += 1;
}

console.log('تمت إضافة ' + added + ' حجز تجريبي.');
console.log('البيانات في: ' + path.resolve(settings.dataDir, 'db.json'));
