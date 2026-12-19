import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { ApiError, apiRequest, formatNumberTR, formatTRY } from '../api/client';
import { PageHeader } from '../components/Layout';
import { ProductImage } from '../components/ProductImage';
import { Button, EmptyState } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import type { OrderRecord, StockConflictDetail } from '../types';

export function CartPage() {
  const { user } = useAuth();
  const { items, grandTotal, totalUnits, updateQuantity, removeItem, clearCart } =
    useCart();
  const navigate = useNavigate();

  const [orderNote, setOrderNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<StockConflictDetail[]>([]);

  const handleConfirm = async () => {
    if (items.length === 0) return;
    setSubmitting(true);
    setError(null);
    setConflicts([]);
    try {
      const res = await apiRequest<{ order: OrderRecord }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((i) => ({ productCode: i.product.ProductCode, quantity: i.quantity })),
          orderNote: orderNote.trim() || undefined,
        }),
      });
      clearCart();
      navigate('/orders', { state: { newOrderNumber: res.order.OrderNumber } });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.conflicts) setConflicts(err.conflicts);
      } else {
        setError('Sipariş oluşturulurken bir hata oluştu.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <EmptyState
          icon={<ShoppingBag className="h-6 w-6" />}
          title="Sepetiniz boş"
          description="Katalogdan veya hızlı sipariş ekranından ürün ekleyerek sipariş talebi oluşturabilirsiniz."
          action={
            <div className="flex gap-2">
              <Link to="/catalog">
                <Button>Kataloğa git</Button>
              </Link>
              <Link to="/quick-order">
                <Button variant="outline">Hızlı sipariş</Button>
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Sipariş talebi"
        title="Sepet"
        description={`${items.length} kalem · ${formatNumberTR(totalUnits)} birim`}
        actions={
          <button
            type="button"
            onClick={clearCart}
            className="text-[13px] font-semibold text-ink-400 hover:text-red-600"
          >
            Sepeti boşalt
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.product.ProductCode}
              className="flex gap-4 rounded-2xl border border-ink-100 p-3 transition-colors hover:border-ink-200"
            >
              <Link to="/catalog" className="shrink-0">
                <ProductImage
                  src={item.product.ProductImage}
                  alt={item.product.ProductName}
                  width={240}
                  aspect="aspect-square"
                  className="w-24 rounded-xl sm:w-28"
                  imgClassName="p-2"
                />
              </Link>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-[10.5px] font-semibold uppercase text-ink-400">
                      {item.product.ProductCode}
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[13.5px] font-semibold leading-snug text-ink-900">
                      {item.product.ProductName}
                    </div>
                    <div className="mt-1 text-[11.5px] text-ink-400">
                      {formatTRY(item.product.CustomerPrice)} / {item.product.Unit}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeItem(item.product.ProductCode)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-300 hover:bg-red-50 hover:text-red-600"
                    aria-label="Kaldır"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-auto flex items-end justify-between pt-3">
                  <div className="flex h-9 items-center rounded-lg border border-ink-200">
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.product.ProductCode, item.quantity - 1)}
                      className="grid h-full w-8 place-items-center text-ink-500 hover:text-ink-900"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      value={item.quantity}
                      onChange={(e) => {
                        const v = Number(e.target.value.replace(/\D/g, ''));
                        updateQuantity(item.product.ProductCode, v || 1);
                      }}
                      className="h-full w-11 border-x border-ink-200 text-center text-[13px] font-bold tabular outline-none"
                      inputMode="numeric"
                    />
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.product.ProductCode, item.quantity + 1)}
                      className="grid h-full w-8 place-items-center text-ink-500 hover:text-ink-900"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="text-right">
                    <div className="text-[10.5px] font-medium uppercase tracking-wide text-ink-400">
                      Satır toplamı
                    </div>
                    <div className="text-[15px] font-extrabold tabular text-ink-950">
                      {formatTRY(item.product.CustomerPrice * item.quantity)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>

        <aside className="lg:sticky lg:top-[92px] lg:self-start">
          <div className="rounded-2xl border border-ink-100 p-5">
            <h2 className="text-[15px] font-extrabold text-ink-950">Sipariş özeti</h2>

            <dl className="mt-4 space-y-2.5 text-[13px]">
              <div className="flex justify-between border-t border-ink-100 pt-2.5 text-[15px]">
                <dt className="font-bold text-ink-950">Genel toplam</dt>
                <dd className="font-extrabold tabular text-ink-950">{formatTRY(grandTotal)}</dd>
              </div>
            </dl>

            <label className="mt-5 block">
              <span className="mb-1.5 block text-[12px] font-semibold text-ink-700">
                Sipariş notu (opsiyonel)
              </span>
              <textarea
                value={orderNote}
                onChange={(e) => setOrderNote(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Teslimat veya fatura notu…"
                className="w-full resize-none rounded-xl border border-ink-200 px-3 py-2.5 text-[13px] outline-none placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
              />
            </label>

            {error && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-[12.5px] font-medium text-red-700">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
                {conflicts.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-red-200 pt-2 text-[12px]">
                    {conflicts.map((c) => (
                      <li key={c.productCode}>
                        <span className="font-mono">{c.productCode}</span> · istediğiniz{' '}
                        {c.requested} / mevcut {c.available}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <Button
              size="lg"
              className="mt-4 w-full"
              onClick={handleConfirm}
              disabled={submitting}
            >
              {submitting ? 'Gönderiliyor…' : 'Sipariş talebi oluştur'}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </Button>

            <div className="mt-3 flex items-start gap-2 text-[11.5px] leading-relaxed text-ink-400">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Stok kontrolü sunucu tarafında atomik olarak yapılır; eşzamanlı siparişlerde stok
              aşımı engellenir.
            </div>

            <div className="mt-3 border-t border-ink-100 pt-3 text-[11.5px] text-ink-400">
              Cari: <span className="font-semibold text-ink-700">{user?.CustomerCode}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
