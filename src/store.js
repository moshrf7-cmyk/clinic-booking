'use strict';

const fs = require('fs');
const path = require('path');

/**
 * تخزين بسيط في ملف JSON.
 * ليه JSON مش قاعدة بيانات؟ عشان المشروع يشتغل على أي جهاز من غير تنزيل
 * أي برامج إضافية. كل التعديلات بتحصل في الذاكرة وبعدين بتتكتب على الملف
 * كتابة كاملة (ملف مؤقت ثم إعادة تسمية) عشان الملف مايبوظش لو الكهربا قطعت.
 */

class Store {
  constructor(dataDir) {
    this.dir = path.resolve(dataDir);
    this.file = path.join(this.dir, 'db.json');
    this.data = { patients: [], appointments: [], meta: { version: 1, createdAt: new Date().toISOString() } };
    this.load();
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.file)) {
      this.save();
      return;
    }
    const raw = fs.readFileSync(this.file, 'utf8');
    if (!raw.trim()) return;
    try {
      const parsed = JSON.parse(raw);
      this.data = {
        patients: Array.isArray(parsed.patients) ? parsed.patients : [],
        appointments: Array.isArray(parsed.appointments) ? parsed.appointments : [],
        meta: parsed.meta || { version: 1 }
      };
    } catch (err) {
      // ملف تالف: نحتفظ بنسخة منه بدل ما نمسحه
      const backup = this.file + '.broken-' + Date.now();
      fs.copyFileSync(this.file, backup);
      console.error('ملف البيانات تالف، اتحفظت نسخة منه في: ' + backup);
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  // ---------- المرضى ----------

  patients() {
    return this.data.patients;
  }

  findPatientById(id) {
    return this.data.patients.find((p) => p.id === id) || null;
  }

  findPatientByPhone(phone) {
    return this.data.patients.find((p) => p.phone === phone) || null;
  }

  createPatient({ name, phone, gender }) {
    const patient = {
      id: newId('pat'),
      name: name.trim(),
      phone,
      gender: gender || '',
      notes: '',
      createdAt: new Date().toISOString()
    };
    this.data.patients.push(patient);
    this.save();
    return patient;
  }

  updatePatient(id, changes) {
    const patient = this.findPatientById(id);
    if (!patient) return null;
    Object.assign(patient, changes, { updatedAt: new Date().toISOString() });
    this.save();
    return patient;
  }

  // ---------- المواعيد ----------

  appointments() {
    return this.data.appointments;
  }

  findAppointmentById(id) {
    return this.data.appointments.find((a) => a.id === id) || null;
  }

  /** الموعد المشغول لنفس اليوم والوقت (المحجوز أو اللي حضر فعلاً) */
  findActiveAppointment(date, time) {
    return (
      this.data.appointments.find(
        (a) => a.date === date && a.time === time && (a.status === 'booked' || a.status === 'completed')
      ) || null
    );
  }

  appointmentsForDate(date) {
    return this.data.appointments
      .filter((a) => a.date === date)
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  appointmentsForPatient(patientId) {
    return this.data.appointments
      .filter((a) => a.patientId === patientId)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  }

  createAppointment(data) {
    const appointment = {
      id: newId('apt'),
      code: bookingCode(),
      patientId: data.patientId,
      date: data.date,
      time: data.time,
      status: 'booked',
      source: data.source || 'online',
      patientNote: (data.patientNote || '').trim(),
      visitNote: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.data.appointments.push(appointment);
    this.save();
    return appointment;
  }

  updateAppointment(id, changes) {
    const appointment = this.findAppointmentById(id);
    if (!appointment) return null;
    Object.assign(appointment, changes, { updatedAt: new Date().toISOString() });
    this.save();
    return appointment;
  }
}

function newId(prefix) {
  const random = require('crypto').randomBytes(6).toString('hex');
  return `${prefix}_${random}`;
}

// كود قصير للمريض يقدر يقوله في التليفون (بدون حروف متشابهة)
function bookingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = require('crypto').randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i += 1) code += alphabet[bytes[i] % alphabet.length];
  return code;
}

module.exports = { Store };
