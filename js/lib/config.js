/* إعدادات العيادة + إعدادات Firebase.
   كل حاجة بتتظبط من الملف ده، مفيش سيرفر ولا متغيرات بيئة. */

export const clinic = {
  // اسم العيادة والطبيب كما يظهران في الواجهة
  clinicName: 'عيادة د. عبد الهادي صابر',
  doctorName: 'د. عبد الهادي صابر سبيتة',
  specialty: 'أخصائي الباطنة والجهاز الهضمي والكبد والحميات',
  credentials: 'رئيس قسم مناظير الجهاز الهضمي بمستشفى منفلوط المركزي · دكتوراة الكبد والجهاز الهضمي، جامعة الأزهر',
  address: 'منفلوط، شارع الصياد، بجوار محلات عبدو مول وصيدلية د/ أحمد عبد الشافي',
  phones: ['01117007726', '01038004112'],

  // مواعيد العمل: من ٣ العصر لـ ١١ بالليل
  workStart: '15:00',
  workEnd: '23:00',

  // مدة الكشف بالدقايق
  slotMinutes: 25,

  // قيمة الكشف والدفع: بتتظهر للمريض من أول شاشة
  consultationFee: 200,
  currencyLabel: 'جنيه',
  paymentNote: 'الدفع في العيادة',

  // أيام الإجازة: 4 = الخميس، 5 = الجمعة (0 = الأحد ... 6 = السبت)
  closedWeekdays: [4, 5],

  // إلغاء الحجز تلقائيًا لو المريض محضرش، الساعة ١٠ بالليل يوم الميعاد
  noShowCutoff: '22:00',

  // أقصى عدد أيام مسموح الحجز فيها من النهاردة
  daysAhead: 14,

  // أقل وقت متبقي قبل الميعاد عشان المريض يقدر يحجزه (بالدقايق)
  minLeadMinutes: 15,

  // المنطقة الزمنية للعيادة
  timezone: 'Africa/Cairo',

  // كلمة سر لوحة الإدارة (فحص في المتصفح — مناسبة لديمو مش لعيادة حقيقية)
  adminPassword: 'clinic2026'
};

// إعدادات تطبيق الويب من Firebase Console → Project settings → Your apps
export const firebaseConfig = {
  apiKey: 'AIzaSyCFJgP0d9L1Q-TcaW7TjslQZDB6II-F3Ac',
  authDomain: 'clinic-booking-7aca7.firebaseapp.com',
  projectId: 'clinic-booking-7aca7',
  storageBucket: 'clinic-booking-7aca7.firebasestorage.app',
  messagingSenderId: '1036246469287',
  appId: '1:1036246469287:web:af03e448e7ad0c6a202982',
  measurementId: 'G-1XLBE4E05S'
};

// إصدار Firebase JS SDK اللي بيتم تحميله من CDN
export const SDK_VERSION = '12.4.0';
export const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + SDK_VERSION;
