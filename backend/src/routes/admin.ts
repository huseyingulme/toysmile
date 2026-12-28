import { Router } from 'express';
import * as XLSX from 'xlsx';
import { z } from 'zod';
import { getPool, sql } from '../db/mssql.js';
import {
  BusinessError,
  getAllOrdersForAdmin,
  getCustomersAdmin,
  getOrderById,
  getProductStockInfo,
  StockConflictError,
  updateOrderStatusAtomic,
  writeAuditLog,
} from '../db/repository.js';
import { ORDER_STATUSES } from '../db/types.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  clearProductImage,
  resolveProductImagesBatch,
  setManualProductImageFromBase64,
  setManualProductImageFromUrl,
} from '../services/barcodeImageService.js';
import {
  listCategories,
  remapAllProducts,
  setProductCategory,
  syncCategoriesFromMikro,
} from '../services/categoryService.js';
import { ensureProductTaxonomySynced } from '../services/taxonomyService.js';
import {
  getCariBakiyeler,
  getCariHareketler,
  getCekSenetler,
  getFinanceDetail,
  getFinanceOverview,
  getFinanceSummary,
  getStokHareketler,
  type FinanceScope,
} from '../services/mikroFinanceService.js';
import { invalidateCatalogCaches } from '../utils/cache.js';
import { hashPassword } from '../utils/crypto.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

/** Mikro finans ekranları (cari hareket, tahsilat/tediye, satış/alış) yalnızca
 *  bu kullanıcı adına açıktır; diğer yöneticiler 403 alır. */
const FINANCE_ONLY_USERNAME = (process.env.FINANCE_ONLY_USERNAME || 'huseyin').toLocaleLowerCase('tr');
function financeAllowed(username: string): boolean {
  const u = username.toLocaleLowerCase('tr');
  return FINANCE_ONLY_USERNAME.split(',').map((x) => x.trim()).includes(u);
}

function requireFinanceAccess(req: import('express').Request, res: import('express').Response, next: import('express').NextFunction): void {
  if (!financeAllowed(String(req.auth?.Username ?? ''))) {
    res.status(403).json({ error: 'Bu ekran yalnızca yetkili kullanıcıya açıktır.' });
    return;
  }
  next();
}

