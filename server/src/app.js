const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const apiRoutes = require('./routes');
const { generalApiLimiter, webhookLimiter } = require('./middleware/rateLimiter');
const webhookController = require('./modules/github/webhook.controller');
const notFoundHandler = require('./middleware/notFoundHandler');
const errorHandler = require('./middleware/errorHandler');

const app = express();

// Minimal baseline HTTP security headers (no CSP until frontend requirements are finalized).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Trust proxy is disabled in development so clients cannot spoof X-Forwarded-For.
// Enable for a single trusted reverse proxy in production (e.g. Voroa).
app.set('trust proxy', env.nodeEnv === 'production' ? 1 : false);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || origin === env.clientOrigin) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);
app.use(cookieParser());

// GitHub webhooks require the exact raw body for HMAC-SHA256 verification and
// use a dedicated rate limiter separate from generalApiLimiter.
app.post(
  '/api/github/webhooks',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: '2mb' }),
  webhookController.handleWebhook
);

app.use(express.json());

app.use('/api', generalApiLimiter, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
