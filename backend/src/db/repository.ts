import { appCache, invalidateCatalogCaches } from '../utils/cache.js';
import { getPool, sql } from './mssql.js';
import type {
  CatalogQuery,
  CatalogResult,
  CatalogSort,
  CustomerProductView,
  DbCustomer,
  DbOrderItem,
  OrderItemInput,
  OrderStatus,
  OrderWithItems,
  PublicCatalogQuery,
  PublicCatalogResult,
  PublicProductView,
  SafeUser,
  StockConflictErrorDetail,
} from './types.js';

export class StockConflictError extends Error {
  details: StockConflictErrorDetail[];
  constructor(message: string, details: StockConflictErrorDetail[]) {
    super(message);
    this.name = 'StockConflictError';
    this.details = details;
  }
}

export class BusinessError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'BusinessError';
    this.statusCode = statusCode;
  }
}

const RESERVED_STATUSES_SQL = `N'Sipariş alındı', N'Onay bekliyor', N'Onaylandı', N'Hazırlanıyor'`;

const VAT_SQL = `
  CASE s.sto_toptan_vergi
    WHEN 1 THEN 0
    WHEN 2 THEN 1
    WHEN 3 THEN 10
    WHEN 4 THEN 20
    WHEN 5 THEN 10
    WHEN 6 THEN 20
    ELSE 20
  END
`;

const CATEGORY_SQL = `
  COALESCE(
    NULLIF(LTRIM(RTRIM(s.sto_kategori_kodu)), ''),
    NULLIF(LTRIM(RTRIM(s.sto_anagrup_kod)), ''),
    NULLIF(LTRIM(RTRIM(s.sto_reyon_kodu)), ''),
    N'Genel'
  )
`;

function imageSql(codeCol: string, rawUrlCol: string): string {
  return `
  CASE
    WHEN pi.Status = 'found' AND pi.LocalFilename IS NOT NULL
      THEN CONCAT('/api/catalog/images/', ${codeCol}, '?v=', CONVERT(VARCHAR(19), COALESCE(pi.UpdatedAt, '2020-01-01'), 126))
    WHEN ${rawUrlCol} IS NOT NULL AND LTRIM(RTRIM(${rawUrlCol})) <> ''
      THEN LTRIM(RTRIM(${rawUrlCol}))
    ELSE '/products/mikro-default.svg'
  END
`;
}

function barcodeSql(codeCol: string): string {
  return `
  (
    SELECT TOP 1 b.bar_kodu
    FROM dbo.BARKOD_TANIMLARI b
    WHERE b.bar_stokkodu = ${codeCol} AND b.bar_iptal = 0
    ORDER BY b.bar_birimpntr ASC, b.bar_kodu ASC
  )
`;
}

export async function writeAuditLog(params: {
  userId?: number | null;
  customerCode?: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: string | null;
}): Promise<void> {
  const pool = await getPool();
  await pool
    .request()
    .input('userId', sql.Int, params.userId ?? null)
    .input('customerCode', sql.NVarChar(50), params.customerCode ?? null)
    .input('action', sql.NVarChar(80), params.action)
    .input('entityType', sql.NVarChar(80), params.entityType)
    .input(
      'entityId',
      sql.NVarChar(100),
      params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    )
    .input('details', sql.NVarChar(1000), params.details ?? null)
    .query(`
      INSERT INTO dbo.B2B_AuditLogs (UserID, CustomerCode, Action, EntityType, EntityID, Details)
      VALUES (@userId, @customerCode, @action, @entityType, @entityId, @details)
    `);
}

export async function getSafeUserById(userId: number): Promise<SafeUser | null> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input('userId', sql.Int, userId)
    .query(`
      SELECT
        u.UserID, u.Username, u.Email, u.FullName, u.Role,
        u.CustomerCode, u.IsActive, u.LastLoginAt,
        LTRIM(RTRIM(CONCAT(c.cari_unvan1, ' ', c.cari_unvan2))) AS CustomerName,
        c.cari_iptal AS CariIptal,
        COALESCE(cs.B2BActive, 1) AS B2BActive,
        COALESCE(cs.PriceListNo, 2) AS PriceListNo
      FROM dbo.B2B_Users u
      LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = u.CustomerCode
      LEFT JOIN dbo.B2B_CustomerSettings cs ON cs.CustomerCode = u.CustomerCode
      WHERE u.UserID = @userId
    `);

  const row = res.recordset[0] as
    | {
        UserID: number;
        Username: string;
        Email: string;
        FullName: string;
        Role: 'customer' | 'admin';
        CustomerCode: string | null;
        IsActive: boolean;
        LastLoginAt: Date | null;
        CustomerName: string | null;
        CariIptal: boolean | null;
        B2BActive: boolean | number;
        PriceListNo: number | null;
      }
    | undefined;

  if (!row || !row.IsActive) return null;
  if (row.Role === 'customer') {
    if (!row.CustomerCode || !row.CustomerName || row.CariIptal || !row.B2BActive) {
      return null;
    }
  }

  return {
    UserID: row.UserID,
    Username: row.Username,
    Email: row.Email,
    FullName: row.FullName,
    Role: row.Role,
    CustomerID: row.CustomerCode,
    CustomerName: row.CustomerName,
    CustomerCode: row.CustomerCode,
    PriceListNo: row.Role === 'customer' ? (row.PriceListNo ?? 2) : null,
    IsActive: Boolean(row.IsActive),
    LastLoginAt: row.LastLoginAt ? new Date(row.LastLoginAt).toISOString() : null,
  };
}

async function getCustomerPriceListNo(customerCode: string): Promise<number> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input('customerCode', sql.NVarChar(50), customerCode)
    .query(`
      SELECT COALESCE(cs.PriceListNo, 2) AS PriceListNo
      FROM dbo.CARI_HESAPLAR c
      LEFT JOIN dbo.B2B_CustomerSettings cs ON cs.CustomerCode = c.cari_kod
      WHERE c.cari_kod = @customerCode
    `);
  return Number(res.recordset[0]?.PriceListNo ?? 2);
}