adminRouter.get('/overview', async (_req, res, next) => {
  try {
    const pool = await getPool();
    const metricsRes = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.B2B_Orders) AS totalOrders,
        (SELECT COUNT(*) FROM dbo.B2B_Orders WHERE CAST(CreatedAt AS DATE) = CAST(SYSUTCDATETIME() AS DATE)) AS todayOrders,
        (SELECT COUNT(*) FROM dbo.B2B_Orders WHERE Status IN (N'Sipariş alındı', N'Onay bekliyor')) AS pendingOrders,
        (SELECT COALESCE(SUM(GrandTotal), 0) FROM dbo.B2B_Orders WHERE Status <> N'İptal edildi') AS totalRevenue,
        (SELECT COALESCE(SUM(GrandTotal), 0) FROM dbo.B2B_Orders WHERE CAST(CreatedAt AS DATE) = CAST(SYSUTCDATETIME() AS DATE) AND Status <> N'İptal edildi') AS todayRevenue,
        (SELECT COUNT(*) FROM dbo.CARI_HESAPLAR c LEFT JOIN dbo.B2B_CustomerSettings cs ON cs.CustomerCode = c.cari_kod WHERE c.cari_iptal = 0 AND COALESCE(cs.B2BActive, 1) = 1) AS activeCustomers,
        (SELECT COUNT(*) FROM dbo.STOKLAR WHERE sto_iptal = 0 AND sto_pasif_fl = 0) AS activeProducts
    `);

    const lowStockRes = await pool.request().query(`
      WITH StockBalance AS (
        SELECT sho_StokKodu, SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
        FROM dbo.STOK_HAREKETLERI_OZET
        GROUP BY sho_StokKodu
      )
      SELECT TOP 12
        s.sto_kod AS ProductCode,
        s.sto_isim AS ProductName,
        CAST(FLOOR(COALESCE(sb.MikroStock, 0)) AS INT) AS StockQuantity,
        COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit
      FROM dbo.STOKLAR s
      INNER JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
      WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0 AND sb.MikroStock > 0 AND sb.MikroStock <= 10
      ORDER BY sb.MikroStock ASC, s.sto_kod ASC
    `);

    const recentOrders = (await getAllOrdersForAdmin()).slice(0, 6);

    // Kategori dağılımı kalitesi: 15 kategorinin dışında kaç ürün "Genel"de kaldı?
    const categoryHealthRes = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.B2B_ProductCategoryMap m
          INNER JOIN dbo.B2B_Categories c ON c.CategoryID = m.CategoryID
          INNER JOIN dbo.STOKLAR s ON s.sto_kod = m.ProductCode
          WHERE c.Name = N'Genel' AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0) AS unassignedProducts,
        (SELECT COUNT(*) FROM dbo.STOKLAR s
          WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
            AND NOT EXISTS (SELECT 1 FROM dbo.B2B_ProductCategoryMap m WHERE m.ProductCode = s.sto_kod)) AS unmappedProducts,
        (SELECT COUNT(*) FROM dbo.B2B_ProductSettings WHERE B2BActive = 0) AS closedProducts,
        (SELECT COUNT(*) FROM dbo.B2B_Announcements WHERE IsActive = 1) AS activeAnnouncements
    `);

    res.json({
      metrics: metricsRes.recordset[0],
      lowStockProducts: lowStockRes.recordset,
      recentOrders,
      health: categoryHealthRes.recordset[0],
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/orders', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const orders = await getAllOrdersForAdmin(status);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

const statusUpdateSchema = z.object({
  status: z.enum(ORDER_STATUSES),
});

adminRouter.patch('/orders/:id/status', async (req, res, next) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Geçersiz sipariş ID.' });
    return;
  }

  const parsed = statusUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Geçersiz sipariş durumu.' });
    return;
  }

  try {
    const updated = await updateOrderStatusAtomic(orderId, parsed.data.status, req.auth!.UserID);
    res.json({ order: updated });
  } catch (err) {
    if (err instanceof StockConflictError) {
      res.status(409).json({ error: err.message, conflicts: err.details });
      return;
    }
    if (err instanceof BusinessError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    next(err);
  }
});

// Sipariş silme (yönetici): kalemler ON DELETE CASCADE ile birlikte silinir.
// Silme geri alınamaz; audit log'a sipariş numarası ve tutarı yazılır.
adminRouter.delete('/orders/:id', async (req, res, next) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Geçersiz sipariş ID.' });
    return;
  }

  try {
    const pool = await getPool();
    const foundRes = await pool
      .request()
      .input('id', sql.Int, orderId)
      .query(
        'SELECT OrderID, OrderNumber, CustomerCode, CustomerName, Status, GrandTotal FROM dbo.B2B_Orders WHERE OrderID = @id',
      );
    const order = foundRes.recordset[0] as
      | {
          OrderID: number;
          OrderNumber: string;
          CustomerCode: string;
          CustomerName: string;
          Status: string;
          GrandTotal: number;
        }
      | undefined;
    if (!order) {
      res.status(404).json({ error: 'Sipariş bulunamadı.' });
      return;
    }

    await pool.request().input('id', sql.Int, orderId).query('DELETE FROM dbo.B2B_Orders WHERE OrderID = @id');

    await writeAuditLog({
      userId: req.auth!.UserID,
      customerCode: order.CustomerCode,
      action: 'ORDER_DELETED',
      entityType: 'Order',
      entityId: order.OrderNumber,
      details: `${order.CustomerName} · ${order.Status} · ${Number(order.GrandTotal).toFixed(2)} TRY`,
    });

    res.json({ ok: true, orderId });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Mikro finans ekranları (yalnızca yetkili kullanıcı: FINANCE_ONLY_USERNAME)
// ---------------------------------------------------------------------------

/** Kullanıcının finans ekranlarına erişimi var mı? (frontend sekmeyi buna göre gösterir) */
adminRouter.get('/finance/access', (req, res) => {
  res.json({ allowed: financeAllowed(String(req.auth?.Username ?? '')) });
});

adminRouter.get('/finance/summary', requireFinanceAccess, async (_req, res, next) => {
  try {
    res.json(await getFinanceSummary());
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/finance/cek-senetler', requireFinanceAccess, async (req, res, next) => {
  try {
    const q = req.query;
    res.json(
      await getCekSenetler({
        search: typeof q.search === 'string' ? q.search.trim() : '',
        page: Math.max(1, Number(q.page || 1)),
        pageSize: Math.min(200, Math.max(1, Number(q.pageSize || 25))),
      }),
    );
  } catch (err) {
    next(err);
  }
});

/** Mikro "her şey" paneli: KPI'lar, evrak tipleri, aylık akış, KDV, kasa/banka. */
adminRouter.get('/finance/overview', requireFinanceAccess, async (_req, res, next) => {
  try {
    res.json(await getFinanceOverview());
  } catch (err) {
    next(err);
  }
});

function financeQuery(req: import('express').Request) {
  const q = req.query;
  const scopeRaw = typeof q.scope === 'string' ? q.scope : 'all';
  const scope: FinanceScope = (
    ['all', 'sales', 'purchases', 'collections', 'payments'] as FinanceScope[]
  ).includes(scopeRaw as FinanceScope)
    ? (scopeRaw as FinanceScope)
    : 'all';
  return {
    scope,
    search: typeof q.search === 'string' ? q.search.trim() : '',
    from: typeof q.from === 'string' && q.from ? q.from : null,
    to: typeof q.to === 'string' && q.to ? q.to : null,
    customerCode: typeof q.customerCode === 'string' && q.customerCode ? q.customerCode : null,
    page: Math.max(1, Number(q.page || 1)),
    pageSize: Math.min(200, Math.max(1, Number(q.pageSize || 25))),
  };
}

adminRouter.get('/finance/cari-hareketler', requireFinanceAccess, async (req, res, next) => {
  try {
    res.json(await getCariHareketler(financeQuery(req)));
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/finance/cari-hareket-detay', requireFinanceAccess, async (req, res, next) => {
  try {
    const q = req.query;
    const detail = await getFinanceDetail({
      customerCode: String(q.customerCode ?? ''),
      evrakTip: Number(q.evrakTip ?? 0),
      evrakNo: String(q.evrakNo ?? ''),
      date: String(q.date ?? ''),
    });
    if (!detail) {
      res.status(404).json({ error: 'Hareket bulunamadı.' });
      return;
    }
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/finance/cari-bakiyeler', requireFinanceAccess, async (req, res, next) => {
  try {
    const q = req.query;
    res.json(
      await getCariBakiyeler({
        search: typeof q.search === 'string' ? q.search.trim() : '',
        sort: q.sort === 'credit' ? 'credit' : 'debit',
        page: Math.max(1, Number(q.page || 1)),
        pageSize: Math.min(200, Math.max(1, Number(q.pageSize || 25))),
      }),
    );
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/finance/stok-hareketler', requireFinanceAccess, async (req, res, next) => {
  try {
    const q = req.query;
    const direction = q.direction === 'in' || q.direction === 'out' ? q.direction : 'all';
    res.json(
      await getStokHareketler({
        search: typeof q.search === 'string' ? q.search.trim() : '',
        from: typeof q.from === 'string' && q.from ? q.from : null,
        to: typeof q.to === 'string' && q.to ? q.to : null,
        direction,
        page: Math.max(1, Number(q.page || 1)),
        pageSize: Math.min(200, Math.max(1, Number(q.pageSize || 25))),
      }),
    );
  } catch (err) {
    next(err);
  }
});

// Mikro CARI_HESAPLAR listesi + B2B aktiflik ve fiyat listesi yönetimi
adminRouter.get('/customers', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const pool = await getPool();
    const [customers, listsRes] = await Promise.all([
      getCustomersAdmin(search),
      pool
        .request()
        .query('SELECT sfl_sirano AS PriceListNo, sfl_aciklama AS PriceListName FROM dbo.STOK_SATIS_FIYAT_LISTE_TANIMLARI ORDER BY sfl_sirano'),
    ]);
    res.json({ customers, priceLists: listsRes.recordset });
  } catch (err) {
    next(err);
  }
});

const customerSettingSchema = z.object({
  PriceListNo: z.number().int().positive().nullable().optional(),
  B2BActive: z.boolean().optional(),
});

adminRouter.put('/customers/:code', async (req, res, next) => {
  try {
    const customerCode = req.params.code.trim();
    const parsed = customerSettingSchema.safeParse(req.body);
    if (!customerCode || !parsed.success) {
      res.status(400).json({ error: 'Geçersiz cari ayar verisi.' });
      return;
    }

    const pool = await getPool();
    const existingRes = await pool
      .request()
      .input('code', sql.NVarChar(50), customerCode)
      .query('SELECT cari_satis_fk FROM dbo.CARI_HESAPLAR WHERE cari_kod = @code AND cari_iptal = 0');

    if (existingRes.recordset.length === 0) {
      res.status(404).json({ error: 'Mikro cari hesabı bulunamadı.' });
      return;
    }

    const currSettingsRes = await pool
      .request()
      .input('code', sql.NVarChar(50), customerCode)
      .query('SELECT PriceListNo, B2BActive FROM dbo.B2B_CustomerSettings WHERE CustomerCode = @code');
    const curr = currSettingsRes.recordset[0];

    const nextListNo =
      parsed.data.PriceListNo !== undefined
        ? parsed.data.PriceListNo
        : curr?.PriceListNo ?? existingRes.recordset[0].cari_satis_fk;
    const nextActive =
      parsed.data.B2BActive !== undefined
        ? parsed.data.B2BActive
        : curr ? Boolean(curr.B2BActive) : true;

    await pool
      .request()
      .input('code', sql.NVarChar(50), customerCode)
      .input('listNo', sql.Int, nextListNo ?? null)
      .input('active', sql.Bit, nextActive ? 1 : 0)
      .query(`
        MERGE dbo.B2B_CustomerSettings AS target
        USING (SELECT @code AS CustomerCode) AS src
        ON target.CustomerCode = src.CustomerCode
        WHEN MATCHED THEN
          UPDATE SET PriceListNo = @listNo, B2BActive = @active, UpdatedAt = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (CustomerCode, PriceListNo, B2BActive) VALUES (@code, @listNo, @active);
      `);

    await writeAuditLog({
      userId: req.auth!.UserID,
      customerCode,
      action: 'CUSTOMER_B2B_SETTINGS_UPDATED',
      entityType: 'Customer',
      entityId: customerCode,
      details: `Liste: ${nextListNo}, Aktif: ${nextActive}`,
    });
    invalidateCatalogCaches();

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Müşteriye özel fiyat listeleri (Mikro fiyat listeleri + B2B özel müşteri fiyatı, sayfalı)
adminRouter.get('/prices', async (req, res, next) => {
  try {
    const customerCode = typeof req.query.customerCode === 'string' ? req.query.customerCode : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 20)));
    const offset = (page - 1) * pageSize;

    const pool = await getPool();
    const customers = await getCustomersAdmin('');
    const selectedCustomer =
      customers.find((c) => c.CustomerCode === customerCode) || customers[0];

    if (!selectedCustomer) {
      res.json({ customers: [], items: [], total: 0, page: 1, totalPages: 1 });
      return;
    }

    const itemsRes = await pool
      .request()
      .input('customerCode', sql.NVarChar(50), selectedCustomer.CustomerCode)
      .input('listNo', sql.Int, selectedCustomer.PriceListNo || 2)
      .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize)
      .query(`
        SELECT
          s.sto_kod AS ProductCode,
          s.sto_isim AS ProductName,
          COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
          CAST(COALESCE(fl1.sfiyat_fiyati, 0) AS FLOAT) AS List1Price,
          CAST(COALESCE(fl2.sfiyat_fiyati, 0) AS FLOAT) AS List2Price,
          CAST(COALESCE(fl_cust.sfiyat_fiyati, fl1.sfiyat_fiyati, 0) AS FLOAT) AS MikroAssignedPrice,
          CAST(cp.CustomerPrice AS FLOAT) AS CustomOverridePrice,
          CAST(COALESCE(cp.CustomerPrice, fl_cust.sfiyat_fiyati, fl1.sfiyat_fiyati, 0) AS FLOAT) AS EffectivePrice,
          COUNT(*) OVER() AS TotalCount
        FROM dbo.STOKLAR s
        LEFT JOIN dbo.B2B_CustomerPrices cp ON cp.CustomerCode = @customerCode AND cp.ProductCode = s.sto_kod
        LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl1 ON fl1.sfiyat_stokkod = s.sto_kod AND fl1.sfiyat_listesirano = 1 AND fl1.sfiyat_iptal = 0
        LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl2 ON fl2.sfiyat_stokkod = s.sto_kod AND fl2.sfiyat_listesirano = 2 AND fl2.sfiyat_iptal = 0
        LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_cust ON fl_cust.sfiyat_stokkod = s.sto_kod AND fl_cust.sfiyat_listesirano = @listNo AND fl_cust.sfiyat_iptal = 0
        WHERE s.sto_iptal = 0
          AND s.sto_pasif_fl = 0
          AND (@search = '' OR s.sto_kod LIKE @search OR s.sto_isim LIKE @search)
        ORDER BY
          CASE WHEN cp.CustomerPrice IS NOT NULL THEN 0 ELSE 1 END,
          s.sto_kod ASC
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `);

    const rows = itemsRes.recordset;
    const total = rows.length > 0 ? Number(rows[0].TotalCount) : 0;

    res.json({
      customers: customers.slice(0, 100),
      selectedCustomer,
      items: rows.map(({ TotalCount: _t, ...r }) => r),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (err) {
    next(err);
  }
});

const priceUpdateSchema = z.object({
  updates: z
    .array(
      z.object({
        customerCode: z.string().trim().min(1),
        productCode: z.string().trim().min(1),
        customerPrice: z.number().min(0).nullable(),
      }),
    )
    .min(1),
});

adminRouter.put('/prices', async (req, res, next) => {
  const parsed = priceUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Geçersiz fiyat listesi verisi.' });
    return;
  }

  try {
    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (const u of parsed.data.updates) {
        if (u.customerPrice === null) {
          await tx
            .request()
            .input('c', sql.NVarChar(50), u.customerCode)
            .input('p', sql.NVarChar(50), u.productCode)
            .query('DELETE FROM dbo.B2B_CustomerPrices WHERE CustomerCode = @c AND ProductCode = @p');
        } else {
          await tx
            .request()
            .input('c', sql.NVarChar(50), u.customerCode)
            .input('p', sql.NVarChar(50), u.productCode)
            .input('price', sql.Decimal(18, 2), Math.round(u.customerPrice * 100) / 100)
            .query(`
              MERGE dbo.B2B_CustomerPrices AS target
              USING (SELECT @c AS CustomerCode, @p AS ProductCode) AS src
              ON target.CustomerCode = src.CustomerCode AND target.ProductCode = src.ProductCode
              WHEN MATCHED THEN
                UPDATE SET CustomerPrice = @price, UpdatedAt = SYSUTCDATETIME()
              WHEN NOT MATCHED THEN
                INSERT (CustomerCode, ProductCode, CustomerPrice, Currency) VALUES (@c, @p, @price, 'TRY');
            `);
        }
      }
      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }

    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'CUSTOMER_PRICES_UPDATED',
      entityType: 'CustomerPrices',
      details: `${parsed.data.updates.length} özel müşteri fiyatı güncellendi.`,
    });
    invalidateCatalogCaches();

    res.json({ ok: true, updatedCount: parsed.data.updates.length });
  } catch (err) {
    next(err);
  }
});

// Stok kontrolü (Mikro STOKLAR + STOK_HAREKETLERI_OZET + B2B Rezerve + B2B Ayar)
adminRouter.get('/stock', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    // 'closed': yalnız satışa kapalı ürünler (B2B_ProductSettings.B2BActive = 0)
    const saleFilter =
      req.query.sale === 'closed' || req.query.sale === 'active' ? req.query.sale : 'all';
    // 'missing' = 'category' (kategorisi belirlenmemiş) | 'brand' (markası belirlenmemiş)
    const missing =
      req.query.missing === 'category' || req.query.missing === 'brand' ? req.query.missing : '';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize || 20)));
    const offset = (page - 1) * pageSize;

    const pool = await getPool();
    const resDb = await pool
      .request()
      .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
      .input('saleFilter', sql.NVarChar(20), saleFilter)
      .input('missing', sql.NVarChar(20), missing)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize)
      .query(`
        WITH StockBalance AS (
          SELECT sho_StokKodu, SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
          FROM dbo.STOK_HAREKETLERI_OZET
          GROUP BY sho_StokKodu
        ),
        Reserved AS (
          SELECT oi.ProductCode, SUM(oi.Quantity) AS ReservedQty
          FROM dbo.B2B_OrderItems oi
          INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
          WHERE o.Status IN (N'Sipariş alındı', N'Onay bekliyor', N'Onaylandı', N'Hazırlanıyor')
          GROUP BY oi.ProductCode
        )
        SELECT
          s.sto_kod AS ProductCode,
          s.sto_isim AS ProductName,
          COALESCE(cc.Name, NULLIF(LTRIM(RTRIM(s.sto_kategori_kodu)), ''), N'Genel') AS Category,
          COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
          CAST(CASE WHEN pcm.IsManual = 1 THEN 1 ELSE 0 END AS BIT) AS IsCategoryManual,
          CAST(CASE WHEN pb.IsManual = 1 THEN 1 ELSE 0 END AS BIT) AS IsBrandManual,
          tx.AutoCategory AS AutoCategory,
          tx.AutoBrand AS AutoBrand,
          COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
          CAST(FLOOR(COALESCE(sb.MikroStock, 0)) AS INT) AS MikroStock,
          CAST(COALESCE(rv.ReservedQty, 0) AS INT) AS ReservedQty,
          CAST(COALESCE(ps.StockAdjustment, 0) AS INT) AS StockAdjustment,
          CASE
            WHEN (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
              THEN CAST(FLOOR(COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) AS INT)
            ELSE 0
          END AS AvailableStock,
          CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS B2BActive,
          ps.InactiveReason,
          (SELECT TOP 1 b.bar_kodu FROM dbo.BARKOD_TANIMLARI b
             WHERE b.bar_stokkodu = s.sto_kod AND b.bar_iptal = 0
             ORDER BY b.bar_birimpntr ASC, b.bar_kodu ASC) AS Barcode,
          COUNT(*) OVER() AS TotalCount
        FROM dbo.STOKLAR s
        LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID
        LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
        LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
        LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
        WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
          AND (
            @saleFilter = 'all'
            -- 'closed' = satışta olmayanlar: B2B'de kapatılmış YA DA Mikro stoğu 0/eksi
            OR (@saleFilter = 'closed'
                AND (COALESCE(ps.B2BActive, 1) = 0
                     OR (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) <= 0))
            -- 'active' = satışta olanlar: B2B'de açık VE stoğu var
            OR (@saleFilter = 'active'
                AND COALESCE(ps.B2BActive, 1) = 1
                AND (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) > 0)
          )
          AND (@search = '' OR s.sto_kod LIKE @search OR s.sto_isim LIKE @search)
          -- Kategorisi belirlenmemiş: elle kategori atanmamış ya da 'Genel' kategorisine düşmüş
          AND (@missing <> 'category'
               OR (pcm.CategoryID IS NULL
                   OR LTRIM(RTRIM(COALESCE(cc.Name, ''))) IN ('Genel', N'Genel Oyuncak')))
          -- Markası belirlenmemiş: manuel marka yok ve otomatik marka 'Diğer Markalar'/boş
          AND (@missing <> 'brand'
               OR (pb.ProductCode IS NULL
                   AND (tx.AutoBrand IS NULL OR LTRIM(RTRIM(tx.AutoBrand)) IN ('', N'Diğer Markalar', N'Diğer'))))
        ORDER BY
          CASE WHEN COALESCE(sb.MikroStock, 0) > 0 THEN 0 ELSE 1 END,
          s.sto_kod ASC
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `);

    const rows = resDb.recordset;
    const total = rows.length > 0 ? Number(rows[0].TotalCount) : 0;
    res.json({
      products: rows.map(({ TotalCount: _t, ...r }) => r),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (err) {
    next(err);
  }
});

