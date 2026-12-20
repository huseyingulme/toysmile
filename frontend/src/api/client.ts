import type { StockConflictDetail } from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  conflicts?: StockConflictDetail[];

  constructor(
    message: string,
    status: number,
    code?: string,
    conflicts?: StockConflictDetail[],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.conflicts = conflicts;
  }
}

/** Aynı GET isteği eşzamanlı yapılırsa tek isteğe indirir (katalog + görsel istekleri için). */
const inFlight = new Map<string, Promise<unknown>>();

/** API taban adresi. Boşsa istekler göreli (/api/...) gider.
 * Build zamanında VITE_API_BASE_URL ile mutlak adres verilebilir (ör. ofis tüneli). */
export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

/** Göreli /api yolunu taban adresle birleştirir; zaten mutlak olanı değiştirmez. */
export function apiUrl(path: string): string {
  if (!path || /^https?:\/\//i.test(path)) return path;
  if (!API_BASE) return path;
  return `${API_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** Çerez engellenen tarayıcılar (iOS Safari vb.) için token burada tutulur. */
const TOKEN_KEY = 'toysmile_auth_token';

export function setAuthToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* localStorage kapalıysa yoksay */
  }
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  // Token varsa Bearer olarak da gönder (çerez engellenirse oturum düşmesin).
  const storedToken = getAuthToken();
  if (storedToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${storedToken}`);
  }

  const method = (options.method || 'GET').toUpperCase();
  const cacheKey = method === 'GET' && !options.body ? path : null;

  const run = async (): Promise<T> => {
    const res = await fetch(apiUrl(path), {
      ...options,
      headers,
      credentials: 'include',
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(
        (data as { error?: string }).error || 'İşlem sırasında bir hata oluştu.',
        res.status,
        (data as { code?: string }).code,
        (data as { conflicts?: StockConflictDetail[] }).conflicts,
      );
    }
    return data as T;
  };

  if (cacheKey) {
    const existing = inFlight.get(cacheKey) as Promise<T> | undefined;
    if (existing) return existing;
    const promise = run().finally(() => inFlight.delete(cacheKey));
    inFlight.set(cacheKey, promise);
    return promise;
  }

  return run();
}

export function formatTRY(amount: number): string {
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatQty(value: number): string {
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(value);
}

export function formatDateTR(dateStr: string): string {
  if (!dateStr) return '-';
  const normalized = dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

export function formatDateShort(dateStr: string): string {
  if (!dateStr) return '-';
  const normalized = dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium' }).format(d);
}

export function formatNumberTR(value: number): string {
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(value);
}