function getOrderBySql(sort: CatalogSort | undefined, alias = ''): string {
  const p = alias ? `${alias}.` : '';
  const prefixExact = `CASE WHEN @exactSearch <> '' AND LOWER(${p}ProductCode) = LOWER(@exactSearch) THEN 0 ELSE 1 END`;
  switch (sort) {
    case 'price_asc':
      return `${prefixExact}, CASE WHEN ${p}StockQuantity > 0 THEN 0 ELSE 1 END, ${p}CustomerPrice ASC, ${p}ProductCode ASC`;
    case 'price_desc':
      return `${prefixExact}, CASE WHEN ${p}StockQuantity > 0 THEN 0 ELSE 1 END, ${p}CustomerPrice DESC, ${p}ProductCode ASC`;
    case 'stock_desc':
      return `${prefixExact}, ${p}StockQuantity DESC, ${p}ProductCode ASC`;
    case 'newest':
      // "Yeni gelenler": en son stok girişi yapılan (alınan) ürün en üstte;
      // stok girişi hiç olmayan ürünler oluşturulma tarihine göre sıralanır.
      return `${prefixExact}, COALESCE(${p}LastEntryDate, ${p}CreatedAt) DESC, ${p}ProductCode DESC`;
    default:
      return `${prefixExact}, CASE WHEN ${p}StockQuantity > 0 THEN 0 ELSE 1 END, ${p}ProductCode ASC`;
  }
}

export async function getBrandsForCategory(category: string): Promise<string[]> {
  const name = (category || '').trim();
  if (!name || name === 'Tümü') return [];
  try {
    const pool = await getPool();
    const res = await pool
      .request()
      .input('category', sql.NVarChar(200), name)
      .query(`
        SELECT DISTINCT COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand
        FROM dbo.STOKLAR s
        LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID AND cc.IsActive = 1
        LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
        LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
        WHERE s.sto_iptal = 0
          AND s.sto_pasif_fl = 0
          AND COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) = @category
        ORDER BY Brand ASC
      `);
    return (res.recordset as Array<{ Brand: string }>)
      .map((r) => (r.Brand || '').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function getCatalogForCustomer(query: CatalogQuery): Promise<CatalogResult> {
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize || 12)));
  const offset = (page - 1) * pageSize;
  const priceListNo = await getCustomerPriceListNo(query.customerCode);

  const search = query.search?.trim() || '';
  const category = query.category && query.category !== 'Tümü' ? query.category.trim() : '';
  const brand = query.brand && query.brand !== 'Tümü' ? query.brand.trim() : '';
  const inStockOnly = Boolean(query.inStockOnly);
  const sort: CatalogSort = query.sort || 'default';

  const cacheKey = `catalog:${query.customerCode}:${priceListNo}:${search}:${category}:${brand}:${inStockOnly}:${sort}:${page}:${pageSize}`;
  const cached = appCache.get<CatalogResult>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();

  const req = pool
    .request()
    .input('customerCode', sql.NVarChar(50), query.customerCode)
    .input('priceListNo', sql.Int, priceListNo)
    .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
    .input('exactSearch', sql.NVarChar(100), search)
    .input('category', sql.NVarChar(100), category)
    .input('brand', sql.NVarChar(100), brand)
    .input('inStockOnly', sql.Bit, inStockOnly ? 1 : 0)
    .input('offset', sql.Int, offset)
    .input('pageSize', sql.Int, pageSize);

  const barcodeCteSql = search
    ? `BarcodeHits AS (
      SELECT DISTINCT bar_stokkodu
      FROM dbo.BARKOD_TANIMLARI
      WHERE bar_iptal = 0 AND bar_kodu LIKE @search
    ),`
    : '';

  const searchFilterSql = search
    ? `AND (
        s.sto_kod LIKE @search
        OR s.sto_isim LIKE @search
        OR s.sto_kod IN (SELECT bar_stokkodu FROM BarcodeHits)
      )`
    : '';

  const result = await req.query(`
    ${barcodeCteSql ? `WITH ${barcodeCteSql}` : 'WITH'}
    StockBalance AS (
      SELECT
        sho_StokKodu,
        SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
      FROM dbo.STOK_HAREKETLERI_OZET
      GROUP BY sho_StokKodu
    ),
    Reserved AS (
      SELECT
        oi.ProductCode,
        SUM(oi.Quantity) AS ReservedQty
      FROM dbo.B2B_OrderItems oi
      INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
      WHERE o.Status IN (${RESERVED_STATUSES_SQL})
      GROUP BY oi.ProductCode
    ),
    LastEntry AS (
      -- "Yeni gelenler": ürünün son NORMAL ALIŞ girişi tarihi.
      -- sth_tip = 0 (giriş), sth_normal_iade = 0 (iade değil) → alış iadesi hariç.
      SELECT
        sth_stok_kod AS ProductCode,
        MAX(sth_tarih) AS LastEntryDate
      FROM dbo.STOK_HAREKETLERI
      WHERE sth_iptal = 0 AND sth_tip = 0 AND sth_normal_iade = 0
      GROUP BY sth_stok_kod
    ),
    CatalogBase AS (
      SELECT
        s.sto_kod AS ProductID,
        s.sto_kod AS ProductCode,
        s.sto_isim AS ProductName,
        COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) AS Category,
        COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
        COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
        CASE
          WHEN (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
            THEN CAST(FLOOR(COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) AS INT)
          ELSE 0
        END AS StockQuantity,
        CAST(${VAT_SQL} AS FLOAT) AS VatRate,
        s.sto_resim_url AS RawImageUrl,
        CAST(NULL AS NVARCHAR(200)) AS Description,
        CAST(COALESCE(NULLIF(cp.CustomerPrice, 0), NULLIF(fl_cust.sfiyat_fiyati, 0), NULLIF(fl_def.sfiyat_fiyati, 0), 0) AS FLOAT) AS CustomerPrice,
        N'TRY' AS Currency,
        CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS IsSaleOpen,
        ps.InactiveReason AS InactiveReason,
        s.sto_create_date AS CreatedAt,
        le.LastEntryDate AS LastEntryDate
      FROM dbo.STOKLAR s
      LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID AND cc.IsActive = 1
      LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
      LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
      LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
      LEFT JOIN LastEntry le ON le.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_CustomerPrices cp ON cp.CustomerCode = @customerCode AND cp.ProductCode = s.sto_kod
      LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_cust
        ON fl_cust.sfiyat_stokkod = s.sto_kod AND fl_cust.sfiyat_listesirano = @priceListNo AND fl_cust.sfiyat_iptal = 0
      LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_def
        ON fl_def.sfiyat_stokkod = s.sto_kod AND fl_def.sfiyat_listesirano = 1 AND fl_def.sfiyat_iptal = 0
      WHERE s.sto_iptal = 0
        AND s.sto_pasif_fl = 0
        AND (cp.CustomerPrice > 0 OR fl_cust.sfiyat_fiyati > 0 OR fl_def.sfiyat_fiyati > 0)
        ${searchFilterSql}
    ),
    Filtered AS (
      SELECT * FROM CatalogBase
      WHERE (@category = '' OR Category = @category)
        AND (@brand = '' OR Brand = @brand)
        AND StockQuantity > 0
        AND IsSaleOpen = 1
    ),
    Paged AS (
      SELECT
        *
      FROM Filtered
      ORDER BY ${getOrderBySql(sort)}
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    )
    SELECT
      p.ProductID,
      p.ProductCode,
      p.ProductName,
      ${barcodeSql('p.ProductCode')} AS Barcode,
      p.Category,
      p.Brand,
      p.Unit,
      p.StockQuantity,
      p.VatRate,
      ${imageSql('p.ProductCode', 'p.RawImageUrl')} AS ProductImage,
      COALESCE(pi.Status, 'pending') AS ImageStatus,
      p.Description,
      p.CustomerPrice,
      p.Currency,
      p.IsSaleOpen,
      p.InactiveReason
    FROM Paged p
    LEFT JOIN dbo.B2B_ProductImages pi ON pi.ProductCode = p.ProductCode
    ORDER BY ${getOrderBySql(sort, 'p')}
    OPTION (RECOMPILE);
  `);

  const rows = result.recordset as CustomerProductView[];
  const items: CustomerProductView[] = rows;

  // Toplam kayıt sayısı: pahalı COUNT(*) OVER() yerine hafif, önbellekli sayım.
  let total = 0;
  if (items.length > 0) {
    const countCacheKey = `catalog:count:${query.customerCode}:${priceListNo}:${search}:${category}:${brand}:${inStockOnly ? 1 : 0}`;
    const cachedTotal = appCache.get<number>(countCacheKey);
    if (cachedTotal !== null && cachedTotal !== undefined) {
      total = cachedTotal;
    } else {
      const countRes = await pool
        .request()
        .input('customerCode', sql.NVarChar(50), query.customerCode)
        .input('priceListNo', sql.Int, priceListNo)
        .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
        .input('category', sql.NVarChar(100), category)
        .input('brand', sql.NVarChar(100), brand)
        .input('inStockOnly', sql.Bit, inStockOnly ? 1 : 0)
        .query(`
          ${barcodeCteSql ? `WITH ${barcodeCteSql}` : 'WITH'}
          StockBalance AS (
            SELECT sho_StokKodu,
              SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
            FROM dbo.STOK_HAREKETLERI_OZET
            GROUP BY sho_StokKodu
          ),
          Reserved AS (
            SELECT oi.ProductCode, SUM(oi.Quantity) AS ReservedQty
            FROM dbo.B2B_OrderItems oi
            INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
            WHERE o.Status IN (${RESERVED_STATUSES_SQL})
            GROUP BY oi.ProductCode
          ),
          CatalogBase AS (
            SELECT
              s.sto_kod,
              COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) AS Category,
              COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
              CASE
                WHEN (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0 THEN 1
                ELSE 0
              END AS HasStock
            FROM dbo.STOKLAR s
            LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
            LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID AND cc.IsActive = 1
            LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
            LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
            LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
            LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
            LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
            LEFT JOIN dbo.B2B_CustomerPrices cp ON cp.CustomerCode = @customerCode AND cp.ProductCode = s.sto_kod
            LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_cust
              ON fl_cust.sfiyat_stokkod = s.sto_kod AND fl_cust.sfiyat_listesirano = @priceListNo AND fl_cust.sfiyat_iptal = 0
            LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_def
              ON fl_def.sfiyat_stokkod = s.sto_kod AND fl_def.sfiyat_listesirano = 1 AND fl_def.sfiyat_iptal = 0
            WHERE s.sto_iptal = 0
              AND s.sto_pasif_fl = 0
              AND (cp.CustomerPrice > 0 OR fl_cust.sfiyat_fiyati > 0 OR fl_def.sfiyat_fiyati > 0)
              ${searchFilterSql}
          )
          SELECT COUNT(*) AS Total FROM CatalogBase
          WHERE (@category = '' OR Category = @category)
            AND (@brand = '' OR Brand = @brand)
            AND HasStock = 1
          OPTION (RECOMPILE);
        `);
      total = Number(countRes.recordset[0]?.Total ?? 0);
      appCache.set(countCacheKey, total, 30_000);
    }
  }
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const payload: CatalogResult = {
    items,
    total,
    page,
    pageSize,
    totalPages,
  };
  appCache.set(cacheKey, payload, 15_000);
  return payload;
}

