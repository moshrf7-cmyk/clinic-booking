/* طبقة البيانات: كل الحاجات اللي كان السيرفر بيعملها بقت هنا، مباشرة على Firestore.

   المجموعات:
     patients/{phone}        ← المريض (رقم الموبايل هو معرّف المستند)
     appointments/{autoId}   ← الحجز
     slots/{date_time}       ← قفل الميعاد (وجوده معناه الميعاد محجوز)
     meta/app                ← علامة إن البيانات التجريبية اتحطت

   منع الحجز المزدوج بيحصل بـ transaction: قفل الميعاد والقراءة والكتابة في نفس اللحظة،
   فلو اتنين ضغطوا "تأكيد" على نفس الميعاد، واحد بس هيتسجل.
*/

import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  runTransaction,
  query,
  where,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js';

import { firebaseConfig, clinic } from './config.js';
import { clinicNow, addDays, prettyTime, toMinutes } from './time.js';
import { slotsForDate, isWorkingDay } from './schedule.js';
import { bookingCode, normalizePhone } from './helpers.js';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

const APPOINTMENTS = 'appointments';
const PATIENTS = 'patients';
const SLOTS = 'slots';
const META = 'meta';

const appointmentsCol = () => collection(db, APPOINTMENTS);
const patientsCol = () => collection(db, PATIENTS);
const slotsCol = () => collection(db, SLOTS);

/** مفتاح قفل الميعاد: 2026-12-13_15-00 */
export const slotId = (date, time) => date + '_' + String(time).replace(':', '-');

/** رسائل خطأ مفهومة بدل أكواد Firebase */
function friendly(error) {
  const code = error && error.code;
  if (code === 'permission-denied') {
    return new Error('مش مسموح بالقراءة أو الكتابة في قاعدة البيانات. الـrules بتاعة Firestore مقفولة.');
  }
  if (code === 'unavailable' || code === 'failed-precondition' || code === 'deadline-exceeded') {
    return new Error('مش قادر أوصل بقاعدة البيانات، اتأكد من الإنترنت وجرب تاني.');
  }
  if (code === 'resource-exhausted') {
    return new Error('طلبات كتير في وقت واحد، استنى شوية وجرب تاني.');
  }
  return error;
}

const clean = (obj) => JSON.parse(JSON.stringify(obj));

// ---------- قراءات ----------

/** كل حجوزات يوم معين، مرتبة بالميعاد */
export async function appointmentsForDate(date) {
  try {
    const snap = await getDocs(query(appointmentsCol(), where('date', '==', date)));
    return snap.docs
      .map((d) => Object.assign({ id: d.id }, d.data()))
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));
  } catch (error) {
    throw friendly(error);
  }
}

/** كل الحجوزات من تاريخ لتاريخ (استعلام واحد بدل استعلام لكل يوم) */
export async function appointmentsBetween(fromDate, toDate) {
  try {
    const snap = await getDocs(
      query(appointmentsCol(), where('date', '>=', fromDate), where('date', '<=', toDate))
    );
    return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  } catch (error) {
    throw friendly(error);
  }
}

/** الأوقات المشغولة في يوم (المحجوز أو اللي حضر) */
export function bookedTimes(appointments) {
  const set = new Set();
  appointments.forEach((a) => {
    if (a.status === 'booked' || a.status === 'completed') set.add(a.time);
  });
  return set;
}

export async function getPatient(phone) {
  try {
    const snap = await getDoc(doc(patientsCol(), phone));
    return snap.exists() ? Object.assign({ id: snap.id }, snap.data()) : null;
  } catch (error) {
    throw friendly(error);
  }
}

/** كل حجوزات مريض، الأحدث الأول */
export async function appointmentsForPatient(phone) {
  try {
    const snap = await getDocs(query(appointmentsCol(), where('patientId', '==', phone)));
    return snap.docs
      .map((d) => Object.assign({ id: d.id }, d.data()))
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  } catch (error) {
    throw friendly(error);
  }
}

