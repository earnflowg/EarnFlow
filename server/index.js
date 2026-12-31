import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import { createRateLimiter, securityHeaders } from './security.js';
import { ensureSupabaseAdminAccount, isSupabaseStoreEnabled } from './store.js';
import authRoutes from './routes/auth.js';
import earnRoutes from './routes/earn.js';
import walletRoutes from './routes/wallet.js';
import adminRoutes from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4000);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const configuredOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean)
  : [];
if (process.env.RENDER_EXTERNAL_URL) {
  configuredOrigins.push(process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, ''));
}
const allowedOrigins = configuredOrigins.length > 0 ? Array.from(new Set(configuredOrigins)) : true;

app.use(securityHeaders);
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true
  })
);
app.use(express.json({ limit: '512kb' }));
app.use(
  '/api',
  createRateLimiter({
    windowMs: 60 * 1000,
    max: 180,
    message: 'Too many API requests from this IP. Please slow down.'
  })
);

app.get('/api/v1/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'earnflow-api',
    storage: isSupabaseStoreEnabled() ? 'supabase-postgres' : 'sqlite',
    timestamp: new Date().toISOString()
  });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/earn', earnRoutes);
app.use('/api/v1/wallet', walletRoutes);
app.use('/api/v1/admin', adminRoutes);

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  const status = err?.status || 500;
  res.status(status).json({ error: err?.message || 'Unexpected server error.' });
});

void ensureSupabaseAdminAccount();

app.listen(PORT, () => {
  console.log(`EarnFlow API server running at http://localhost:${PORT} (${isSupabaseStoreEnabled() ? 'supabase-postgres' : 'sqlite'})`);
});
