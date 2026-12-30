import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  getBrandsForCategory,
  getCatalogForCustomer,
  getCategoriesForCustomer,
  getPublicCatalog,
  getTaxonomySummary,
  quickLookupForCustomer,
} from '../db/repository.js';
import type { CatalogSort } from '../db/types.js';
import { requireAnyAuth, requireAuth } from '../middleware/auth.js';
import {
  getLocalImageFilename,
  resolveProductImagesBatch,
} from '../services/barcodeImageService.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  IMAGES_DIR,
  getOptimizedImage,
  normalizeFormat,
  normalizeWidth,
  readSmallSource,
} from '../services/imageOptimizer.js';
import { listAnnouncementsForPortal } from '../services/announcementService.js';

export const catalogRouter = Router();

// Görseli bulunmayan ürünler için anında dönen hafif yedek görsel (istemciye ek istek yok).
const DEFAULT_IMAGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200"><rect width="200" height="200" fill="#f5f6f7"/><g fill="none" stroke="#c9ced6" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><rect x="56" y="62" width="88" height="76" rx="8"/><path d="M56 118l24-22 18 16 14-12 32 28"/><circle cx="80" cy="84" r="7"/></g></svg>`;

const VALID_SORTS = new Set<CatalogSort>([
  'default',
  'newest',
  'price_asc',
  'price_desc',
  'stock_desc',
]);

const resolveImagesSchema = z.object({
  productCodes: z.array(z.string().trim().min(1)).min(1).max(40),
  forceRefresh: z.boolean().optional().default(false),
});


