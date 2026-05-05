const axios = require('axios');
const https = require('https');

// Wazuh API uses self-signed TLS on private subnet — cert verification disabled intentionally
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

const cache = { token: null, expiresAt: 0 };

async function getWazuhToken() {
  if (Date.now() < cache.expiresAt) return cache.token;

  const { WAZUH_API_URL, WAZUH_USER, WAZUH_PASS } = process.env;
  const response = await axios.post(
    `${WAZUH_API_URL}/security/user/authenticate`,
    null,
    { auth: { username: WAZUH_USER, password: WAZUH_PASS }, httpsAgent }
  );

  cache.token = response.data.data.token;
  // Default Wazuh token TTL is 900s — refresh at 840s to avoid expiry mid-request
  cache.expiresAt = Date.now() + 840 * 1000;
  return cache.token;
}

async function wazuhGet(path) {
  const token = await getWazuhToken();
  const { WAZUH_API_URL } = process.env;
  const { data } = await axios.get(`${WAZUH_API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    httpsAgent,
  });
  return data;
}

module.exports = { getWazuhToken, wazuhGet };
