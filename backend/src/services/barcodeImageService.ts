import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPool, sql } from '../db/mssql.js';
import { invalidateCatalogCaches } from '../utils/cache.js';

/**
 * Görsellerin yazıldığı klasör.
 *
 * Vercel gibi sunucusuz (serverless) ortamlarda uygulama klasörü SALT OKUNUR
 * (/var/task) — oraya mkdir/write yapılamaz. Bu yüzden:
 *  - Vercel'de  : os.tmpdir()  (/tmp — yazılabilir, geçicidir)
 *  - Yerel/lokal: data/product-images  (kalıcı, eski davranış korunur)
 *
 * IMAGES_DIR ortam değişkeniyle elle de ayarlanabilir.
 */
function resolveImagesDir(): string {
  if (process.env.IMAGES_DIR) return path.resolve(process.env.IMAGES_DIR);
  const isServerless = Boolean(process.env.VERCEL) || process.env.AWS_LAMBDA_FUNCTION_NAME;
  if (isServerless) return path.join(os.tmpdir(), 'ramco-product-images');
  return path.resolve(process.cwd(), 'data', 'product-images');
}

export const IMAGES_DIR = resolveImagesDir();

function ensureImagesDir(): string {
  try {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
  } catch (err) {
    // Klasör oluşturulamazsa (salt okunur disk) modül yine de yüklenebilsin;
    // görsel işlemleri çağrı anında hata verir, uygulama çökmez.
    console.warn('[barcodeImageService] görsel klasörü oluşturulamadı:', (err as Error).message);
  }
  return IMAGES_DIR;
}

ensureImagesDir();

/** Diske yazma denemesi: salt okunur ortamda sessizce başarısız olur. */
function tryWriteImage(filename: string, buf: Buffer): boolean {
  try {
    ensureImagesDir();
    fs.writeFileSync(path.join(IMAGES_DIR, filename), buf);
    return true;
  } catch (err) {
    console.warn(
      '[barcodeImageService] görsel diske yazılamadı (salt okunur ortam olabilir):',
      (err as Error).message,
    );
    return false;
  }
}

export interface ResolvedImageInfo {
  productCode: string;
  barcode: string | null;
  imageUrl: string;
  status: 'found' | 'not_found';
  isManual?: boolean;
}

const inFlight = new Map<string, Promise<ResolvedImageInfo>>();

export function getImagesDir(): string {
  return IMAGES_DIR;
}

