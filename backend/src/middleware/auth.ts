import type { NextFunction, Request, Response } from 'express';
import { getSafeUserById } from '../db/repository.js';
import type { SafeUser } from '../db/types.js';
import { verifyAuthToken } from '../utils/crypto.js';

export const AUTH_COOKIE_NAME = 'ramco_b2b_token';

declare global {
  namespace Express {
    interface Request {
      auth?: SafeUser;
    }
  }
}

export function extractToken(req: Request): string | null {
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length > 0) {
    return cookieToken;
  }
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekmektedir.' });
      return;
    }

    const payload = verifyAuthToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Oturumunuz geçersiz veya süresi dolmuş.' });
      return;
    }

    const user = await getSafeUserById(payload.uid);
    if (!user) {
      res.status(401).json({ error: 'Kullanıcı hesabı aktif değil veya bulunamadı.' });
      return;
    }

    req.auth = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireCustomer(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({ error: 'Giriş yapmanız gerekmektedir.' });
    return;
  }
  if (req.auth.Role !== 'customer' || !req.auth.CustomerCode) {
    res.status(403).json({
      error: 'Bu alan yalnızca yetkili müşteri hesapları içindir.',
    });
    return;
  }
  next();
}

/**
 * Yönetici hesaplarının da kataloğu (fiyatlı) görebilmesi için:
 * giriş yapmış herhangi bir kullanıcı (admin dahil) geçer; customer alanı
 * zorunlu değildir. Admin için CustomerCode yoksa fiyat listesi 1 kullanılır.
 */
export function requireAnyAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({ error: 'Giriş yapmanız gerekmektedir.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({ error: 'Giriş yapmanız gerekmektedir.' });
    return;
  }
  if (req.auth.Role !== 'admin') {
    res.status(403).json({ error: 'Bu işlem için yönetici yetkisi gereklidir.' });
    return;
  }
  next();
}
