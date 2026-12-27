const crypto = require('crypto');
const hmac = (s, key) => crypto.createHmac('sha256', key).update(s).digest('hex');
// Signed URLs that expire. Use a long random key from an environment variable.
exports.signUrl = (path, key, secs = 300, now = Date.now()) => {
  const exp = Math.floor(now / 1000) + secs;
  return `${path}?exp=${exp}&sig=${hmac(`${path}|${exp}`, key)}`;
};
exports.checkUrl = (path, exp, sig, key, now = Date.now()) => {
  const a = Buffer.from(hmac(`${path}|${exp}`, key)), b = Buffer.from(String(sig));
  return Number(exp) > now / 1000 && a.length === b.length && crypto.timingSafeEqual(a, b);
};
// Field encryption (AES-256-GCM) for phone numbers. key: 32 bytes.
exports.encrypt = (text, key) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
};
exports.decrypt = (blob, key) => {
  const b = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};