function safeFileSlug(code: string): string {
  return code.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function extFromContentType(contentType: string, sourceUrl: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  const cleanUrl = sourceUrl.split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.png')) return 'png';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  return 'jpg';
}

const PROMO_HOST =
  /(cimri\.|akakce\.|googleusercontent|gstatic\.com|pinimg\.com|instagram\.com|fbcdn\.|tiktokcdn)/i;
const PROMO_TEXT = /(indirim|%\s*\d|\d\s*%|fiyat|kampanya|sepette|₺|\btl\b|perakende)/i;

function isCleanProductImageUrl(url: string, hint = ''): boolean {
  const blob = `${url} ${hint}`.toLowerCase();
  if (blob.includes('.svg')) return false;
  if (PROMO_HOST.test(url)) return false;
  if (PROMO_TEXT.test(blob)) return false;
  return true;
}

async function searchBingImageUrls(query: string): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
        },
      },
    );
    if (!res.ok) return [];
    const html = await res.text();
    const paired = [
      ...html.matchAll(
        /murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;(?:(?!murl&quot;).){0,900}?&quot;t&quot;:&quot;([^&]{0,280}?)&quot;/g,
      ),
    ];
    const fromPairs = paired
      .filter((m) => isCleanProductImageUrl(m[1], m[2]))
      .map((m) => m[1]);
    if (fromPairs.length > 0) return fromPairs.slice(0, 6);

    const urls = [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/g)].map((m) => m[1]);
    return urls.filter((u) => isCleanProductImageUrl(u)).slice(0, 6);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function downloadValidImage(
  urls: string[],
  productCode: string,
): Promise<{ filename: string; sourceUrl: string } | null> {
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.toLowerCase().startsWith('image/')) continue;

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1500 || buf.length > 5 * 1024 * 1024) continue;

      const ext = extFromContentType(contentType, url);
      const filename = `${safeFileSlug(productCode)}.${ext}`;
      if (!tryWriteImage(filename, buf)) continue;
      return { filename, sourceUrl: url };
    } catch {
      // Sonraki adayı dene
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function resolveSingleProductImage(
  productCode: string,
  productName: string,
  barcode: string | null,
): Promise<ResolvedImageInfo> {
  const pool = await getPool();

  // Önce önbellekten kontrol et
  const cachedRes = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query('SELECT * FROM dbo.B2B_ProductImages WHERE ProductCode = @code');

  const cached = cachedRes.recordset[0] as
    | {
        ProductCode: string;
        Barcode: string | null;
        LocalFilename: string | null;
        IsManual: boolean;
        Status: string;
        UpdatedAt?: Date | string;
      }
    | undefined;

  if (cached && cached.Status === 'found' && cached.LocalFilename) {
    const filePath = path.join(IMAGES_DIR, cached.LocalFilename);
    if (fs.existsSync(filePath)) {
      return {
        productCode,
        barcode: cached.Barcode,
        imageUrl: `/api/catalog/images/${encodeURIComponent(productCode)}?v=${Date.now().toString(36)}`,
        status: 'found',
        isManual: Boolean(cached.IsManual),
      };
    }
  }

  if (cached && cached.Status === 'not_found' && !cached.IsManual) {
    // Başarısız aramaları her istekte tekrar denemek kataloğu yavaşlatıyordu:
    // aynı ürün için 6 saatte bir yeniden denenir.
    const lastTry = (cached as { UpdatedAt?: Date | string }).UpdatedAt
      ? new Date((cached as { UpdatedAt?: Date | string }).UpdatedAt as string | Date).getTime()
      : 0;
    const retryAfterMs = 6 * 60 * 60 * 1000;
    if (Date.now() - lastTry < retryAfterMs) {
      return {
        productCode,
        barcode: cached.Barcode,
        imageUrl: '/products/mikro-default.svg',
        status: 'not_found',
        isManual: false,
      };
    }
  }

  // Temiz ürün fotoğrafı ara. Fiyat, indirim rozeti ve karşılaştırma sitesi görselleri elenir.
  let candidateUrls: string[] = [];
  const cleanName = productName.replace(PROMO_TEXT, ' ').replace(/\s+/g, ' ').trim();
  if (barcode && barcode.trim().length >= 6) {
    candidateUrls = await searchBingImageUrls(`${barcode.trim()} ürün fotoğrafı`);
    if (candidateUrls.length === 0 && cleanName) {
      candidateUrls = await searchBingImageUrls(`${barcode.trim()} ${cleanName} oyuncak`);
    }
  } else if (cleanName) {
    candidateUrls = await searchBingImageUrls(`${cleanName} oyuncak ürün fotoğrafı`);
  }

  const downloaded = await downloadValidImage(candidateUrls, productCode);
  const status: 'found' | 'not_found' = downloaded ? 'found' : 'not_found';

  await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .input('barcode', sql.NVarChar(60), barcode)
    .input('filename', sql.NVarChar(200), downloaded?.filename ?? null)
    .input('sourceUrl', sql.NVarChar(1000), downloaded?.sourceUrl ?? null)
    .input('status', sql.NVarChar(20), status)
    .query(`
      MERGE dbo.B2B_ProductImages AS target
      USING (SELECT @code AS ProductCode) AS src
      ON target.ProductCode = src.ProductCode
      WHEN MATCHED AND target.IsManual = 0 THEN
        UPDATE SET Barcode = @barcode, LocalFilename = @filename, SourceUrl = @sourceUrl, Status = @status, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (ProductCode, Barcode, LocalFilename, SourceUrl, IsManual, Status)
        VALUES (@code, @barcode, @filename, @sourceUrl, 0, @status);
    `);

  return {
    productCode,
    barcode,
    imageUrl: downloaded
      ? `/api/catalog/images/${encodeURIComponent(productCode)}`
      : '/products/mikro-default.svg',
    status,
  };
}

export async function setManualProductImageFromBase64(
  productCode: string,
  dataUrl: string,
): Promise<ResolvedImageInfo> {
  const match = /^data:(image\/(png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUrl.trim(),
  );
  if (!match) {
    throw new Error('Geçersiz görsel formatı. PNG, JPG, WEBP veya GIF yükleyiniz.');
  }
  const mime = match[1].toLowerCase();
  const ext = mime.includes('png')
    ? 'png'
    : mime.includes('webp')
      ? 'webp'
      : mime.includes('gif')
        ? 'gif'
        : 'jpg';
  const buf = Buffer.from(match[3], 'base64');
  if (buf.length < 200 || buf.length > 6 * 1024 * 1024) {
    throw new Error('Görsel boyutu 6 MB sınırını aşmamalıdır.');
  }

  const filename = `${safeFileSlug(productCode)}_custom_${Date.now()}.${ext}`;
  if (!tryWriteImage(filename, buf)) {
    throw new Error('Görsel kaydedilemedi: sunucu diski salt okunur (kalıcı depolama gerekli).');
  }

  const pool = await getPool();
  const metaRes = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query(`
      SELECT TOP 1 bar_kodu AS Barcode FROM dbo.BARKOD_TANIMLARI
      WHERE bar_stokkodu = @code AND bar_iptal = 0
      ORDER BY bar_birimpntr ASC, bar_kodu ASC
    `);
  const barcode = (metaRes.recordset[0]?.Barcode as string | undefined) ?? null;

  await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .input('barcode', sql.NVarChar(60), barcode)
    .input('filename', sql.NVarChar(200), filename)
    .query(`
      MERGE dbo.B2B_ProductImages AS target
      USING (SELECT @code AS ProductCode) AS src
      ON target.ProductCode = src.ProductCode
      WHEN MATCHED THEN
        UPDATE SET Barcode = COALESCE(@barcode, target.Barcode), LocalFilename = @filename, SourceUrl = 'manual-upload', IsManual = 1, Status = 'found', UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (ProductCode, Barcode, LocalFilename, SourceUrl, IsManual, Status)
        VALUES (@code, @barcode, @filename, 'manual-upload', 1, 'found');
    `);

  invalidateCatalogCaches();
  return {
    productCode,
    barcode,
    imageUrl: `/api/catalog/images/${encodeURIComponent(productCode)}?v=${Date.now().toString(36)}`,
    status: 'found',
    isManual: true,
  };
}

export async function setManualProductImageFromUrl(
  productCode: string,
  imageUrl: string,
): Promise<ResolvedImageInfo> {
  const cleanUrl = imageUrl.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('Geçerli bir http/https görsel URL adresi giriniz.');
  }
  const downloaded = await downloadValidImage([cleanUrl], `${productCode}_url_${Date.now()}`);
  if (!downloaded) {
    throw new Error('Belirtilen URL adresinden geçerli bir görsel indirilemedi.');
  }

  const pool = await getPool();
  const metaRes = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query(`
      SELECT TOP 1 bar_kodu AS Barcode FROM dbo.BARKOD_TANIMLARI
      WHERE bar_stokkodu = @code AND bar_iptal = 0
      ORDER BY bar_birimpntr ASC, bar_kodu ASC
    `);
  const barcode = (metaRes.recordset[0]?.Barcode as string | undefined) ?? null;

  await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .input('barcode', sql.NVarChar(60), barcode)
    .input('filename', sql.NVarChar(200), downloaded.filename)
    .input('sourceUrl', sql.NVarChar(1000), cleanUrl)
    .query(`
      MERGE dbo.B2B_ProductImages AS target
      USING (SELECT @code AS ProductCode) AS src
      ON target.ProductCode = src.ProductCode
      WHEN MATCHED THEN
        UPDATE SET Barcode = COALESCE(@barcode, target.Barcode), LocalFilename = @filename, SourceUrl = @sourceUrl, IsManual = 1, Status = 'found', UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (ProductCode, Barcode, LocalFilename, SourceUrl, IsManual, Status)
        VALUES (@code, @barcode, @filename, @sourceUrl, 1, 'found');
    `);

  invalidateCatalogCaches();
  return {
    productCode,
    barcode,
    imageUrl: `/api/catalog/images/${encodeURIComponent(productCode)}?v=${Date.now().toString(36)}`,
    status: 'found',
    isManual: true,
  };
}

export async function clearProductImage(productCode: string): Promise<void> {
  const pool = await getPool();
  const existing = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query('SELECT LocalFilename FROM dbo.B2B_ProductImages WHERE ProductCode = @code');
  const filename = existing.recordset[0]?.LocalFilename as string | undefined;
  if (filename) {
    const full = path.join(IMAGES_DIR, filename);
    if (fs.existsSync(full)) {
      try {
        fs.unlinkSync(full);
      } catch {
        // dosya silinemezse (salt okunur) veritabanı kaydı yine temizlenir
      }
    }
  }
  await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query('DELETE FROM dbo.B2B_ProductImages WHERE ProductCode = @code');
  invalidateCatalogCaches();
}

export async function resolveProductImagesBatch(
  productCodes: string[],
  forceRefresh = false,
): Promise<Record<string, ResolvedImageInfo>> {
  const unique = [...new Set(productCodes.map((c) => c.trim()).filter(Boolean))].slice(0, 24);
  if (unique.length === 0) return {};

  const pool = await getPool();

  if (forceRefresh) {
    for (const code of unique) {
      await pool
        .request()
        .input('code', sql.NVarChar(50), code)
        .query('DELETE FROM dbo.B2B_ProductImages WHERE ProductCode = @code');
    }
  }

  // Ürünlerin Mikro adını ve barkodunu tek sorguda al
  const req = pool.request();
  const placeholders = unique.map((code, idx) => {
    const param = `codeItem${idx}`;
    req.input(param, sql.NVarChar(50), code);
    return `@${param}`;
  });

  const metaRes = await req.query(`
    SELECT
      s.sto_kod AS ProductCode,
      s.sto_isim AS ProductName,
      (
        SELECT TOP 1 b.bar_kodu
        FROM dbo.BARKOD_TANIMLARI b
        WHERE b.bar_stokkodu = s.sto_kod AND b.bar_iptal = 0
        ORDER BY b.bar_birimpntr ASC, b.bar_kodu ASC
      ) AS Barcode
    FROM dbo.STOKLAR s
    WHERE s.sto_kod IN (${placeholders.join(',')})
  `);

  const rows = metaRes.recordset as Array<{
    ProductCode: string;
    ProductName: string;
    Barcode: string | null;
  }>;

  // 6'lı eşzamanlı havuzla hızlı çöz
  const results: Record<string, ResolvedImageInfo> = {};
  const queue = [...rows];

  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      let promise = inFlight.get(item.ProductCode);
      if (!promise) {
        promise = resolveSingleProductImage(
          item.ProductCode,
          item.ProductName,
          item.Barcode,
        ).finally(() => inFlight.delete(item.ProductCode));
        inFlight.set(item.ProductCode, promise);
      }
      results[item.ProductCode] = await promise;
    }
  });

  await Promise.all(workers);
  if (Object.values(results).some((r) => r.status === 'found')) {
    invalidateCatalogCaches();
  }
  return results;
}

/** Veritabanındaki yerel görsel dosya adını döner. */
export async function getLocalImageFilename(productCode: string): Promise<string | null> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query(
      "SELECT LocalFilename FROM dbo.B2B_ProductImages WHERE ProductCode = @code AND Status = 'found'",
    );
  const filename = res.recordset[0]?.LocalFilename as string | undefined;
  return filename ?? null;
}

export async function getLocalImageFilePath(productCode: string): Promise<string | null> {
  const filename = await getLocalImageFilename(productCode);
  if (!filename) return null;
  const full = path.join(IMAGES_DIR, filename);
  return fs.existsSync(full) ? full : null;
}
