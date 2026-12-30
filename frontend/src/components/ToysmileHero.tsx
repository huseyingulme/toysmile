import { Sparkles, Star, PartyPopper, Gift, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

/** Ana sayfa (katalog) üstündeki renkli oyuncakçı vitrini.
 *  Müşteri/ziyaretçi/yönetici fark etmeksizin gösterilir; ürün sayısı ve
 *  popüler kategoriler üst sayfadan prop olarak geçirilir. */
export function ToysmileHero({
  total,
  categories,
  onPickCategory,
}: {
  total: number;
  categories: Array<{ name: string; count: number }>;
  onPickCategory: (name: string) => void;
}) {
  const top = categories.slice(0, 7);

  return (
    <section className="relative mb-5 overflow-hidden rounded-3xl border-2 border-amber-300/70 bg-gradient-to-br from-amber-100/90 via-rose-100/80 to-sky-100/90 shadow-[0_20px_50px_-20px_rgba(244,63,94,0.25)] sm:mb-7">
      {/* Renkli blob'lar */}
      <div
        className="pointer-events-none absolute inset-0 opacity-95"
        style={{
          backgroundImage:
            'radial-gradient(circle at 10% 15%, rgba(250,204,21,0.65), transparent 38%), radial-gradient(circle at 90% 12%, rgba(56,189,248,0.55), transparent 36%), radial-gradient(circle at 72% 88%, rgba(244,114,182,0.5), transparent 40%), radial-gradient(circle at 22% 82%, rgba(52,211,153,0.45), transparent 38%)',
        }}
      />
      {/* Konfeti noktaları */}
      <div className="pointer-events-none absolute inset-0">
        {[
          { top: '12%', left: '46%', color: 'bg-rose-400', size: 'h-2.5 w-2.5' },
          { top: '26%', left: '58%', color: 'bg-sky-400', size: 'h-2 w-2' },
          { top: '64%', left: '50%', color: 'bg-amber-400', size: 'h-3 w-3' },
          { top: '78%', left: '62%', color: 'bg-emerald-400', size: 'h-2 w-2' },
          { top: '18%', left: '33%', color: 'bg-violet-400', size: 'h-2 w-2' },
        ].map((d, i) => (
          <span
            key={i}
            className={`absolute rounded-full ${d.color} ${d.size} opacity-70`}
            style={{ top: d.top, left: d.left }}
          />
        ))}
      </div>

      <div className="relative grid grid-cols-1 items-center gap-6 px-5 py-7 sm:px-8 sm:py-9 lg:grid-cols-[1.15fr_0.85fr] lg:gap-8 lg:px-10 lg:py-11">
        {/* Sol: metin */}
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-white/70 bg-white/80 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-amber-700 shadow-sm backdrop-blur">
            <PartyPopper className="h-3.5 w-3.5" /> Toptan oyuncak portalı
          </div>

          <h1 className="mt-4 text-[30px] font-black leading-[1.05] tracking-[-0.02em] text-ink-950 sm:text-[42px] lg:text-[46px]">
            Oyuncağın{' '}
            <span className="bg-gradient-to-r from-rose-500 via-amber-500 to-emerald-500 bg-clip-text text-transparent">
              en renkli
            </span>{' '}
            hali
            <br />
            kapında!
          </h1>

          <p className="mt-4 max-w-lg text-[14px] leading-relaxed text-ink-600 sm:text-[15px]">
            LEGO'dan peluşa, kumandalı arabadan akıl oyunlarına kadar binlerce ürün; cari
            fiyatınız ve canlı stokla tek ekranda. Siparişiniz saniyeler içinde hazır.
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <Link
              to="/catalog?sort=newest"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-rose-500 to-amber-500 px-5 text-[14px] font-extrabold text-white shadow-[0_10px_24px_-10px_rgba(244,63,94,0.7)] transition-transform hover:scale-[1.02] active:scale-[0.99]"
            >
              <Sparkles className="h-4 w-4" /> Yeni gelenleri gör
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#katalog"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-ink-900/10 bg-white/85 px-5 text-[14px] font-bold text-ink-900 shadow-sm backdrop-blur transition-colors hover:bg-white"
            >
              <Gift className="h-4 w-4 text-emerald-600" /> Kataloğa göz at
            </a>
          </div>

          {/* İstatistikler */}
          <div className="mt-7 grid max-w-md grid-cols-3 gap-2.5">
            {[
              { label: 'Ürün', value: total > 0 ? new Intl.NumberFormat('tr-TR').format(total) : '—', ring: 'ring-amber-300' },
              { label: 'Kategori', value: categories.length > 0 ? String(categories.length) : '—', ring: 'ring-sky-300' },
              { label: 'Stok', value: 'Canlı', ring: 'ring-emerald-300' },
            ].map((s) => (
              <div
                key={s.label}
                className={`rounded-2xl bg-white/85 px-3.5 py-3 shadow-sm ring-2 ${s.ring} backdrop-blur`}
              >
                <div className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-ink-400">
                  {s.label}
                </div>
                <div className="mt-0.5 text-[17px] font-black text-ink-950">{s.value}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Sağ: logo + kategori balonları */}
        <div className="relative">
          <div className="relative mx-auto flex max-w-[420px] flex-col items-center">
            <div className="relative w-full overflow-hidden rounded-3xl border border-white/80 bg-white/80 p-4 shadow-[0_18px_40px_-20px_rgba(11,13,16,0.35)] backdrop-blur">
              <img
                src="/toysmile-logo.png"
                alt="Toysmile"
                className="mx-auto h-auto w-full max-w-[320px] object-contain"
              />
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {top.map((c, i) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => onPickCategory(c.name)}
                  className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11.5px] font-bold shadow-sm transition-transform hover:scale-105 ${
                    [
                      'bg-rose-100 text-rose-700',
                      'bg-amber-100 text-amber-800',
                      'bg-sky-100 text-sky-700',
                      'bg-emerald-100 text-emerald-700',
                      'bg-violet-100 text-violet-700',
                      'bg-orange-100 text-orange-700',
                      'bg-teal-100 text-teal-700',
                    ][i % 7]
                  }`}
                >
                  <Star className="h-3 w-3" /> {c.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
