'use strict';

/**
 * إعدادات العيادة.
 * كل القيم هنا قابلة للتغيير من مكان واحد، أو من متغيرات البيئة عند النشر.
 */

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const settings = {
  // اسم العيادة والطبيب كما يظهران في الواجهة
  clinicName: process.env.CLINIC_NAME || 'عيادة د. أحمد',
  doctorName: process.env.DOCTOR_NAME || 'د. أحمد',

  // مواعيد العمل: من ٣ العصر لـ ١١ بالليل
  workStart: process.env.WORK_START || '15:00',
  workEnd: process.env.WORK_END || '23:00',

  // مدة الكشف بالدقايق (٢٠ لـ ٢٥، اخترنا ٢٥)
  slotMinutes: num(process.env.SLOT_MINUTES, 25),

  // أيام الإجازة: 4 = الخميس، 5 = الجمعة (0 = الأحد ... 6 = السبت)
  closedWeekdays: [4, 5],

  // إلغاء الحجز تلقائيًا لو المريض محضرش، الساعة ١٠ بالليل يوم الميعاد
  noShowCutoff: process.env.NO_SHOW_CUTOFF || '22:00',

  // أقصى عدد أيام مسموح الحجز فيها من النهاردة
  daysAhead: num(process.env.DAYS_AHEAD, 14),

  // أقل وقت متبقي قبل الميعاد عشان المريض يقدر يحجزه (بالدقايق)
  minLeadMinutes: num(process.env.MIN_LEAD_MINUTES, 15),

  // المنطقة الزمنية للعيادة (مهم لو السيرفر شغال على استضافة بتوقيت تاني)
  timezone: process.env.CLINIC_TZ || 'Africa/Cairo',

  // كلمة سر لوحة الإدارة
  adminPassword: process.env.ADMIN_PASSWORD || 'clinic2026',

  port: num(process.env.PORT, 3000),

  // مكان تخزين البيانات
  dataDir: process.env.DATA_DIR || 'data'
};

// تحذير واضح لو المشروع اتنشر بكلمة السر الافتراضية
settings.usingDefaultPassword = !process.env.ADMIN_PASSWORD;

module.exports = settings;
