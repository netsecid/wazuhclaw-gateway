#!/usr/bin/env node
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');

const GATEWAY_URL = process.env.SOC_GATEWAY_URL;
const GATEWAY_KEY = process.env.GATEWAY_API_KEY;

if (!GATEWAY_URL) {
  process.stderr.write('Error: SOC_GATEWAY_URL is not set\n');
  process.exit(1);
}
if (!GATEWAY_KEY) {
  process.stderr.write('Error: GATEWAY_API_KEY is not set\n');
  process.exit(1);
}

async function gatewayGet(path) {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    headers: { 'X-Api-Key': GATEWAY_KEY },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Gateway error ${res.status} on GET ${path}`);
  return res.json();
}

async function gatewayPost(path, body) {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    method: 'POST',
    headers: { 'X-Api-Key': GATEWAY_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Gateway error ${res.status} on POST ${path}`);
  return res.json();
}

function toText(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

const server = new McpServer({ name: 'soc-gateway', version: '1.0.0' });

server.tool(
  'get_alert_summary',
  "Get today's alert counts broken down by severity: low, medium, high, critical",
  {},
  async () => toText(await gatewayGet('/alerts/today'))
);

server.tool(
  'get_critical_alerts',
  'Get the list of high and critical severity alerts from today',
  {},
  async () => toText(await gatewayGet('/alerts/critical'))
);

server.tool(
  'triage_alert',
  'Triage a specific alert by ID — returns a summary, source IP, and recommended action',
  { alert_id: z.string().describe('The Wazuh alert document ID to triage') },
  async ({ alert_id }) => toText(await gatewayPost('/alerts/triage', { alert_id }))
);

server.tool(
  'check_opensearch_health',
  'Check OpenSearch cluster health and Wazuh API reachability',
  {},
  async () => toText(await gatewayGet('/opensearch/health'))
);

server.connect(new StdioServerTransport());
