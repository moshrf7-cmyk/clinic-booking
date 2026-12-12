'use strict';

const crypto = require('crypto');

/**
 * جلسات الدخول: توكن عشوائي في كوكي، والجلسات محفوظة في الذاكرة.
 * يعني لو السيرفر عمل restart كل الناس لازم تدخل تاني — ده مقبول لمشروع
 * بالحجم ده، ولو عايز جلسات تفضل محفوظة نضيف جدول sessions في قاعدة بيانات.
 */

const SESSION_HOURS = 12;
const sessions = new Map();

function createSession(data) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { ...data, expiresAt: Date.now() + SESSION_HOURS * 3600 * 1000 });
  return token;
}

function getSession(token) {
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function destroySession(token) {
  if (token) sessions.delete(token);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index === -1) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  });
  return out;
}

function setCookie(res, name, value, maxAgeSeconds) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

function clearCookie(res, name) {
  res.append('Set-Cookie', `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function patientSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const session = getSession(cookies.sid);
  return session && session.role === 'patient' ? session : null;
}

function adminSession(req) {
  const cookies = parseCookies(req.headers.cookie);
  const session = getSession(cookies.admin_sid);
  return session && session.role === 'admin' ? session : null;
}

/** مقارنة كلمة السر بطريقة ما تسرّبش وقت المقارنة */
function passwordMatches(candidate, expected) {
  const a = Buffer.from(String(candidate || ''));
  const b = Buffer.from(String(expected || ''));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** حد بسيط لمحاولات الدخول عشان كلمة السر ماتتخمّنش بسرعة */
const attempts = new Map();

function tooManyAttempts(ip, limit = 8, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now > record.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + windowMs });
    return false;
  }
  record.count += 1;
  return record.count > limit;
}

function resetAttempts(ip) {
  attempts.delete(ip);
}

module.exports = {
  createSession,
  getSession,
  destroySession,
  parseCookies,
  setCookie,
  clearCookie,
  patientSession,
  adminSession,
  passwordMatches,
  tooManyAttempts,
  resetAttempts
};