/** كل المرضى مع إحصائيات الزيارات (شاشة المرضى في اللوحة) */
export async function patientsWithStats(today) {
  try {
    const [patientsSnap, appointmentsSnap] = await Promise.all([
      getDocs(patientsCol()),
      getDocs(appointmentsCol())
    ]);
    const byPatient = new Map();
    appointmentsSnap.docs.forEach((d) => {
      const a = Object.assign({ id: d.id }, d.data());
      if (!byPatient.has(a.patientId)) byPatient.set(a.patientId, []);
      byPatient.get(a.patientId).push(a);
    });

    return patientsSnap.docs
      .map((d) => {
        const p = Object.assign({ id: d.id }, d.data());
        const list = (byPatient.get(p.id) || []).sort((x, y) =>
          (x.date + x.time).localeCompare(y.date + y.time)
        );
        const visits = list.filter((a) => a.status === 'completed');
        const upcoming = list.filter((a) => a.status === 'booked' && a.date >= today);
        return {
          id: p.id,
          name: p.name,
          phone: p.phone,
          createdAt: p.createdAt,
          notes: p.notes || '',
          visitsCount: visits.length,
          lastVisit: visits.length ? visits[visits.length - 1].date : null,
          lastVisitLabel: visits.length ? visits[visits.length - 1].dateLabel || '' : '',
          nextBooking: upcoming.length
            ? {
                date: upcoming[0].date,
                time: upcoming[0].time,
                label: upcoming[0].dateLabel + ' - ' + upcoming[0].timeLabel
              }
            : null
        };
      })
      .sort((a, b) => {
        const byVisit = String(b.lastVisit || '').localeCompare(String(a.lastVisit || ''));
        return byVisit !== 0 ? byVisit : String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  } catch (error) {
    throw friendly(error);
  }
}

// ---------- الحجز ----------

/**
 * حجز ميعاد. كل الخطوات في transaction واحد:
 * قراءة قفل الميعاد ← لو موجود يبقى محجوز، وإلا نكتب المريض والحجز والقفل مع بعض.
 */
export async function bookAppointment({ name, phone, date, time, note, source }) {
  const patientPhone = normalizePhone(phone);
  const appointmentRef = doc(appointmentsCol());
  const patientRef = doc(patientsCol(), patientPhone);
  const slotRef = doc(slotsCol(), slotId(date, time));
  const nowIso = new Date().toISOString();
  const code = bookingCode();

  try {
    return await runTransaction(db, async (transaction) => {
      const slotSnap = await transaction.get(slotRef);
      const patientSnap = await transaction.get(patientRef);

      if (slotSnap.exists()) {
        const error = new Error('الميعاد ده اتحجز للأسف، اختار ميعاد تاني');
        error.code = 'slot-taken';
        throw error;
      }

      const patient = patientSnap.exists()
        ? Object.assign({ id: patientPhone }, patientSnap.data())
        : { id: patientPhone, name, phone: patientPhone, gender: '', notes: '', createdAt: nowIso };

      if (!patientSnap.exists()) {
        transaction.set(patientRef, clean(patient));
      }

      const appointment = {
        code,
        patientId: patientPhone,
        patientName: patient.name,
        patientPhone,
        date,
        time,
        status: 'booked',
        source: source || 'online',
        patientNote: (note || '').trim(),
        visitNote: '',
        createdAt: nowIso,
        updatedAt: nowIso
      };

      transaction.set(appointmentRef, clean(appointment));
      transaction.set(slotRef, {
        appointmentId: appointmentRef.id,
        date,
        time,
        patientId: patientPhone,
        status: 'booked'
      });

      return {
        appointment: Object.assign({ id: appointmentRef.id }, appointment),
        patient
      };
    });
  } catch (error) {
    if (error && error.code === 'slot-taken') throw error;
    throw friendly(error);
  }
}

/** إلغاء حجز بواسطة المريض (بيتحقق إن الحجز بتاعه) */
export async function cancelAppointment(id, patientPhone) {
  const appointmentRef = doc(appointmentsCol(), id);
  try {
    return await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(appointmentRef);
      if (!snap.exists()) throw new Error('الحجز مش موجود');
      const appointment = snap.data();
      if (patientPhone && appointment.patientId !== patientPhone) {
        throw new Error('الحجز مش موجود');
      }
      if (appointment.status !== 'booked') throw new Error('الحجز ده مش ممكن يتلغي');

      const slotRef = doc(slotsCol(), slotId(appointment.date, appointment.time));
      const slotSnap = await transaction.get(slotRef);

      transaction.update(appointmentRef, {
        status: 'cancelled',
        closedBy: 'patient',
        updatedAt: new Date().toISOString()
      });
      if (slotSnap.exists() && slotSnap.data().appointmentId === id) {
        transaction.delete(slotRef);
      }

      return Object.assign({ id }, appointment, { status: 'cancelled', closedBy: 'patient' });
    });
  } catch (error) {
    if (error && !error.code) throw error;
    throw friendly(error);
  }
}

