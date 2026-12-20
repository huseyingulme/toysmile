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
export function productImageSrc(imageUrl: string, width = 480): string {
  if (!imageUrl) return '/products/mikro-default.svg';
  if (!imageUrl.startsWith('/api/catalog/images/')) return imageUrl;
  const sep = imageUrl.includes('?') ? '&' : '?';
  return apiUrl(`${imageUrl}${sep}w=${width}`);
}
