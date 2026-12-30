import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDownUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Tag,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest, formatNumberTR, formatTRY } from '../api/client';
import { rememberResolvedImages } from '../api/productImages';
import { PageHeader } from '../components/Layout';
import { ToysmileHero } from '../components/ToysmileHero';
import { ProductImage } from '../components/ProductImage';
import { Badge, Button, EmptyState, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import type {
  CatalogResponse,
  ProductItem,
  PublicCatalogResponse,
  PublicProductItem,
  TaxonomySummary,
} from '../types';

type SortOption = 'default' | 'newest' | 'price_asc' | 'price_desc' | 'stock_desc';

// 'newest' (Yeni gelenler) yalnızca butonla seçilir, menüde yer almaz.
const SORT_LABELS: Record<Exclude<SortOption, 'newest'>, string> = {
  default: 'Önerilen sıralama',
  price_asc: 'Fiyat: Artan',
  price_desc: 'Fiyat: Azalan',
  stock_desc: 'Stok: Çoktan aza',
};

// Sayfa başına ürün sayısı: masaüstü 16/21/30/42, telefon 12/18/24.
const PAGE_SIZE_OPTIONS_DESKTOP = [16, 21, 30, 42];
const PAGE_SIZE_OPTIONS_MOBILE = [12, 18, 24];
const MOBILE_QUERY = '(max-width: 639px)';

function readIsMobile(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(MOBILE_QUERY).matches;
}

function isCustomerProduct(item: PublicProductItem | ProductItem): item is ProductItem {
  return 'CustomerPrice' in item && typeof item.CustomerPrice === 'number';
}

function displayName(name: string): string {
  return name
    .replace(/\b\d+\s*%\s*indirim\b/gi, '')
    .replace(/%\s*\d+\s*indirim/gi, '')
    .replace(/\b(perakende|liste)\s*fiyat[ıi]?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function StockPill({ qty }: { qty: number }) {
  // Müşteriye stok adedi gösterilmez; yalnızca durum bilgisi verilir.
  if (qty <= 0) return <Badge tone="danger">Stokta yok</Badge>;
  return (
    <Badge tone="positive">
      <span className="mr-0.5 h-1.5 w-1.5 rounded-full bg-emerald-500" />
      Stokta
    </Badge>
  );
}

export function CatalogPage() {
  const { user } = useAuth();
  const { addItem, addMultiple } = useCart();
  const [searchParams, setSearchParams] = useSearchParams();
  // Yönetici de kataloğu fiyatlı ve stoklu görür (sipariş veremez, sepete ekleyemez).
  const isCustomer = user?.Role === 'customer' || user?.Role === 'admin';
  const canOrder = user?.Role === 'customer';

  const [products, setProducts] = useState<Array<PublicProductItem | ProductItem>>([]);
  const [taxonomy, setTaxonomy] = useState<TaxonomySummary>({ categories: [], brands: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const searchParam = searchParams.get('search') || '';
  const category = searchParams.get('category') || 'Tümü';
  const brand = searchParams.get('brand') || 'Tümü';

  const [searchInput, setSearchInput] = useState(searchParam);
  // Varsayılan sıralama: en yeni gelenler (Mikro'da son oluşturulan ürün en üstte).
  // Menüden/ana sayfadaki "Yeni gelenler" butonundan ?sort=newest ile de gelinir.
  const sortParam = (searchParams.get('sort') || '') as SortOption;
  const [sort, setSort] = useState<SortOption>(
    sortParam === 'newest' || (sortParam as string) in SORT_LABELS ? sortParam : 'newest',
  );
  const [brandSearch, setBrandSearch] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [page, setPage] = useState(1);
  const [isMobile, setIsMobile] = useState(readIsMobile);
  const [pageSize, setPageSize] = useState(() => (readIsMobile() ? 12 : 16));
  const [pageInput, setPageInput] = useState('1');
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [previewProduct, setPreviewProduct] = useState<PublicProductItem | ProductItem | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Filtre penceresindeki sekme: kategori ya da marka listesi (üstteki iki buton)
  const [filterTab, setFilterTab] = useState<'category' | 'brand'>('category');
  const [imageVersion, setImageVersion] = useState(0);
  const topRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchInput(searchParam);
    setPage(1);
  }, [searchParam, category, brand]);

  // Header'daki "Yeni gelenler" bağlantısı ?sort=newest ile gelir; URL'deki sıralamayı uygula.
  useEffect(() => {
    if (sortParam === 'newest' || (sortParam as string) in SORT_LABELS) setSort(sortParam);
  }, [sortParam]);

  // Ekran telefon boyutuna geçince sayfa başına adet telefon setine (12/18/24) uyar,
  // masaüstüne dönünce 16/21/30/42 setine döner.
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      setIsMobile(e.matches);
      setPageSize((prev) =>
        e.matches
          ? PAGE_SIZE_OPTIONS_MOBILE.includes(prev)
            ? prev
            : 12
          : PAGE_SIZE_OPTIONS_DESKTOP.includes(prev)
            ? prev
            : 16,
      );
      setPage(1);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  // Sayfa numarası değişince en üste kaydır.
  const goToPage = useCallback((next: number) => {
    setPage(next);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput.trim() !== searchParam.trim()) {
        const next = new URLSearchParams(searchParams);
        if (searchInput.trim()) next.set('search', searchInput.trim());
        else next.delete('search');
        setSearchParams(next, { replace: true });
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [searchInput, searchParam, searchParams, setSearchParams]);

  useEffect(() => {
    const url = isCustomer ? '/api/catalog/taxonomy' : '/api/catalog/public/taxonomy';
    apiRequest<TaxonomySummary>(url)
      .then(setTaxonomy)
      .catch(() => undefined);
  }, [isCustomer]);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (searchParam.trim()) qs.set('search', searchParam.trim());
      if (category !== 'Tümü') qs.set('category', category);
      if (brand !== 'Tümü') qs.set('brand', brand);
      if (isCustomer) {
        qs.set('sort', sort);
      }

      const endpoint = isCustomer
        ? `/api/catalog/products?${qs.toString()}`
        : `/api/catalog/public/products?${qs.toString()}`;

      const data = await apiRequest<CatalogResponse | PublicCatalogResponse>(endpoint);
      setProducts(data.items);
      setTotal(data.total);
      setTotalPages(data.totalPages);

      if (isCustomer) {
        setQuantities((prev) => {
          const next = { ...prev };
          for (const p of data.items as ProductItem[]) {
            if (next[p.ProductID] === undefined) next[p.ProductID] = p.StockQuantity > 0 ? 1 : 0;
          }
          return next;
        });
      }

      const pendingCodes = data.items
        .filter((p) => !p.ImageStatus || p.ImageStatus === 'pending')
        .map((p) => p.ProductCode);

      if (pendingCodes.length > 0) {
        const resolveEndpoint = isCustomer
          ? '/api/catalog/resolve-images'
          : '/api/catalog/public/resolve-images';
        apiRequest<{
          resolved: Record<string, { imageUrl: string; status: 'found' | 'not_found' }>;
        }>(resolveEndpoint, {
          method: 'POST',
          body: JSON.stringify({ productCodes: pendingCodes }),
        })
          .then((res) => {
            rememberResolvedImages(res.resolved);
            setProducts((curr) =>
              curr.map((item) => {
                const info = res.resolved[item.ProductCode];
                if (!info) return item;
                return { ...item, ProductImage: info.imageUrl, ImageStatus: info.status };
              }),
            );
            setImageVersion((v) => v + 1);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ürünler yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [isCustomer, page, pageSize, searchParam, category, brand, sort]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Sıralama değişince URL'ye yaz: /catalog?sort=newest bağlantısı paylaşılabilir olur.
  const applySort = (next: SortOption) => {
    setSort(next);
    setPage(1);
    const params = new URLSearchParams(searchParams);
    if (next === 'newest') params.set('sort', 'newest');
    else params.delete('sort');
    setSearchParams(params, { replace: true });
  };

  const updateFilter = (key: 'category' | 'brand', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'Tümü') {
      next.delete(key);
      if (key === 'category') {
        setCategorySearch('');
      } else {
        setBrandSearch('');
      }
    } else {
      next.set(key, value);
    }
    setPage(1);
    setSearchParams(next);
  };

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2600);
  };

  const markFlash = (code: string) => {
    setFlash((prev) => ({ ...prev, [code]: true }));
    window.setTimeout(() => setFlash((prev) => ({ ...prev, [code]: false })), 1200);
  };

  const handleAdd = (product: ProductItem, qty?: number) => {
    // Yönetici ve misafir sipariş veremez; sadece müşteri hesabı sepete ekleyebilir.
    if (!canOrder) return;
    const quantity = qty ?? quantities[product.ProductID] ?? 1;
    addItem(product, quantity);
    markFlash(product.ProductCode);
    notify(`${displayName(product.ProductName).slice(0, 42)} sepete eklendi.`);
  };

  const toggleSelect = (code: string) => {
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const selectedProducts = useMemo(
    () =>
      (products as ProductItem[]).filter(
        (p) => isCustomerProduct(p) && selectedCodes.has(p.ProductCode),
      ),
    [products, selectedCodes],
  );

  const selectedTotal = useMemo(
    () =>
      selectedProducts.reduce((sum, p) => {
        const qty = quantities[p.ProductID] ?? 1;
        return sum + p.CustomerPrice * qty;
      }, 0),
    [selectedProducts, quantities],
  );

  const handleAddSelected = () => {
    if (selectedProducts.length === 0) return;
    addMultiple(
      selectedProducts.map((p) => ({ product: p, quantity: quantities[p.ProductID] ?? 1 })),
    );
    notify(`${selectedProducts.length} ürün sepete eklendi.`);
    setSelectedCodes(new Set());
  };

  const activeFilterCount =
    (category !== 'Tümü' ? 1 : 0) +
    (brand !== 'Tümü' ? 1 : 0) +
    (searchParam ? 1 : 0);

  const clearFilters = () => {
    setSearchInput('');
    setSearchParams(new URLSearchParams());
    setPage(1);
  };

  // Bir kategorinin öne çıkan markaları (panelde "Bu kategoride" bölümü için).
  const [categoryBrands, setCategoryBrands] = useState<Array<{ name: string; count: number }>>([]);
  useEffect(() => {
    if (category === 'Tümü' || brand !== 'Tümü') {
      setCategoryBrands([]);
      return;
    }
    let cancelled = false;
    apiRequest<{ brands?: Array<{ name: string; count: number }> }>(
      `/catalog/taxonomy?category=${encodeURIComponent(category)}`,
    )
      .then((res) => {
        if (!cancelled) setCategoryBrands((res?.brands ?? []).slice(0, 8));
      })
      .catch(() => {
        if (!cancelled) setCategoryBrands([]);
      });
    return () => {
      cancelled = true;
    };
  }, [category, brand]);

  // Kategoriler: tümü (ağırlık sırasıyla), arama ve aç/kapa ile gezilir.
  // Panel açıkken ESC ile kapat.
  useEffect(() => {
    if (!filtersOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtersOpen]);

  const categoryMatches = taxonomy.categories.filter((c) =>
    categorySearch.trim()
      ? c.name.toLocaleLowerCase('tr').includes(categorySearch.trim().toLocaleLowerCase('tr'))
      : true,
  );


  // Markalar: arama + aç/kapa; seçili marka her zaman görünür kalsın.
  const brandMatches = taxonomy.brands.filter((b) =>
    brandSearch.trim()
      ? b.name.toLocaleLowerCase('tr').includes(brandSearch.trim().toLocaleLowerCase('tr'))
      : true,
  );


  return (
    <div ref={topRef}>
      {/* Ana sayfa vitrini: renkli oyuncakçı başlığı */}
      <ToysmileHero
        total={total}
        categories={taxonomy.categories}
        onPickCategory={(name) => {
          updateFilter('category', name);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
      <div id="katalog" />
      <PageHeader
        eyebrow={isCustomer ? 'Kurumsal katalog' : 'Vitrin'}
        title={isCustomer ? 'Ürün kataloğu' : 'Ürün vitrini'}
        description={
          isCustomer
            ? 'Cari hesabınıza tanımlı fiyatlar ve canlı stok bilgisiyle sipariş oluşturun.'
            : user?.Role === 'admin'
              ? 'Yönetici görünümü: fiyatlar 1. fiyat listesine göre gösterilir, sipariş oluşturamazsınız.'
              : 'Fiyat ve stok bilgileri için lütfen giriş yapın.'
        }
        actions={
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-500">
            <span className="tabular text-ink-950">{formatNumberTR(total)}</span> ürün
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={clearFilters}
                className="ml-1 inline-flex items-center gap-1 rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] text-ink-600 hover:bg-ink-50"
              >
                <X className="h-3.5 w-3.5" /> Filtreleri temizle
              </button>
            )}
          </div>
        }
      />

      {/* Arama + sıralama çubuğu */}
      <div className="sticky top-14 z-30 -mx-3 mb-4 border-b border-ink-100 bg-white/95 px-3 py-2.5 backdrop-blur-md sm:-mx-6 sm:top-16 sm:mb-6 sm:px-6 sm:py-3 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          <div className="relative min-w-0 flex-1 sm:min-w-[240px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Ürün adı, stok kodu veya barkod ile ara…"
              className="h-11 w-full rounded-xl border border-ink-200 bg-white pl-9 pr-9 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                aria-label="Aramayı temizle"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setFilterTab(category !== 'Tümü' ? 'category' : brand !== 'Tümü' ? 'brand' : 'category');
              setFiltersOpen(true);
            }}
            className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3.5 text-[13px] font-semibold transition-colors ${
              activeFilterCount > 0
                ? 'border-ink-950 bg-ink-950 text-white'
                : 'border-ink-200 text-ink-700 hover:bg-ink-50'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="hidden sm:inline">Kategori &amp; Marka</span>
            <span className="sm:hidden">Filtre</span>
            {activeFilterCount > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-md bg-white/20 px-1 text-[11px]">
                {activeFilterCount}
              </span>
            )}
          </button>

        </div>

        {/* Aktif filtre çipleri */}
        {(category !== 'Tümü' || brand !== 'Tümü') && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {category !== 'Tümü' && (
              <button
                type="button"
                onClick={() => updateFilter('category', 'Tümü')}
                className="group inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-xl border border-ink-950 bg-ink-950 pl-2.5 pr-2 text-[12px] font-semibold text-white"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-white/60" />
                <span className="truncate">{category}</span>
                <X className="h-3.5 w-3.5 shrink-0 text-white/50 group-hover:text-white" />
              </button>
            )}
            {brand !== 'Tümü' && (
              <button
                type="button"
                onClick={() => updateFilter('brand', 'Tümü')}
                className="group inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-xl border border-ink-200 bg-white pl-2.5 pr-2 text-[12px] font-semibold text-ink-800 hover:border-ink-300"
              >
                <Tag className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                <span className="truncate">{brand}</span>
                <X className="h-3.5 w-3.5 shrink-0 text-ink-300 group-hover:text-ink-900" />
              </button>
            )}
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex h-8 items-center rounded-xl px-2 text-[12px] font-bold text-ink-400 transition-colors hover:text-ink-900"
            >
              Temizle
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-2.5">
            <div className="relative min-w-0 flex-1 sm:flex-none">
                <ArrowDownUp className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400 sm:left-3" />
                <select
                  value={sort === 'newest' ? 'default' : sort}
                  onChange={(e) => applySort(e.target.value as SortOption)}
                  className="h-9 w-full appearance-none truncate rounded-lg border border-ink-200 bg-white pl-8 pr-7 text-[12.5px] font-semibold text-ink-800 outline-none focus:border-ink-900 sm:h-10 sm:w-auto sm:rounded-xl sm:pl-9 sm:pr-8 sm:text-[13px]"
                >
                  {Object.entries(SORT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronRight className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 rotate-90 text-ink-400" />
              </div>
              <button
                type="button"
                onClick={() => applySort(sort === 'newest' ? 'default' : 'newest')}
                aria-pressed={sort === 'newest'}
                title={sort === 'newest' ? 'Yeni gelenler sıralamasını kapat' : 'Yeni gelenleri göster'}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-semibold leading-none transition-colors sm:h-10 sm:rounded-xl sm:px-3 sm:text-[13px] ${
                  sort === 'newest'
                    ? 'border-ink-950 bg-ink-950 text-white'
                    : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" /> Yeni gelenler
              </button>
          {isCustomer && (
            <div className="-mx-3 flex min-w-0 flex-wrap items-center gap-2 px-3 sm:mx-0 sm:px-0">
              {category !== 'Tümü' && (
                <button
                  type="button"
                  onClick={() => updateFilter('category', 'Tümü')}
                  className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-ink-950 bg-ink-950 px-2.5 text-[12px] font-semibold leading-none text-white sm:h-10"
                >
                  {category} <X className="h-3.5 w-3.5" />
                </button>
              )}
              {brand !== 'Tümü' && (
                <button
                  type="button"
                  onClick={() => updateFilter('brand', 'Tümü')}
                  className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-ink-950 bg-ink-950 px-2.5 text-[12px] font-semibold leading-none text-white sm:h-10"
                >
                  {brand} <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Filtre açılır penceresi (kategori + marka) */}
      {filtersOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-ink-950/60 p-0 backdrop-blur-md sm:items-center sm:p-5"
          onClick={() => setFiltersOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Kategori ve marka seçimi"
        >
          <div
            className="fade-up flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-[0_24px_80px_-24px_rgba(11,13,16,0.55)] sm:max-h-[92vh] sm:max-w-3xl sm:rounded-3xl lg:max-w-5xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Başlık */}
            <div className="relative shrink-0 border-b border-ink-100 px-5 py-5 sm:px-7">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-[0.18em] text-ink-400">
                    <SlidersHorizontal className="h-3.5 w-3.5" /> Katalog filtreleri
                  </div>
                  <h3 className="mt-1 text-[21px] font-extrabold leading-tight tracking-[-0.01em] text-ink-950 sm:text-[24px]">
                    Kategori &amp; marka seç
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-ink-200 text-ink-500 transition-colors hover:border-ink-300 hover:bg-ink-50 hover:text-ink-900"
                  aria-label="Kapat"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Seçili filtreler */}
              {(category !== 'Tümü' || brand !== 'Tümü') && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {category !== 'Tümü' && (
                    <button
                      type="button"
                      onClick={() => updateFilter('category', 'Tümü')}
                      className="group inline-flex h-8 max-w-full items-center gap-1.5 rounded-xl bg-ink-950 pl-3 pr-2 text-[12.5px] font-semibold text-white"
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0 text-white/60" />
                      <span className="truncate">{category}</span>
                      <X className="h-3.5 w-3.5 shrink-0 text-white/50 group-hover:text-white" />
                    </button>
                  )}
                  {brand !== 'Tümü' && (
                    <button
                      type="button"
                      onClick={() => updateFilter('brand', 'Tümü')}
                      className="group inline-flex h-8 max-w-full items-center gap-1.5 rounded-xl border border-ink-950 bg-white pl-3 pr-2 text-[12.5px] font-semibold text-ink-950"
                    >
                      <Tag className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                      <span className="truncate">{brand}</span>
                      <X className="h-3.5 w-3.5 shrink-0 text-ink-300 group-hover:text-ink-900" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-7">
              {/* Sekme butonları: Kategori | Marka */}
              <div className="mb-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFilterTab('category')}
                  className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-[13.5px] font-bold transition-colors ${
                    filterTab === 'category'
                      ? 'border-ink-950 bg-ink-950 text-white shadow-[0_8px_20px_-10px_rgba(11,13,16,0.7)]'
                      : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                  }`}
                >
                  <Layers className="h-4 w-4" /> Kategori
                  <span
                    className={`text-[11px] tabular ${
                      filterTab === 'category' ? 'text-white/60' : 'text-ink-400'
                    }`}
                  >
                    {formatNumberTR(taxonomy.categories.length)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setFilterTab('brand')}
                  className={`flex h-12 items-center justify-center gap-2 rounded-xl border text-[13.5px] font-bold transition-colors ${
                    filterTab === 'brand'
                      ? 'border-ink-950 bg-ink-950 text-white shadow-[0_8px_20px_-10px_rgba(11,13,16,0.7)]'
                      : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                  }`}
                >
                  <Tag className="h-4 w-4" /> Marka
                  <span
                    className={`text-[11px] tabular ${
                      filterTab === 'brand' ? 'text-white/60' : 'text-ink-400'
                    }`}
                  >
                    {formatNumberTR(taxonomy.brands.length)}
                  </span>
                </button>
              </div>

              {filterTab === 'category' ? (
                <>
                  {/* Kategori arama */}
                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-300" />
                    <input
                      value={categorySearch}
                      onChange={(e) => setCategorySearch(e.target.value)}
                      placeholder="Kategori ara…"
                      className="h-11 w-full rounded-xl border border-ink-200 bg-ink-50/50 pl-9 pr-9 text-[13.5px] outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:bg-white focus:ring-4 focus:ring-ink-900/5"
                    />
                    {categorySearch && (
                      <button
                        type="button"
                        onClick={() => setCategorySearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900"
                        aria-label="Kategori aramasını temizle"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Tüm kategoriler + 5 sütunlu liste */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    <button
                      type="button"
                      onClick={() => updateFilter('category', 'Tümü')}
                      className={`col-span-2 flex h-12 items-center justify-between gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold transition-colors sm:col-span-3 lg:col-span-5 ${
                        category === 'Tümü'
                          ? 'border-ink-950 bg-ink-950 text-white'
                          : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                      }`}
                    >
                      <span className="truncate">Tüm kategoriler</span>
                      <span
                        className={`shrink-0 text-[11px] tabular ${
                          category === 'Tümü' ? 'text-white/60' : 'text-ink-400'
                        }`}
                      >
                        {formatNumberTR(taxonomy.categories.reduce((sum, c) => sum + c.count, 0))}
                      </span>
                    </button>
                    {categoryMatches.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => updateFilter('category', c.name)}
                        className={`flex h-12 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold transition-colors ${
                          category === c.name
                            ? 'border-ink-950 bg-ink-950 text-white'
                            : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                        }`}
                      >
                        <span className="truncate">{c.name}</span>
                        <span
                          className={`shrink-0 text-[11px] tabular ${
                            category === c.name ? 'text-white/60' : 'text-ink-400'
                          }`}
                        >
                          {formatNumberTR(c.count)}
                        </span>
                      </button>
                    ))}
                  </div>

                  {categoryMatches.length === 0 && (
                    <p className="px-1 py-3 text-[12.5px] text-ink-400">
                      “{categorySearch}” ile eşleşen kategori yok.
                    </p>
                  )}
                </>
              ) : (
                <>
                  {/* Bu kategoride öne çıkan markalar */}
                  {category !== 'Tümü' && categoryBrands.length > 0 && (
                    <div className="mb-4 rounded-2xl border border-ink-100 bg-ink-50/60 p-3.5">
                      <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.16em] text-ink-400">
                        <TrendingUp className="h-3.5 w-3.5" /> {category} içinde öne çıkanlar
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                        {categoryBrands.map((b) => (
                          <button
                            key={b.name}
                            type="button"
                            onClick={() =>
                              updateFilter('brand', brand === b.name ? 'Tümü' : b.name)
                            }
                            className={`flex h-11 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-[12.5px] font-semibold transition-colors ${
                              brand === b.name
                                ? 'border-ink-950 bg-ink-950 text-white'
                                : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300'
                            }`}
                          >
                            <span className="truncate">{b.name}</span>
                            <span
                              className={`shrink-0 text-[10.5px] tabular ${
                                brand === b.name ? 'text-white/60' : 'text-ink-400'
                              }`}
                            >
                              {formatNumberTR(b.count)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Marka arama */}
                  <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-300" />
                    <input
                      value={brandSearch}
                      onChange={(e) => setBrandSearch(e.target.value)}
                      placeholder="Marka ara…"
                      className="h-11 w-full rounded-xl border border-ink-200 bg-ink-50/50 pl-9 pr-9 text-[13.5px] outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:bg-white focus:ring-4 focus:ring-ink-900/5"
                    />
                    {brandSearch && (
                      <button
                        type="button"
                        onClick={() => setBrandSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-900"
                        aria-label="Marka aramasını temizle"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Tüm markalar + 5 sütunlu liste */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                    <button
                      type="button"
                      onClick={() => updateFilter('brand', 'Tümü')}
                      className={`col-span-2 flex h-12 items-center justify-between gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold transition-colors sm:col-span-3 lg:col-span-5 ${
                        brand === 'Tümü'
                          ? 'border-ink-950 bg-ink-950 text-white'
                          : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                      }`}
                    >
                      <span className="truncate">Tüm markalar</span>
                      <span
                        className={`shrink-0 text-[11px] tabular ${
                          brand === 'Tümü' ? 'text-white/60' : 'text-ink-400'
                        }`}
                      >
                        {formatNumberTR(taxonomy.brands.reduce((sum, b) => sum + b.count, 0))}
                      </span>
                    </button>
                    {brandMatches.map((b) => (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() => updateFilter('brand', b.name)}
                        className={`flex h-12 min-w-0 items-center justify-between gap-2 rounded-xl border px-3 text-left text-[13px] font-semibold transition-colors ${
                          brand === b.name
                            ? 'border-ink-950 bg-ink-950 text-white'
                            : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50'
                        }`}
                      >
                        <span className="truncate">{b.name}</span>
                        <span
                          className={`shrink-0 text-[11px] tabular ${
                            brand === b.name ? 'text-white/60' : 'text-ink-400'
                          }`}
                        >
                          {formatNumberTR(b.count)}
                        </span>
                      </button>
                    ))}
                  </div>

                  {brandMatches.length === 0 && (
                    <p className="px-1 py-3 text-[12.5px] text-ink-400">
                      “{brandSearch}” ile eşleşen marka yok.
                    </p>
                  )}
                </>
              )}

              {!isCustomer && (
                <div className="mt-5 rounded-2xl bg-ink-50 p-3.5">
                  <div className="text-[13px] font-semibold text-ink-900">Fiyatlar gizli</div>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-500">
                    Cari fiyatınızı ve stok adedini görmek için giriş yapın.
                  </p>
                  <Button
                    size="sm"
                    className="mt-3 w-full"
                    onClick={() => (window.location.href = '/login')}
                  >
                    Giriş yap
                  </Button>
                </div>
              )}
            </div>

            {/* Alt bar */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-ink-100 bg-ink-50/60 px-5 py-4 sm:px-7">
              <button
                type="button"
                onClick={() => {
                  clearFilters();
                  setFiltersOpen(false);
                }}
                className="text-[12.5px] font-bold text-ink-500 transition-colors hover:text-ink-950"
              >
                Filtreleri temizle
              </button>
              <Button size="sm" onClick={() => setFiltersOpen(false)} className="px-5">
                Sonuçları gör
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Ürün ızgarası */}
      <section>
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="rounded-2xl border border-ink-100 p-2.5 sm:p-3">
                  <div className="aspect-square w-full rounded-xl shimmer" />
                  <div className="mt-3 h-3 w-3/4 rounded shimmer" />
                  <div className="mt-2 h-3 w-1/2 rounded shimmer" />
                </div>
              ))}
            </div>
          ) : products.length === 0 ? (
            <EmptyState
              icon={<PackageCheck className="h-6 w-6" />}
              title="Sonuç bulunamadı"
              description="Arama kelimenizi değiştirin veya filtreleri temizleyip tüm kataloğu görüntüleyin."
              action={
                <Button variant="outline" onClick={clearFilters}>
                  Filtreleri temizle
                </Button>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4">
                {products.map((product, index) => {
                  const cp = isCustomerProduct(product) ? product : null;
                  const qty = cp && canOrder ? quantities[cp.ProductID] ?? 1 : 0;
                  const selected = cp && canOrder ? selectedCodes.has(cp.ProductCode) : false;
                  const closed = cp ? !cp.IsSaleOpen : false;
                  const outOfStock = cp ? cp.StockQuantity <= 0 || closed : false;
                  const flashing = Boolean(flash[product.ProductCode]);

                  return (
                    <article
                      key={product.ProductID}
                      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white transition-all duration-200 hover:shadow-[0_10px_30px_-12px_rgba(11,13,16,0.25)] ${
                        selected ? 'border-ink-950' : 'border-ink-100 hover:border-ink-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewProduct(product)}
                        className="relative block w-full text-left"
                        aria-label={`${product.ProductName} detay`}
                      >
                        <ProductImage
                          key={`${product.ProductImage}-${imageVersion}`}
                          src={product.ProductImage}
                          alt={displayName(product.ProductName)}
                          width={640}
                          aspect="aspect-square"
                          className="bg-white"
                          imgClassName="p-2.5 transition-transform duration-300 group-hover:scale-[1.04] sm:p-3"
                          priority={index < 6}
                        />
                        <div className="absolute left-2.5 top-2.5 flex flex-col gap-1.5">
                          {cp && !cp.IsSaleOpen && (
                            <Badge tone="danger">
                              {cp.InactiveReason ? 'Satışa kapalı' : 'Stok yok'}
                            </Badge>
                          )}
                          {cp && cp.IsSaleOpen && <StockPill qty={cp.StockQuantity} />}
                          {!cp && <Badge tone="neutral">Vitrin</Badge>}
                        </div>
                        {cp && canOrder && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelect(cp.ProductCode);
                            }}
                            disabled={outOfStock}
                            className={`absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-lg border transition-all ${
                              selected
                                ? 'border-ink-950 bg-ink-950 text-white'
                                : 'border-ink-200 bg-white/90 text-ink-400 opacity-0 group-hover:opacity-100 hover:text-ink-900'
                            } disabled:opacity-30`}
                            aria-label="Çoklu seçim"
                          >
                            <Check className="h-4 w-4" strokeWidth={3} />
                          </button>
                        )}
                      </button>

                      <div className="flex flex-1 flex-col p-2.5 sm:p-3">
                        <div className="mb-1 flex items-center gap-1.5">
                          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wide text-ink-400">
                            {product.ProductCode}
                          </span>
                          {product.Brand && product.Brand !== 'Diğer Markalar' && (
                            <span className="truncate text-[10.5px] font-medium text-ink-400">
                              · {product.Brand}
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setPreviewProduct(product)}
                          className="line-clamp-2 min-h-[34px] text-left text-[12.5px] font-semibold leading-[1.35] text-ink-900 hover:text-brand-700 sm:line-clamp-3 sm:min-h-[52px] sm:text-[13px] sm:leading-[1.45]"
                        >
                          {displayName(product.ProductName)}
                        </button>

                        <div className="mt-auto pt-3">
                          {cp ? (
                            <>
                              <div className="flex items-end justify-between gap-2">
                                <div>
                                  <div className="hidden text-[10.5px] font-medium uppercase tracking-wide text-ink-400 sm:block">
                                    Cari fiyat
                                  </div>
                                  <div className="text-[15px] font-extrabold tabular text-ink-950 sm:text-[16px]">
                                    {formatTRY(cp.CustomerPrice)}
                                  </div>
                                </div>
                              </div>

                              {canOrder ? (
                              <div className="mt-2 hidden items-center gap-1.5 sm:flex">
                                <div className="flex h-9 items-center rounded-lg border border-ink-200">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQuantities((prev) => ({
                                        ...prev,
                                        [cp.ProductID]: Math.max(1, (prev[cp.ProductID] ?? 1) - 1),
                                      }))
                                    }
                                    className="grid h-full w-7 place-items-center text-ink-500 hover:text-ink-900 disabled:opacity-30"
                                    disabled={outOfStock}
                                    aria-label="Azalt"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <input
                                    value={qty}
                                    onChange={(e) => {
                                      const v = Number(e.target.value.replace(/\D/g, ''));
                                      setQuantities((prev) => ({
                                        ...prev,
                                        [cp.ProductID]: Number.isFinite(v) && v > 0 ? v : 1,
                                      }));
                                    }}
                                    className="h-full w-9 border-x border-ink-200 text-center text-[13px] font-bold tabular outline-none"
                                    disabled={outOfStock}
                                    inputMode="numeric"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQuantities((prev) => ({
                                        ...prev,
                                        [cp.ProductID]: (prev[cp.ProductID] ?? 1) + 1,
                                      }))
                                    }
                                    className="grid h-full w-7 place-items-center text-ink-500 hover:text-ink-900 disabled:opacity-30"
                                    disabled={outOfStock}
                                    aria-label="Arttır"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <Button
                                  size="sm"
                                  className={`flex-1 ${flashing ? 'bg-brand-600 hover:bg-brand-600' : ''}`}
                                  disabled={outOfStock}
                                  onClick={() => handleAdd(cp, qty)}
                                >
                                  {flashing ? (
                                    <>
                                      <Check className="h-4 w-4" /> Eklendi
                                    </>
                                  ) : closed ? (
                                    'Satışa kapalı'
                                  ) : outOfStock ? (
                                    'Stokta yok'
                                  ) : (
                                    <>
                                      <ShoppingCart className="h-4 w-4" /> Ekle
                                    </>
                                  )}
                                </Button>
                              </div>
                              ) : null}

                              {/* Mobil: tek dokunuşla sepete ekle */}
                              {canOrder && (
                              <button
                                type="button"
                                onClick={() => handleAdd(cp, 1)}
                                disabled={outOfStock}
                                className={`mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-[13px] font-bold transition-colors sm:hidden ${
                                  flashing
                                    ? 'bg-brand-600 text-white'
                                    : closed || outOfStock
                                      ? 'bg-ink-100 text-ink-400'
                                      : 'bg-ink-950 text-white active:bg-ink-900'
                                }`}
                              >
                                {flashing ? (
                                  <>
                                    <Check className="h-4 w-4" /> Eklendi
                                  </>
                                ) : closed ? (
                                  'Satışa kapalı'
                                ) : outOfStock ? (
                                  'Stokta yok'
                                ) : (
                                  <>
                                    <ShoppingCart className="h-4 w-4" /> Sepete ekle
                                  </>
                                )}
                              </button>
                              )}
                            </>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="mt-2 w-full"
                              onClick={() => (window.location.href = '/login')}
                            >
                              Fiyat için giriş yap
                            </Button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Sayfalama */}
              {totalPages > 1 && (
                <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-5">
                  <div className="text-[13px] text-ink-500">
                    Sayfa <span className="font-semibold text-ink-900">{page}</span> / {totalPages}
                    <span className="mx-2 text-ink-200">|</span>
                    {formatNumberTR(total)} ürün
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => goToPage(Math.max(1, page - 1))}
                      disabled={page <= 1}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-ink-200 px-2.5 text-[13px] font-semibold text-ink-700 disabled:opacity-40 hover:bg-ink-50"
                    >
                      <ChevronLeft className="h-4 w-4" /> Önceki
                    </button>
                    {Array.from({ length: Math.min(isMobile ? 3 : 5, totalPages) }).map((_, i) => {
                      const windowSize = isMobile ? 3 : 5;
                      const start = Math.min(
                        Math.max(1, page - Math.floor(windowSize / 2)),
                        Math.max(1, totalPages - (windowSize - 1)),
                      );
                      const p = start + i;
                      if (p > totalPages) return null;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => goToPage(p)}
                          className={`h-9 w-9 rounded-lg text-[13px] font-semibold tabular ${
                            p === page
                              ? 'bg-ink-950 text-white'
                              : 'border border-ink-200 text-ink-700 hover:bg-ink-50'
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => goToPage(Math.min(totalPages, page + 1))}
                      disabled={page >= totalPages}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-ink-200 px-2.5 text-[13px] font-semibold text-ink-700 disabled:opacity-40 hover:bg-ink-50"
                    >
                      Sonraki <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Sayfaya atla + sayfa başına ürün sayısı */}
                  <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const wanted = Number(pageInput.replace(/[^0-9]/g, ''));
                        if (!Number.isFinite(wanted) || wanted < 1) {
                          notify('Geçerli bir sayfa numarası girin.');
                          setPageInput(String(page));
                          return;
                        }
                        if (wanted > totalPages) {
                          notify(`Bu katalogda en fazla ${totalPages} sayfa var.`);
                          setPageInput(String(totalPages));
                          goToPage(totalPages);
                          return;
                        }
                        goToPage(wanted);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <label
                        htmlFor="catalog-page-input"
                        className="text-[12.5px] font-semibold text-ink-500"
                      >
                        Sayfaya git
                      </label>
                      <input
                        id="catalog-page-input"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={pageInput}
                        onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                        className="h-9 w-16 rounded-lg border border-ink-200 px-2 text-center text-[13px] font-semibold tabular text-ink-900 outline-none focus:border-ink-900"
                      />
                      <button
                        type="submit"
                        className="inline-flex h-9 items-center rounded-lg border border-ink-950 bg-ink-950 px-3 text-[12.5px] font-semibold text-white hover:bg-ink-900"
                      >
                        Git
                      </button>
                    </form>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12.5px] font-semibold text-ink-500">Sayfa başına</span>
                      <select
                        value={pageSize}
                        onChange={(e) => {
                          setPageSize(Number(e.target.value));
                          setPage(1);
                        }}
                        className="h-9 rounded-lg border border-ink-200 bg-white px-2 text-[12.5px] font-semibold text-ink-800 outline-none focus:border-ink-900"
                      >
                        {(isMobile ? PAGE_SIZE_OPTIONS_MOBILE : PAGE_SIZE_OPTIONS_DESKTOP).map(
                          (n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
      </section>

      {/* Çoklu seçim çubuğu */}
      {selectedProducts.length > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-40 mx-auto w-fit max-w-[92vw] md:bottom-6">
          <div className="fade-up flex items-center gap-3 rounded-2xl bg-ink-950 px-4 py-3 text-white shadow-2xl">
            <div className="text-[13px] font-medium text-white/80">
              <span className="font-extrabold text-white">{selectedProducts.length}</span> ürün ·
              <span className="ml-1 font-extrabold tabular text-white">{formatTRY(selectedTotal)}</span>
            </div>
            <div className="h-5 w-px bg-white/15" />
            <button
              type="button"
              onClick={() => setSelectedCodes(new Set())}
              className="text-[12.5px] font-semibold text-white/60 hover:text-white"
            >
              Temizle
            </button>
            <Button size="sm" variant="secondary" onClick={handleAddSelected}>
              <ShoppingCart className="h-4 w-4" /> Sepete ekle
            </Button>
          </div>
        </div>
      )}

      {/* Hızlı önizleme */}
      {previewProduct && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-950/55 p-4 backdrop-blur-sm"
          onClick={() => setPreviewProduct(null)}
        >
          <div
            className="fade-up w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="grid sm:grid-cols-2">
              <div className="relative bg-ink-50">
                <ProductImage
                  src={previewProduct.ProductImage}
                  alt={displayName(previewProduct.ProductName)}
                  width={640}
                  aspect="aspect-square"
                  imgClassName="p-6"
                  priority
                />
              </div>
              <div className="flex flex-col p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wide text-ink-400">
                      {previewProduct.ProductCode}
                    </div>
                    <h3 className="mt-1.5 text-[19px] font-extrabold leading-snug text-ink-950">
                      {displayName(previewProduct.ProductName)}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewProduct(null)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                    aria-label="Kapat"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Badge tone="neutral">{previewProduct.Category}</Badge>
                  {previewProduct.Brand && <Badge tone="neutral">{previewProduct.Brand}</Badge>}
                  {previewProduct.Barcode && (
                    <Badge tone="neutral">Barkod {previewProduct.Barcode}</Badge>
                  )}
                </div>

                {isCustomerProduct(previewProduct) ? (
                  <div className="mt-5 space-y-4">
                    <div className="flex items-center justify-between rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                          Cari fiyat (KDV hariç)
                        </div>
                        <div className="text-[22px] font-extrabold tabular text-ink-950">
                          {formatTRY(previewProduct.CustomerPrice)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                          Birim
                        </div>
                        <div className="text-[15px] font-bold text-ink-800">
                          {previewProduct.Unit}
                        </div>
                      </div>
                    </div>

                    {canOrder ? (
                    <div className="flex items-center gap-2">
                      <div className="flex h-11 items-center rounded-xl border border-ink-200">
                        <button
                          type="button"
                          onClick={() =>
                            setQuantities((prev) => ({
                              ...prev,
                              [previewProduct.ProductID]: Math.max(
                                1,
                                (prev[previewProduct.ProductID] ?? 1) - 1,
                              ),
                            }))
                          }
                          className="grid h-full w-9 place-items-center text-ink-500 hover:text-ink-900"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <input
                          value={quantities[previewProduct.ProductID] ?? 1}
                          onChange={(e) => {
                            const v = Number(e.target.value.replace(/\D/g, ''));
                            setQuantities((prev) => ({
                              ...prev,
                              [previewProduct.ProductID]: v > 0 ? v : 1,
                            }));
                          }}
                          className="h-full w-12 border-x border-ink-200 text-center text-sm font-bold tabular outline-none"
                          inputMode="numeric"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setQuantities((prev) => ({
                              ...prev,
                              [previewProduct.ProductID]: (prev[previewProduct.ProductID] ?? 1) + 1,
                            }))
                          }
                          className="grid h-full w-9 place-items-center text-ink-500 hover:text-ink-900"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                      <Button
                        className="flex-1"
                        disabled={previewProduct.StockQuantity <= 0}
                        onClick={() => {
                          handleAdd(previewProduct);
                          setPreviewProduct(null);
                        }}
                      >
                        <ShoppingCart className="h-4 w-4" /> Sepete ekle
                      </Button>
                    </div>
                    ) : (
                      <div className="rounded-xl border border-ink-100 bg-ink-50/60 px-4 py-3 text-[12.5px] text-ink-500">
                        Yönetici görünümü — sipariş oluşturmak için müşteri hesabı gerekir.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-5 rounded-xl border border-ink-100 bg-ink-50/60 p-4">
                    <p className="text-[13px] text-ink-600">
                      Fiyat ve stok bilgileri yalnızca giriş yapan müşterilere gösterilir.
                    </p>
                    <Button className="mt-3 w-full" onClick={() => (window.location.href = '/login')}>
                      Giriş yap
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
      {!isCustomer && (
        <div className="mt-10 flex items-center justify-center gap-2 text-[12px] text-ink-400">
          <Sparkles className="h-3.5 w-3.5" /> Fiyat ve stok için kurumsal hesabınızla giriş yapın.
        </div>
      )}
    </div>
  );
}