/** تغيير حالة حجز من لوحة الإدارة (حضر / غائب / ملغي / رجّع الحجز) */
export async function setAppointmentStatus(id, status, changes = {}) {
  const appointmentRef = doc(appointmentsCol(), id);
  try {
    return await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(appointmentRef);
      if (!snap.exists()) throw new Error('الحجز مش موجود');
      const appointment = Object.assign({ id }, snap.data());

      const update = { status, closedBy: 'admin', updatedAt: new Date().toISOString() };
      if (changes.visitNote !== undefined) update.visitNote = String(changes.visitNote).slice(0, 1000);
      if (changes.patientNote !== undefined) update.patientNote = String(changes.patientNote).slice(0, 300);

      const slotRef = doc(slotsCol(), slotId(appointment.date, appointment.time));
      const slotSnap = await transaction.get(slotRef);
      const slot = slotSnap.exists() ? slotSnap.data() : null;

      if (status === 'booked') {
        // إرجاع الحجز لحالته لازم يتأكد إن الميعاد لسه فاضي
        if (slot && slot.appointmentId !== id) {
          throw new Error('الميعاد ده محجوز لحد تاني');
        }
        transaction.set(slotRef, {
          appointmentId: id,
          date: appointment.date,
          time: appointment.time,
          patientId: appointment.patientId,
          status: 'booked'
        });
      } else if (status === 'cancelled' || status === 'no_show') {
        if (slot && slot.appointmentId === id) transaction.delete(slotRef);
      }
      // completed: الميعاد بيفضل مشغول لأن المريض حضر

      transaction.update(appointmentRef, clean(update));
      return Object.assign(appointment, update);
    });
  } catch (error) {
    if (error && !error.code) throw error;
    throw friendly(error);
  }
}

/** تعديل بيانات مريض (الاسم / الموبايل / الملاحظات) */
export async function updatePatient(patientPhone, changes) {
  const oldRef = doc(patientsCol(), patientPhone);
  try {
    const snap = await getDoc(oldRef);
    if (!snap.exists()) throw new Error('المريض مش موجود');
    const data = snap.data();

    const patch = {};
    if (changes.name !== undefined) patch.name = String(changes.name).trim();
    if (changes.notes !== undefined) patch.notes = String(changes.notes).slice(0, 2000);
    if (changes.phone !== undefined) patch.phone = normalizePhone(changes.phone);
    if (Object.keys(patch).length === 0) throw new Error('مفيش تغييرات');
    patch.updatedAt = new Date().toISOString();

    const nextPhone = patch.phone || patientPhone;
    const nextName = patch.name || data.name;

    // نجيب حجوزات المريض مرة واحدة عشان نحدّث الاسم/الرقم فيها
    const aptsSnap = await getDocs(query(appointmentsCol(), where('patientId', '==', patientPhone)));
    const batch = writeBatch(db);

    if (nextPhone !== patientPhone) {
      const targetRef = doc(patientsCol(), nextPhone);
      const targetSnap = await getDoc(targetRef);
      if (targetSnap.exists()) throw new Error('الرقم ده مسجل لمريض تاني');
      batch.set(targetRef, clean(Object.assign({}, data, patch, { phone: nextPhone })));
      batch.delete(oldRef);
    } else {
      batch.update(oldRef, clean(patch));
    }

    aptsSnap.docs.forEach((d) => {
      const apt = d.data();
      if (nextPhone !== patientPhone) {
        batch.update(d.ref, { patientId: nextPhone, patientPhone: nextPhone, patientName: nextName });
      } else if (patch.name && patch.name !== apt.patientName) {
        batch.update(d.ref, { patientName: patch.name });
      }
    });

    await batch.commit();
    return { id: nextPhone, name: nextName, phone: nextPhone, notes: patch.notes !== undefined ? patch.notes : data.notes };
  } catch (error) {
    if (error && !error.code) throw error;
    throw friendly(error);
  }
}

// ---------- الإلغاء التلقائي لعدم الحضور ----------

/**
 * نفس مهمة السيرفر القديمة، بس شغالة في المتصفح:
 * أي حجز لسه "محجوز" وعدّى يومه، أو يومه النهاردة والساعة عدّت ١٠ بالليل، بيتحول لغياب.
 */
export async function sweepNoShows(settings = clinic, now = clinicNow()) {
  const cutoff = toMinutes(settings.noShowCutoff);
  try {
    const snap = await getDocs(query(appointmentsCol(), where('status', '==', 'booked')));
    const due = snap.docs.filter((d) => {
      const a = d.data();
      const isPastDay = a.date < now.date;
      const isTodayAfterCutoff = a.date === now.date && now.minutes >= cutoff;
      return isPastDay || isTodayAfterCutoff;
    });
    if (!due.length) return 0;

    const batch = writeBatch(db);
    due.forEach((d) => {
      const a = d.data();
      batch.update(d.ref, { status: 'no_show', closedBy: 'auto', updatedAt: new Date().toISOString() });
      batch.delete(doc(slotsCol(), slotId(a.date, a.time)));
    });
    await batch.commit();
    return due.length;
  } catch (error) {
    // المهمة دي مش حرجة: لو فشلت مش بنوقف الصفحة
    console.warn('مهمة الإلغاء التلقائي:', error && error.message);
    return 0;
  }
}

