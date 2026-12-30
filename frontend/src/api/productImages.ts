/**
 * Katalogdaki ürünlerin görsellerini tarayıcıda önbellekleyip istekleri
 * sınırlı eşzamanlılıkla yapan hafif yardımcılar.
 */

import { apiUrl } from './client';

const resolvedImages = new Map<string, { imageUrl: string; status: 'found' | 'not_found' }>();

export function rememberResolvedImages(
  resolved: Record<string, { imageUrl: string; status: 'found' | 'not_found' }>,
): void {
  for (const [code, info] of Object.entries(resolved)) {
    resolvedImages.set(code, { imageUrl: info.imageUrl, status: info.status });
  }
}

export function getRememberedImage(code: string) {
  return resolvedImages.get(code) ?? null;
}

/** Ürün görseli URL'sini istenen genişliğe göre üretir (sunucu küçültülmüş varyantı döner). */
/** Yol parçalarını (ürün kodu '/' içerebilir: "J2003/J2004") kodlayıp sorgu dizesini korur. */
function encodeImagePath(imageUrl: string): string {
  const [pathPart, ...queryParts] = imageUrl.split('?');
  const encodedPath = pathPart
    .split('/')
    .map((seg, i) => (i <= 2 ? seg : encodeURIComponent(seg)))
    .join('/');
  return queryParts.length > 0 ? `${encodedPath}?${queryParts.join('?')}` : encodedPath;
}

export function productImageSrc(imageUrl: string, width = 480): string {
  if (!imageUrl) return '/products/mikro-default.svg';
  if (!imageUrl.startsWith('/api/catalog/images/')) return imageUrl;
  const encoded = encodeImagePath(imageUrl);
  const sep = encoded.includes('?') ? '&' : '?';
  return apiUrl(`${encoded}${sep}w=${width}`);
}
