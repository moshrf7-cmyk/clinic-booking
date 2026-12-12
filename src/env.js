'use strict';

const fs = require('fs');
const path = require('path');

/**
 * تحميل ملف .env لو موجود، من غير أي مكتبات خارجية.
 * القيم اللي متظبطة في النظام نفسه بتفضل هي الأولوية.
 */
function loadEnv(file) {
  const target = file || path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(target)) return;
  fs.readFileSync(target, 'utf8')
    .split(/\r?\n/)
    .forEach((line) => {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (!match) return;
      const key = match[1];
      let value = (match[2] || '').trim();
      if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    });
}

module.exports = { loadEnv };
