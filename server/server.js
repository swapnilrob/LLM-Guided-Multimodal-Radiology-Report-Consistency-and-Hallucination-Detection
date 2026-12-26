require('dotenv').config();
// Optional second file whose values override .env, e.g. for an evaluation run:
//   PowerShell:  $env:EXTRA_ENV_FILE=".env.evaluation"; node server.js
if (process.env.EXTRA_ENV_FILE) {
  require('dotenv').config({ path: process.env.EXTRA_ENV_FILE, override: true });
}
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const http = require('http');
const { Server } = require('socket.io');
const swaggerUi = require('swagger-ui-express');
const swaggerSpec = require('./config/swagger');
const connectDB = require('./config/db');
const { setIO, userRoom, analysisRoom } = require('./utils/realtime');
const { authenticateAccessToken, AuthError } = require('./middleware/authMiddleware');
const { canAccessAnalysis } = require('./utils/accessControl');

const app = express();

// Behind a proxy (e.g. nginx, Render) set TRUST_PROXY=1, so that the real address
// of the user is seen and not the one of the proxy
if (Number(process.env.TRUST_PROXY) > 0) app.set('trust proxy', Number(process.env.TRUST_PROXY));

// --- Global Middleware (order matters) ---
app.use(helmet());
app.use(
  cors({
    origin: process.env.CLIENT_URL || 'http://localhost:3000',
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
const cookieParser = require('cookie-parser');
app.use(cookieParser());
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));
const { generalLimiter } = require('./middleware/rateLimiter');
app.use('/api', generalLimiter);

// --- Routes ---
const authRoutes = require('./routes/authRoutes');
app.use('/api/auth', authRoutes);

const sessionRoutes = require('./routes/sessionRoutes');
app.use('/api/sessions', sessionRoutes);

const analysisRoutes = require('./routes/analysisRoutes');
app.use('/api/analyses', analysisRoutes);

const batchRoutes = require('./routes/batchRoutes');
app.use('/api/batches', batchRoutes);

const retentionRoutes = require('./routes/retentionRoutes');
app.use('/api/retention', retentionRoutes);

const adminRoutes = require('./routes/adminRoutes');
app.use('/api/admin', adminRoutes);

const collaborationRoutes = require('./routes/collaborationRoutes');
app.use('/api/collaboration', collaborationRoutes);

const teamRoutes = require('./routes/teamRoutes');
app.use('/api/teams', teamRoutes);

const commentRoutes = require('./routes/commentRoutes');
app.use('/api/comments', commentRoutes);

const notificationRoutes = require('./routes/notificationRoutes');
app.use('/api/notifications', notificationRoutes);

const bugReportRoutes = require('./routes/bugReportRoutes');
app.use('/api/bug-reports', bugReportRoutes);

const announcementRoutes = require('./routes/announcementRoutes');
app.use('/api/announcements', announcementRoutes);

const apiKeyRoutes = require('./routes/apiKeyRoutes');
app.use('/api/api-keys', apiKeyRoutes);

const institutionalApiRoutes = require('./routes/institutionalApiRoutes');
app.use('/api/v1', institutionalApiRoutes);

// Swagger docs
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Radiology Hallucination Detection API Docs',
}));

// --- Health check route ---
app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok', message: 'Server is running' });
});

// --- Global error handler (must be defined LAST, after all routes) ---
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err.stack);
  // Multer errors (file too large, etc.) are client errors
  if (err.name === 'MulterError' || /Invalid file type/.test(err.message || '')) {
    const friendly = {
      LIMIT_FILE_SIZE: 'An image is larger than the allowed size.',
      LIMIT_UNEXPECTED_FILE: 'Too many images, or an image was sent in the wrong form field.',
    };
    return res.status(400).json({ success: false, message: friendly[err.code] || err.message });
  }
  // Malformed ids and validation errors are client errors, not server errors
  if (err.name === 'CastError' || err.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: err.message });
  }
  res.status(err.statusCode || 500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// --- Create HTTP server and attach Socket.io ---
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || 'http://localhost:3000',
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

app.set('io', io);
setIO(io);

// C5 — every socket must present a valid access token in the handshake:
//   io(SERVER_URL, { auth: { token: '<access token>' } })
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('auth_required'));
    }
    const { user, session } = await authenticateAccessToken(token);
    socket.data.user = user;
    socket.data.sessionId = String(session._id);
    return next();
  } catch (error) {
    return next(new Error(error instanceof AuthError ? 'auth_failed' : 'server_error'));
  }
});

io.on('connection', (socket) => {
  const user = socket.data.user;

  // Personal room for notifications (H5)
  socket.join(userRoom(user._id));

  // Payload: analysisId, or { analysisId, shareToken }. Optional ack callback.
  socket.on('join_analysis', async (payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    try {
      const analysisId = typeof payload === 'object' && payload !== null ? payload.analysisId : payload;
      const shareToken = typeof payload === 'object' && payload !== null ? payload.shareToken : null;
      const access = await canAccessAnalysis(user, analysisId, { shareToken, select: 'user team' });
      if (!access) {
        return respond({ ok: false, message: 'Analysis not found' });
      }
      socket.join(analysisRoom(access.analysis._id));
      return respond({ ok: true });
    } catch (error) {
      return respond({ ok: false, message: 'Could not join analysis' });
    }
  });

  socket.on('leave_analysis', (payload) => {
    const analysisId = typeof payload === 'object' && payload !== null ? payload.analysisId : payload;
    if (analysisId) socket.leave(analysisRoom(analysisId));
  });
});

const PORT = process.env.PORT || 5000;

// Start only when run directly (node server.js / nodemon). When the file is
// required (e.g. by API tests) the caller controls the database and port.
if (require.main === module) {
  connectDB();
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });

  // F19 — delete analyses whose retention period has passed.
  // Runs shortly after start-up and then every RETENTION_SWEEP_MINUTES (default 60).
  const { purgeExpiredAnalyses } = require('./services/analysisCleanupService');
  const sweepMinutes = Number(process.env.RETENTION_SWEEP_MINUTES) || 60;
  const { archiveOldNotifications } = require('./controllers/notificationController');
  const sweep = () => {
    archiveOldNotifications().catch((err) => console.error('[Notifications] Archive failed:', err.message));
    return purgeExpiredAnalyses()
      .then((count) => {
        if (count > 0) console.log(`[Retention] Deleted ${count} expired analyses`);
      })
      .catch((err) => console.error('[Retention] Sweep failed:', err.message));
  };
  setTimeout(sweep, 30 * 1000).unref();
  setInterval(sweep, sweepMinutes * 60 * 1000).unref();
}

module.exports = { app, server, io };