// Ürün görselleri giriş yapmayan misafir ziyaretçilere de sunulur (fiyat/stok içermez).
// Yanıtlar küçültülmüş WebP/JPEG varyantlardan servis edilir (ilk istekte üretilip diskte saklanır),
// tarayıcıda 1 yıl boyunca immutable olarak önbelleklenir → sayfa geçişlerinde görsel tekrar inmez.
async function handleProductImage(
  productCode: string,
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!productCode) {
      res.status(404).end();
      return;
    }

    const filename = await getLocalImageFilename(productCode);
    if (!filename) {
      // Görseli olmayan ürün: tarayıcıyı ikinci bir istekle (302) uğraştırmadan
      // yedek görseli doğrudan ve uzun önbellekle döndür.
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.end(DEFAULT_IMAGE_SVG);
      return;
    }

    const width = req.query.w ?? req.query.width;
    const format = req.query.f ?? req.query.format;
    // 304 (değişmedi) yanıtı için varyantı belleğe/diske yüklemeden önce etiket üret.
    const statSource = await fsp.stat(path.join(IMAGES_DIR, filename)).catch(() => null);
    if (statSource) {
      const etagPre = `"${filename}-${Math.round(statSource.mtimeMs)}-${normalizeWidth(width)}-${normalizeFormat(format, String(req.headers.accept || ''))}"`;
      if (req.headers['if-none-match'] === etagPre) {
        res.status(304).setHeader('ETag', etagPre).end();
        return;
      }
    }
    const optimized = await getOptimizedImage(
      filename,
      width,
      format,
      String(req.headers.accept || ''),
    );

    if (!optimized) {
      const raw = await readSmallSource(filename);
      if (!raw) {
        res.status(404).end();
        return;
      }
      res.setHeader('Content-Type', raw.contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.end(raw.body);
      return;
    }

    const etag = statSource
      ? `"${filename}-${Math.round(statSource.mtimeMs)}-${normalizeWidth(width)}-${normalizeFormat(format, String(req.headers.accept || ''))}"`
      : `"${filename}-${optimized.body.length}-${optimized.contentType}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Vary', 'Accept');
    res.setHeader('Content-Type', optimized.contentType);
    res.setHeader(
      'Cache-Control',
      optimized.generated ? 'public, max-age=604800' : 'public, max-age=31536000, immutable',
    );
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.end(optimized.body);
  } catch (err) {
    next(err);
  }
}

// Ürün görselleri giriş yapmayan misafir ziyaretçilere de sunulur (fiyat/stok içermez).
// Yanıtlar küçültülmüş WebP/JPEG varyantlardan servis edilir (ilk istekte üretilip diskte saklanır),
// tarayıcıda 1 yıl boyunca immutable olarak önbelleklenir → sayfa geçişlerinde görsel tekrar inmez.
//
// Ürün kodu '/' içerebilir (ör. "J2003/J2004", "LD-6614A/B"). Bu yüzden iki rota var:
//  - /images/*        → kodu '/' ile birlikte tek parça olarak yakalar (joker)
//  - /images/:productCode → tek parçalı kodlar için (hızlı yol)
catalogRouter.get('/images/*', async (req, res, next) => {
  const wildcard = (req.params as unknown as Record<string, unknown>)['0'];
  const rawCode = Array.isArray(wildcard) ? wildcard.join('/') : String(wildcard || '');
  let productCode = '';
  try {
    productCode = decodeURIComponent(rawCode).trim();
  } catch {
    productCode = rawCode.trim();
  }
  await handleProductImage(productCode, req, res, next);
});

// Header duyuru / kampanya şeridi (herkese açık)
catalogRouter.get('/announcements', async (_req, res, next) => {
  try {
    const announcements = await listAnnouncementsForPortal();
    res.json({ announcements });
  } catch (err) {
    next(err);
  }
});

// Giriş yapmayan misafirler için vitrin kataloğu (Fiyat ve Stok adedi KESİNLİKLE dönmez)
catalogRouter.get('/public/taxonomy', async (_req, res, next) => {
  try {
    const summary = await getTaxonomySummary();
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

catalogRouter.get('/public/products', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
    // Vitrinde varsayılan sıralama "Yeni gelenler"; sort=default ile stok koduna göre sıralanır.
    const sort: CatalogSort = req.query.sort === 'default' ? 'default' : 'newest';
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 12);

    const result = await getPublicCatalog({
      search,
      category,
      brand,
      sort,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 12,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

catalogRouter.post('/public/resolve-images', async (req, res, next) => {
  try {
    const parsed = resolveImagesSchema.safeParse({
      ...req.body,
      forceRefresh: false,
    });
    if (!parsed.success) {
      res.status(400).json({ error: 'Geçersiz ürün kodu listesi.' });
      return;
    }
    const resolved = await resolveProductImagesBatch(parsed.data.productCodes, false);
    res.json({ resolved });
  } catch (err) {
    next(err);
  }
});

// Yetkili müşteri uç noktaları (Fiyat ve Canlı Stok sadece giriş yapan müşteriye döner)
catalogRouter.use(requireAuth, requireAnyAuth);

catalogRouter.get('/taxonomy', async (req, res, next) => {
  try {
    const summary = await getTaxonomySummary();
    // Kategori verilmişse o kategorideki markaları da döndür (filtre paneli önerisi)
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    if (!category) {
      res.json(summary);
      return;
    }
    const categoryBrands = await getBrandsForCategory(category);
    res.json({ ...summary, categoryBrands });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get('/products', async (req, res, next) => {
  try {
    const customerCode = req.auth!.CustomerCode || '';
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
    const inStockOnly = req.query.inStockOnly === 'true' || req.query.inStockOnly === '1';
    const rawSort = typeof req.query.sort === 'string' ? (req.query.sort as CatalogSort) : 'default';
    const sort: CatalogSort = VALID_SORTS.has(rawSort) ? rawSort : 'default';
    const page = Number(req.query.page || 1);
    const pageSize = Number(req.query.pageSize || 12);

    const result = await getCatalogForCustomer({
      customerCode,
      search,
      category,
      brand,
      inStockOnly,
      sort,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 12,
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

catalogRouter.post('/resolve-images', async (req, res, next) => {
  try {
    const parsed = resolveImagesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Geçersiz ürün kodu listesi.' });
      return;
    }
    const resolved = await resolveProductImagesBatch(
      parsed.data.productCodes,
      parsed.data.forceRefresh,
    );
    res.json({ resolved });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get('/categories', async (req, res, next) => {
  try {
    const customerCode = req.auth!.CustomerCode || '';
    const categories = await getCategoriesForCustomer(customerCode);
    res.json({ categories });
  } catch (err) {
    next(err);
  }
});

catalogRouter.get('/quick-lookup', async (req, res, next) => {
  try {
    const customerCode = req.auth!.CustomerCode || '';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const items = await quickLookupForCustomer(customerCode, q);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});
