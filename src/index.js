require('dotenv').config();
const express   = require('express');
const morgan    = require('morgan');
const helmet    = require('helmet');
const rateLimit = require('express-rate-limit');

const { apiKeyAuth } = require('./middleware/apiKey');
const alertsRouter   = require('./routes/alerts');
const healthRouter   = require('./routes/health');

const app = express();

app.use(helmet());
app.use(express.json({ limit: '10kb' }));
app.use(morgan('combined'));

// Liveness probe — intentionally above auth and rate limit
app.get('/ping', (_req, res) => res.json({ ok: true }));

app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests' },
}));

app.use(apiKeyAuth);

app.use('/alerts',    alertsRouter);
app.use('/opensearch', healthRouter);

// Global error handler — catches any unhandled errors thrown in route handlers
app.use((err, req, res, _next) => {
  console.error('[unhandled]', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err?.message ?? err);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`SOC Gateway listening on port ${PORT}`);
});
