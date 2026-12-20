import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ensureSeedData } from './db/seedMikro.js';
import { ConnectionConfigError, hasExplicitConnectionString } from './db/mssql.js';
import { ensureProductTaxonomySynced } from './services/taxonomyService.js';
import { syncCategoriesFromMikro } from './services/categoryService.js';
import { adminRouter } from './routes/admin.js';
import { authRouter } from './routes/auth.js';
import { catalogRouter } from './routes/catalog.js';
import { ordersRouter } from './routes/orders.js';

export async function createApp() {
  // Sunucusuz ortamda bağlantı cümlesi yoksa uygulama yine de ayağa kalksın:
  // /api/health çalışsın, diğer uçlar anlamlı hata dönsün.
  const serverless = Boolean(process.env.VERCEL) || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!serverless || hasExplicitConnectionString()) {
    await ensureSeedData();
    await ensureProductTaxonomySynced();
    // Kategoriler Mikro STOK_KATEGORILERI tablosundan gelir; her açılışta yeni kategoriler eklenir.
    await syncCategoriesFromMikro();
  } else {
    console.warn('[server] MSSQL_CONNECTION_STRING tanımlı değil; veritabanı senkronu atlandı.');
  }

  const app = express();
  // CORS_ORIGIN virgülle birden fazla adres kabul eder (site + tünel + localhost).
  const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(compression());
  app.use(
    cors({
      origin(origin, callback) {
        // Origin yoksa (curl, sunucu-sunucu) veya listede varsa izin ver.
        if (!origin || corsOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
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

/**
 * Vercel (sunucusuz fonksiyon) bu modülden ya bir Express uygulaması ya da
 * (req, res) imzalı bir istek işleyici bekler: "The default export must be a
 * function or server." Bu yüzden uygulamayı default export olarak da veriyoruz.
 *
 * Not: createApp() veritabanına bağlanıyor (seed + kategori senkronu). Vercel'de
 * her soğuk açılışta bunu tekrar çalıştırmamak için hazır uygulama önbelleğe alınır.
 */
let appPromise: Promise<express.Express> | null = null;

/**
 * Vercel'in beklediği (req, res) işleyici. Uygulama bir kez oluşturulur,
 * sonraki istekler aynı örnek üzerinden karşılanır.
 *
 * Hata olursa createApp() (veritabanı bağlantısı vb.) 500 yerine anlamlı
 * bir JSON hatası döndürülür; böylece soğuk açılışta uygulama çökmez.
 */
export default async function handler(req: Request, res: Response): Promise<void> {
  try {
    if (!appPromise) appPromise = createApp();
    const app = await appPromise;
    app(req, res);
  } catch (err) {
    // Yapılandırma eksikse ayrıntılı yığın yerine kısa, kullanıcı dostu yanıt
    if (err instanceof ConnectionConfigError) {
      console.warn('[server] veritabanı yapılandırması eksik:', err.message);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Veritabanı bağlantısı yapılandırılmamış.',
          hint: 'Vercel → Settings → Environment Variables bölümüne MSSQL_CONNECTION_STRING ekleyin (Server=host,port;Database=...;User Id=...;Password=...).',
        }),
      );
      return;
    }
    console.error('[server] uygulama başlatılamadı:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: 'Sunucu başlatılamadı. Veritabanı bağlantı ayarlarını kontrol edin.',
        detail: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}
