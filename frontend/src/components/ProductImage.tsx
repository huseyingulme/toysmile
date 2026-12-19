import { useEffect, useRef, useState } from 'react';
import { productImageSrc } from '../api/productImages';

interface ProductImageProps {
  src: string;
  alt: string;
  /** Sunucudan istenecek görsel genişliği (px) */
  width?: number;
  className?: string;
  imgClassName?: string;
  /** Görsel alanının en-boy oranı sınıfı */
  aspect?: string;
  priority?: boolean;
}

const FALLBACK = '/products/mikro-default.svg';

/**
 * Tarayıcı önbelleğinden anında gelen görseller için "zaten yüklendi" bilgisini
 * hatırlar: sayfa değişip geri gelindiğinde iskelet hiç gösterilmez.
 */
const loadedSrcCache = new Set<string>();

/**
 * Ürün görseli: küçültülmüş varyantı ister, yüklenene kadar sessiz iskelet
 * gösterir, hata olursa yedek görsele düşer. Hiçbir zaman kırık görsel göstermez.
 *
 * Hız için: srcset ile iki varyant (küçük + büyük) sunulur, tarayıcı ekran
 * yoğunluğuna göre en uygun olanı seçer; önbellekte olan görseller beklemeden
 * görünür; görünür alana yaklaşınca önceden yüklenir.
 */
export function ProductImage({
  src,
  alt,
  width = 480,
  className = '',
  imgClassName = '',
  aspect = 'aspect-[4/5]',
  priority = false,
}: ProductImageProps) {
  const finalSrc = productImageSrc(src, width);
  const [loaded, setLoaded] = useState(() => loadedSrcCache.has(finalSrc));
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Görsel önbellekten anında geldiyse (complete) iskeleti hemen kaldır.
  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    if (img.complete && img.naturalWidth > 0) {
      loadedSrcCache.add(finalSrc);
      setLoaded(true);
    }
  }, [finalSrc]);

  const shownSrc = failed ? FALLBACK : finalSrc;

  return (
    <div className={`relative overflow-hidden bg-ink-50 ${aspect} ${className}`}>
      {!loaded && <div className="absolute inset-0 shimmer" aria-hidden />}
      <img
        ref={imgRef}
        src={shownSrc}
        srcSet={
          shownSrc.startsWith('/api/catalog/images/')
            ? `${productImageSrc(src, 320)} 320w, ${productImageSrc(src, 800)} 800w, ${productImageSrc(src, 1200)} 1200w`
            : undefined
        }
        sizes={shownSrc.startsWith('/api/catalog/images/') ? '(min-width: 1280px) 300px, (min-width: 640px) 33vw, 50vw' : undefined}
        alt={alt}
        width={width}
        height={width}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        draggable={false}
        onLoad={() => {
          loadedSrcCache.add(shownSrc);
          setLoaded(true);
        }}
        onError={() => {
          if (!failed) setFailed(true);
          setLoaded(true);
        }}
        className={`h-full w-full object-contain transition-opacity duration-200 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${imgClassName}`}
      />
    </div>
  );
}
