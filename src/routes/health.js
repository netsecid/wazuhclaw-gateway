const express = require('express');
const { getClusterHealth } = require('../services/opensearch');
const { wazuhGet } = require('../services/wazuhAuth');

const router = express.Router();

router.get('/health', async (req, res) => {
  const result = { opensearch: null, wazuh_api: null };

  const [osResult, wazuhResult] = await Promise.allSettled([
    getClusterHealth(),
    wazuhGet('/'),
  ]);

  if (osResult.status === 'fulfilled') {
    result.opensearch = osResult.value;
  } else {
    console.error('[health/opensearch]', osResult.reason?.message);
    result.opensearch = { error: 'Unreachable' };
  }

  if (wazuhResult.status === 'fulfilled') {
    const d = wazuhResult.value?.data;
    result.wazuh_api = {
      status:  'ok',
      version: d?.api_version ?? 'unknown',
      title:   d?.title ?? 'Wazuh',
    };
  } else {
    console.error('[health/wazuh_api]', wazuhResult.reason?.message);
    result.wazuh_api = { error: 'Unreachable' };
  }

  const httpStatus = result.opensearch?.error && result.wazuh_api?.error ? 502 : 200;
  res.status(httpStatus).json(result);
});

module.exports = router;
