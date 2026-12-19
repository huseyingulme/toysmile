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
  X,
} from 'lucide-react';
import { apiRequest, formatNumberTR, formatTRY } from '../api/client';
import { rememberResolvedImages } from '../api/productImages';
import { PageHeader } from '../components/Layout';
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

const SORT_LABELS: Record<SortOption, string> = {
  default: 'Önerilen sıralama',
  newest: 'Yeni gelenler',
  price_asc: 'Fiyat: Artan',
  price_desc: 'Fiyat: Azalan',
  stock_desc: 'Stok: Çoktan aza',
};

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
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sort, setSort] = useState<SortOption>('default');
  const [brandSearch, setBrandSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(16);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<Record<string, boolean>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [previewProduct, setPreviewProduct] = useState<PublicProductItem | ProductItem | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [imageVersion, setImageVersion] = useState(0);
  const topRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchInput(searchParam);
    setPage(1);
  }, [searchParam, category, brand]);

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
        qs.set('inStockOnly', String(inStockOnly));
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
  }, [isCustomer, page, pageSize, inStockOnly, searchParam, category, brand, sort]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const updateFilter = (key: 'category' | 'brand', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === 'Tümü') next.delete(key);
    else next.set(key, value);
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
    (inStockOnly ? 1 : 0) +
    (searchParam ? 1 : 0);

  const clearFilters = () => {
    setSearchInput('');
    setInStockOnly(false);
    setSearchParams(new URLSearchParams());
    setPage(1);
  };

  const topCategories = taxonomy.categories.slice(0, 40);
  const filteredBrands = taxonomy.brands
    .filter((b) =>
      brandSearch.trim()
        ? b.name.toLowerCase().includes(brandSearch.trim().toLocaleLowerCase('tr'))
        : true,
    )
    .slice(0, 200);

  return (
    <div ref={topRef}>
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
            onClick={() => setFiltersOpen((v) => !v)}
            className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3.5 text-[13px] font-semibold transition-colors lg:hidden ${
              activeFilterCount > 0
                ? 'border-ink-950 bg-ink-950 text-white'
                : 'border-ink-200 text-ink-700 hover:bg-ink-50'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" /> Filtre
            {activeFilterCount > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-md bg-white/20 px-1 text-[11px]">
                {activeFilterCount}
              </span>
            )}
          </button>

        </div>

        {isCustomer && (
          <div className="-mx-3 mt-2 flex items-center gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:mt-2.5 sm:flex-wrap sm:px-0">
            <button
              type="button"
              onClick={() => setInStockOnly((v) => !v)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-semibold transition-colors sm:h-10 sm:text-[13px] ${
                inStockOnly
                  ? 'border-ink-950 bg-ink-950 text-white'
                  : 'border-ink-200 text-ink-700 hover:bg-ink-50'
              }`}
            >
              <PackageCheck className="h-4 w-4" /> Sadece stokta
            </button>
            <div className="relative shrink-0">
                <ArrowDownUp className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                <select
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value as SortOption);
                    setPage(1);
                  }}
                  className="h-9 appearance-none rounded-lg border border-ink-200 bg-white pl-8 pr-7 text-[12.5px] font-semibold text-ink-800 outline-none focus:border-ink-900 sm:h-10 sm:rounded-xl sm:pl-9 sm:pr-8 sm:text-[13px]"
                >
                  {Object.entries(SORT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <ChevronRight className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 rotate-90 text-ink-400" />
              </div>
              {category !== 'Tümü' && (
                <button
                  type="button"
                  onClick={() => updateFilter('category', 'Tümü')}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-ink-950 bg-ink-950 px-2.5 text-[12px] font-semibold text-white sm:h-10"
                >
                  {category} <X className="h-3.5 w-3.5" />
                </button>
              )}
              {brand !== 'Tümü' && (
                <button
                  type="button"
                  onClick={() => updateFilter('brand', 'Tümü')}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-ink-950 bg-ink-950 px-2.5 text-[12px] font-semibold text-white sm:h-10"
                >
                  {brand} <X className="h-3.5 w-3.5" />
                </button>
              )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[248px_1fr]">
        {/* Filtre paneli */}
        <aside
          className={`${filtersOpen ? 'block' : 'hidden'} lg:block`}
          aria-label="Filtreler"
        >
          <div className="space-y-6 rounded-2xl border border-ink-100 p-4 lg:sticky lg:top-[150px]">
            <div>
              <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                <Layers className="h-3.5 w-3.5" /> Kategori
              </div>
              <div className="max-h-[320px] space-y-0.5 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => updateFilter('category', 'Tümü')}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    category === 'Tümü'
                      ? 'bg-ink-950 font-semibold text-white'
                      : 'text-ink-600 hover:bg-ink-50'
                  }`}
                >
                  Tüm kategoriler
                </button>
                {topCategories.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => updateFilter('category', c.name)}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                      category === c.name
                        ? 'bg-ink-950 font-semibold text-white'
                        : 'text-ink-600 hover:bg-ink-50'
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
            </div>

            <div className="border-t border-ink-100 pt-4">
              <div className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
                Marka
              </div>
              <input
                value={brandSearch}
                onChange={(e) => setBrandSearch(e.target.value)}
                placeholder="Marka ara…"
                className="mb-1.5 h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none placeholder:text-ink-300 focus:border-ink-900"
              />
              <select
                value={brand}
                onChange={(e) => updateFilter('brand', e.target.value)}
                size={Math.min(9, Math.max(3, filteredBrands.length + 1))}
                className="w-full rounded-lg border border-ink-200 bg-white px-1.5 py-1 text-[12.5px] font-medium text-ink-800 outline-none focus:border-ink-900"
              >
                <option value="Tümü">Tüm markalar ({formatNumberTR(taxonomy.brands.length)})</option>
                {filteredBrands.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} ({formatNumberTR(b.count)})
                  </option>
                ))}
              </select>
            </div>

            {!isCustomer && (
              <div className="rounded-xl bg-ink-50 p-3.5">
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
        </aside>

        {/* Ürün ızgarası */}
        <section>
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4">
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
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-4">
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
                          {cp && !cp.IsSaleOpen && <Badge tone="danger">Satışa kapalı</Badge>}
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
                <div className="mt-8 flex items-center justify-between border-t border-ink-100 pt-5">
                  <div className="text-[13px] text-ink-500">
                    Sayfa <span className="font-semibold text-ink-900">{page}</span> / {totalPages}
                    <span className="mx-2 text-ink-200">|</span>
                    {formatNumberTR(total)} ürün
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPage((p) => Math.max(1, p - 1));
                        topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      disabled={page <= 1}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-ink-200 px-2.5 text-[13px] font-semibold text-ink-700 disabled:opacity-40 hover:bg-ink-50"
                    >
                      <ChevronLeft className="h-4 w-4" /> Önceki
                    </button>
                    {Array.from({ length: Math.min(5, totalPages) }).map((_, i) => {
                      const start = Math.min(Math.max(1, page - 2), Math.max(1, totalPages - 4));
                      const p = start + i;
                      if (p > totalPages) return null;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setPage(p);
                            topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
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
                      onClick={() => {
                        setPage((p) => Math.min(totalPages, p + 1));
                        topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      disabled={page >= totalPages}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-ink-200 px-2.5 text-[13px] font-semibold text-ink-700 disabled:opacity-40 hover:bg-ink-50"
                    >
                      Sonraki <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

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