/**
 * Giriş yapmamış ziyaretçiler için ürün kataloğu:
 * KESİNLİKLE fiyat (CustomerPrice/List1Price) veya stok adedi (StockQuantity) içermez.
 */
export async function getPublicCatalog(query: PublicCatalogQuery): Promise<PublicCatalogResult> {
  const page = Math.max(1, Number(query.page || 1));
  const pageSize = Math.min(48, Math.max(1, Number(query.pageSize || 12)));
  const offset = (page - 1) * pageSize;

  const search = query.search?.trim() || '';
  const category = query.category && query.category !== 'Tümü' ? query.category.trim() : '';
  const brand = query.brand && query.brand !== 'Tümü' ? query.brand.trim() : '';

  const sortKey = query.sort === 'default' ? 'default' : 'newest';
  const cacheKey = `catalog:public:${sortKey}:${search}:${category}:${brand}:${page}:${pageSize}`;
  const cached = appCache.get<PublicCatalogResult>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();
  const req = pool
    .request()
    .input('search', sql.NVarChar(200), search ? `%${search}%` : '')
    .input('exactSearch', sql.NVarChar(100), search)
    .input('category', sql.NVarChar(100), category)
    .input('brand', sql.NVarChar(100), brand)
    .input('offset', sql.Int, offset)
    .input('pageSize', sql.Int, pageSize)
    .input('sortKey', sql.NVarChar(20), sortKey);

  const barcodeCteSql = search
    ? `WITH BarcodeHits AS (
      SELECT DISTINCT bar_stokkodu
      FROM dbo.BARKOD_TANIMLARI
      WHERE bar_iptal = 0 AND bar_kodu LIKE @search
    ),`
    : 'WITH';

  const searchFilterSql = search
    ? `AND (
        s.sto_kod LIKE @search
        OR s.sto_isim LIKE @search
        OR s.sto_kod IN (SELECT bar_stokkodu FROM BarcodeHits)
      )`
    : '';

  const result = await req.query(`
    ${barcodeCteSql}
    StockBalance AS (
      SELECT
        sho_StokKodu,
        SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
      FROM dbo.STOK_HAREKETLERI_OZET
      GROUP BY sho_StokKodu
    ),
    Reserved AS (
      SELECT
        oi.ProductCode,
        SUM(oi.Quantity) AS ReservedQty
      FROM dbo.B2B_OrderItems oi
      INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
      WHERE o.Status IN (${RESERVED_STATUSES_SQL})
      GROUP BY oi.ProductCode
    ),
    LastEntry AS (
      SELECT
        sth_stok_kod AS ProductCode,
        MAX(sth_tarih) AS LastEntryDate
      FROM dbo.STOK_HAREKETLERI
      WHERE sth_iptal = 0 AND sth_tip = 0 AND sth_normal_iade = 0
      GROUP BY sth_stok_kod
    ),
    Paged AS (
      SELECT
        s.sto_kod AS ProductID,
        s.sto_kod AS ProductCode,
        s.sto_isim AS ProductName,
        COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) AS Category,
        COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
        COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
        s.sto_resim_url AS RawImageUrl,
        COUNT(*) OVER() AS TotalCount
      FROM dbo.STOKLAR s
      LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID AND cc.IsActive = 1
      LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
      LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
      LEFT JOIN LastEntry le ON le.ProductCode = s.sto_kod
      WHERE s.sto_iptal = 0
        AND s.sto_pasif_fl = 0
        AND (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
        AND (@category = '' OR COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) = @category)
        AND (@brand = '' OR COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') = @brand)
        ${searchFilterSql}
      ORDER BY
        CASE WHEN @exactSearch <> '' AND LOWER(s.sto_kod) = LOWER(@exactSearch) THEN 0 ELSE 1 END,
        CASE WHEN @sortKey = 'newest' THEN COALESCE(le.LastEntryDate, s.sto_create_date) END DESC,
        s.sto_kod ASC
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    )
    SELECT
      p.ProductID,
      p.ProductCode,
      p.ProductName,
      ${barcodeSql('p.ProductCode')} AS Barcode,
      p.Category,
      p.Brand,
      p.Unit,
      ${imageSql('p.ProductCode', 'p.RawImageUrl')} AS ProductImage,
      COALESCE(pi.Status, 'pending') AS ImageStatus,
      p.TotalCount
    FROM Paged p
    LEFT JOIN dbo.B2B_ProductImages pi ON pi.ProductCode = p.ProductCode
    ORDER BY
      CASE WHEN @exactSearch <> '' AND LOWER(p.ProductCode) = LOWER(@exactSearch) THEN 0 ELSE 1 END,
      p.ProductCode ASC
    OPTION (RECOMPILE);
  `);

  const rows = result.recordset as Array<PublicProductView & { TotalCount: number }>;
  const total = rows.length > 0 ? Number(rows[0].TotalCount) : 0;
  const items: PublicProductView[] = rows.map(({ TotalCount: _tc, ...rest }) => rest);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const payload: PublicCatalogResult = {
    items,
    total,
    page,
    pageSize,
    totalPages,
  };
  appCache.set(cacheKey, payload, 20_000);
  return payload;
}

