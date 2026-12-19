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

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const method = (options.method || 'GET').toUpperCase();
  const cacheKey = method === 'GET' && !options.body ? path : null;

  const run = async (): Promise<T> => {
    const res = await fetch(path, {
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
