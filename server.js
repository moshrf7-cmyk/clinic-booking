'use strict';

const path = require('path');
const express = require('express');

// تحميل ملف .env (لو موجود) قبل قراءة الإعدادات
require('./src/env').loadEnv();

const settings = require('./src/config');
const { Store } = require('./src/store');
const publicRoutes = require('./src/routes-public');
const adminRoutes = require('./src/routes-admin');
const { startNoShowJob } = require('./src/jobs');
const { prettyTime } = require('./src/time');

const store = new Store(settings.dataDir);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

// الملفات الثابتة (HTML/CSS/JS)
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// واجهات الـ API
app.use('/api/admin', adminRoutes(store, settings));
app.use('/api', publicRoutes(store, settings));

app.get('/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// أي لينك مش معروف: نرجعه للصفحة الرئيسية (إلا لو طلب API)
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'المسار مش موجود' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// معالج الأخطاء العام
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'البيانات المرسلة غير صحيحة' });
  }
  console.error('خطأ غير متوقع:', err);
  res.status(500).json({ error: 'حصل خطأ في السيرفر، جرب تاني' });
});

// مهمة الإلغاء التلقائي لعدم الحضور
startNoShowJob(store, settings);

const server = app.listen(settings.port, () => {
  console.log('');
  console.log('  ' + settings.clinicName);
  console.log('  -------------------------------');
  console.log('  شغال على: http://localhost:' + settings.port);
  console.log('  لوحة الإدارة: http://localhost:' + settings.port + '/admin');
  console.log('  مواعيد العمل: من ' + prettyTime(settings.workStart) + ' لـ ' + prettyTime(settings.workEnd) + ' (مدة الكشف ' + settings.slotMinutes + ' دقيقة)');
  console.log('  إلغاء عدم الحضور تلقائيًا الساعة ' + prettyTime(settings.noShowCutoff));
  console.log('  البيانات محفوظة في: ' + path.resolve(settings.dataDir, 'db.json'));
  if (settings.usingDefaultPassword) {
    console.log('');
    console.log('  تنبيه: كلمة سر الإدارة الافتراضية هي "clinic2026".');
    console.log('  غيّرها قبل ما تنشر المشروع (شوف README).');
  }
  console.log('');
});

function shutdown() {
  store.save();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