export interface TaxonomySummary {
  categories: Array<{ name: string; count: number }>;
  brands: Array<{ name: string; count: number }>;
}

export async function getTaxonomySummary(): Promise<TaxonomySummary> {
  const cacheKey = 'categories:taxonomy_summary';
  const cached = appCache.get<TaxonomySummary>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();
  const [catRes, brandRes] = await Promise.all([
    // Kategoriler Mikro STOK_KATEGORILERI tablosundan gelen B2B_Categories listesinden beslenir.
    pool.request().query(`
      SELECT
        c.Name AS name,
        COUNT(s.sto_kod) AS count
      FROM dbo.B2B_Categories c
      INNER JOIN dbo.B2B_ProductCategoryMap m ON m.CategoryID = c.CategoryID
      INNER JOIN dbo.STOKLAR s ON s.sto_kod = m.ProductCode
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      WHERE c.IsActive = 1 AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0
      GROUP BY c.CategoryID, c.Name, c.SortOrder
      HAVING COUNT(s.sto_kod) > 0
      ORDER BY c.SortOrder ASC, COUNT(s.sto_kod) DESC, c.Name ASC
    `),
    pool.request().query(`
      SELECT COALESCE(pb.Brand, tx.AutoBrand) AS name, COUNT(*) AS count
      FROM dbo.B2B_ProductTaxonomy tx
      INNER JOIN dbo.STOKLAR s ON s.sto_kod = tx.ProductCode
      LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = tx.ProductCode
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
      GROUP BY COALESCE(pb.Brand, tx.AutoBrand)
      ORDER BY
        CASE WHEN COALESCE(pb.Brand, tx.AutoBrand) = N'Diğer Markalar' THEN 1 ELSE 0 END,
        COUNT(*) DESC,
        COALESCE(pb.Brand, tx.AutoBrand) ASC
    `),
  ]);

  const summary: TaxonomySummary = {
    categories: catRes.recordset,
    brands: brandRes.recordset,
  };
  appCache.set(cacheKey, summary, 5 * 60_000);
  return summary;
}

export async function getCategoriesForCustomer(customerCode: string): Promise<string[]> {
  const summary = await getTaxonomySummary();
  void customerCode;
  return summary.categories.map((c) => c.name);
}

