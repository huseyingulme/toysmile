import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ensureSeedData } from './db/seedMikro.js';
import { ensureProductTaxonomySynced } from './services/taxonomyService.js';
import { syncCategoriesFromMikro } from './services/categoryService.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { catalogRouter } from './routes/catalog.js';
import { ordersRouter } from './routes/orders.js';

export async function createApp() {
  await ensureSeedData();
  await ensureProductTaxonomySynced();
  // Kategoriler Mikro STOK_KATEGORILERI tablosundan gelir; her açılışta yeni kategoriler eklenir.
  await syncCategoriesFromMikro();

  const app = express();
  const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';

  app.use(compression());
  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'ramco-b2b-api',
      database: 'MikroDesktop_2021',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/orders', ordersRouter);
  app.use('/api/admin', adminRouter);

  const frontendDist = path.resolve(process.cwd(), '../frontend/dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Hatası:', err);
    res.status(500).json({ error: 'Sunucu tarafında beklenmeyen bir hata oluştu.' });
  });

  return app;
}

const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js'));

if (isMain) {
  const port = Number(process.env.PORT || 4000);
  const app = await createApp();
  app.listen(port, () => {
    console.log(
      `B2B API sunucusu (MikroDesktop_2021) http://localhost:${port} adresinde çalışıyor`,
    );
  });
}
