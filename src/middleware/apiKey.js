const crypto = require('crypto');

function apiKeyAuth(req, res, next) {
  const key      = req.headers['x-api-key'] || '';
  const expected = process.env.GATEWAY_API_KEY || '';

  const keyBuf      = Buffer.from(key);
  const expectedBuf = Buffer.from(expected);

  const valid =
    keyBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(keyBuf, expectedBuf);

  if (!valid) {
    console.warn(`[auth] rejected ${req.method} ${req.path} from ${req.ip}`);
    return res.status(401).json({ error: 'Unauthorized' });
  }

  next();
}

module.exports = { apiKeyAuth };