/** Genel kategori hariç gerçek kategori sayısı (dashboard "eksik veri" uyarısı için). */
export async function countRealCategories(): Promise<number> {
  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT COUNT(*) AS c FROM dbo.B2B_Categories
    WHERE IsActive = 1 AND Name <> N'Genel'
  `);
  return Number(res.recordset[0]?.c ?? 0);
}

export interface ProductStockInfo {
  ProductCode: string;
  ProductName: string;
  Unit: string;
  MikroStock: number;
  StockAdjustment: number;
  ReservedQty: number;
  AvailableStock: number;
  B2BActive: boolean;
  InactiveReason: string | null;
}

/** Admin stok ekranındaki ile aynı formül: Mikro stok + ayar - B2B rezerve */
export async function getProductStockInfo(productCode: string): Promise<ProductStockInfo | null> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input('code', sql.NVarChar(50), productCode)
    .query(`
      SELECT
        s.sto_kod AS ProductCode,
        s.sto_isim AS ProductName,
        COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
        CAST(FLOOR(COALESCE((
          SELECT SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade)
          FROM dbo.STOK_HAREKETLERI_OZET WHERE sho_StokKodu = s.sto_kod
        ), 0)) AS INT) AS MikroStock,
        CAST(COALESCE(ps.StockAdjustment, 0) AS INT) AS StockAdjustment,
        CAST(COALESCE((
          SELECT SUM(oi.Quantity)
          FROM dbo.B2B_OrderItems oi
          INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
          WHERE oi.ProductCode = s.sto_kod AND o.Status IN (${RESERVED_STATUSES_SQL})
        ), 0) AS INT) AS ReservedQty,
        CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS B2BActive,
        ps.InactiveReason
      FROM dbo.STOKLAR s
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      WHERE s.sto_kod = @code AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0
    `);

  const row = res.recordset[0] as
    | {
        ProductCode: string;
        ProductName: string;
        Unit: string;
        MikroStock: number;
        StockAdjustment: number;
        ReservedQty: number;
        B2BActive: boolean | number;
        InactiveReason: string | null;
      }
    | undefined;
  if (!row) return null;

  const raw = Number(row.MikroStock) + Number(row.StockAdjustment) - Number(row.ReservedQty);
  return {
    ProductCode: String(row.ProductCode),
    ProductName: String(row.ProductName),
    Unit: String(row.Unit),
    MikroStock: Number(row.MikroStock),
    StockAdjustment: Number(row.StockAdjustment),
    ReservedQty: Number(row.ReservedQty),
    AvailableStock: raw > 0 ? Math.floor(raw) : 0,
    B2BActive: Boolean(row.B2BActive),
    InactiveReason: row.InactiveReason ?? null,
  };
}

export async function quickLookupForCustomer(
  customerCode: string,
  search: string,
): Promise<CustomerProductView[]> {
  const clean = search.trim();
  if (!clean) return [];
  const priceListNo = await getCustomerPriceListNo(customerCode);
  const cacheKey = `quick:${customerCode}:${priceListNo}:${clean.toLowerCase()}`;
  const cached = appCache.get<CustomerProductView[]>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();

  const res = await pool
    .request()
    .input('customerCode', sql.NVarChar(50), customerCode)
    .input('priceListNo', sql.Int, priceListNo)
    .input('like', sql.NVarChar(200), `%${clean}%`)
    .input('prefix', sql.NVarChar(200), `${clean}%`)
    .input('exact', sql.NVarChar(100), clean)
    .query(`
      WITH BarcodeHits AS (
        SELECT DISTINCT bar_stokkodu
        FROM dbo.BARKOD_TANIMLARI
        WHERE bar_iptal = 0 AND bar_kodu LIKE @like
      ),
      StockBalance AS (
        SELECT
          sho_StokKodu,
          SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade) AS MikroStock
        FROM dbo.STOK_HAREKETLERI_OZET
        GROUP BY sho_StokKodu
      ),
      Reserved AS (
        SELECT
          oi.ProductCode,
          SUM(oi.Quantity) AS ReservedQty
        FROM dbo.B2B_OrderItems oi
        INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
        WHERE o.Status IN (${RESERVED_STATUSES_SQL})
        GROUP BY oi.ProductCode
      )
      SELECT TOP 15
        s.sto_kod AS ProductID,
        s.sto_kod AS ProductCode,
        s.sto_isim AS ProductName,
        ${barcodeSql('s.sto_kod')} AS Barcode,
        COALESCE(cc.Name, tx.AutoCategory, ${CATEGORY_SQL}) AS Category,
        COALESCE(pb.Brand, tx.AutoBrand, N'Diğer Markalar') AS Brand,
        COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
        CASE
          WHEN (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
            THEN CAST(FLOOR(COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) AS INT)
          ELSE 0
        END AS StockQuantity,
        CAST(${VAT_SQL} AS FLOAT) AS VatRate,
        ${imageSql('s.sto_kod', 's.sto_resim_url')} AS ProductImage,
        COALESCE(pi.Status, 'pending') AS ImageStatus,
        CAST(NULL AS NVARCHAR(200)) AS Description,
        CAST(COALESCE(NULLIF(cp.CustomerPrice, 0), NULLIF(fl_cust.sfiyat_fiyati, 0), NULLIF(fl_def.sfiyat_fiyati, 0), 0) AS FLOAT) AS CustomerPrice,
        N'TRY' AS Currency,
        CAST(COALESCE(ps.B2BActive, 1) AS BIT) AS IsSaleOpen,
        ps.InactiveReason AS InactiveReason
      FROM dbo.STOKLAR s
      LEFT JOIN dbo.B2B_ProductCategoryMap pcm ON pcm.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_Categories cc ON cc.CategoryID = pcm.CategoryID AND cc.IsActive = 1
      LEFT JOIN dbo.B2B_ProductTaxonomy tx ON tx.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductBrand pb ON pb.ProductCode = s.sto_kod
      LEFT JOIN StockBalance sb ON sb.sho_StokKodu = s.sto_kod
      LEFT JOIN Reserved rv ON rv.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductSettings ps ON ps.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_ProductImages pi ON pi.ProductCode = s.sto_kod
      LEFT JOIN dbo.B2B_CustomerPrices cp ON cp.CustomerCode = @customerCode AND cp.ProductCode = s.sto_kod
      LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_cust
        ON fl_cust.sfiyat_stokkod = s.sto_kod AND fl_cust.sfiyat_listesirano = @priceListNo AND fl_cust.sfiyat_iptal = 0
      LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_def
        ON fl_def.sfiyat_stokkod = s.sto_kod AND fl_def.sfiyat_listesirano = 1 AND fl_def.sfiyat_iptal = 0
      WHERE s.sto_iptal = 0
        AND s.sto_pasif_fl = 0
        AND (COALESCE(sb.MikroStock, 0) + COALESCE(ps.StockAdjustment, 0) - COALESCE(rv.ReservedQty, 0)) > 0
        AND (cp.CustomerPrice > 0 OR fl_cust.sfiyat_fiyati > 0 OR fl_def.sfiyat_fiyati > 0)
        AND (
          s.sto_kod LIKE @like
          OR s.sto_isim LIKE @like
          OR s.sto_kod IN (SELECT bar_stokkodu FROM BarcodeHits)
        )
      ORDER BY
        CASE WHEN LOWER(s.sto_kod) = LOWER(@exact) THEN 0
             WHEN LOWER(s.sto_kod) LIKE LOWER(@prefix) THEN 1
             ELSE 2 END,
        s.sto_kod ASC
    `);

  const items = res.recordset as CustomerProductView[];
  appCache.set(cacheKey, items, 15_000);
  return items;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * SQL Server SERIALIZABLE + UPDLOCK/HOLDLOCK ile atomik stok kontrolü ve sipariş oluşturma.
 * İki müşteri aynı anda sipariş verdiğinde stok asla aşılmaz.
 */
export async function createOrderAtomic(params: {
  customerCode: string;
  customerName: string;
  userId: number;
  items: OrderItemInput[];
  orderNote?: string;
}): Promise<OrderWithItems> {
  const mergedMap = new Map<string, number>();
  for (const item of params.items) {
    const code = item.productCode.trim();
    if (!code || !Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new BusinessError('Sipariş adedi pozitif tam sayı olmalıdır.', 400);
    }
    mergedMap.set(code, (mergedMap.get(code) ?? 0) + item.quantity);
  }

  if (mergedMap.size === 0) {
    throw new BusinessError('Sepetinizde en az bir ürün bulunmalıdır.', 400);
  }

  const pool = await getPool();
  const priceListNo = await getCustomerPriceListNo(params.customerCode);

  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const conflicts: StockConflictErrorDetail[] = [];
    const resolvedLines: Array<{
      productCode: string;
      productName: string;
      barcode: string | null;
      unit: string;
      quantity: number;
      unitPrice: number;
      vatRate: number;
      lineSubtotal: number;
      lineVat: number;
      lineTotal: number;
    }> = [];

    for (const [productCode, quantity] of mergedMap.entries()) {
      // Kilitli okuma: başka eşzamanlı işlem bu ürünün B2B rezervasyonunu değiştiremez
      const rowRes = await tx
        .request()
        .input('customerCode', sql.NVarChar(50), params.customerCode)
        .input('priceListNo', sql.Int, priceListNo)
        .input('productCode', sql.NVarChar(50), productCode)
        .query(`
          SELECT
            s.sto_kod AS ProductCode,
            s.sto_isim AS ProductName,
            COALESCE(NULLIF(LTRIM(RTRIM(s.sto_birim1_ad)), ''), N'Adet') AS Unit,
            ${barcodeSql('s.sto_kod')} AS Barcode,
            s.sto_iptal,
            s.sto_pasif_fl,
            COALESCE(ps.B2BActive, 1) AS B2BActive,
            CAST(${VAT_SQL} AS FLOAT) AS VatRate,
            CAST(COALESCE(NULLIF(cp.CustomerPrice, 0), NULLIF(fl_cust.sfiyat_fiyati, 0), NULLIF(fl_def.sfiyat_fiyati, 0), 0) AS FLOAT) AS CustomerPrice,
            COALESCE((
              SELECT SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade)
              FROM dbo.STOK_HAREKETLERI_OZET
              WHERE sho_StokKodu = s.sto_kod
            ), 0) AS MikroStock,
            COALESCE(ps.StockAdjustment, 0) AS StockAdjustment,
            COALESCE((
              SELECT SUM(oi.Quantity)
              FROM dbo.B2B_OrderItems oi WITH (UPDLOCK, HOLDLOCK)
              INNER JOIN dbo.B2B_Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderID = oi.OrderID
              WHERE oi.ProductCode = s.sto_kod
                AND o.Status IN (${RESERVED_STATUSES_SQL})
            ), 0) AS ReservedQty
          FROM dbo.STOKLAR s
          LEFT JOIN dbo.B2B_ProductSettings ps WITH (UPDLOCK, HOLDLOCK) ON ps.ProductCode = s.sto_kod
          LEFT JOIN dbo.B2B_CustomerPrices cp ON cp.CustomerCode = @customerCode AND cp.ProductCode = s.sto_kod
          LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_cust
            ON fl_cust.sfiyat_stokkod = s.sto_kod AND fl_cust.sfiyat_listesirano = @priceListNo AND fl_cust.sfiyat_iptal = 0
          LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTELERI fl_def
            ON fl_def.sfiyat_stokkod = s.sto_kod AND fl_def.sfiyat_listesirano = 1 AND fl_def.sfiyat_iptal = 0
          WHERE s.sto_kod = @productCode
        `);

      const row = rowRes.recordset[0] as
        | {
            ProductCode: string;
            ProductName: string;
            Unit: string;
            Barcode: string | null;
            sto_iptal: boolean;
            sto_pasif_fl: boolean;
            B2BActive: boolean | number;
            VatRate: number;
            CustomerPrice: number;
            MikroStock: number;
            StockAdjustment: number;
            ReservedQty: number;
          }
        | undefined;

      if (!row || row.sto_iptal || row.sto_pasif_fl) {
        throw new BusinessError(`Ürün bulunamadı (${productCode}).`, 404);
      }

      if (!row.B2BActive) {
        throw new BusinessError(
          `${row.ProductName} (${row.ProductCode}) şu anda satışa kapalı.`,
          403,
        );
      }

      if (!row.CustomerPrice || row.CustomerPrice <= 0) {
        throw new BusinessError(
          `${row.ProductName} (${row.ProductCode}) için firmanıza tanımlı fiyat bulunamadı.`,
          403,
        );
      }

      const rawAvailable = row.MikroStock + row.StockAdjustment - row.ReservedQty;
      const available = rawAvailable > 0 ? Math.floor(rawAvailable) : 0;

      if (available < quantity) {
        conflicts.push({
          productCode: row.ProductCode,
          productName: row.ProductName,
          requested: quantity,
          available,
        });
        continue;
      }

      // Fiyatlar KDV DAHİL kabul edilir: satır tutarı = birim fiyat x adet.
      // KDV kırılımı yalnızca bilgi olarak saklanır, toplama eklenmez.
      const lineTotal = roundMoney(row.CustomerPrice * quantity);
      const lineSubtotal = roundMoney(lineTotal / (1 + row.VatRate / 100));
      const lineVat = roundMoney(lineTotal - lineSubtotal);

      resolvedLines.push({
        productCode: row.ProductCode,
        productName: row.ProductName,
        barcode: row.Barcode ?? null,
        unit: row.Unit,
        quantity,
        unitPrice: row.CustomerPrice,
        vatRate: row.VatRate,
        lineSubtotal,
        lineVat,
        lineTotal,
      });
    }

    if (conflicts.length > 0) {
      await tx.rollback();
      throw new StockConflictError(
        'Bazı ürünlerde yeterli stok kalmadığı için sipariş oluşturulamadı.',
        conflicts,
      );
    }

    const grandTotal = roundMoney(resolvedLines.reduce((s, l) => s + l.lineTotal, 0));
    const subtotal = roundMoney(resolvedLines.reduce((s, l) => s + l.lineSubtotal, 0));
    const vatTotal = roundMoney(resolvedLines.reduce((s, l) => s + l.lineVat, 0));

    const seqRes = await tx
      .request()
      .query('SELECT COALESCE(MAX(OrderID), 0) + 1001 AS nextSeq FROM dbo.B2B_Orders WITH (UPDLOCK)');
    const nextSeq = Number(seqRes.recordset[0].nextSeq);
    const orderNumber = `SIP-${new Date().getFullYear()}-${nextSeq}`;

    const orderInsertRes = await tx
      .request()
      .input('orderNumber', sql.NVarChar(50), orderNumber)
      .input('customerCode', sql.NVarChar(50), params.customerCode)
      .input('customerName', sql.NVarChar(250), params.customerName)
      .input('userId', sql.Int, params.userId)
      .input('subtotal', sql.Decimal(18, 2), subtotal)
      .input('vatTotal', sql.Decimal(18, 2), vatTotal)
      .input('grandTotal', sql.Decimal(18, 2), grandTotal)
      .input('orderNote', sql.NVarChar(1000), params.orderNote?.trim() || null)
      .query(`
        INSERT INTO dbo.B2B_Orders (OrderNumber, CustomerCode, CustomerName, UserID, Status, Subtotal, VatTotal, GrandTotal, OrderNote)
        OUTPUT INSERTED.OrderID
        VALUES (@orderNumber, @customerCode, @customerName, @userId, N'Onay bekliyor', @subtotal, @vatTotal, @grandTotal, @orderNote)
      `);

    const orderId = Number(orderInsertRes.recordset[0].OrderID);

    for (const line of resolvedLines) {
      await tx
        .request()
        .input('orderId', sql.Int, orderId)
        .input('productCode', sql.NVarChar(50), line.productCode)
        .input('productName', sql.NVarChar(250), line.productName)
        .input('barcode', sql.NVarChar(60), line.barcode)
        .input('unit', sql.NVarChar(30), line.unit)
        .input('quantity', sql.Int, line.quantity)
        .input('unitPrice', sql.Decimal(18, 2), line.unitPrice)
        .input('vatRate', sql.Decimal(5, 2), line.vatRate)
        .input('lineSubtotal', sql.Decimal(18, 2), line.lineSubtotal)
        .input('lineVat', sql.Decimal(18, 2), line.lineVat)
        .input('lineTotal', sql.Decimal(18, 2), line.lineTotal)
        .query(`
          INSERT INTO dbo.B2B_OrderItems (OrderID, ProductCode, ProductName, Barcode, Unit, Quantity, UnitPrice, VatRate, LineSubtotal, LineVat, LineTotal)
          VALUES (@orderId, @productCode, @productName, @barcode, @unit, @quantity, @unitPrice, @vatRate, @lineSubtotal, @lineVat, @lineTotal)
        `);
    }

    await tx
      .request()
      .input('userId', sql.Int, params.userId)
      .input('customerCode', sql.NVarChar(50), params.customerCode)
      .input('orderNumber', sql.NVarChar(100), orderNumber)
      .input('details', sql.NVarChar(1000), `${resolvedLines.length} kalem, Toplam: ${grandTotal.toFixed(2)} TRY`)
      .query(`
        INSERT INTO dbo.B2B_AuditLogs (UserID, CustomerCode, Action, EntityType, EntityID, Details)
        VALUES (@userId, @customerCode, 'ORDER_CREATED', 'Order', @orderNumber, @details)
      `);

    await tx.commit();
    invalidateCatalogCaches();

    const created = await getOrderById(orderId);
    if (!created) throw new BusinessError('Sipariş kaydı okunamadı.', 500);
    return created;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // Zaten rollback edilmiş olabilir
    }
    throw err;
  }
}

function mapOrdersWithItems(
  orders: Array<Record<string, unknown>>,
  items: DbOrderItem[],
): OrderWithItems[] {
  const byOrder = new Map<number, DbOrderItem[]>();
  for (const item of items) {
    const arr = byOrder.get(item.OrderID) || [];
    arr.push(item);
    byOrder.set(item.OrderID, arr);
  }

  return orders.map((o) => ({
    OrderID: Number(o.OrderID),
    OrderNumber: String(o.OrderNumber),
    CustomerCode: String(o.CustomerCode),
    CustomerName: String(o.CustomerName),
    UserID: Number(o.UserID),
    Status: o.Status as OrderStatus,
    Subtotal: Number(o.Subtotal),
    VatTotal: Number(o.VatTotal),
    GrandTotal: Number(o.GrandTotal),
    OrderNote: o.OrderNote ? String(o.OrderNote) : null,
    CreatedAt: new Date(o.CreatedAt as string).toISOString(),
    UpdatedAt: new Date(o.UpdatedAt as string).toISOString(),
    CreatedByName: o.CreatedByName ? String(o.CreatedByName) : undefined,
    Items: byOrder.get(Number(o.OrderID)) || [],
  }));
}

export async function getOrderById(orderId: number): Promise<OrderWithItems | null> {
  const pool = await getPool();
  const orderRes = await pool
    .request()
    .input('orderId', sql.Int, orderId)
    .query(`
      SELECT o.*, u.FullName AS CreatedByName
      FROM dbo.B2B_Orders o
      INNER JOIN dbo.B2B_Users u ON u.UserID = o.UserID
      WHERE o.OrderID = @orderId
    `);
  if (orderRes.recordset.length === 0) return null;

  const itemsRes = await pool
    .request()
    .input('orderId', sql.Int, orderId)
    .query('SELECT * FROM dbo.B2B_OrderItems WHERE OrderID = @orderId ORDER BY OrderItemID ASC');

  return mapOrdersWithItems(orderRes.recordset, itemsRes.recordset as DbOrderItem[])[0];
}

export async function getOrdersForCustomer(customerCode: string): Promise<OrderWithItems[]> {
  const pool = await getPool();
  const ordersRes = await pool
    .request()
    .input('customerCode', sql.NVarChar(50), customerCode)
    .query(`
      SELECT o.*, u.FullName AS CreatedByName
      FROM dbo.B2B_Orders o
      INNER JOIN dbo.B2B_Users u ON u.UserID = o.UserID
      WHERE o.CustomerCode = @customerCode
      ORDER BY o.OrderID DESC
    `);

  if (ordersRes.recordset.length === 0) return [];

  const itemsRes = await pool
    .request()
    .input('customerCode', sql.NVarChar(50), customerCode)
    .query(`
      SELECT oi.*
      FROM dbo.B2B_OrderItems oi
      INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
      WHERE o.CustomerCode = @customerCode
      ORDER BY oi.OrderItemID ASC
    `);

  return mapOrdersWithItems(ordersRes.recordset, itemsRes.recordset as DbOrderItem[]);
}

export async function getAllOrdersForAdmin(statusFilter?: string): Promise<OrderWithItems[]> {
  const pool = await getPool();
  const hasFilter = Boolean(statusFilter && statusFilter !== 'Tümü');

  const ordersRes = await pool
    .request()
    .input('status', sql.NVarChar(40), hasFilter ? statusFilter! : '')
    .query(`
      SELECT o.*, u.FullName AS CreatedByName
      FROM dbo.B2B_Orders o
      INNER JOIN dbo.B2B_Users u ON u.UserID = o.UserID
      WHERE (@status = '' OR o.Status = @status)
      ORDER BY o.OrderID DESC
    `);

  if (ordersRes.recordset.length === 0) return [];

  const itemsRes = await pool
    .request()
    .input('status', sql.NVarChar(40), hasFilter ? statusFilter! : '')
    .query(`
      SELECT oi.*
      FROM dbo.B2B_OrderItems oi
      INNER JOIN dbo.B2B_Orders o ON o.OrderID = oi.OrderID
      WHERE (@status = '' OR o.Status = @status)
      ORDER BY oi.OrderItemID ASC
    `);

  return mapOrdersWithItems(ordersRes.recordset, itemsRes.recordset as DbOrderItem[]);
}

const ACTIVE_RESERVING_STATUSES = new Set<OrderStatus>([
  'Sipariş alındı',
  'Onay bekliyor',
  'Onaylandı',
  'Hazırlanıyor',
]);

export async function updateOrderStatusAtomic(
  orderId: number,
  newStatus: OrderStatus,
  adminUserId: number,
): Promise<OrderWithItems> {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const orderRes = await tx
      .request()
      .input('orderId', sql.Int, orderId)
      .query('SELECT * FROM dbo.B2B_Orders WITH (UPDLOCK, HOLDLOCK) WHERE OrderID = @orderId');

    const order = orderRes.recordset[0] as
      | { OrderID: number; OrderNumber: string; CustomerCode: string; Status: OrderStatus }
      | undefined;

    if (!order) {
      throw new BusinessError('Sipariş bulunamadı.', 404);
    }

    const oldStatus = order.Status;
    if (oldStatus === newStatus) {
      await tx.commit();
      return (await getOrderById(orderId))!;
    }

    // İptal/Tamamlandı durumundan tekrar stok rezerve eden duruma geçiliyorsa stok kontrolü yap
    if (!ACTIVE_RESERVING_STATUSES.has(oldStatus) && ACTIVE_RESERVING_STATUSES.has(newStatus)) {
      const itemsRes = await tx
        .request()
        .input('orderId', sql.Int, orderId)
        .query('SELECT * FROM dbo.B2B_OrderItems WHERE OrderID = @orderId');

      const conflicts: StockConflictErrorDetail[] = [];
      for (const item of itemsRes.recordset as DbOrderItem[]) {
        const stockRes = await tx
          .request()
          .input('productCode', sql.NVarChar(50), item.ProductCode)
          .query(`
            SELECT
              COALESCE((
                SELECT SUM(sho_GirisNormal + sho_GirisIade - sho_CikisNormal - sho_CikisIade)
                FROM dbo.STOK_HAREKETLERI_OZET WHERE sho_StokKodu = @productCode
              ), 0) AS MikroStock,
              COALESCE((
                SELECT StockAdjustment FROM dbo.B2B_ProductSettings WITH (UPDLOCK) WHERE ProductCode = @productCode
              ), 0) AS StockAdjustment,
              COALESCE((
                SELECT SUM(oi.Quantity)
                FROM dbo.B2B_OrderItems oi WITH (UPDLOCK, HOLDLOCK)
                INNER JOIN dbo.B2B_Orders o WITH (UPDLOCK, HOLDLOCK) ON o.OrderID = oi.OrderID
                WHERE oi.ProductCode = @productCode AND o.Status IN (${RESERVED_STATUSES_SQL})
              ), 0) AS ReservedQty
          `);

        const s = stockRes.recordset[0];
        const available = Math.max(0, Math.floor(s.MikroStock + s.StockAdjustment - s.ReservedQty));
        if (available < item.Quantity) {
          conflicts.push({
            productCode: item.ProductCode,
            productName: item.ProductName,
            requested: item.Quantity,
            available,
          });
        }
      }

      if (conflicts.length > 0) {
        await tx.rollback();
        throw new StockConflictError(
          'Sipariş yeniden aktif edilemedi: yeterli stok bulunmuyor.',
          conflicts,
        );
      }
    }

    await tx
      .request()
      .input('orderId', sql.Int, orderId)
      .input('status', sql.NVarChar(40), newStatus)
      .query(
        'UPDATE dbo.B2B_Orders SET Status = @status, UpdatedAt = SYSUTCDATETIME() WHERE OrderID = @orderId',
      );

    await tx
      .request()
      .input('userId', sql.Int, adminUserId)
      .input('customerCode', sql.NVarChar(50), order.CustomerCode)
      .input('orderNumber', sql.NVarChar(100), order.OrderNumber)
      .input('details', sql.NVarChar(1000), `${oldStatus} -> ${newStatus}`)
      .query(`
        INSERT INTO dbo.B2B_AuditLogs (UserID, CustomerCode, Action, EntityType, EntityID, Details)
        VALUES (@userId, @customerCode, 'ORDER_STATUS_CHANGED', 'Order', @orderNumber, @details)
      `);

    await tx.commit();
    invalidateCatalogCaches();
    return (await getOrderById(orderId))!;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function getCustomersAdmin(search = ''): Promise<DbCustomer[]> {
  const pool = await getPool();
  const res = await pool
    .request()
    .input('search', sql.NVarChar(200), search.trim() ? `%${search.trim()}%` : '')
    .query(`
      SELECT
        c.cari_kod AS CustomerID,
        c.cari_kod AS CustomerCode,
        LTRIM(RTRIM(CONCAT(c.cari_unvan1, ' ', c.cari_unvan2))) AS CustomerName,
        NULLIF(LTRIM(RTRIM(c.cari_vdaire_adi)), '') AS TaxOffice,
        NULLIF(LTRIM(RTRIM(c.cari_vdaire_no)), '') AS TaxNumber,
        NULLIF(LTRIM(RTRIM(c.cari_CepTel)), '') AS Phone,
        NULLIF(LTRIM(RTRIM(c.cari_EMail)), '') AS Email,
        NULL AS Address,
        COALESCE(cs.PriceListNo, 2) AS PriceListNo,
        COALESCE(sfl.sfl_aciklama, N'NET FİYAT') AS PriceListName,
        CAST(COALESCE(cs.B2BActive, 1) AS INT) AS IsActive
      FROM dbo.CARI_HESAPLAR c
      LEFT JOIN dbo.B2B_CustomerSettings cs ON cs.CustomerCode = c.cari_kod
      LEFT JOIN dbo.STOK_SATIS_FIYAT_LISTE_TANIMLARI sfl
        ON sfl.sfl_sirano = COALESCE(cs.PriceListNo, 2)
      WHERE c.cari_iptal = 0
        AND LTRIM(RTRIM(c.cari_unvan1)) <> ''
        AND (@search = '' OR c.cari_kod LIKE @search OR c.cari_unvan1 LIKE @search OR c.cari_unvan2 LIKE @search)
      ORDER BY
        CASE WHEN EXISTS (SELECT 1 FROM dbo.B2B_Users u WHERE u.CustomerCode = c.cari_kod) THEN 0 ELSE 1 END,
        c.cari_kod ASC
    `);
  return res.recordset as DbCustomer[];
}
