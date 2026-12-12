/**
 * اختبار سريع للمشروع: بيشغّل السيرفر على بيانات مؤقتة، ويجرب كل الوظائف الأساسية.
 * التشغيل: npm test
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert';

const PORT = 4599;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(path.join(tmpdir(), 'clinic-test-'));
const ADMIN_PASSWORD = 'test-password-123';

let passed = 0;
function ok(name, condition) {
  assert.ok(condition, name);
  passed += 1;
  console.log('  ✓ ' + name);
}

const server = spawn(process.execPath, ['server.js'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PASSWORD, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d.toString()));
server.stderr.on('data', (d) => (serverLog += d.toString()));

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(BASE + '/health');
      if (res.ok) return;
    } catch (err) {
      /* لسه بيقوم */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('السيرفر مشتغلش. السجل:\n' + serverLog);
}

function client() {
  let cookie = '';
  return {
    get cookie() {
      return cookie;
    },
    async request(pathname, options = {}) {
      const headers = { 'Content-Type': 'application/json' };
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(BASE + pathname, { ...options, headers });
      const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      if (setCookie.length) {
        cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
      }
      let body = null;
      try {
        body = await res.json();
      } catch (err) {
        body = null;
      }
      return { status: res.status, body };
    }
  };
}

async function run() {
  await waitForServer();
  const patient = client();
  const admin = client();

  console.log('\nواجهة المريض:');
  const settings = await patient.request('/api/settings');
  ok('الإعدادات بترجع', settings.status === 200 && settings.body.clinicName);
  ok('مواعيد العمل ٣ العصر لـ ١١ بالليل', settings.body.workStart === '15:00' && settings.body.workEnd === '23:00');
  ok('مدة الكشف ٢٥ دقيقة', settings.body.slotMinutes === 25);

  const days = await patient.request('/api/days');
  ok('أيام الحجز بترجع', days.status === 200 && days.body.days.length > 0);
  const workingDay = days.body.days.find((d) => d.available > 0);
  ok('فيه يوم فيه مواعيد متاحة', Boolean(workingDay));
  ok('الخميس والجمعة مش في الأيام', days.body.days.every((d) => d.dayName !== 'الخميس' && d.dayName !== 'الجمعة'));

  const slots = await patient.request('/api/slots?date=' + workingDay.date);
  ok('مواعيد اليوم بترجع', slots.status === 200 && slots.body.slots.length > 0);
  ok('عدد المواعيد = 19 ميعاد في اليوم', slots.body.slots.length === 19);
  ok('أول ميعاد ٣ العصر', slots.body.slots[0].time === '15:00');
  ok('آخر ميعاد ١٠:٣٠ بالليل', slots.body.slots[slots.body.slots.length - 1].time === '22:30');

  const slot = slots.body.slots.find((s) => s.available);
  const booking = await patient.request('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'محمد أحمد', phone: '01012345678', date: workingDay.date, time: slot.time, note: 'متابعة' })
  });
  ok('الحجز اتم بنجاح', booking.status === 201 && booking.body.appointment.code);
  ok('الحجز بيظهر باسم المريض', booking.body.appointment.patient.name === 'محمد أحمد');

  const duplicate = await patient.request('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'سارة علي', phone: '01198765432', date: workingDay.date, time: slot.time })
  });
  ok('منع الحجز المزدوج لنفس الميعاد', duplicate.status === 409);

  const stranger = client();
  const badPhone = await stranger.request('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'سارة علي', phone: '12345', date: workingDay.date, time: slots.body.slots[5].time })
  });
  ok('رفض رقم موبايل غلط', badPhone.status === 400);
  const missingSlot = await stranger.request('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'سارة علي', phone: '01198765432', date: workingDay.date, time: '03:00' })
  });
  ok('رفض ميعاد مش من مواعيد العيادة', missingSlot.status === 400);

  const closedDay = days.body.days.find((d) => d.dayName === 'الخميس' || d.dayName === 'الجمعة');
  const me = await patient.request('/api/me');
  ok('المريض بيدخل ويشوف حجزه', me.status === 200 && me.body.appointments.length === 1);
  ok('الحجز قابل للإلغاء', me.body.appointments[0].canCancel === true);

  const cancel = await patient.request('/api/appointments/' + me.body.appointments[0].id + '/cancel', { method: 'POST' });
  ok('المريض يقدر يلغي حجزه', cancel.status === 200 && cancel.body.appointment.status === 'cancelled');

  const rebook = await stranger.request('/api/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'سارة علي', phone: '01198765432', date: workingDay.date, time: slot.time })
  });
  ok('الميعاد اتنفض بعد الإلغاء', rebook.status === 201);
  ok('مفيش أيام خميس أو جمعة في القائمة', !closedDay);

  console.log('\nلوحة الإدارة:');
  const wrongLogin = await admin.request('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: 'wrong' }) });
  ok('رفض كلمة سر غلط', wrongLogin.status === 401);

  const login = await admin.request('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: ADMIN_PASSWORD }) });
  ok('دخول الإدارة بكلمة السر الصح', login.status === 200);

  const noAuth = client();
  const blocked = await noAuth.request('/api/admin/day');
  ok('لوحة الإدارة مقفولة من غير تسجيل دخول', blocked.status === 401);

  const day = await admin.request('/api/admin/day?date=' + workingDay.date);
  ok('جدول اليوم بيرجع', day.status === 200 && day.body.appointments.length === 1);
  ok('الحجز الملغي مش بيظهر في جدول اليوم', day.body.stats.cancelled === 1);
  ok('إحصائيات اليوم صح', day.body.stats.total === 1 && day.body.stats.booked === 1);
  ok('عدد المواعيد الفاضية اتخصم صح', day.body.stats.available === 18);

  const appointmentId = day.body.appointments[0].id;
  const completed = await admin.request('/api/admin/appointments/' + appointmentId, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'completed', visitNote: 'التهاب حلق - مضاد حيوي ٥ أيام' })
  });
  ok('تسجيل الحضور', completed.status === 200 && completed.body.appointment.status === 'completed');
  ok('ملاحظة الزيارة اتسجلت', completed.body.appointment.visitNote.includes('مضاد حيوي'));

  const manual = await admin.request('/api/admin/appointments', {
    method: 'POST',
    body: JSON.stringify({ name: 'أحمد سيد', phone: '01234567890', date: workingDay.date, time: '19:10' })
  });
  ok('حجز يدوي من العيادة', manual.status === 201 && manual.body.appointment.source === 'phone');

  const patients = await admin.request('/api/admin/patients');
  ok('كل المرضى ظاهرين في القائمة', patients.body.count === 3);
  const sara = patients.body.patients.find((p) => p.name === 'سارة علي');
  ok('المريض اللي حضر عنده زيارة', sara.visitsCount === 1);

  const patientFile = await admin.request('/api/admin/patients/' + sara.id);
  ok('ملف المريض فيه تاريخ الزيارات', patientFile.body.stats.visits === 1);
  ok('زيارة المريض فيها ملاحظة الدكتور', patientFile.body.appointments[0].visitNote.includes('مضاد حيوي'));

  const notes = await admin.request('/api/admin/patients/' + sara.id, {
    method: 'PATCH',
    body: JSON.stringify({ notes: 'حساسية من البنسلين' })
  });
  ok('ملاحظات ملف المريض بتتحفظ', notes.status === 200 && notes.body.patient.notes.includes('البنسلين'));

  const search = await admin.request('/api/admin/patients?q=' + encodeURIComponent('سارة'));
  ok('البحث في المرضى شغال', search.body.count === 1);

  console.log('\nالإلغاء التلقائي لعدم الحضور:');
  const { resolveNoShows } = (await import('../src/jobs.js')).default;
  const settingsModule = (await import('../src/config.js')).default;
  const fakeAppointments = [
    { code: 'AAA111', date: '2020-01-01', time: '16:00', status: 'booked' },
    { code: 'BBB222', date: '2099-01-01', time: '16:00', status: 'booked' }
  ];
  const fakeStore = { appointments: () => fakeAppointments, save() {} };
  resolveNoShows(fakeStore, settingsModule, () => {});
  ok('الحجز اللي عدّى بيتحول لغياب', fakeStore.appointments()[0].status === 'no_show');
  ok('الحجز الجاي مش بيتأثر', fakeStore.appointments()[1].status === 'booked');

  console.log('\n' + passed + ' اختبار نجح ✅');
}

run()
  .catch((err) => {
    console.error('\nفشل الاختبار:', err.message);
    if (serverLog) console.error('\nسجل السيرفر:\n' + serverLog);
    process.exitCode = 1;
  })
  .finally(async () => {
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (err) {
      /* مجرد تنظيف ملفات مؤقتة */
    }
  });
