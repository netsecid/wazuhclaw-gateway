# SOC Gateway

REST API that sits between OpenClaw (LLM agent) and Wazuh + OpenSearch. OpenClaw never touches Wazuh or OpenSearch directly — all access goes through this gateway.

## Architecture

```
User (Telegram / WhatsApp)
        ↓
OpenClaw (LLM Agent)
        ↓  MCP stdio
SOC Gateway MCP Server  ←── mcp/index.js
        ↓  X-Api-Key
SOC Gateway REST API    ←── src/index.js (port 3000)
        ↓
Wazuh + OpenSearch (private EC2)
```

OpenClaw calls the MCP server as a tool provider. The MCP server translates those tool calls into authenticated HTTP requests to the REST API. The REST API is the only process that connects to Wazuh and OpenSearch.

---

## REST API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/ping` | Liveness probe (no auth required) |
| GET | `/alerts/today` | Alert counts for today, broken down by severity |
| GET | `/alerts/critical` | Last 20 high/critical alerts (rule level ≥ 12) from today |
| POST | `/alerts/triage` | Full triage summary for a specific alert ID |
| GET | `/opensearch/health` | OpenSearch cluster health + Wazuh API status |

All endpoints except `/ping` require the header `X-Api-Key: <GATEWAY_API_KEY>`.

### Response examples

**GET /alerts/today**
```json
{
  "total_alerts": 124,
  "critical": 2,
  "high": 5,
  "medium": 34,
  "low": 83
}
```

**GET /alerts/critical**
```json
[
  {
    "id": "abc123",
    "timestamp": "2025-01-15T08:32:11.000Z",
    "rule_id": "5710",
    "level": 12,
    "description": "Multiple authentication failures",
    "agent": "web-server-01",
    "src_ip": "1.2.3.4"
  }
]
```

**POST /alerts/triage**
```json
// Request
{ "alert_id": "abc123" }

// Response
{
  "alert_id": "abc123",
  "timestamp": "2025-01-15T08:32:11.000Z",
  "agent": "web-server-01",
  "rule_id": "5710",
  "level": 12,
  "summary": "Brute-force / authentication failure detected from 1.2.3.4",
  "source_ip": "1.2.3.4",
  "recommendation": "Block source IP and audit/reset credentials for targeted accounts."
}
```

**GET /opensearch/health**
```json
{
  "opensearch": {
    "status": "green",
    "nodes": 1,
    "active_shards": 120,
    "relocating_shards": 0,
    "unassigned_shards": 0
  },
  "wazuh_api": {
    "status": "ok",
    "version": "4.8.0",
    "title": "Wazuh App REST API"
  }
}
```

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` with your Wazuh EC2 private IP and credentials:

```env
PORT=3000

WAZUH_API_URL=https://10.0.1.50:55000
WAZUH_USER=wazuh
WAZUH_PASS=your-wazuh-password

OPENSEARCH_URL=https://10.0.1.50:9200
OPENSEARCH_USER=admin
OPENSEARCH_PASS=your-opensearch-password

OPENSEARCH_ALERTS_INDEX=wazuh-alerts-4.x-*

GATEWAY_API_KEY=your-strong-secret-key-here
```

### 3. Run

```bash
npm run dev    # development (hot reload via nodemon)
npm start      # production (foreground)
```

### 4. Run in background with PM2

PM2 is a process manager that keeps the gateway running after you close the terminal and restarts it automatically on crash or reboot.

```bash
# Install PM2 globally (once)
npm install -g pm2

# Start the gateway
pm2 start src/index.js --name soc-gateway

# Save the process list so it survives reboots
pm2 save

# Generate and enable the systemd startup script (run the printed command as root)
pm2 startup
```

**Common PM2 commands**

```bash
pm2 status                  # show all running processes and their state
pm2 logs soc-gateway        # tail live logs (Ctrl+C to exit)
pm2 logs soc-gateway --lines 200   # last 200 log lines
pm2 restart soc-gateway     # rolling restart (zero-downtime)
pm2 reload soc-gateway      # graceful reload
pm2 stop soc-gateway        # stop without removing from list
pm2 delete soc-gateway      # stop and remove from list
pm2 monit                   # interactive dashboard (CPU / memory / logs)
```

### 5. Verify

```bash
# Liveness (no key needed)
curl http://localhost:3000/ping

# Auth check
curl -H "X-Api-Key: your-key" http://localhost:3000/alerts/today
```

---

## MCP Server

The `mcp/` directory contains an MCP (Model Context Protocol) server that exposes the four gateway tools to OpenClaw. OpenClaw communicates with it over stdio — no extra port is needed.

### How it works

```
OpenClaw calls tool: get_alert_summary
        ↓ MCP stdio
mcp/index.js → GET http://localhost:3000/alerts/today (X-Api-Key: ...)
        ↓
