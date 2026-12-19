import { getPool } from '../db/mssql.js';
import { appCache } from '../utils/cache.js';

export interface PortalAnnouncement {
  AnnouncementID: number;
  Title: string | null;
  Message: string;
  ImageUrl: string | null;
  ButtonText: string | null;
  LinkUrl: string | null;
  LinkLabel: string | null;
  Tone: 'dark' | 'brand' | 'warm';
  SortOrder: number;
}

/** Tarih aralığı ve aktiflik filtresiyle header'da gösterilecek duyurular. */
export async function listAnnouncementsForPortal(): Promise<PortalAnnouncement[]> {
  const cacheKey = 'announcements:portal';
  const cached = appCache.get<PortalAnnouncement[]>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT AnnouncementID, Title, Message, ImageUrl, ButtonText, LinkUrl, LinkLabel, Tone, SortOrder
    FROM dbo.B2B_Announcements
    WHERE IsActive = 1
      AND (StartsAt IS NULL OR StartsAt <= SYSUTCDATETIME())
      AND (EndsAt IS NULL OR EndsAt >= SYSUTCDATETIME())
    ORDER BY SortOrder ASC, AnnouncementID ASC
  `);

  const rows = (res.recordset as Array<Record<string, unknown>>).map((r) => ({
    AnnouncementID: Number(r.AnnouncementID),
    Title: r.Title ? String(r.Title) : null,
    Message: String(r.Message ?? ''),
    ImageUrl: r.ImageUrl ? String(r.ImageUrl) : null,
    ButtonText: r.ButtonText ? String(r.ButtonText) : null,
    LinkUrl: r.LinkUrl ? String(r.LinkUrl) : null,
    LinkLabel: r.LinkLabel ? String(r.LinkLabel) : null,
    Tone: (String(r.Tone ?? 'dark') as PortalAnnouncement['Tone']) ?? 'dark',
    SortOrder: Number(r.SortOrder ?? 100),
  }));

  appCache.set(cacheKey, rows, 30_000);
  return rows;
}
