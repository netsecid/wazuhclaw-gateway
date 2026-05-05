require('dotenv').config();
const express = require('express');
const morgan  = require('morgan');

const { apiKeyAuth }  = require('./middleware/apiKey');
const alertsRouter    = require('./routes/alerts');
const healthRouter    = require('./routes/health');

const app = express();

app.use(express.json());
app.use(morgan('combined'));
app.use(apiKeyAuth);

app.use('/alerts',    alertsRouter);
app.use('/opensearch', healthRouter);

// Liveness probe — no auth required
app.get('/ping', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`SOC Gateway listening on port ${PORT}`);
});
