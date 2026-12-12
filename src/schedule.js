'use strict';

const { toMinutes, toHHMM, weekdayOf, addDays, diffDays } = require('./time');

/** هل اليوم ده يوم عمل؟ (كل يوم ما عدا الخميس والجمعة) */
function isWorkingDay(dateStr, settings) {
  return !settings.closedWeekdays.includes(weekdayOf(dateStr));
}

/** كل المواعيد المتاحة في يوم معين، من أول موعد لآخر موعد */
function slotsForDate(dateStr, settings) {
  const start = toMinutes(settings.workStart);
  const end = toMinutes(settings.workEnd);
  const step = settings.slotMinutes;
  const slots = [];
  for (let t = start; t + step <= end; t += step) {
    slots.push(toHHMM(t));
  }
  return slots;
}

/** هل التاريخ داخل المدى المسموح للحجز؟ */
function isBookableDate(dateStr, settings, now) {
  if (!isWorkingDay(dateStr, settings)) return false;
  const offset = diffDays(now.date, dateStr);
  return offset >= 0 && offset <= settings.daysAhead;
}

/** هل الوقت لسه قدام؟ (مع هامش بسيط لليوم الحالي) */
function isFutureSlot(dateStr, time, settings, now) {
  const offset = diffDays(now.date, dateStr);
  if (offset > 0) return true;
  if (offset < 0) return false;
  return toMinutes(time) >= now.minutes + settings.minLeadMinutes;
}

/**
 * المواعيد المتاحة للحجز في يوم: الوقت + متاح ولا لأ.
 * bookedTimes = مجموعة الأوقات المشغولة.
 */
function availabilityForDate(dateStr, bookedTimes, settings, now) {
  const working = isWorkingDay(dateStr, settings);
  const bookable = isBookableDate(dateStr, settings, now);
  const slots = working
    ? slotsForDate(dateStr, settings).map((time) => ({
        time,
        available: bookable && !bookedTimes.has(time) && isFutureSlot(dateStr, time, settings, now)
      }))
    : [];
  return { date: dateStr, working, bookable, slots };
}

/** الأيام الجاية اللي فيها مواعيد، مع عدد المتاح فيها */
function upcomingDays(settings, now, countAppointments) {
  const days = [];
  for (let i = 0; i <= settings.daysAhead; i += 1) {
    const date = addDays(now.date, i);
    if (!isWorkingDay(date, settings)) continue;
    const booked = countAppointments(date);
    const slots = slotsForDate(date, settings);
    const available = slots.filter((time) => !booked.has(time) && isFutureSlot(date, time, settings, now)).length;
    days.push({ date, working: true, total: slots.length, available });
  }
  return days;
}

module.exports = {
  isWorkingDay,
  slotsForDate,
  isBookableDate,
  isFutureSlot,
  availabilityForDate,
  upcomingDays
};
