import { useMemo } from 'react';
import type { OrderRecord } from '../types';
import { formatDateTR, formatNumberTR } from '../api/client';

/** 1.332,50 biçimi (Mikro çıktılarındaki gibi nokta binlik, virgül ondalık). */
function money(value: number): string {
  return value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 17.12.2026 biçimi. */
function shortDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return formatDateTR(value);
  return d.toLocaleDateString('tr-TR');
}

/**
 * Sipariş yazdırma formu — Mikro "Fiyat Teklifi" çıktısı düzeninde.
 *
 * Üstte cari kodu / ünvanı, ortada belge başlığı ve evrak no / tarih / sayfa,
 * altında KOD · MAL ADI · BARKOD · MİKTAR · FİYAT · TUTAR · KDV(%) tablosu,
 * sağda ara toplam, net aratoplam, KDV ve yekün. İskonto satırı yoktur.
 */
export function PrintableOrder({
  order,
  onClose,
}: {
  order: OrderRecord;
  onClose: () => void;
}) {
  const totalQty = useMemo(
    () => order.Items.reduce((s, i) => s + i.Quantity, 0),
    [order.Items],
  );

  return (
    <div className="print-root fixed inset-0 z-[60] overflow-auto bg-white print:static print:overflow-visible">
      <div className="no-print sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-ink-100 bg-white px-4 py-3">
        <div className="text-[13px] font-semibold text-ink-900">
          Sipariş {order.OrderNumber} · yazdırma listesi
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-ink-900"
          >
            Yazdır
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-ink-200 px-3 py-1.5 text-[12.5px] font-semibold text-ink-700 hover:bg-ink-50"
          >
            Kapat
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-[820px] px-10 py-8 print:max-w-none print:px-0 print:py-0">
        {/* Başlık bloğu: solda cari, ortada belge adı, sağda evrak bilgileri */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-6 text-[10px] leading-[1.8]">
          <div>
            <div>
              <span className="inline-block w-[68px] text-ink-600">C/H kodu</span>
              <span className="text-ink-600">: </span>
              <span className="font-semibold text-ink-950">{order.CustomerCode}</span>
            </div>
            <div>
              <span className="inline-block w-[68px] text-ink-600">C/H ünvanı</span>
              <span className="text-ink-600">: </span>
              <span className="font-semibold text-ink-950">{order.CustomerName}</span>
            </div>
            <div>
              <span className="inline-block w-[68px] text-ink-600">C/H adresi</span>
              <span className="text-ink-600">: </span>
              <span className="text-ink-400">—</span>
            </div>
          </div>

          <div className="pt-1 text-center">
            <div className="text-[15px] font-extrabold uppercase leading-tight tracking-tight text-ink-950">
              TOYSMILE
            </div>
            <div className="text-[15px] font-extrabold uppercase leading-tight tracking-tight text-ink-950">
              Sipariş Listesi
            </div>
          </div>

          <div className="text-right">
            <div>
              <span className="text-ink-600">Evrak no</span>
              <span className="text-ink-600"> : </span>
              <span className="font-mono font-semibold text-ink-950">{order.OrderNumber}</span>
            </div>
            <div>
              <span className="text-ink-600">Evrak tarihi</span>
              <span className="text-ink-600"> : </span>
              <span className="font-semibold text-ink-950">{shortDate(order.CreatedAt)}</span>
            </div>
            <div>
              <span className="text-ink-600">Sayfa</span>
              <span className="text-ink-600"> : </span>
              <span className="font-semibold text-ink-950">1</span>
            </div>
          </div>
        </div>

        {/* Kalem tablosu */}
        <table className="mt-6 w-full border-collapse text-[10px]">
          <thead>
            <tr className="border-y border-ink-950 text-left">
              <th className="py-1 font-semibold text-ink-900">KOD</th>
              <th className="py-1 font-semibold text-ink-900">MAL ADI</th>
              <th className="py-1 font-semibold text-ink-900">BARKOD</th>
              <th className="py-1 text-right font-semibold text-ink-900">MİKTAR</th>
              <th className="py-1 text-right font-semibold text-ink-900">FİYAT</th>
            </tr>
          </thead>
          <tbody>
            {order.Items.map((item) => (
              <tr key={item.OrderItemID} className="border-b border-ink-100 align-top">
                <td className="py-1 font-mono text-[9.5px] font-semibold text-ink-900">
                  {item.ProductCode}
                </td>
                <td className="py-1 pr-3 text-ink-900">{item.ProductName}</td>
                <td className="py-1 font-mono text-[9px] text-ink-600">
                  {item.Barcode || '—'}
                </td>
                <td className="whitespace-nowrap py-1 text-right tabular text-ink-900">
                  {formatNumberTR(item.Quantity)} {item.Unit}
                </td>
                <td className="whitespace-nowrap py-1 text-right tabular text-ink-900">
                  {money(item.LineTotal / item.Quantity)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Toplamlar — sağa yaslı, Mikro düzeni. Fiyatlar KDV dahil gösterilir. */}
        <div className="mt-1 flex justify-end">
          <table className="w-[280px] text-[10px]">
            <tbody>
              <tr className="border-t border-ink-950">
                <td className="py-0.5 text-ink-900">Yekün</td>
                <td className="w-4 py-0.5 text-right text-ink-600">:</td>
                <td className="w-[100px] py-0.5 text-right tabular font-bold text-ink-950">
                  {money(order.GrandTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-5 text-[9.5px] text-ink-500">
          Toplam {order.Items.length} kalem · {formatNumberTR(totalQty)} birim
        </div>
      </div>
    </div>
  );
}
