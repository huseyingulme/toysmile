import { useEffect, useState } from 'react';
import { ArrowRight, Megaphone, X } from 'lucide-react';
import { apiRequest } from '../api/client';
import type { Announcement } from '../types';

const TONES: Record<Announcement['Tone'], string> = {
  dark: 'bg-ink-950 text-white',
  brand: 'bg-brand-600 text-white',
  warm: 'bg-amber-100 text-amber-900',
};

/**
 * Header'ın hemen altındaki kampanya / duyuru şeridi.
 * Yönetici panelindeki "Duyurular" bölümünden yönetilir (görsel, başlık, buton dahil).
 * Aktif duyuru yoksa hiç görünmez; kullanıcı kapattığı duyuruyu bir daha görmez.
 */
export function AnnouncementBar() {
  const [items, setItems] = useState<Announcement[]>([]);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ramco.dismissedAnnouncements') || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    apiRequest<{ announcements: Announcement[] }>('/api/catalog/announcements')
      .then((res) => setItems(res.announcements || []))
      .catch(() => undefined);
  }, []);

  const visible = items.filter((a) => !dismissed.includes(String(a.AnnouncementID)));
  if (visible.length === 0) return null;

  const dismiss = (id: number) => {
    const next = [...dismissed, String(id)];
    setDismissed(next);
    try {
      localStorage.setItem('ramco.dismissedAnnouncements', JSON.stringify(next.slice(-30)));
    } catch {
      // localStorage kapalıysa yalnızca bu oturumda gizlenir
    }
  };

  return (
    <div className="border-b border-ink-100">
      {visible.map((a) => (
        <div
          key={a.AnnouncementID}
          className={`relative px-4 py-2 text-[12.5px] font-semibold ${TONES[a.Tone] ?? TONES.dark}`}
        >
          <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-center gap-x-3 gap-y-1.5 pr-8">
            {a.ImageUrl ? (
              <img
                src={a.ImageUrl}
                alt=""
                className="h-8 w-8 rounded-md object-contain"
                loading="lazy"
              />
            ) : (
              <Megaphone className="h-3.5 w-3.5 shrink-0 opacity-80" />
            )}
            {a.Title && <span className="font-extrabold uppercase tracking-wide">{a.Title}</span>}
            <span className="font-medium opacity-95">{a.Message}</span>
            {a.LinkUrl && (
              <a
                href={a.LinkUrl}
                className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 font-bold underline-offset-2 hover:bg-white/25"
              >
                {a.ButtonText || a.LinkLabel || 'Detay'}
                <ArrowRight className="h-3 w-3" />
              </a>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismiss(a.AnnouncementID)}
            className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md opacity-60 hover:bg-white/15 hover:opacity-100"
            aria-label="Duyuruyu kapat"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
