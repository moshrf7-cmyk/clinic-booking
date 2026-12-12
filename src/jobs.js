'use strict';

const { clinicNow, toMinutes } = require('./time');

/**
 * الإلغاء التلقائي لعدم الحضور.
 * أي حجز لسه "محجوز" وعدّى يومه، أو يومه النهاردة والساعة عدّت ١٠ بالليل،
 * بيتحول لـ "غياب" والميعاد بيتفضّى.
 */
function resolveNoShows(store, settings, log = console.log) {
  const now = clinicNow(settings.timezone);
  const cutoff = toMinutes(settings.noShowCutoff);
  let changed = 0;

  store.appointments().forEach((appointment) => {
    if (appointment.status !== 'booked') return;
    const isPastDay = appointment.date < now.date;
    const isTodayAfterCutoff = appointment.date === now.date && now.minutes >= cutoff;
    if (!isPastDay && !isTodayAfterCutoff) return;

    appointment.status = 'no_show';
    appointment.updatedAt = new Date().toISOString();
    appointment.closedBy = 'auto';
    changed += 1;
    log(`[إلغاء تلقائي] حجز ${appointment.code} يوم ${appointment.date} الساعة ${appointment.time} اتلغى لعدم الحضور`);
  });

  if (changed > 0) store.save();
  return changed;
}

function startNoShowJob(store, settings) {
  resolveNoShows(store, settings);
  const timer = setInterval(() => {
    try {
      resolveNoShows(store, settings);
    } catch (err) {
      console.error('خطأ في مهمة الإلغاء التلقائي:', err.message);
    }
  }, 60 * 1000);
  timer.unref();
  return timer;
}

module.exports = { resolveNoShows, startNoShowJob };
