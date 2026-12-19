import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Ürün görselleri için kalıcı, hızlı optimize edilmiş varyant servisi.
 *
 * Kaynak görseller (backend/data/product-images) olduğu gibi korunur; istenen
 * genişlikte WebP + JPEG varyantı ilk istekte üretilir ve diske yazılır.
 * Sonraki isteklerde sadece dosya okunur (CPU harcanmaz) ve tarayıcı önbelleği
 * (Cache-Control: immutable) devreye girer.
 */

/**
 * Vercel gibi sunucusuz ortamlarda uygulama klasörü salt okunurdur.
 * Bu yüzden kaynak ve önbellek klasörleri os.tmpdir() altına alınır;
 * yerel geliştirmede eski davranış (data/...) korunur.
 */
const IS_SERVERLESS = Boolean(process.env.VERCEL) || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
export const IMAGES_DIR = process.env.IMAGES_DIR
  ? path.resolve(process.env.IMAGES_DIR)
  : IS_SERVERLESS
    ? path.join(os.tmpdir(), 'ramco-product-images')
    : path.resolve(process.cwd(), 'data', 'product-images');
const CACHE_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'ramco-image-cache')
  : path.resolve(process.cwd(), 'data', 'image-cache');

const WIDTHS = new Set([120, 160, 240, 320, 480, 640, 800, 960, 1200]);
const DEFAULT_WIDTH = 640;
const MAX_WIDTH = 1280;

export type ImageFormat = 'webp' | 'jpeg';

interface VariantKey {
  sourceFile: string;
  mtimeMs: number;
  width: number;
  format: ImageFormat;
}

const pending = new Map<string, Promise<{ body: Buffer; contentType: string } | null>>();

/** Sık istenen varyantların bellek içi LRU önbelleği (disk okumasını ortadan kaldırır). */
const MEM_CACHE_MAX = 400;
const memCache = new Map<string, Buffer>();

let cacheDirReady = false;

async function ensureCacheDir(): Promise<void> {
  if (cacheDirReady) return;
  try {
    await fsp.mkdir(CACHE_DIR, { recursive: true });
    cacheDirReady = true;
  } catch (err) {
    // Salt okunur ortamda varyant diske yazılamaz; bellekteki önbellekle devam edilir.
    console.warn('[imageOptimizer] önbellek klasörü oluşturulamadı:', (err as Error).message);
  }
}

export function normalizeWidth(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_WIDTH;
  if (WIDTHS.has(n)) return n;
  const clamped = Math.min(MAX_WIDTH, Math.max(80, Math.round(n)));
  // İzinli genişliklere yuvarla (varyant israfını önler)
  let best = DEFAULT_WIDTH;
  for (const w of WIDTHS) {
    if (w <= clamped) best = w;
  }
  return best;
}

export function normalizeFormat(raw: unknown, acceptHeader = ''): ImageFormat {
  const value = String(raw || '').toLowerCase();
  if (value === 'webp') return 'webp';
  if (value === 'jpeg' || value === 'jpg') return 'jpeg';
  return /image\/webp/i.test(acceptHeader) ? 'webp' : 'jpeg';
}