// ---------- بيانات تجريبية أول مرة ----------

const DEMO_PEOPLE = [
  { name: 'محمود عبد الرحمن', phone: '01001234567' },
  { name: 'هدى سيد إبراهيم', phone: '01112345678' },
  { name: 'أحمد فتحي محمد', phone: '01223456789' },
  { name: 'نورهان مصطفى', phone: '01534567890' },
  { name: 'عمرو حسن علي', phone: '01045678901' },
  { name: 'سلمى خالد', phone: '01156789012' }
];

function freeSlot(date, preferredIndex, taken) {
  if (!isWorkingDay(date)) return null;
  const slots = slotsForDate(date);
  const ordered = slots.slice(preferredIndex).concat(slots.slice(0, preferredIndex));
  return ordered.find((time) => !taken.has(slotId(date, time))) || null;
}

/**
 * لو الداتابيز فاضية، بنحط مرضى ومواعيد تجريبية عشان اللوحة تبقى مليانة من أول لحظة.
 * علامة meta/app بتمنع التكرار.
 */
export async function seedDemoIfEmpty() {
  try {
    const metaSnap = await getDoc(doc(db, META, 'app'));
    if (metaSnap.exists()) return 0;

    const existing = await getDocs(appointmentsCol());
    if (!existing.empty) {
      // فيه بيانات بالفعل: بنسجل العلامة بس عشان مانحاولش تاني كل مرة
      await setDoc(doc(db, META, 'app'), { seededAt: new Date().toISOString(), appointments: existing.size });
      return 0;
    }

    const now = clinicNow();
    const taken = new Set();
    const batch = writeBatch(db);
    const created = [];

    const ensurePatient = (person) => {
      const ref = doc(patientsCol(), person.phone);
      batch.set(ref, {
        name: person.name,
        phone: person.phone,
        gender: '',
        notes: '',
        createdAt: new Date().toISOString()
      });
      return person;
    };

    const addAppointment = (person, date, time, status, notes) => {
      if (!time) return;
      ensurePatient(person);
      const ref = doc(appointmentsCol());
      const stamp = new Date().toISOString();
      batch.set(ref, {
        code: bookingCode(),
        patientId: person.phone,
        patientName: person.name,
        patientPhone: person.phone,
        date,
        time,
        status,
        source: 'phone',
        patientNote: notes && notes.patientNote ? notes.patientNote : '',
        visitNote: notes && notes.visitNote ? notes.visitNote : '',
        createdAt: stamp,
        updatedAt: stamp,
        closedBy: status === 'booked' ? '' : 'admin'
      });
      taken.add(slotId(date, time));
      if (status === 'booked' || status === 'completed') {
        batch.set(doc(slotsCol(), slotId(date, time)), {
          appointmentId: ref.id,
          date,
          time,
          patientId: person.phone,
          status
        });
      }
      created.push({ date, time, status });
    };

    const todayPlan = [
      { person: DEMO_PEOPLE[0], status: 'completed', visitNote: 'التهاب في المعدة - روشتة ٧ أيام', start: 0 },
      { person: DEMO_PEOPLE[1], status: 'completed', visitNote: 'متابعة ضغط، الحالة مستقرة', start: 2 },
      { person: DEMO_PEOPLE[2], status: 'booked', start: 5 },
      { person: DEMO_PEOPLE[3], status: 'booked', start: 8 },
      { person: DEMO_PEOPLE[4], status: 'no_show', start: 10 }
    ];

    todayPlan.forEach((plan) => {
      addAppointment(plan.person, now.date, freeSlot(now.date, plan.start, taken), plan.status, {
        visitNote: plan.visitNote
      });
    });

    const pastDate = addDays(now.date, -7);
    addAppointment(DEMO_PEOPLE[0], pastDate, freeSlot(pastDate, 3, taken), 'completed', {
      visitNote: 'أول زيارة - تحاليل ومراجعة بعد أسبوع'
    });

    const tomorrow = addDays(now.date, 1);
    addAppointment(DEMO_PEOPLE[5], tomorrow, freeSlot(tomorrow, 4, taken), 'booked', {
      patientNote: 'صداع متكرر'
    });

    batch.set(doc(db, META, 'app'), {
      seededAt: new Date().toISOString(),
      appointments: created.length
    });

    await batch.commit();
    return created.length;
  } catch (error) {
    console.warn('البيانات التجريبية:', error && error.message);
    return 0;
  }
}