Returns JSON result back to OpenClaw
```

### Tools exposed

| Tool name | Maps to |
|-----------|---------|
| `get_alert_summary` | `GET /alerts/today` |
| `get_critical_alerts` | `GET /alerts/critical` |
| `triage_alert` | `POST /alerts/triage` |
| `check_opensearch_health` | `GET /opensearch/health` |

### Install

```bash
cd mcp/
npm install
```

The MCP server reads `GATEWAY_API_KEY` from the parent `.env` automatically — no separate secrets file needed.

### Register with OpenClaw

Run this once on the EC2 where OpenClaw is installed:

```bash
openclaw mcp set soc-gateway '{
  "type": "stdio",
  "command": "node",
  "args": ["/home/ubuntu/wazuhclaw-gateway/mcp/index.js"],
  "env": {
    "SOC_GATEWAY_URL": "http://localhost:3000"
  }
}'
```

> `GATEWAY_API_KEY` does not need to be listed under `env` here — the MCP server loads it from `../.env` via dotenv.

Verify the registration:

```bash
openclaw mcp list
```

### Restart OpenClaw to load the MCP server

```bash
openclaw daemon restart
```

### Test via Telegram

Send these messages to your OpenClaw Telegram bot and confirm it returns real Wazuh data (not generic answers):

| Message | Expected tool call |
|---------|-------------------|
| `How many alerts today?` | `get_alert_summary` |
| `Berapa jumlah alert hari ini?` | `get_alert_summary` |
| `Show me the critical alerts` | `get_critical_alerts` |
| `Is OpenSearch healthy?` | `check_opensearch_health` |

Watch the gateway logs at the same time to confirm the MCP server is hitting the REST API:

```bash
# On the EC2
openclaw logs   # or: pm2 logs
```

You should see `GET /alerts/today`, `GET /alerts/critical`, etc. appear each time you send a Telegram message.

---

## Docker

```bash
docker build -t soc-gateway .
docker run -p 3000:3000 --env-file .env soc-gateway
```

---

## AWS Deployment

This service runs on the same EC2 as OpenClaw (public subnet). The Wazuh EC2 must be in the private subnet with no public IP — traffic flows over the internal VPC network.

Security group rules needed on the **Wazuh EC2**:

| Protocol | Port | Source |
|----------|------|--------|
| TCP | 9200 | OpenClaw EC2 security group (OpenSearch) |
| TCP | 55000 | OpenClaw EC2 security group (Wazuh API) |

---

## Testing & Troubleshooting

### Smoke-test all REST endpoints

Replace `your-key` with the value of `GATEWAY_API_KEY` from `.env`.

```bash
# 1. Liveness — should return {"status":"ok"}
curl http://localhost:3000/ping

# 2. Alert summary
curl -H "X-Api-Key: your-key" http://localhost:3000/alerts/today

# 3. Critical alerts
curl -H "X-Api-Key: your-key" http://localhost:3000/alerts/critical

# 4. Triage a specific alert (replace <ID> with a real alert id from step 3)
curl -X POST http://localhost:3000/alerts/triage \
  -H "X-Api-Key: your-key" \
  -H "Content-Type: application/json" \
  -d '{"alert_id": "<ID>"}'

# 5. OpenSearch + Wazuh API health
curl -H "X-Api-Key: your-key" http://localhost:3000/opensearch/health
```

### Check connectivity to Wazuh and OpenSearch

Run these from the SOC Gateway EC2 to confirm network access before starting the service.

```bash
# Wazuh API (should return 200 + JSON)
curl -k -u wazuh:your-wazuh-password https://10.0.1.50:55000/

# OpenSearch (should return cluster name JSON)
curl -k -u admin:your-opensearch-password https://10.0.1.50:9200/

# OpenSearch index exists and has docs
curl -k -u admin:your-opensearch-password \
  "https://10.0.1.50:9200/wazuh-alerts-4.x-*/_count"
```

### Read gateway logs

```bash
pm2 logs soc-gateway              # live tail
pm2 logs soc-gateway --lines 500  # last 500 lines
# Logs are also written to ~/.pm2/logs/soc-gateway-out.log
#                          and ~/.pm2/logs/soc-gateway-error.log
```

### Common errors and fixes

| Error | Cause | Fix |
|-------|-------|-----|
| `ECONNREFUSED 10.0.1.50:55000` | Wazuh EC2 unreachable | Check security group — TCP 55000 must allow the Gateway EC2 SG |
| `ECONNREFUSED 10.0.1.50:9200` | OpenSearch unreachable | Check security group — TCP 9200 must allow the Gateway EC2 SG |
| `401 Unauthorized` on `/alerts/today` | Wrong or missing `X-Api-Key` | Header must match `GATEWAY_API_KEY` in `.env` exactly |
| `401` from Wazuh API | Bad credentials | Check `WAZUH_USER` / `WAZUH_PASS` in `.env` |
| `self-signed certificate` error | TLS verify enabled | Already disabled for internal EC2; check you're not overriding `NODE_TLS_REJECT_UNAUTHORIZED` |
| `index_not_found_exception` | Wrong index pattern | Set `OPENSEARCH_ALERTS_INDEX` in `.env` to match your actual index (check with `curl .../wazuh-*`) |
| PM2 process shows `errored` | Crash on start | Run `pm2 logs soc-gateway --lines 50` to see the stack trace |
| `.env` not loaded | Wrong working directory | Start PM2 from inside `soc-gateway/` or use `--cwd /path/to/soc-gateway` |

### Reload after changing .env

```bash
pm2 restart soc-gateway --update-env
```

### Reset PM2 log files

```bash
pm2 flush soc-gateway
```

---

## Notes

- Wazuh and OpenSearch both use self-signed TLS certificates — certificate verification is disabled for internal EC2 traffic. Do not expose ports 9200 or 55000 publicly.
- The Wazuh API JWT token is cached for 14 minutes (token TTL is 15 minutes). If the token is revoked server-side, the cache is automatically invalidated and re-authenticated on the next request.
- Alert severity maps from Wazuh rule levels: 1–6 = low, 7–11 = medium, 12–14 = high, 15 = critical.
- If your Wazuh version uses a different index pattern, set `OPENSEARCH_ALERTS_INDEX` in `.env` (default: `wazuh-alerts-4.x-*`).
- All requests are rate-limited to 60 per minute per IP. The `/ping` liveness probe is exempt.
