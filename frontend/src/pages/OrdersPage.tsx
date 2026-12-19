import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Printer,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { apiRequest, formatDateTR, formatNumberTR, formatTRY } from '../api/client';
import { PageHeader } from '../components/Layout';
import { Badge, Button, EmptyState, Toast } from '../components/ui';
import { PrintableOrder } from '../components/PrintableOrder';
import { useCart } from '../context/CartContext';
import type { OrderRecord, OrderStatus, ProductItem } from '../types';

const PROGRESS_STEPS: OrderStatus[] = [
  'Sipariş alındı',
  'Onay bekliyor',
  'Onaylandı',
  'Hazırlanıyor',
  'Kargoya verildi',
  'Tamamlandı',
];

function statusTone(status: OrderStatus) {
  switch (status) {
    case 'Tamamlandı':
      return 'positive' as const;
    case 'İptal edildi':
      return 'danger' as const;
    case 'Kargoya verildi':
      return 'brand' as const;
    case 'Onay bekliyor':
    case 'Sipariş alındı':
      return 'warning' as const;
    default:
      return 'neutral' as const;
  }
}

function Progress({ status }: { status: OrderStatus }) {
  if (status === 'İptal edildi') {
    return (
      <div className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
        Bu sipariş iptal edildi. Stoklar iade edilmiştir.
      </div>
    );
  }
  const currentIndex = Math.max(0, PROGRESS_STEPS.indexOf(status));
  return (
    <div className="flex items-center gap-1">
      {PROGRESS_STEPS.map((step, i) => {
        const done = i <= currentIndex;
        return (
          <div key={step} className="flex flex-1 items-center gap-1" title={step}>
            <div className="flex-1">
              <div
                className={`h-1.5 w-full rounded-full ${done ? 'bg-brand-600' : 'bg-ink-100'}`}
              />
              <div
                className={`mt-1.5 hidden text-[10px] font-semibold leading-tight sm:block ${
                  done ? 'text-ink-800' : 'text-ink-300'
                }`}
              >
                {step}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function OrdersPage() {
  const [printOrder, setPrintOrder] = useState<OrderRecord | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { addMultiple } = useCart();
  const newOrderNumber = (location.state as { newOrderNumber?: string } | null)?.newOrderNumber;

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [reorderingId, setReorderingId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(
    newOrderNumber ? `${newOrderNumber} numaralı sipariş talebiniz alındı.` : null,
  );

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ orders: OrderRecord[] }>('/api/orders/my');
      setOrders(res.orders);
      setExpandedId((prev) => prev ?? (res.orders[0]?.OrderID ?? null));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const handleReorder = async (order: OrderRecord) => {
    setReorderingId(order.OrderID);
    try {
      const entries: Array<{ product: ProductItem; quantity: number }> = [];
      for (const item of order.Items) {
        const res = await apiRequest<{ items: ProductItem[] }>(
          `/api/catalog/quick-lookup?q=${encodeURIComponent(item.ProductCode)}`,
        );
        const match = res.items.find((p) => p.ProductCode === item.ProductCode);
        if (match && match.StockQuantity > 0) {
          entries.push({ product: match, quantity: Math.min(item.Quantity, match.StockQuantity) });
        }
      }
      if (entries.length > 0) {
        addMultiple(entries);
        navigate('/cart');
      } else {
        setToast('Bu siparişteki ürünlerin hiçbiri stokta bulunmuyor.');
      }
    } finally {
      setReorderingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Sipariş takibi"
        title="Siparişlerim"
        description="Sipariş taleplerinizin durumunu 7 aşamalı akışta takip edin."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={fetchOrders}>
              <RefreshCw className="h-4 w-4" /> Yenile
            </Button>
            <Button
              size="sm"
              className="no-print"
              disabled={orders.length === 0}
              onClick={() => setPrintOrder(orders[0] ?? null)}
            >
              <Printer className="h-4 w-4" /> Yazdır
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl shimmer" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title="Henüz siparişiniz yok"
          description="Katalogdan seçtiğiniz ürünlerle ilk sipariş talebinizi oluşturabilirsiniz."
          action={
            <Button onClick={() => navigate('/catalog')}>Kataloğa git</Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            const expanded = expandedId === order.OrderID;
            return (
              <div
                key={order.OrderID}
                className={`overflow-hidden rounded-2xl border transition-colors ${
                  expanded ? 'border-ink-300' : 'border-ink-100 hover:border-ink-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : order.OrderID)}
                  className="flex w-full flex-wrap items-center gap-4 px-4 py-3.5 text-left"
                >
                  <div className="min-w-[150px]">
                    <div className="font-mono text-[12.5px] font-bold text-ink-950">
                      {order.OrderNumber}
                    </div>
                    <div className="text-[11.5px] text-ink-400">
                      {formatDateTR(order.CreatedAt)}
                    </div>
                  </div>

                  <Badge tone={statusTone(order.Status)}>{order.Status}</Badge>

                  <div className="hidden text-[12.5px] text-ink-500 sm:block">
                    {order.Items.length} kalem ·{' '}
                    {formatNumberTR(order.Items.reduce((s, i) => s + i.Quantity, 0))} birim
                  </div>

                  <div className="ml-auto flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-[10.5px] font-medium uppercase tracking-wide text-ink-400">
                        Toplam
                      </div>
                      <div className="text-[14.5px] font-extrabold tabular text-ink-950">
                        {formatTRY(order.GrandTotal)}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 text-ink-400 transition-transform ${
                        expanded ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </button>

                {expanded && (
                  <div className="border-t border-ink-100 bg-ink-50/40 px-4 py-4">
                    <div className="mb-4">
                      <Progress status={order.Status} />
                    </div>

                    <div className="overflow-hidden rounded-xl border border-ink-100 bg-white">
                      <table className="w-full text-[12.5px]">
                        <thead>
                          <tr className="border-b border-ink-100 text-left text-[11px] uppercase tracking-wide text-ink-400">
                            <th className="px-3 py-2 font-semibold">Ürün</th>
                            <th className="px-3 py-2 text-right font-semibold">Adet</th>
                            <th className="px-3 py-2 text-right font-semibold">Birim fiyat</th>
                            <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {order.Items.map((item) => (
                            <tr key={item.OrderItemID} className="border-b border-ink-50 last:border-0">
                              <td className="px-3 py-2">
                                <div className="font-semibold text-ink-900">{item.ProductName}</div>
                                <div className="font-mono text-[10.5px] text-ink-400">
                                  {item.ProductCode}
                                </div>
                              </td>
                              <td className="px-3 py-2 text-right tabular">
                                {formatNumberTR(item.Quantity)} {item.Unit}
                              </td>
                              <td className="px-3 py-2 text-right tabular">
                                {formatTRY(item.LineTotal / item.Quantity)}
                              </td>
                              <td className="px-3 py-2 text-right font-semibold tabular">
                                {formatTRY(item.LineTotal)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                      <div className="text-[12px] text-ink-500">
                        {order.OrderNote && (
                          <div className="max-w-md rounded-lg bg-white px-3 py-2">
                            <span className="font-semibold text-ink-700">Not: </span>
                            {order.OrderNote}
                          </div>
                        )}
                        <div className="mt-1.5 flex gap-4">
                          <span>
                            Genel toplam:{' '}
                            <span className="font-semibold tabular text-ink-800">
                              {formatTRY(order.GrandTotal)}
                            </span>
                          </span>
                        </div>
                      </div>
                      <div className="no-print flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => setPrintOrder(order)}>
                          <Printer className="h-3.5 w-3.5" /> Yazdır
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleReorder(order)}
                          disabled={reorderingId === order.OrderID}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {reorderingId === order.OrderID ? 'Ekleniyor…' : 'Tekrar sipariş'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {printOrder && (
        <PrintableOrder order={printOrder} onClose={() => setPrintOrder(null)} />
      )}

      {toast && (
        <Toast
          message={toast}
          onClose={() => setToast(null)}
        />
      )}
      {newOrderNumber && (
        <div className="mt-4 flex items-center gap-2 text-[12px] text-ink-400">
          <CheckCircle2 className="h-4 w-4 text-brand-600" /> Sipariş talebiniz yönetici onayına
          iletildi.
        </div>
      )}
    </div>
  );
}
