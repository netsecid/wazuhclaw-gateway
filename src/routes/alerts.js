const express = require('express');
const { getAlertCountsToday, getCriticalAlerts, getAlertById } = require('../services/opensearch');

const router = express.Router();

router.get('/today', async (req, res) => {
  try {
    res.json(await getAlertCountsToday());
  } catch (err) {
    console.error('[alerts/today]', err.message);
    res.status(502).json({ error: 'Failed to query alert counts' });
  }
});

router.get('/critical', async (req, res) => {
  try {
    res.json(await getCriticalAlerts());
  } catch (err) {
    console.error('[alerts/critical]', err.message);
    res.status(502).json({ error: 'Failed to query critical alerts' });
  }
});

router.post('/triage', async (req, res) => {
  const { alert_id } = req.body;
  if (!alert_id) {
    return res.status(400).json({ error: 'alert_id is required' });
  }
  if (!/^[a-zA-Z0-9_\-]{1,100}$/.test(alert_id)) {
    return res.status(400).json({ error: 'Invalid alert_id format' });
  }

  try {
    const alert = await getAlertById(alert_id);
    if (!alert) {
      return res.status(404).json({ error: `Alert ${alert_id} not found` });
    }

    const level       = alert.rule?.level ?? 0;
    const description = alert.rule?.description ?? 'Unknown rule';
    const srcIp       = alert.data?.srcip ?? alert.data?.src_ip ?? 'unknown';
    const agent       = alert.agent?.name ?? 'unknown';

    const { summary, recommendation } = buildTriage(level, description, srcIp);

    res.json({
      alert_id,
      timestamp:      alert['@timestamp'],
      agent,
      rule_id:        alert.rule?.id,
      level,
      summary,
      source_ip:      srcIp,
      recommendation,
    });
  } catch (err) {
    console.error('[alerts/triage]', err.message);
    res.status(502).json({ error: 'Failed to triage alert' });
  }
});

function buildTriage(level, description, srcIp) {
  const desc = description.toLowerCase();
  let summary = description;
  let recommendation;

  // Rule-based overrides for common attack patterns
  if (desc.includes('brute') || desc.includes('authentication failure')) {
    summary = `Brute-force / authentication failure detected from ${srcIp}`;
    recommendation = 'Block source IP and audit/reset credentials for targeted accounts.';
  } else if (desc.includes('sql injection') || desc.includes('web attack')) {
    summary = `Web attack detected from ${srcIp}`;
    recommendation = 'Review web server logs, patch vulnerable endpoints, consider WAF rules.';
  } else if (desc.includes('malware') || desc.includes('trojan') || desc.includes('ransomware')) {
    summary = `Malware activity detected on agent`;
    recommendation = 'Isolate affected system immediately and run full AV/EDR scan.';
  } else if (level >= 15) {
    recommendation = 'CRITICAL — isolate affected system and escalate to security team immediately.';
  } else if (level >= 12) {
    recommendation = 'High severity — investigate lateral movement, consider blocking source IP.';
  } else if (level >= 7) {
    recommendation = 'Medium severity — review logs and verify if activity is expected for this agent.';
  } else {
    recommendation = 'Low severity — log for audit trail, no immediate action required.';
  }

  return { summary, recommendation };
}

module.exports = router;
