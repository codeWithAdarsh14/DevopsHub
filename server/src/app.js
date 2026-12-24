const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const env = require('./config/env');
const apiRoutes = require('./routes');
const { generalApiLimiter } = require('./middleware/rateLimiter');
const notFoundHandler = require('./middleware/notFoundHandler');
const errorHandler = require('./middleware/errorHandler');

const app = express();

// Trust proxy is intentionally disabled by default so clients cannot spoof X-Forwarded-For.
// Enable explicitly in production only when behind a known, trusted reverse proxy.
app.set('trust proxy', false);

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
app.use(express.json());

app.use('/api', generalApiLimiter, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
