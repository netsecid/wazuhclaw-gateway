const axios = require('axios');
const https = require('https');

// Self-signed cert on private subnet — disabled intentionally
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

function client() {
  const { OPENSEARCH_URL, OPENSEARCH_USER, OPENSEARCH_PASS } = process.env;
  return axios.create({
    baseURL: OPENSEARCH_URL,
    auth: { username: OPENSEARCH_USER, password: OPENSEARCH_PASS },
    httpsAgent,
    timeout: 10000,
  });
}

function index() {
  return process.env.OPENSEARCH_ALERTS_INDEX || 'wazuh-alerts-4.x-*';
}

// Wazuh rule level → severity mapping
// 1-6: low, 7-11: medium, 12-14: high, 15: critical
const SEVERITY_RANGES = [
  { key: 'low',      from: 1,  to: 7  },
  { key: 'medium',   from: 7,  to: 12 },
  { key: 'high',     from: 12, to: 15 },
  { key: 'critical', from: 15, to: 16 },
];

async function getAlertCountsToday() {
  const { data } = await client().post(`/${index()}/_search`, {
    size: 0,
    query: { range: { '@timestamp': { gte: 'now/d', lte: 'now' } } },
    aggs: {
      by_severity: {
        range: { field: 'rule.level', ranges: SEVERITY_RANGES },
      },
    },
  });

  const buckets = data.aggregations.by_severity.buckets;
  const counts = Object.fromEntries(buckets.map(b => [b.key, b.doc_count]));

  return {
    total_alerts: data.hits.total.value,
    critical: counts.critical || 0,
    high:     counts.high     || 0,
    medium:   counts.medium   || 0,
    low:      counts.low      || 0,
  };
}

async function getCriticalAlerts(limit = 20) {
  const { data } = await client().post(`/${index()}/_search`, {
    size: limit,
    sort: [{ '@timestamp': 'desc' }],
    query: {
      bool: {
        filter: [
          { range: { '@timestamp': { gte: 'now/d', lte: 'now' } } },
          { range: { 'rule.level': { gte: 12 } } },
        ],
      },
    },
    _source: [
      '@timestamp', 'rule.id', 'rule.level', 'rule.description',
      'agent.name', 'agent.ip', 'data.srcip', 'data.dstip',
    ],
  });

  return data.hits.hits.map(h => {
    const s = h._source;
    return {
      id:          h._id,
      timestamp:   s['@timestamp'],
      rule_id:     s.rule?.id,
      level:       s.rule?.level,
      description: s.rule?.description,
      agent:       s.agent?.name,
      agent_ip:    s.agent?.ip,
      src_ip:      s.data?.srcip,
      dst_ip:      s.data?.dstip,
    };
  });
}

async function getAlertById(alertId) {
  // Try direct _doc lookup first (fast), fall back to search
  try {
    const { data } = await client().get(`/${index()}/_doc/${alertId}`);
    return data._source;
  } catch {
    const { data } = await client().post(`/${index()}/_search`, {
      query: { ids: { values: [alertId] } },
    });
    if (!data.hits.total.value) return null;
    return data.hits.hits[0]._source;
  }
}

async function getClusterHealth() {
  const { data } = await client().get('/_cluster/health');
  return {
    status:             data.status,
    nodes:              data.number_of_nodes,
    active_shards:      data.active_shards,
    relocating_shards:  data.relocating_shards,
    unassigned_shards:  data.unassigned_shards,
  };
}

module.exports = { getAlertCountsToday, getCriticalAlerts, getAlertById, getClusterHealth };
