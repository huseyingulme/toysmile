import { Router } from 'express';
import { z } from 'zod';
import { getPool, sql } from '../db/mssql.js';
import { getSafeUserById, writeAuditLog } from '../db/repository.js';
import { AUTH_COOKIE_NAME, requireAuth } from '../middleware/auth.js';
import {
  generateResetToken,
  hashPassword,
  signAuthToken,
  verifyPassword,
} from '../utils/crypto.js';

export const authRouter = Router();

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Kullanıcı adı veya e-posta zorunludur.'),
  password: z.string().min(1, 'Şifre zorunludur.'),
  rememberMe: z.boolean().optional().default(false),
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz giriş bilgisi.' });
      return;
    }

    const { identifier, password, rememberMe } = parsed.data;
    const pool = await getPool();

    const userRes = await pool
      .request()
      .input('identifier', sql.NVarChar(150), identifier)
      .query(`
        SELECT TOP 1 UserID, PasswordHash, Role, CustomerCode, IsActive
        FROM dbo.B2B_Users
        WHERE LOWER(Username) = LOWER(@identifier) OR LOWER(Email) = LOWER(@identifier)
      `);

    const userRow = userRes.recordset[0] as
      | {
          UserID: number;
          PasswordHash: string;
          Role: 'customer' | 'admin';
          CustomerCode: string | null;
          IsActive: boolean;
        }
      | undefined;

    if (!userRow || !verifyPassword(password, userRow.PasswordHash)) {
      res.status(401).json({ error: 'Kullanıcı adı/e-posta veya şifre hatalı.' });
      return;
    }

    if (!userRow.IsActive) {
      res.status(403).json({ error: 'Hesabınız pasif durumdadır. Yönetici ile iletişime geçiniz.' });
      return;
    }

    const safeUser = await getSafeUserById(userRow.UserID);
    if (!safeUser) {
      res.status(403).json({ error: 'Bağlı cari hesap Mikro ERP tarafında pasif veya iptal edilmiş.' });
      return;
    }

    await pool
      .request()
      .input('userId', sql.Int, safeUser.UserID)
      .query('UPDATE dbo.B2B_Users SET LastLoginAt = SYSUTCDATETIME() WHERE UserID = @userId');
    safeUser.LastLoginAt = new Date().toISOString();

    const ttlSeconds = rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 24;
    const token = signAuthToken(
      { uid: safeUser.UserID, role: safeUser.Role, cid: safeUser.CustomerCode },
      ttlSeconds,
    );

    // API ayrı bir alan adında (tünel) çalıştığında istek cross-site olur;
    // tarayıcı bu durumda çerez göndermek için SameSite=None + Secure şart koşar.
    const crossSite = (process.env.CORS_ORIGIN || '').split(',').length > 1;
    res.cookie(AUTH_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: crossSite ? 'none' : 'lax',
      secure: crossSite || process.env.NODE_ENV === 'production',
      maxAge: ttlSeconds * 1000,
      path: '/',
    });

    await writeAuditLog({
      userId: safeUser.UserID,
      customerCode: safeUser.CustomerCode,
      action: 'USER_LOGIN',
      entityType: 'User',
      entityId: safeUser.Username,
      details: `rememberMe=${rememberMe}`,
    });

    // iOS Safari gibi cross-site çerezi engelleyen tarayıcılar için token
    // ayrıca gövdede döner; istemci Authorization: Bearer ile gönderir.
    res.json({ user: safeUser, token });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.auth });
});

const forgotSchema = z.object({
  identifier: z.string().trim().min(1, 'Kullanıcı adı veya e-posta giriniz.'),
});

authRouter.post('/forgot-password', async (req, res, next) => {
  try {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message });
      return;
    }

    const pool = await getPool();
    const userRes = await pool
      .request()
      .input('identifier', sql.NVarChar(150), parsed.data.identifier)
      .query(
        'SELECT TOP 1 UserID, Email, FullName FROM dbo.B2B_Users WHERE LOWER(Username) = LOWER(@identifier) OR LOWER(Email) = LOWER(@identifier)',
      );

    const user = userRes.recordset[0] as
      | { UserID: number; Email: string; FullName: string }
      | undefined;

    let demoResetToken: string | undefined;
    if (user) {
      const token = generateResetToken();
      await pool
        .request()
        .input('token', sql.NVarChar(100), token)
        .input('userId', sql.Int, user.UserID)
        .query(
          'INSERT INTO dbo.B2B_PasswordResets (Token, UserID, ExpiresAt) VALUES (@token, @userId, DATEADD(HOUR, 1, SYSUTCDATETIME()))',
        );

      await writeAuditLog({
        userId: user.UserID,
        action: 'PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.UserID,
        details: `Sıfırlama talebi oluşturuldu (${user.Email})`,
      });
      if (process.env.NODE_ENV !== 'production') {
        demoResetToken = token;
      }
    }

    res.json({
      message:
        'Eğer sistemde kayıtlı bir hesabınız varsa şifre sıfırlama bağlantısı oluşturulmuştur.',
      demoResetToken,
    });
  } catch (err) {
    next(err);
  }
});

const resetSchema = z.object({
  token: z.string().min(10, 'Geçersiz sıfırlama kodu.'),
  newPassword: z.string().min(6, 'Yeni şifre en az 6 karakter olmalıdır.'),
});

authRouter.post('/reset-password', async (req, res, next) => {
  try {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message });
      return;
    }

    const pool = await getPool();
    const resetRes = await pool
      .request()
      .input('token', sql.NVarChar(100), parsed.data.token)
      .query(`
        SELECT Token, UserID, ExpiresAt, UsedAt
        FROM dbo.B2B_PasswordResets
        WHERE Token = @token AND UsedAt IS NULL AND ExpiresAt > SYSUTCDATETIME()
      `);

    const resetRow = resetRes.recordset[0] as { Token: string; UserID: number } | undefined;
    if (!resetRow) {
      res.status(400).json({ error: 'Şifre sıfırlama kodu geçersiz veya süresi dolmuş.' });
      return;
    }

    const newHash = hashPassword(parsed.data.newPassword);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await tx
        .request()
        .input('hash', sql.NVarChar(300), newHash)
        .input('userId', sql.Int, resetRow.UserID)
        .query('UPDATE dbo.B2B_Users SET PasswordHash = @hash WHERE UserID = @userId');

      await tx
        .request()
        .input('token', sql.NVarChar(100), resetRow.Token)
        .query('UPDATE dbo.B2B_PasswordResets SET UsedAt = SYSUTCDATETIME() WHERE Token = @token');

      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }

    await writeAuditLog({
      userId: resetRow.UserID,
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: resetRow.UserID,
    });

    res.json({ message: 'Şifreniz başarıyla güncellendi. Yeni şifrenizle giriş yapabilirsiniz.' });
  } catch (err) {
    next(err);
  }
});