// Stok & Ürün listesini Excel (.xlsx) olarak dışa aktarır.
// sale=active → satışta olanlar, sale=closed → satışta olmayanlar, sale=all → tümü.
// Sayfalama yoktur: filtrenin tamamı tek dosyaya yazılır.
adminRouter.get('/stock/export', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const saleFilter =
      req.query.sale === 'closed' || req.query.sale === 'active' ? req.query.sale : 'all';
    const missing =
      req.query.missing === 'category' || req.query.missing === 'brand' ? req.query.missing : '';

    const pool = await getPool();
    const resDb = await pool
      .request()
      .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
      .input('saleFilter', sql.NVarChar(20), saleFilter)
      .input('missing', sql.NVarChar(20), missing)
      .query(`
        WITH StockBalance AS (
          SELECT sho_StokKodu, SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
          FROM dbo.STOK_HAREKETLERI_OZET
          GROUP BY sho_StokKodu
        ),
        Reserved AS (
          SELECT oi.ProductCode, SUM(oi.Quantity) AS ReservedQty
          FROM dbo.B2B_OrderItems oi
          INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
          WHERE o.Status IN (N'Sipariş alındı', N'Onay bekliyor', N'Onaylandı', N'Hazırlanıyor')
          GROUP BY oi.ProductCode
        )
        SELECT
          s.sto_kod AS ProductCode,
          s.sto_isim AS ProductName,
          COALESCE(cc.Name, NULLIF(LTRIM(RTRIM(s.sto_kategori_kodu)), ''), N'Genel') AS Category,
          COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
          COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
          CAST(FLOOR(COALESCE(sb.MikroStock, 0)) AS INT) AS MikroStock,
          CAST(COALESCE(rv.ReservedQty, 0) AS INT) AS ReservedQty,
          CAST(COALESCE(ps.StockAdjustment, 0) AS INT) AS StockAdjustment,
          CASE
            WHEN (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
              THEN CAST(FLOOR(COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) AS INT)
            ELSE 0
          END AS AvailableStock,
          CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS B2BActive,
          ps.InactiveReason,
          (SELECT TOP 1 b.bar_kodu FROM dbo.BARKOD_TANIMLARI b
             WHERE b.bar_stokkodu = s.sto_kod AND b.bar_iptal = 0
             ORDER BY b.bar_birimpntr ASC, b.bar_kodu ASC) AS Barcode
        FROM dbo.STOKLAR s
        LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID
        LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
        LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
        LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
        WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
          AND (
            @saleFilter = 'all'
            OR (@saleFilter = 'closed'
                AND (COALESCE(ps.B2BActive, 1) = 0
                     OR (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) <= 0))
            OR (@saleFilter = 'active'
                AND COALESCE(ps.B2BActive, 1) = 1
                AND (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) > 0)
          )
          AND (@search = '' OR s.sto_kod LIKE @search OR s.sto_isim LIKE @search)
          AND (@missing <> 'category'
               OR (pcm.CategoryID IS NULL
                   OR LTRIM(RTRIM(COALESCE(cc.Name, ''))) IN ('Genel', N'Genel Oyuncak')))
          AND (@missing <> 'brand'
               OR (pb.ProductCode IS NULL
                   AND (tx.AutoBrand IS NULL OR LTRIM(RTRIM(tx.AutoBrand)) IN ('', N'Diğer Markalar', N'Diğer'))))
        ORDER BY
          CASE WHEN COALESCE(sb.MikroStock, 0) > 0 THEN 0 ELSE 1 END,
          s.sto_kod ASC
      `);

    const rows = resDb.recordset as Array<Record<string, unknown>>;
    const data = rows.map((r) => ({
      'Ürün Kodu': String(r.ProductCode ?? ''),
      'Ürün Adı': String(r.ProductName ?? ''),
      Kategori: String(r.Category ?? ''),
      Marka: String(r.Brand ?? ''),
      Barkod: String(r.Barcode ?? ''),
      Birim: String(r.Unit ?? ''),
      'Mikro Stok': Number(r.MikroStock ?? 0),
      Rezerve: Number(r.ReservedQty ?? 0),
      Düzeltme: Number(r.StockAdjustment ?? 0),
      'Kullanılabilir Stok': Number(r.AvailableStock ?? 0),
      'B2B Açık': r.B2BActive ? 'Evet' : 'Hayır',
      'Stokta Var': Number(r.MikroStock ?? 0) + Number(r.StockAdjustment ?? 0) > 0 ? 'Evet' : 'Hayır',
      'Satışta mı': r.B2BActive && Number(r.MikroStock ?? 0) + Number(r.StockAdjustment ?? 0) > 0 ? 'Evet' : 'Hayır',
      'Satış Kapalı Nedeni': String(r.InactiveReason ?? ''),
    }));

    const sheet = XLSX.utils.json_to_sheet(data);
    sheet['!cols'] = [
      { wch: 18 },
      { wch: 42 },
      { wch: 22 },
      { wch: 22 },
      { wch: 16 },
      { wch: 8 },
      { wch: 12 },
      { wch: 10 },
      { wch: 10 },
      { wch: 18 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 28 },
    ];
    const wb = XLSX.utils.book_new();
    const sheetName = saleFilter === 'active' ? 'Satışta Olanlar' : saleFilter === 'closed' ? 'Satışta Olmayanlar' : 'Tüm Ürünler';
    XLSX.utils.book_append_sheet(wb, sheet, sheetName);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const stamp = new Date().toISOString().slice(0, 10);
    const suffix = saleFilter === 'active' ? 'satista-olanlar' : saleFilter === 'closed' ? 'satista-olmayanlar' : 'tum-urunler';
    const filename = `stok-urun-${suffix}-${stamp}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
  } catch (err) {
    next(err);
  }
});

const stockSettingSchema = z.object({
  stockAdjustment: z.number().int().optional(),
  b2bActive: z.boolean().optional(),
  inactiveReason: z.string().trim().max(300).nullable().optional(),
});

adminRouter.patch('/stock/:productCode', async (req, res, next) => {
  try {
    const productCode = req.params.productCode.trim();
    const parsed = stockSettingSchema.safeParse(req.body);
    if (!productCode || !parsed.success) {
      res.status(400).json({ error: 'Geçersiz stok ayar verisi.' });
      return;
    }

    const pool = await getPool();
    const currRes = await pool
      .request()
      .input('code', sql.NVarChar(50), productCode)
      .query('SELECT B2BActive, StockAdjustment, InactiveReason FROM dbo.B2B_ProductSettings WHERE ProductCode = @code');
    const curr = currRes.recordset[0];

    const nextActive =
      parsed.data.b2bActive !== undefined ? parsed.data.b2bActive : curr ? Boolean(curr.B2BActive) : true;
    const nextAdj =
      parsed.data.stockAdjustment !== undefined
        ? parsed.data.stockAdjustment
        : curr ? Number(curr.StockAdjustment) : 0;
    const nextReason =
      parsed.data.inactiveReason !== undefined
        ? parsed.data.inactiveReason
        : nextActive
          ? null
          : curr?.InactiveReason ?? null;

    await pool
      .request()
      .input('code', sql.NVarChar(50), productCode)
      .input('active', sql.Bit, nextActive ? 1 : 0)
      .input('adj', sql.Int, nextAdj)
      .input('reason', sql.NVarChar(300), nextReason)
      .query(`
        MERGE dbo.B2B_ProductSettings AS target
        USING (SELECT @code AS ProductCode) AS src
        ON target.ProductCode = src.ProductCode
        WHEN MATCHED THEN
          UPDATE SET B2BActive = @active, StockAdjustment = @adj, InactiveReason = @reason, UpdatedAt = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (ProductCode, B2BActive, StockAdjustment, InactiveReason) VALUES (@code, @active, @adj, @reason);
      `);

    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'B2B_STOCK_SETTING_UPDATED',
      entityType: 'Product',
      entityId: productCode,
      details: `B2BActive=${nextActive}, StockAdjustment=${nextAdj}${nextReason ? `, Sebep=${nextReason}` : ''}`,
    });
    invalidateCatalogCaches();

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

function bitToBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
  if (Buffer.isBuffer(value)) return value.length > 0 && value[0] !== 0;
  return false;
}

// Kullanıcılar
adminRouter.get('/users', async (req, res, next) => {
  try {
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const pool = await getPool();
    const usersRes = await pool.request().query(`
      SELECT
        u.UserID, u.Username, u.Email, u.FullName, u.Role,
        u.CustomerCode, u.IsActive, u.LastLoginAt, u.CreatedAt,
        LTRIM(RTRIM(CONCAT(c.cari_unvan1, ' ', c.cari_unvan2))) AS CustomerName
      FROM dbo.B2B_Users u
      LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = u.CustomerCode
      ORDER BY
        CASE WHEN u.Role <> N'admin' AND u.IsActive = 0 THEN 0 ELSE 1 END,
        u.CreatedAt DESC,
        u.UserID DESC
    `);
    const all = (usersRes.recordset as Array<Record<string, unknown>>).map((row) => {
      const code = typeof row.CustomerCode === 'string' ? row.CustomerCode.trim() : '';
      return {
        ...row,
        CustomerCode: code || null,
        CustomerName: typeof row.CustomerName === 'string' && row.CustomerName.trim() ? row.CustomerName.trim() : null,
        IsActive: bitToBool(row.IsActive),
      };
    });
    // Başvuru: müşteri hesabı pasif. Onay, cari bağlanınca aktif eder.
    const isPending = (u: { Role?: unknown; IsActive?: boolean }) =>
      u.Role !== 'admin' && !u.IsActive;
    const pendingCount = all.filter(isPending).length;
    const users =
      scope === 'pending' ? all.filter(isPending) : scope === 'active' ? all.filter((u) => !isPending(u)) : all;
    res.json({ users, pendingCount, totalCount: all.length });
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  Username: z.string().trim().min(3).max(50),
  Email: z.string().trim().email(),
  FullName: z.string().trim().min(2).max(120),
  Password: z.string().min(6),
  Role: z.enum(['customer', 'admin']),
  CustomerCode: z.string().trim().nullable().optional(),
  IsActive: z.boolean().optional().default(true),
});

adminRouter.post('/users', async (req, res, next) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz kullanıcı verisi.' });
    return;
  }

  const d = parsed.data;
  // Müşteri hesabı cari seçilmeden de açılabilir: bu durumda "bekleyen" olarak
  // kaydedilir, yönetici Bekleyen Kullanıcılar bölümünden cari bağlayıp onaylar.

  try {
    const pool = await getPool();
    const insertRes = await pool
      .request()
      .input('username', sql.NVarChar(100), d.Username)
      .input('email', sql.NVarChar(150), d.Email)
      .input('fullName', sql.NVarChar(200), d.FullName)
      .input('hash', sql.NVarChar(300), hashPassword(d.Password))
      .input('role', sql.NVarChar(20), d.Role)
      .input('customerCode', sql.NVarChar(50), d.Role === 'customer' ? d.CustomerCode ?? null : null)
      // Cari bağlı değilse müşteri hesabı "bekleyen" olarak açılır (pasif).
      .input('active', sql.Bit, d.Role === 'customer' && !d.CustomerCode ? 0 : d.IsActive ? 1 : 0)
      .query(`
        INSERT INTO dbo.B2B_Users (Username, Email, FullName, PasswordHash, Role, CustomerCode, IsActive)
        OUTPUT INSERTED.UserID
        VALUES (@username, @email, @fullName, @hash, @role, @customerCode, @active)
      `);

    await writeAuditLog({
      userId: req.auth!.UserID,
      customerCode: d.CustomerCode ?? null,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: d.Username,
      details: `Rol: ${d.Role}`,
    });

    res.status(201).json({ userId: insertRes.recordset[0].UserID });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Kullanıcı adı veya e-posta zaten kayıtlı.' });
      return;
    }
    next(err);
  }
});

const updateUserSchema = z.object({
  Username: z.string().trim().min(3).max(50).optional(),
  Email: z.string().trim().email().optional(),
  FullName: z.string().trim().min(2).max(120).optional(),
  Role: z.enum(['customer', 'admin']).optional(),
  CustomerCode: z.string().trim().nullable().optional(),
  IsActive: z.boolean().optional(),
  NewPassword: z.string().min(6).optional(),
});

adminRouter.patch('/users/:id', async (req, res, next) => {
  const userId = Number(req.params.id);
  const parsed = updateUserSchema.safeParse(req.body);
  if (!Number.isInteger(userId) || !parsed.success) {
    res.status(400).json({ error: 'Geçersiz kullanıcı güncelleme bilgisi.' });
    return;
  }

  try {
    const pool = await getPool();
    const existingRes = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT * FROM dbo.B2B_Users WHERE UserID = @id');

    const existing = existingRes.recordset[0];
    if (!existing) {
      res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
      return;
    }

    const nextRole = parsed.data.Role ?? existing.Role;
    const nextCustomerCode =
      nextRole === 'admin'
        ? null
        : parsed.data.CustomerCode !== undefined
          ? parsed.data.CustomerCode
          : existing.CustomerCode;

    const nextActive =
      parsed.data.IsActive !== undefined ? parsed.data.IsActive : Boolean(existing.IsActive);
    const nextFullName = parsed.data.FullName ?? existing.FullName;
    const nextUsername = parsed.data.Username ?? existing.Username;
    const nextEmail = parsed.data.Email ?? existing.Email;

    // Kullanıcı adı / e-posta başka bir hesapta kullanılıyor mu?
    const dupeRes = await pool
      .request()
      .input('id', sql.Int, userId)
      .input('username', sql.NVarChar(100), nextUsername)
      .input('email', sql.NVarChar(150), nextEmail)
      .query(`
        SELECT TOP 1 Username, Email FROM dbo.B2B_Users
        WHERE UserID <> @id AND (LOWER(Username) = LOWER(@username) OR LOWER(Email) = LOWER(@email))
      `);
    if (dupeRes.recordset.length > 0) {
      res.status(409).json({ error: 'Bu kullanıcı adı veya e-posta başka bir hesapta kayıtlı.' });
      return;
    }

    // Müşteri hesabı aktif edilecekse cari hesap bağlı olmak zorundadır.
    if (nextRole === 'customer' && nextActive && !nextCustomerCode) {
      res.status(400).json({ error: 'Müşteri hesabını aktif etmek için cari hesap bağlanmalıdır.' });
      return;
    }
    // Yönetici hesapları pasife alınamaz (sistem kilidi).
    if (nextRole === 'admin' && !nextActive) {
      res.status(400).json({ error: 'Yönetici hesapları pasif duruma alınamaz.' });
      return;
    }
    // Son aktif yönetici de kapatılamaz (kilitlenmeyi önler).
    if (existing.Role === 'admin' && !nextActive) {
      const otherAdmins = await pool
        .request()
        .query("SELECT COUNT(*) AS c FROM dbo.B2B_Users WHERE Role = 'admin' AND IsActive = 1 AND UserID <> " + userId);
      if (Number(otherAdmins.recordset[0]?.c ?? 0) === 0) {
        res.status(400).json({ error: 'Sistemde en az bir aktif yönetici bulunmalıdır.' });
        return;
      }
    }

    const reqDb = pool
      .request()
      .input('id', sql.Int, userId)
      .input('username', sql.NVarChar(100), nextUsername)
      .input('email', sql.NVarChar(150), nextEmail)
      .input('fullName', sql.NVarChar(200), nextFullName)
      .input('role', sql.NVarChar(20), nextRole)
      .input('customerCode', sql.NVarChar(50), nextCustomerCode)
      .input('active', sql.Bit, nextActive ? 1 : 0);

    if (parsed.data.NewPassword) {
      reqDb.input('hash', sql.NVarChar(300), hashPassword(parsed.data.NewPassword));
      await reqDb.query(`
        UPDATE dbo.B2B_Users
        SET Username = @username, Email = @email, FullName = @fullName, Role = @role,
            CustomerCode = @customerCode, IsActive = @active, PasswordHash = @hash
        WHERE UserID = @id
      `);
    } else {
      await reqDb.query(`
        UPDATE dbo.B2B_Users
        SET Username = @username, Email = @email, FullName = @fullName, Role = @role,
            CustomerCode = @customerCode, IsActive = @active
        WHERE UserID = @id
      `);
    }

    await writeAuditLog({
      userId: req.auth!.UserID,
      customerCode: nextCustomerCode,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: nextUsername,
      details: `Aktif: ${nextActive}, Rol: ${nextRole}${nextUsername !== existing.Username ? `, Kullanıcı adı: ${existing.Username} → ${nextUsername}` : ''}`,
    });

    res.json({ ok: true });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Bu kullanıcı adı veya e-posta başka bir hesapta kayıtlı.' });
      return;
    }
    next(err);
  }
});

adminRouter.delete('/users/:id', async (req, res, next) => {
  const userId = Number(req.params.id);
  if (!Number.isInteger(userId)) {
    res.status(400).json({ error: 'Geçersiz kullanıcı kimliği.' });
    return;
  }
  try {
    const pool = await getPool();
    const existingRes = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT * FROM dbo.B2B_Users WHERE UserID = @id');
    const existing = existingRes.recordset[0];
    if (!existing) {
      res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
      return;
    }
    // Kendi hesabını silme
    if (existing.UserID === req.auth!.UserID) {
      res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz.' });
      return;
    }
    // Son aktif yönetici silinemez (kilitlenmeyi önler)
    if (existing.Role === 'admin') {
      const others = await pool
        .request()
        .input('id', sql.Int, userId)
        .query("SELECT COUNT(*) AS c FROM dbo.B2B_Users WHERE Role = 'admin' AND IsActive = 1 AND UserID <> @id");
      if (Number(others.recordset[0]?.c ?? 0) === 0) {
        res.status(400).json({ error: 'Sistemde en az bir aktif yönetici bulunmalıdır.' });
        return;
      }
    }

    // Kullanıcının sepet/sipariş gibi bağlı kayıtları varsa önce onlara bak.
    const refRes = await pool
      .request()
      .input('id', sql.Int, userId)
      .query('SELECT COUNT(*) AS c FROM dbo.B2B_Orders WHERE UserID = @id');
    const hasOrders = Number(refRes.recordset[0]?.c ?? 0) > 0;

    await pool.request().input('id', sql.Int, userId).query('DELETE FROM dbo.B2B_Users WHERE UserID = @id');

    await writeAuditLog({
      userId: req.auth!.UserID,
      customerCode: existing.CustomerCode ?? null,
      action: 'USER_DELETED',
      entityType: 'User',
      entityId: existing.Username,
      details: `Rol: ${existing.Role}${hasOrders ? ' (sipariş geçmişi korunuyor)' : ''}`,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', async (_req, res, next) => {
  try {
    const pool = await getPool();
    const logsRes = await pool.request().query(`
      SELECT TOP 100
        l.*, u.Username,
        LTRIM(RTRIM(CONCAT(c.cari_unvan1, ' ', c.cari_unvan2))) AS CustomerName
      FROM dbo.B2B_AuditLogs l
      LEFT JOIN dbo.B2B_Users u ON u.UserID = l.UserID
      LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = l.CustomerCode
      ORDER BY l.LogID DESC
    `);
    res.json({ logs: logsRes.recordset });
  } catch (err) {
    next(err);
  }
});

// Ürün Görseli Yönetimi (Admin dosya yükleme, URL tanımlama, barkoddan yeniden arama)
adminRouter.get('/images', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
    // Satış durumu: 'on' (varsayilan) = satışta olanlar, 'off' = satışta olmayanlar, 'all' = tümü
    const saleFilter =
      req.query.sale === 'off' || req.query.sale === 'all' ? req.query.sale : 'on';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 16)));
    // Tarayıcı önbelleğini kırmak için istek başına değişen sürüm damgası:
    // yönetici görseli yükledikten sonra liste tazelenirken eski (boş/önbellekli)
    // görsel URL'si gösterilmesin.
    const cacheBust = Date.now().toString(36);
    const offset = (page - 1) * pageSize;

    const pool = await getPool();
    const resDb = await pool
      .request()
      .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
      .input('statusFilter', sql.NVarChar(20), statusFilter)
      .input('saleFilter', sql.NVarChar(20), saleFilter)
      .input('cacheBust', sql.NVarChar(20), cacheBust)
      .input('offset', sql.Int, offset)
      .input('pageSize', sql.Int, pageSize)
      .query(`
        WITH StockBalance AS (
          SELECT sho_StokKodu, SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
          FROM dbo.STOK_HAREKETLERI_OZET
          GROUP BY sho_StokKodu
        )
        SELECT
          s.sto_kod AS ProductCode,
          s.sto_isim AS ProductName,
          COALESCE(tx.AutoCategory, N'Genel Oyuncak') AS Category,
          COALESCE(tx.AutoBrand, N'Diğer Markalar') AS Brand,
          (
            SELECT TOP 1 b.bar_kodu FROM dbo.BARKOD_TANIMLARI b
            WHERE b.bar_stokkodu = s.sto_kod AND b.bar_iptal = 0
            ORDER BY b.bar_birimpntr ASC, b.bar_kodu ASC
          ) AS Barcode,
          CASE
            WHEN pi.Status = 'found' AND pi.LocalFilename IS NOT NULL
              THEN CONCAT('/api/catalog/images/', s.sto_kod, '?t=', DATEDIFF(SECOND, '2020-01-01', pi.UpdatedAt), '&b=', @cacheBust)
            ELSE '/products/mikro-default.svg'
          END AS ProductImage,
          COALESCE(pi.Status, 'pending') AS ImageStatus,
          CAST(COALESCE(pi.IsManual, 0) AS BIT) AS IsManual,
          pi.SourceUrl,
          CAST(FLOOR(COALESCE(sb.MikroStock, 0)) AS INT) AS StockQuantity,
          CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS B2BActive,
          ps.InactiveReason,
          COUNT(*) OVER() AS TotalCount
        FROM dbo.STOKLAR s
        LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
        LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductImages pi ON pi.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
        WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
          AND (
            @saleFilter = 'all'
            -- satışta: B2B'de açık VE stok 0'dan büyük
            OR (@saleFilter = 'on'
                AND COALESCE(ps.B2BActive, 1) = 1
                AND (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) > 0)
            -- satışta değil: kapatılmış YA DA stok 0/eksi
            OR (@saleFilter = 'off'
                AND (COALESCE(ps.B2BActive, 1) = 0
                     OR (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0)) <= 0))
          )
          AND (@search = '' OR s.sto_kod LIKE @search OR s.sto_isim LIKE @search)
          AND (
            @statusFilter = 'all'
            OR (@statusFilter = 'manual' AND COALESCE(pi.IsManual, 0) = 1)
            OR (@statusFilter = 'found' AND pi.Status = 'found')
            OR (@statusFilter = 'missing' AND (pi.Status IS NULL OR pi.Status <> 'found'))
          )
        ORDER BY
          CASE WHEN COALESCE(pi.IsManual, 0) = 1 THEN 0 ELSE 1 END,
          s.sto_kod ASC
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `);

    const rows = resDb.recordset;
    const total = rows.length > 0 ? Number(rows[0].TotalCount) : 0;
    res.json({
      items: rows.map(({ TotalCount: _t, ...r }) => r),
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (err) {
    next(err);
  }
});

const uploadImageSchema = z.object({
  dataUrl: z.string().min(30),
});

adminRouter.post('/images/:productCode/upload', async (req, res, next) => {
  try {
    const productCode = req.params.productCode.trim();
    const parsed = uploadImageSchema.safeParse(req.body);
    if (!productCode || !parsed.success) {
      res.status(400).json({ error: 'Geçersiz görsel verisi.' });
      return;
    }

    const info = await setManualProductImageFromBase64(productCode, parsed.data.dataUrl);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_IMAGE_UPLOADED',
      entityType: 'Product',
      entityId: productCode,
      details: 'Yönetici tarafından özel ürün görseli yüklendi.',
    });
    res.json({ info });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});

const urlImageSchema = z.object({
  imageUrl: z.string().url(),
});

adminRouter.put('/images/:productCode/url', async (req, res, next) => {
  try {
    const productCode = req.params.productCode.trim();
    const parsed = urlImageSchema.safeParse(req.body);
    if (!productCode || !parsed.success) {
      res.status(400).json({ error: 'Geçerli bir görsel URL adresi giriniz.' });
      return;
    }

    const info = await setManualProductImageFromUrl(productCode, parsed.data.imageUrl);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_IMAGE_URL_SET',
      entityType: 'Product',
      entityId: productCode,
      details: parsed.data.imageUrl.slice(0, 300),
    });
    res.json({ info });
  } catch (err) {
    if (err instanceof Error) {
      res.status(400).json({ error: err.message });
      return;
    }
    next(err);
  }
});

adminRouter.post('/images/:productCode/barcode-refresh', async (req, res, next) => {
  try {
    const productCode = req.params.productCode.trim();
    await clearProductImage(productCode);
    const resolved = await resolveProductImagesBatch([productCode], true);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_IMAGE_BARCODE_REFRESH',
      entityType: 'Product',
      entityId: productCode,
      details: `Sonuç: ${resolved[productCode]?.status || 'not_found'}`,
    });
    res.json({ info: resolved[productCode] });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/images/:productCode', async (req, res, next) => {
  try {
    const productCode = req.params.productCode.trim();
    await clearProductImage(productCode);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_IMAGE_RESET',
      entityType: 'Product',
      entityId: productCode,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Kategoriler (Mikro STOK_KATEGORILERI tablosundan beslenir)
// ---------------------------------------------------------------------------
adminRouter.get('/categories', async (_req, res, next) => {
  try {
    const categories = await listCategories(true);
    res.json({ categories });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/categories/sync', async (req, res, next) => {
  try {
    const result = await syncCategoriesFromMikro();
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'CATEGORIES_SYNCED',
      entityType: 'Category',
      details: `Mikro: ${result.mikroCategories}, B2B: ${result.b2bCategories}, eşleşen ürün: ${result.mappedProducts}`,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/categories/remap', async (req, res, next) => {
  try {
    const result = await remapAllProducts();
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCTS_REMAPPED',
      entityType: 'Category',
      details: `Eşleşen ürün: ${result.mapped}, elle atanan: ${result.manualKept}`,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const categoryCreateSchema = z.object({
  Name: z.string().trim().min(2).max(150),
  SortOrder: z.number().int().min(0).max(9999).optional(),
});

adminRouter.post('/categories', async (req, res, next) => {
  const parsed = categoryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Geçersiz kategori bilgisi.' });
    return;
  }
  try {
    const pool = await getPool();
    const resDb = await pool
      .request()
      .input('name', sql.NVarChar(150), parsed.data.Name)
      .input('order', sql.Int, parsed.data.SortOrder ?? 100)
      .query(`
        INSERT INTO dbo.B2B_Categories (Name, Slug, SortOrder)
        OUTPUT INSERTED.CategoryID
        VALUES (@name, LOWER(REPLACE(@name, N' ', N'-')), @order)
      `);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'CATEGORY_CREATED',
      entityType: 'Category',
      entityId: resDb.recordset[0].CategoryID,
      details: parsed.data.Name,
    });
    invalidateCatalogCaches();
    res.status(201).json({ categoryId: resDb.recordset[0].CategoryID });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Bu isimde bir kategori zaten var.' });
      return;
    }
    next(err);
  }
});

const categoryUpdateSchema = z.object({
  Name: z.string().trim().min(2).max(150).optional(),
  SortOrder: z.number().int().min(0).max(9999).optional(),
  IsActive: z.boolean().optional(),
});

adminRouter.patch('/categories/:id', async (req, res, next) => {
  const categoryId = Number(req.params.id);
  const parsed = categoryUpdateSchema.safeParse(req.body);
  if (!Number.isInteger(categoryId) || !parsed.success) {
    res.status(400).json({ error: 'Geçersiz kategori güncellemesi.' });
    return;
  }
  try {
    const pool = await getPool();
    const currRes = await pool
      .request()
      .input('id', sql.Int, categoryId)
      .query('SELECT * FROM dbo.B2B_Categories WHERE CategoryID = @id');
    const curr = currRes.recordset[0];
    if (!curr) {
      res.status(404).json({ error: 'Kategori bulunamadı.' });
      return;
    }
    const nextName = parsed.data.Name ?? curr.Name;
    const nextOrder = parsed.data.SortOrder ?? curr.SortOrder;
    const nextActive = parsed.data.IsActive !== undefined ? parsed.data.IsActive : Boolean(curr.IsActive);

    await pool
      .request()
      .input('id', sql.Int, categoryId)
      .input('name', sql.NVarChar(150), nextName)
      .input('slug', sql.NVarChar(150), String(nextName).toLowerCase().replace(/[^a-z0-9]+/gi, '-'))
      .input('order', sql.Int, nextOrder)
      .input('active', sql.Bit, nextActive ? 1 : 0)
      .query(`
        UPDATE dbo.B2B_Categories
        SET Name = @name, Slug = @slug, SortOrder = @order, IsActive = @active, UpdatedAt = SYSUTCDATETIME()
        WHERE CategoryID = @id
      `);

    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'CATEGORY_UPDATED',
      entityType: 'Category',
      entityId: categoryId,
      details: `${nextName} (aktif: ${nextActive})`,
    });
    invalidateCatalogCaches();
    res.json({ ok: true });
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('UNIQUE')) {
      res.status(409).json({ error: 'Bu isimde bir kategori zaten var.' });
      return;
    }
    next(err);
  }
});

adminRouter.delete('/categories/:id', async (req, res, next) => {
  const categoryId = Number(req.params.id);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    res.status(400).json({ error: 'Geçersiz kategori.' });
    return;
  }
  try {
    const pool = await getPool();
    const curr = await pool
      .request()
      .input('id', sql.Int, categoryId)
      .query('SELECT Name FROM dbo.B2B_Categories WHERE CategoryID = @id');
    if (!curr.recordset[0]) {
      res.status(404).json({ error: 'Kategori bulunamadı.' });
      return;
    }
    const general = await pool.request().query(
      "SELECT CategoryID FROM dbo.B2B_Categories WHERE Name = N'Genel'",
    );
    const fallbackId: number | null = general.recordset[0]
      ? Number(general.recordset[0].CategoryID)
      : null;
    if (fallbackId === categoryId) {
      res.status(400).json({ error: 'Genel kategorisi silinemez.' });
      return;
    }
    // Ürünler kaybolmasın: kategoriye bağlı ürünler "Genel"e taşınır.
    if (fallbackId) {
      await pool
        .request()
        .input('id', sql.Int, categoryId)
        .input('general', sql.Int, fallbackId)
        .query(
          'UPDATE dbo.B2B_ProductCategoryMap SET CategoryID = @general, IsManual = 0, UpdatedAt = SYSUTCDATETIME() WHERE CategoryID = @id',
        );
    } else {
      await pool
        .request()
        .input('id', sql.Int, categoryId)
        .query('DELETE FROM dbo.B2B_ProductCategoryMap WHERE CategoryID = @id');
    }
    await pool
      .request()
      .input('id', sql.Int, categoryId)
      .query('DELETE FROM dbo.B2B_Categories WHERE CategoryID = @id');
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'CATEGORY_DELETED',
      entityType: 'Category',
      entityId: categoryId,
      details: String(curr.recordset[0].Name),
    });
    invalidateCatalogCaches();
    res.json({ ok: true, movedToGeneral: Boolean(fallbackId) });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Ürün markası (elle atama) — CRUD
// ---------------------------------------------------------------------------
adminRouter.get('/brands', async (_req, res, next) => {
  try {
    const pool = await getPool();
    const resDb = await pool.request().query(`
      SELECT b.Brand AS Name, COUNT(*) AS ProductCount,
             SUM(CASE WHEN b.IsManual = 1 THEN 1 ELSE 0 END) AS ManualCount
      FROM dbo.B2B_ProductBrand b
      INNER JOIN dbo.STOKLAR s ON s.sto_kod = b.ProductCode AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0
      GROUP BY b.Brand
      ORDER BY COUNT(*) DESC, b.Brand ASC
    `);
    const autoRes = await pool.request().query(`
      SELECT COALESCE(pb.Brand, tx.AutoBrand) AS Name, COUNT(*) AS ProductCount
      FROM dbo.B2B_ProductTaxonomy tx
      INNER JOIN dbo.STOKLAR s ON s.sto_kod = tx.ProductCode AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0
      LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = tx.ProductCode
      GROUP BY COALESCE(pb.Brand, tx.AutoBrand)
      ORDER BY COUNT(*) DESC
    `);
    res.json({ brands: resDb.recordset, allBrands: autoRes.recordset });
  } catch (err) {
    next(err);
  }
});

// Yeni marka oluştur: marka adı + ürün kodu listesi. Marka, seçilen ürünlere elle
// atanarak oluşturulur (elle atama olmadan marka listesinde kalıcı bir kaydı yoktur).
const brandCreateSchema = z.object({
  Name: z.string().trim().min(2).max(100),
  ProductCodes: z.array(z.string().trim().min(1).max(50)).min(1).max(5000),
});

// Excel/CSV ile toplu marka atama: iki kolon (Ürün Kodu | Marka)
adminRouter.post('/brands/import', async (req, res, next) => {
  const parsed = z
    .object({ fileBase64: z.string().min(10) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Excel dosyası gönderilmedi.' });
    return;
  }
  try {
    const b64 = parsed.data.fileBase64.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) {
      res.status(400).json({ error: 'Excel dosyası boş.' });
      return;
    }
    const wb = XLSX.read(buf, { type: 'buffer' });
    const sheetName = wb.SheetNames[0];
    if (!sheetName) {
      res.status(400).json({ error: 'Excel içinde sayfa bulunamadı.' });
      return;
    }
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], {
      defval: '',
      raw: false,
    });
    if (rows.length === 0) {
      res.status(400).json({ error: 'Excel içinde veri satırı bulunamadı.' });
      return;
    }

    // Kolon adlarını esnek eşle: "Ürün Kodu"/"Stok Kodu"/"Kod"/"ProductCode", "Marka"/"Brand"
    const norm = (v: string) =>
      v
        .toLocaleLowerCase('tr')
        .replace(/[ıİ]/g, 'i')
        .replace(/[şŞ]/g, 's')
        .replace(/[ğĞ]/g, 'g')
        .replace(/[üÜ]/g, 'u')
        .replace(/[öÖ]/g, 'o')
        .replace(/[çÇ]/g, 'c')
        .replace(/[^a-z0-9]/g, '');
    const headers = Object.keys(rows[0]);
    const codeKey = headers.find((h) => {
      const n = norm(h);
      return n === 'kod' || n === 'urunkodu' || n === 'stokkodu' || n === 'productcode' || n === 'stokkod';
    });
    const brandKey = headers.find((h) => {
      const n = norm(h);
      return n === 'marka' || n === 'brand' || n === 'markaadi' || n === 'markaismi';
    });
    if (!codeKey || !brandKey) {
      res.status(400).json({
        error: 'Kolon başlıkları bulunamadı. İlk satırda "Ürün Kodu" ve "Marka" olmalı.',
      });
      return;
    }

    // Satırları topla: kod -> marka (son kayıt geçerli)
    const pairs: Array<{ code: string; brand: string }> = [];
    for (const r of rows) {
      const code = String(r[codeKey] ?? '').trim();
      const brand = String(r[brandKey] ?? '').trim();
      if (!code || !brand) continue;
      pairs.push({ code, brand });
    }
    if (pairs.length === 0) {
      res.status(400).json({ error: 'Doldurulmuş satır yok (kod ve marka birlikte olmalı).' });
      return;
    }

    const pool = await getPool();
    const uniqueCodes = Array.from(new Set(pairs.map((p) => p.code)));
    const validReq = pool.request();
    uniqueCodes.forEach((c, i) => validReq.input(`c${i}`, sql.NVarChar(50), c));
    const validRes = await validReq.query(`
      SELECT sto_kod FROM dbo.STOKLAR
      WHERE sto_iptal = 0 AND sto_pasif_fl = 0
        AND sto_kod IN (${uniqueCodes.map((_, i) => `@c${i}`).join(', ')})
    `);
    const valid = new Set((validRes.recordset as Array<{ sto_kod: string }>).map((r) => r.sto_kod));

    const notFound: string[] = [];
    const seen = new Set<string>();
    const applied: Array<{ code: string; brand: string }> = [];
    for (const p of pairs) {
      if (!valid.has(p.code)) {
        if (!notFound.includes(p.code)) notFound.push(p.code);
        continue;
      }
      // aynı kod birden çok kez geçtiyse son değeri uygula
      seen.add(p.code);
      const idx = applied.findIndex((a) => a.code === p.code);
      if (idx >= 0) applied[idx].brand = p.brand;
      else applied.push({ ...p });
    }
    if (applied.length === 0) {
      res.status(400).json({
        error: 'Hiçbir ürün kodu eşleşmedi.',
        notFound: notFound.slice(0, 50),
      });
      return;
    }

    for (const p of applied) {
      await pool
        .request()
        .input('code', sql.NVarChar(50), p.code)
        .input('brand', sql.NVarChar(100), p.brand)
        .query(`
          IF EXISTS (SELECT 1 FROM dbo.B2B_ProductBrand WHERE ProductCode = @code)
            UPDATE dbo.B2B_ProductBrand SET Brand = @brand, IsManual = 1, UpdatedAt = SYSUTCDATETIME() WHERE ProductCode = @code
          ELSE
            INSERT INTO dbo.B2B_ProductBrand (ProductCode, Brand, IsManual) VALUES (@code, @brand, 1)
        `);
    }

    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'BRAND_IMPORTED',
      entityType: 'Brand',
      details: `${applied.length} ürün, ${notFound.length} kod bulunamadı`,
    });
    invalidateCatalogCaches();
    res.json({
      ok: true,
      applied: applied.length,
      brands: Array.from(new Set(applied.map((a) => a.brand))).length,
      notFoundCount: notFound.length,
      notFound: notFound.slice(0, 100),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/brands', async (req, res, next) => {
  const parsed = brandCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Marka adı ve en az bir ürün kodu gerekli.' });
    return;
  }
  const name = parsed.data.Name;
  const codes = Array.from(new Set(parsed.data.ProductCodes));
  try {
    const pool = await getPool();
    const existsRes = await pool
      .request()
      .input('name', sql.NVarChar(100), name)
      .query(`
        SELECT TOP 1 1 AS x FROM dbo.B2B_ProductBrand WHERE Brand = @name
        UNION ALL
        SELECT TOP 1 1 AS x FROM dbo.B2B_ProductTaxonomy WHERE AutoBrand = @name
      `);
    if (existsRes.recordset.length > 0) {
      res.status(409).json({ error: 'Bu isimde bir marka zaten var.' });
      return;
    }

    // Yalnızca gerçekten var olan (aktif) ürün kodları atanır.
    const validReq = pool.request();
    codes.forEach((code, i) => validReq.input(`c${i}`, sql.NVarChar(50), code));
    const validRes = await validReq.query(`
      SELECT sto_kod FROM dbo.STOKLAR
      WHERE sto_iptal = 0 AND sto_pasif_fl = 0
        AND sto_kod IN (${codes.map((_, i) => `@c${i}`).join(', ')})
    `);
    const valid = new Set(
      (validRes.recordset as Array<{ sto_kod: string }>).map((r) => r.sto_kod),
    );
    const use = codes.filter((c) => valid.has(c));
    if (use.length === 0) {
      res.status(400).json({ error: 'Seçilen ürünlerin hiçbiri bulunamadı.' });
      return;
    }

    for (const code of use) {
      await pool
        .request()
        .input('code', sql.NVarChar(50), code)
        .input('brand', sql.NVarChar(100), name)
        .query(`
          IF EXISTS (SELECT 1 FROM dbo.B2B_ProductBrand WHERE ProductCode = @code)
            UPDATE dbo.B2B_ProductBrand SET Brand = @brand, IsManual = 1, UpdatedAt = SYSUTCDATETIME() WHERE ProductCode = @code
          ELSE
            INSERT INTO dbo.B2B_ProductBrand (ProductCode, Brand, IsManual) VALUES (@code, @brand, 1)
        `);
    }

    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'BRAND_CREATED',
      entityType: 'Brand',
      details: `${name} (${use.length} ürün)`,
    });
    invalidateCatalogCaches();
    res.status(201).json({ ok: true, name, assigned: use.length });
  } catch (err) {
    next(err);
  }
});

// Markayı toplu olarak yeniden adlandır (tüm ürünlerde)
adminRouter.patch('/brands/:name', async (req, res, next) => {
  const current = decodeURIComponent(req.params.name || '').trim();
  const parsed = z.object({ NewName: z.string().trim().min(1).max(100) }).safeParse(req.body);
  if (!current || !parsed.success) {
    res.status(400).json({ error: 'Geçersiz marka bilgisi.' });
    return;
  }
  const nextName = parsed.data.NewName;
  try {
    const pool = await getPool();
    const updated = await pool
      .request()
      .input('current', sql.NVarChar(100), current)
      .input('next', sql.NVarChar(100), nextName)
      .query(`
        UPDATE dbo.B2B_ProductBrand SET Brand = @next, UpdatedAt = SYSUTCDATETIME()
        WHERE Brand = @current
      `);
    // Otomatik marka tablosunda da güncelle (elle atanmamış ürünler için)
    await pool
      .request()
      .input('current', sql.NVarChar(100), current)
      .input('next', sql.NVarChar(100), nextName)
      .query('UPDATE dbo.B2B_ProductTaxonomy SET AutoBrand = @next WHERE AutoBrand = @current');
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'BRAND_RENAMED',
      entityType: 'Brand',
      details: `${current} → ${nextName} (${updated.rowsAffected?.[0] ?? 0} ürün)`,
    });
    invalidateCatalogCaches();
    res.json({ ok: true, affected: updated.rowsAffected?.[0] ?? 0 });
  } catch (err) {
    next(err);
  }
});

// Markayı sil: o markayı taşıyan ürünler otomatik markaya döner
adminRouter.delete('/brands/:name', async (req, res, next) => {
  const name = decodeURIComponent(req.params.name || '').trim();
  if (!name) {
    res.status(400).json({ error: 'Geçersiz marka.' });
    return;
  }
  try {
    const pool = await getPool();
    const deleted = await pool
      .request()
      .input('name', sql.NVarChar(100), name)
      .query('DELETE FROM dbo.B2B_ProductBrand WHERE Brand = @name');
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'BRAND_DELETED',
      entityType: 'Brand',
      details: `${name} (${deleted.rowsAffected?.[0] ?? 0} ürün otomatiğe döndü)`,
    });
    invalidateCatalogCaches();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const productBrandSchema = z.object({
  brand: z.string().trim().max(100).nullable(),
});

adminRouter.put('/products/:productCode/brand', async (req, res, next) => {
  const productCode = req.params.productCode.trim();
  const parsed = productBrandSchema.safeParse(req.body);
  if (!productCode || !parsed.success) {
    res.status(400).json({ error: 'Geçersiz marka bilgisi.' });
    return;
  }
  try {
    const pool = await getPool();
    const brand = parsed.data.brand?.trim() || null;
    if (!brand) {
      // Elle atamayı kaldır → otomatik markaya döner
      await pool
        .request()
        .input('code', sql.NVarChar(50), productCode)
        .query('DELETE FROM dbo.B2B_ProductBrand WHERE ProductCode = @code');
    } else {
      await pool
        .request()
        .input('code', sql.NVarChar(50), productCode)
        .input('brand', sql.NVarChar(100), brand)
        .query(`
          IF EXISTS (SELECT 1 FROM dbo.B2B_ProductBrand WHERE ProductCode = @code)
            UPDATE dbo.B2B_ProductBrand SET Brand = @brand, IsManual = 1, UpdatedAt = SYSUTCDATETIME() WHERE ProductCode = @code
          ELSE
            INSERT INTO dbo.B2B_ProductBrand (ProductCode, Brand, IsManual) VALUES (@code, @brand, 1)
        `);
    }
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_BRAND_SET',
      entityType: 'Product',
      entityId: productCode,
      details: brand ? `Marka: ${brand}` : 'Marka otomatiğe döndürüldü',
    });
    invalidateCatalogCaches();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const productCategorySchema = z.object({
  categoryId: z.number().int().positive().nullable(),
  isManual: z.boolean().optional().default(true),
});

adminRouter.put('/products/:productCode/category', async (req, res, next) => {
  const parsed = productCategorySchema.safeParse(req.body);
  const productCode = req.params.productCode.trim();
  if (!productCode || !parsed.success) {
    res.status(400).json({ error: 'Geçersiz kategori ataması.' });
    return;
  }
  try {
    if (parsed.data.categoryId === null) {
      // Elle atamayı kaldır: ürün otomatik kategoriye (taxonomy) döner
      const pool = await getPool();
      await pool
        .request()
        .input('code', sql.NVarChar(50), productCode)
        .query('DELETE FROM dbo.B2B_ProductCategoryMap WHERE ProductCode = @code');
      invalidateCatalogCaches();
      await writeAuditLog({
        userId: req.auth!.UserID,
        action: 'PRODUCT_CATEGORY_SET',
        entityType: 'Product',
        entityId: productCode,
        details: 'Kategori otomatiğe döndürüldü',
      });
      res.json({ ok: true });
      return;
    }
    await setProductCategory(productCode, parsed.data.categoryId, parsed.data.isManual);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'PRODUCT_CATEGORY_SET',
      entityType: 'Product',
      entityId: productCode,
      details: `Kategori: ${parsed.data.categoryId ?? 'kaldırıldı'}`,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Header duyuruları / kampanya şeridi
// ---------------------------------------------------------------------------
adminRouter.get('/announcements', async (_req, res, next) => {
  try {
    const pool = await getPool();
    const resDb = await pool.request().query(`
      SELECT AnnouncementID, Title, Message, ImageUrl, ButtonText, LinkUrl, LinkLabel, Tone,
             IsActive, SortOrder, StartsAt, EndsAt
      FROM dbo.B2B_Announcements
      ORDER BY SortOrder ASC, AnnouncementID ASC
    `);
    res.json({ announcements: resDb.recordset });
  } catch (err) {
    next(err);
  }
});

const announcementSchema = z.object({
  Title: z.string().trim().max(150).nullable().optional(),
  // Görsel: kısa URL ya da "data:image/...;base64,..." (dosyadan yükleme) — 2 MB'a kadar
  ImageUrl: z
    .string()
    .trim()
    .max(2_800_000, 'Görsel 2 MB sınırını aşıyor.')
    .refine(
      (v) => v === '' || /^(https?:\/\/|\/|data:image\/)/i.test(v),
      'Görsel adresi http(s), / ile başlamalı ya da bir görsel dosyası olmalı.',
    )
    .nullable()
    .optional(),
  ButtonText: z.string().trim().max(60).nullable().optional(),
  Message: z.string().trim().min(1, 'Duyuru metni zorunlu.').max(300),
  LinkUrl: z.string().trim().max(500).nullable().optional(),
  LinkLabel: z.string().trim().max(80).nullable().optional(),
  Tone: z.enum(['dark', 'brand', 'warm']).optional().default('dark'),
  IsActive: z.boolean().optional().default(true),
  SortOrder: z.number().int().min(0).max(9999).optional().default(100),
  StartsAt: z.string().nullable().optional(),
  EndsAt: z.string().nullable().optional(),
});

adminRouter.post('/announcements', async (req, res, next) => {
  const parsed = announcementSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Geçersiz duyuru bilgisi.',
      field: parsed.error.issues[0]?.path?.join('.') || null,
    });
    return;
  }
  const d = parsed.data;
  try {
    const pool = await getPool();
    const resDb = await pool
      .request()
      .input('title', sql.NVarChar(150), d.Title || null)
      .input('imageUrl', sql.NVarChar(sql.MAX), d.ImageUrl || null)
      .input('buttonText', sql.NVarChar(60), d.ButtonText || null)
      .input('message', sql.NVarChar(300), d.Message)
      .input('linkUrl', sql.NVarChar(500), d.LinkUrl || null)
      .input('linkLabel', sql.NVarChar(80), d.LinkLabel || null)
      .input('tone', sql.NVarChar(20), d.Tone ?? 'dark')
      .input('active', sql.Bit, d.IsActive ? 1 : 0)
      .input('order', sql.Int, d.SortOrder ?? 100)
      .input('startsAt', sql.DateTime2, d.StartsAt ? new Date(d.StartsAt) : null)
      .input('endsAt', sql.DateTime2, d.EndsAt ? new Date(d.EndsAt) : null)
      .query(`
        INSERT INTO dbo.B2B_Announcements
          (Title, Message, ImageUrl, ButtonText, LinkUrl, LinkLabel, Tone, IsActive, SortOrder, StartsAt, EndsAt)
        OUTPUT INSERTED.AnnouncementID
        VALUES (@title, @message, @imageUrl, @buttonText, @linkUrl, @linkLabel, @tone, @active, @order, @startsAt, @endsAt)
      `);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'ANNOUNCEMENT_CREATED',
      entityType: 'Announcement',
      entityId: resDb.recordset[0].AnnouncementID,
      details: d.Message.slice(0, 200),
    });
    invalidateCatalogCaches();
    res.status(201).json({ announcementId: resDb.recordset[0].AnnouncementID });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/announcements/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  const parsed = announcementSchema.partial().safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({
      error: parsed.success
        ? 'Geçersiz duyuru ID.'
        : parsed.error.issues[0]?.message || 'Geçersiz duyuru güncellemesi.',
      field: parsed.success ? null : parsed.error.issues[0]?.path?.join('.') || null,
    });
    return;
  }
  const d = parsed.data;
  try {
    const pool = await getPool();
    const currRes = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM dbo.B2B_Announcements WHERE AnnouncementID = @id');
    const curr = currRes.recordset[0];
    if (!curr) {
      res.status(404).json({ error: 'Duyuru bulunamadı.' });
      return;
    }
    await pool
      .request()
      .input('id', sql.Int, id)
      .input('title', sql.NVarChar(150), d.Title !== undefined ? d.Title || null : curr.Title)
      .input('imageUrl', sql.NVarChar(sql.MAX), d.ImageUrl !== undefined ? d.ImageUrl || null : curr.ImageUrl)
      .input('buttonText', sql.NVarChar(60), d.ButtonText !== undefined ? d.ButtonText || null : curr.ButtonText)
      .input('message', sql.NVarChar(300), d.Message ?? curr.Message)
      .input('linkUrl', sql.NVarChar(500), d.LinkUrl !== undefined ? d.LinkUrl || null : curr.LinkUrl)
      .input('linkLabel', sql.NVarChar(80), d.LinkLabel !== undefined ? d.LinkLabel || null : curr.LinkLabel)
      .input('tone', sql.NVarChar(20), d.Tone ?? curr.Tone)
      .input('active', sql.Bit, d.IsActive !== undefined ? (d.IsActive ? 1 : 0) : curr.IsActive ? 1 : 0)
      .input('order', sql.Int, d.SortOrder ?? curr.SortOrder)
      .input(
        'startsAt',
        sql.DateTime2,
        d.StartsAt !== undefined ? (d.StartsAt ? new Date(d.StartsAt) : null) : curr.StartsAt,
      )
      .input(
        'endsAt',
        sql.DateTime2,
        d.EndsAt !== undefined ? (d.EndsAt ? new Date(d.EndsAt) : null) : curr.EndsAt,
      )
      .query(`
        UPDATE dbo.B2B_Announcements
        SET Title = @title, ImageUrl = @imageUrl, ButtonText = @buttonText,
            Message = @message, LinkUrl = @linkUrl, LinkLabel = @linkLabel, Tone = @tone,
            IsActive = @active, SortOrder = @order, StartsAt = @startsAt, EndsAt = @endsAt,
            UpdatedAt = SYSUTCDATETIME()
        WHERE AnnouncementID = @id
      `);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'ANNOUNCEMENT_UPDATED',
      entityType: 'Announcement',
      entityId: id,
      details: d.Message ? d.Message.slice(0, 200) : null,
    });
    invalidateCatalogCaches();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/announcements/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Geçersiz duyuru ID.' });
    return;
  }
  try {
    const pool = await getPool();
    await pool
      .request()
      .input('id', sql.Int, id)
      .query('DELETE FROM dbo.B2B_Announcements WHERE AnnouncementID = @id');
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'ANNOUNCEMENT_DELETED',
      entityType: 'Announcement',
      entityId: id,
    });
    invalidateCatalogCaches();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Sipariş detayı + irsaliye (yazdırma) verisi
// ---------------------------------------------------------------------------
adminRouter.get('/orders/:id', async (req, res, next) => {
  const orderId = Number(req.params.id);
  if (!Number.isInteger(orderId) || orderId <= 0) {
    res.status(400).json({ error: 'Geçersiz sipariş ID.' });
    return;
  }
  try {
    const order = await getOrderById(orderId);
    if (!order) {
      res.status(404).json({ error: 'Sipariş bulunamadı.' });
      return;
    }
    res.json({ order });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/products/:productCode/stock', async (req, res, next) => {
  try {
    const info = await getProductStockInfo(req.params.productCode.trim());
    if (!info) {
      res.status(404).json({ error: 'Ürün bulunamadı.' });
      return;
    }
    res.json({ stock: info });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/taxonomy/sync', async (req, res, next) => {
  try {
    const count = await ensureProductTaxonomySynced(true);
    await writeAuditLog({
      userId: req.auth!.UserID,
      action: 'TAXONOMY_SYNCED',
      entityType: 'Database',
      details: `${count} ürün için marka ve kategori otomatik sınıflandırıldı.`,
    });
    res.json({ ok: true, count });
  } catch (err) {
    next(err);
  }
});
