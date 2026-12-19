import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardPaste, Plus, Search, ShoppingCart, Trash2, Zap } from 'lucide-react';
import { apiRequest, formatNumberTR, formatTRY } from '../api/client';
import { PageHeader } from '../components/Layout';
import { ProductImage } from '../components/ProductImage';
import { Badge, Button, Toast } from '../components/ui';
import { useCart } from '../context/CartContext';
import type { ProductItem } from '../types';

interface QuickRow {
  rowId: number;
  query: string;
  product: ProductItem | null;
  suggestions: ProductItem[];
  quantity: number;
  searching: boolean;
}

function createEmptyRow(rowId: number): QuickRow {
  return { rowId, query: '', product: null, suggestions: [], quantity: 1, searching: false };
}

export function QuickOrderPage() {
  const { addMultiple } = useCart();
  const navigate = useNavigate();

  const [rows, setRows] = useState<QuickRow[]>([
    createEmptyRow(1),
    createEmptyRow(2),
    createEmptyRow(3),
    createEmptyRow(4),
  ]);
  const [nextId, setNextId] = useState(5);
  const [bulkText, setBulkText] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2600);
  };

  const handleQueryChange = async (rowId: number, value: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId ? { ...r, query: value, product: null, searching: value.trim().length > 0 } : r,
      ),
    );

    const term = value.trim();
    if (!term) return;

    try {
      const res = await apiRequest<{ items: ProductItem[] }>(
        `/api/catalog/quick-lookup?q=${encodeURIComponent(term)}`,
      );
      setRows((prev) =>
        prev.map((r) => {
          if (r.rowId !== rowId) return r;
          const exact = res.items.find(
            (i) =>
              i.ProductCode.toLowerCase() === term.toLowerCase() ||
              (i.Barcode || '').toLowerCase() === term.toLowerCase(),
          );
          return {
            ...r,
            suggestions: res.items,
            product: exact ?? (res.items.length === 1 ? res.items[0] : null),
            searching: false,
          };
        }),
      );
    } catch {
      setRows((prev) =>
        prev.map((r) => (r.rowId === rowId ? { ...r, suggestions: [], searching: false } : r)),
      );
    }
  };

  const pickProduct = (rowId: number, product: ProductItem) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? { ...r, product, query: product.ProductCode, suggestions: [], searching: false }
          : r,
      ),
    );
  };

  const updateRow = (rowId: number, patch: Partial<QuickRow>) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const addRow = () => {
    setRows((prev) => [...prev, createEmptyRow(nextId)]);
    setNextId((n) => n + 1);
  };

  const removeRow = (rowId: number) => {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.rowId !== rowId)));
  };

  const resolvedRows = rows.filter((r) => r.product);

  const handleAddToCart = () => {
    const entries = resolvedRows
      .filter((r) => r.product && r.quantity > 0 && r.product.StockQuantity > 0)
      .map((r) => ({ product: r.product as ProductItem, quantity: r.quantity }));
    if (entries.length === 0) {
      notify('Sepete eklenecek geçerli satır bulunamadı.');
      return;
    }
    addMultiple(entries);
    navigate('/cart');
  };

  const handleBulkParse = async () => {
    const lines = bulkText
      .split(/[\n;]+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const newRows: QuickRow[] = [];
    let id = nextId;
    for (const line of lines) {
      const [rawCode, rawQty] = line.split(/[,;\t|xX*]/);
      const code = (rawCode || '').trim();
      if (!code) continue;
      const qty = Math.max(1, Number((rawQty || '1').replace(/\D/g, '')) || 1);
      try {
        const res = await apiRequest<{ items: ProductItem[] }>(
          `/api/catalog/quick-lookup?q=${encodeURIComponent(code)}`,
        );
        const match =
          res.items.find(
            (i) =>
              i.ProductCode.toLowerCase() === code.toLowerCase() ||
              (i.Barcode || '').toLowerCase() === code.toLowerCase(),
          ) || res.items[0] || null;
        newRows.push({
          rowId: id++,
          query: code,
          product: match,
          suggestions: [],
          quantity: qty,
          searching: false,
        });
      } catch {
        newRows.push({
          rowId: id++,
          query: code,
          product: null,
          suggestions: [],
          quantity: qty,
          searching: false,
        });
      }
    }

    setRows(newRows.length > 0 ? newRows : rows);
    setNextId(id);
    setBulkOpen(false);
    notify(`${newRows.length} satır yapıştırılan metinden oluşturuldu.`);
  };

  const totalAmount = resolvedRows.reduce(
    (sum, r) => sum + (r.product ? r.product.CustomerPrice * r.quantity : 0),
    0,
  );

  return (
    <div>
      <PageHeader
        eyebrow="Hızlı sipariş"
        title="Toplu sipariş girişi"
        description="Ürün kodu veya barkod yazın; canlı stok ve cari fiyat anında gelir."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setBulkOpen((v) => !v)}>
              <ClipboardPaste className="h-4 w-4" /> Metinden yapıştır
            </Button>
            <Button size="sm" onClick={addRow}>
              <Plus className="h-4 w-4" /> Satır ekle
            </Button>
          </div>
        }
      />

      {bulkOpen && (
        <div className="mb-5 rounded-2xl border border-ink-200 bg-ink-50/50 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="text-[12.5px] font-semibold text-ink-800">
              Her satıra bir ürün: <span className="font-mono text-ink-500">PRD-1001;10</span>
            </div>
            <button
              type="button"
              onClick={() => setBulkOpen(false)}
              className="text-[12px] font-semibold text-ink-400 hover:text-ink-900"
            >
              Kapat
            </button>
          </div>
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            rows={5}
            placeholder={'PRD-1001;10\n00002;24\nKABLO-3X1,5'}
            className="w-full rounded-xl border border-ink-200 bg-white px-3 py-2.5 font-mono text-[12.5px] outline-none focus:border-ink-900"
          />
          <div className="mt-2 flex justify-end">
            <Button size="sm" onClick={handleBulkParse} disabled={!bulkText.trim()}>
              Satırlara dönüştür
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_320px]">
        <div className="overflow-hidden rounded-2xl border border-ink-100">
          <div className="hidden grid-cols-[1fr_150px_120px_110px_40px] gap-3 border-b border-ink-100 bg-ink-50/60 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-ink-400 md:grid">
            <div>Ürün kodu / adı</div>
            <div>Ürün</div>
            <div className="text-right">Cari fiyat</div>
            <div className="text-right">Adet</div>
            <div />
          </div>

          <div className="divide-y divide-ink-50">
            {rows.map((row) => (
              <div key={row.rowId} className="relative px-4 py-3">
                <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_150px_120px_110px_40px]">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                    <input
                      value={row.query}
                      onChange={(e) => handleQueryChange(row.rowId, e.target.value)}
                      placeholder="Kod, barkod veya ürün adı"
                      className="h-10 w-full rounded-lg border border-ink-200 pl-8 pr-3 font-mono text-[12.5px] outline-none focus:border-ink-900"
                    />
                    {row.searching && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-ink-400">
                        aranıyor…
                      </span>
                    )}

                    {row.suggestions.length > 0 && !row.product && (
                      <div className="absolute left-0 right-0 top-11 z-20 max-h-64 overflow-y-auto rounded-xl border border-ink-200 bg-white p-1 shadow-xl">
                        {row.suggestions.slice(0, 8).map((s) => (
                          <button
                            key={s.ProductID}
                            type="button"
                            onClick={() => pickProduct(row.rowId, s)}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-ink-50"
                          >
                            <ProductImage
                              src={s.ProductImage}
                              alt={s.ProductName}
                              width={120}
                              aspect="aspect-square"
                              className="w-9 shrink-0 rounded-md"
                              imgClassName="p-0.5"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12.5px] font-semibold text-ink-900">
                                {s.ProductName}
                              </div>
                              <div className="font-mono text-[10.5px] text-ink-400">
                                {s.ProductCode}
                              </div>
                            </div>
                            <div className="text-[12px] font-bold tabular text-ink-900">
                              {formatTRY(s.CustomerPrice)}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0">
                    {row.product ? (
                      <div className="flex items-center gap-2">
                        <ProductImage
                          src={row.product.ProductImage}
                          alt={row.product.ProductName}
                          width={120}
                          aspect="aspect-square"
                          className="w-9 shrink-0 rounded-md border border-ink-100"
                          imgClassName="p-0.5"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[12px] font-semibold text-ink-900">
                            {row.product.ProductName}
                          </div>
                          <div className="text-[10.5px] text-ink-400">
                            {row.product.StockQuantity > 0 ? 'Stokta' : 'Stokta yok'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <span className="text-[12px] text-ink-300">—</span>
                    )}
                  </div>

                  <div className="text-right">
                    {row.product ? (
                      <span className="text-[13px] font-bold tabular text-ink-950">
                        {formatTRY(row.product.CustomerPrice)}
                      </span>
                    ) : (
                      <span className="text-[12px] text-ink-300">—</span>
                    )}
                  </div>

                  <div className="flex justify-end">
                    <input
                      value={row.quantity}
                      onChange={(e) => {
                        const v = Number(e.target.value.replace(/\D/g, ''));
                        updateRow(row.rowId, { quantity: v > 0 ? v : 1 });
                      }}
                      inputMode="numeric"
                      className="h-9 w-16 rounded-lg border border-ink-200 text-center text-[13px] font-bold tabular outline-none focus:border-ink-900"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeRow(row.rowId)}
                      className="grid h-8 w-8 place-items-center rounded-lg text-ink-300 hover:bg-red-50 hover:text-red-600"
                      aria-label="Satırı sil"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {row.product && row.product.StockQuantity <= 0 && (
                  <div className="mt-2">
                    <Badge tone="danger">Bu ürün stokta yok, sepete eklenmeyecek</Badge>
                  </div>
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addRow}
            className="flex w-full items-center justify-center gap-1.5 border-t border-dashed border-ink-200 py-3 text-[12.5px] font-semibold text-ink-400 hover:bg-ink-50 hover:text-ink-900"
          >
            <Plus className="h-3.5 w-3.5" /> Yeni satır
          </button>
        </div>

        <aside className="lg:sticky lg:top-[92px] lg:self-start">
          <div className="rounded-2xl border border-ink-100 p-5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">
              <Zap className="h-3.5 w-3.5" /> Özet
            </div>
            <div className="mt-3 space-y-2 text-[13px]">
              <div className="flex justify-between text-ink-600">
                <span>Geçerli satır</span>
                <span className="font-semibold tabular text-ink-900">{resolvedRows.length}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Toplam adet</span>
                <span className="font-semibold tabular text-ink-900">
                  {formatNumberTR(resolvedRows.reduce((s, r) => s + r.quantity, 0))}
                </span>
              </div>
              <div className="flex justify-between border-t border-ink-100 pt-2 text-[15px]">
                <span className="font-bold text-ink-950">Toplam</span>
                <span className="font-extrabold tabular text-ink-950">{formatTRY(totalAmount)}</span>
              </div>
            </div>

            <Button
              size="lg"
              className="mt-4 w-full"
              onClick={handleAddToCart}
              disabled={resolvedRows.length === 0}
            >
              <ShoppingCart className="h-4 w-4" /> Sepete aktar
            </Button>
            <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">
              Stokta olmayan satırlar sepete aktarılmaz. Sipariş onayı sepet ekranında yapılır.
            </p>
          </div>
        </aside>
      </div>

      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