function variantFileName(key: VariantKey): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${key.sourceFile}|${key.mtimeMs}|${key.width}|${key.format}`)
    .digest('hex')
    .slice(0, 16);
  return `${path.basename(key.sourceFile, path.extname(key.sourceFile))}-${key.width}-${hash}.${
    key.format === 'webp' ? 'webp' : 'jpg'
  }`;
}

function contentTypeFor(format: ImageFormat): string {
  return format === 'webp' ? 'image/webp' : 'image/jpeg';
}

async function produceVariant(key: VariantKey): Promise<{ body: Buffer; contentType: string }> {
  const sourcePath = path.join(IMAGES_DIR, key.sourceFile);
  const pipeline = sharp(sourcePath, { failOn: 'none' })
    .rotate()
    .resize({
      width: key.width,
      height: key.width,
      fit: 'inside',
      withoutEnlargement: true,
      fastShrinkOnLoad: true,
    });

  const body =
    key.format === 'webp'
      ? await pipeline.webp({ quality: 80, effort: 4, smartSubsample: true }).toBuffer()
      : await pipeline.jpeg({ quality: 82, progressive: true, mozjpeg: true }).toBuffer();

  // Diske yaz (bir sonraki istek CPU harcamasın)
  try {
    await ensureCacheDir();
    await fsp.writeFile(path.join(CACHE_DIR, variantFileName(key)), body);
  } catch {
    // Disk yazılamazsa yine de yanıtı ver
  }

  return { body, contentType: contentTypeFor(key.format) };
}

async function cachedVariantPath(key: VariantKey): Promise<string | null> {
  const file = path.join(CACHE_DIR, variantFileName(key));
  try {
    const stat = await fsp.stat(file);
    if (stat.size > 0) return file;
  } catch {
    return null;
  }
  return null;
}

export interface OptimizedImage {
  body: Buffer;
  contentType: string;
  /** 0 = üretim yok (diskten okundu) */
  generated: boolean;
}

export async function getOptimizedImage(
  sourceFile: string,
  widthRaw: unknown,
  formatRaw: unknown,
  acceptHeader = '',
): Promise<OptimizedImage | null> {
  const sourcePath = path.join(IMAGES_DIR, sourceFile);
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(sourcePath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size === 0) return null;

  const key: VariantKey = {
    sourceFile,
    mtimeMs: Math.round(stat.mtimeMs),
    width: normalizeWidth(widthRaw),
    format: normalizeFormat(formatRaw, acceptHeader),
  };

  const file = await cachedVariantPath(key);
  if (file) {
    const stat2 = await fsp.stat(file);
    const memKey = `${file}:${stat2.mtimeMs}:${stat2.size}`;
    const inMem = memCache.get(memKey);
    if (inMem) {
      memCache.delete(memKey);
      memCache.set(memKey, inMem);
      return { body: inMem, contentType: contentTypeFor(key.format), generated: false };
    }
    const body = await fsp.readFile(file);
    // Sıcak varyantları bellekte tut (LRU): tekrarlayan isteklerde disk I/O yok.
    memCache.set(memKey, body);
    if (memCache.size > MEM_CACHE_MAX) {
      const oldest = memCache.keys().next().value;
      if (oldest !== undefined) memCache.delete(oldest);
    }
    return { body, contentType: contentTypeFor(key.format), generated: false };
  }

  const pendingKey = variantFileName(key);
  let job = pending.get(pendingKey);
  if (!job) {
    job = produceVariant(key).finally(() => pending.delete(pendingKey));
    pending.set(pendingKey, job);
  }
  const produced = await job;
  if (!produced) return null;
  return { body: produced.body, contentType: produced.contentType, generated: true };
}

/** Dosya zaten küçükse yeniden kodlamaya gerek yok; doğrudan servis edilir. */
export async function readSmallSource(sourceFile: string, maxBytes = 60 * 1024) {
  try {
    const full = path.join(IMAGES_DIR, sourceFile);
    const stat = await fsp.stat(full);
    if (stat.size > maxBytes) return null;
    const body = await fsp.readFile(full);
    const ext = path.extname(sourceFile).toLowerCase();
    const contentType =
      ext === '.webp'
        ? 'image/webp'
        : ext === '.png'
          ? 'image/png'
          : ext === '.gif'
            ? 'image/gif'
            : 'image/jpeg';
    return { body, contentType, size: stat.size };
  } catch {
    return null;
  }
}

/**
 * Tek seferlik toplu ön-ısıtma: mevcut görsellerin yaygın varyantlarını üretir.
 */
export async function warmImageVariants(widths: number[] = [240, 480]): Promise<{
  total: number;
  generated: number;
}> {
  await ensureCacheDir();
  const files = (await fsp.readdir(IMAGES_DIR)).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f));
  let generated = 0;
  let index = 0;

  const worker = async () => {
    while (index < files.length) {
      const file = files[index++];
      for (const width of widths) {
        const before = await cachedVariantPath({
          sourceFile: file,
          mtimeMs: Math.round((await fsp.stat(path.join(IMAGES_DIR, file))).mtimeMs),
          width: normalizeWidth(width),
          format: 'webp',
        });
        if (before) continue;
        const res = await getOptimizedImage(file, width, 'webp');
        if (res?.generated) generated += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: 4 }, worker));
  return { total: files.length, generated };
}
