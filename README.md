# SOC Gateway

REST API that sits between OpenClaw (LLM agent) and Wazuh + OpenSearch. OpenClaw never touches Wazuh or OpenSearch directly — all access goes through this gateway.

## Architecture

```
OpenClaw (LLM Agent)
        ↓  X-Api-Key
SOC Gateway  ←── this service
        ↓
Wazuh + OpenSearch (private EC2)
```

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/alerts/today` | Alert counts for today, broken down by severity |
| GET | `/alerts/critical` | Last 20 high/critical alerts (rule level ≥ 12) from today |
| POST | `/alerts/triage` | Full triage summary for a specific alert ID |
| GET | `/opensearch/health` | OpenSearch cluster health + Wazuh API status |
| GET | `/ping` | Liveness probe (no auth required) |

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
WAZUH_API_URL=https://10.0.1.50:55000
WAZUH_USER=wazuh
WAZUH_PASS=wazuh

OPENSEARCH_URL=https://10.0.1.50:9200
OPENSEARCH_USER=admin
OPENSEARCH_PASS=admin

GATEWAY_API_KEY=your-secret-key-here
```

### 3. Run

```bash
npm run dev    # development (hot reload)
npm start      # production
```

## Docker

```bash
docker build -t soc-gateway .
docker run -p 3000:3000 --env-file .env soc-gateway
```

## Deployment (AWS)

This service runs on the same EC2 as OpenClaw (public subnet). The Wazuh EC2 must be in the private subnet with no public IP — traffic flows over the internal VPC network.

Security group rules needed on the **Wazuh EC2**:
- Allow TCP 9200 from OpenClaw EC2 security group (OpenSearch)
- Allow TCP 55000 from OpenClaw EC2 security group (Wazuh API)

## OpenClaw Tool Configuration

Add these tools to your OpenClaw config, pointing to `http://localhost:3000` (if running on the same EC2):

```json
{
  "tools": [
    {
      "name": "get_alert_summary",
      "method": "GET",
      "url": "http://localhost:3000/alerts/today",
      "headers": { "X-Api-Key": "<GATEWAY_API_KEY>" }
    },
    {
      "name": "get_critical_alerts",
      "method": "GET",
      "url": "http://localhost:3000/alerts/critical",
      "headers": { "X-Api-Key": "<GATEWAY_API_KEY>" }
    },
    {
      "name": "triage_alert",
      "method": "POST",
      "url": "http://localhost:3000/alerts/triage",
      "headers": { "X-Api-Key": "<GATEWAY_API_KEY>" },
      "body": { "alert_id": "{{alert_id}}" }
    },
    {
      "name": "check_opensearch_health",
      "method": "GET",
      "url": "http://localhost:3000/opensearch/health",
      "headers": { "X-Api-Key": "<GATEWAY_API_KEY>" }
    }
  ]
}
```

## Notes

- Wazuh and OpenSearch both use self-signed TLS certificates — TLS verification is disabled for internal EC2 traffic. Do not expose these ports publicly.
- The Wazuh API JWT token is cached for 14 minutes (token TTL is 15 minutes) to avoid re-authenticating on every request.
- Alert severity is mapped from Wazuh rule levels: 1–6 = low, 7–11 = medium, 12–14 = high, 15 = critical.
- If your Wazuh version uses a different index pattern, set `OPENSEARCH_ALERTS_INDEX` in `.env` (default: `wazuh-alerts-4.x-*`).
