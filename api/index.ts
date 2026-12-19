/**
 * Vercel serverless fonksiyonu — /api/* isteklerini Express uygulamasına aktarır.
 *
 * Vercel bu dosyayı ayrı bir fonksiyon olarak paketler. İçeriden backend
 * uygulamasını (backend/src/server.ts → default export) içeri alıp tüm API
 * rotalarını sunar; statik ön yüz ayrıca frontend/dist'ten servis edilir.
 *
 * Örnekleme "lazy"dır ve modül seviyesinde önbelleğe alınır: soğuk başlatmada
 * bir kez kurulur, sıcak isteklerde tekrar kurulmaz.
 *
 * Önemli: aşağıdaki import TS kaynağına değil DERLENMİŞ çıktıya (backend/dist)
 * bakar. `buildCommand` önce `npm --prefix backend run build` çalıştırdığı için
 * bu dosya her zaman vardır; Vercel'in TS çözümleyicisine güvenmeyiz.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

// @ts-ignore — derlenmiş JS; tip tanımı bu tsconfig kapsamında üretilmez.
import backendServer from '../backend/dist/server.js';

const handler = backendServer as unknown as Handler;

export default async function vercelApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await handler(req, res);
  } catch (err) {
    console.error('[api/index] handler hatası:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'API başlatılamadı.',
          detail: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }
}
