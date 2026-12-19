import { getPool, sql } from '../db/mssql.js';
import { appCache, invalidateCatalogCaches } from '../utils/cache.js';

function normalizeKey(input: string): string {
  return input
    .replaceAll('İ', 'i')
    .replaceAll('I', 'i')
    .replaceAll('ı', 'i')
    .replaceAll('Ğ', 'g')
    .replaceAll('ğ', 'g')
    .replaceAll('Ü', 'u')
    .replaceAll('ü', 'u')
    .replaceAll('Ş', 's')
    .replaceAll('ş', 's')
    .replaceAll('Ö', 'o')
    .replaceAll('ö', 'o')
    .replaceAll('Ç', 'c')
    .replaceAll('ç', 'c')
    .replace(/[\s_\-/.,]+/g, '')
    .toLowerCase();
}

function makeSlug(input: string): string {
  return input
    .replaceAll('İ', 'i')
    .replaceAll('I', 'i')
    .replaceAll('ı', 'i')
    .replaceAll('Ğ', 'g')
    .replaceAll('ğ', 'g')
    .replaceAll('Ü', 'u')
    .replaceAll('ü', 'u')
    .replaceAll('Ş', 's')
    .replaceAll('ş', 's')
    .replaceAll('Ö', 'o')
    .replaceAll('ö', 'o')
    .replaceAll('Ç', 'c')
    .replaceAll('ç', 'c')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

/**
 * Mikro STOK_KATEGORILERI kayıtlarını B2B kategorilerine kopyalar.
 * Yeni Mikro kategorileri (aktif olanlar) eklenir, silinmez; eşleştirme korunur.
 */
export async function syncCategoriesFromMikro(): Promise<{
  mikroCategories: number;
  b2bCategories: number;
  mappedProducts: number;
  created: string[];
}> {
  const pool = await getPool();

  const mikroRes = await pool.request().query(`
    SELECT
      LTRIM(RTRIM(ktg_kod)) AS Code,
      COALESCE(NULLIF(LTRIM(RTRIM(ktg_isim)), ''), LTRIM(RTRIM(ktg_kod))) AS Name
    FROM dbo.STOK_KATEGORILERI
    WHERE ktg_iptal = 0
  `);

  const existingRes = await pool
    .request()
    .query('SELECT CategoryID, Name FROM dbo.B2B_Categories');
  const existingByKey = new Map<string, number>();
  for (const row of existingRes.recordset as Array<{ CategoryID: number; Name: string }>) {
    existingByKey.set(normalizeKey(row.Name), Number(row.CategoryID));
  }

  const created: string[] = [];
  for (const row of mikroRes.recordset as Array<{ Code: string; Name: string }>) {
    const displayName = (row.Name || row.Code || '').trim();
    if (!displayName) continue;
    const key = normalizeKey(displayName);
    if (existingByKey.has(key)) continue;

    const insertRes = await pool
      .request()
      .input('name', sql.NVarChar(150), displayName)
      .input('slug', sql.NVarChar(150), makeSlug(displayName) || makeSlug(row.Code) || 'kategori')
      .input('order', sql.Int, 100)
      .query(`
        INSERT INTO dbo.B2B_Categories (Name, Slug, SortOrder)
        OUTPUT INSERTED.CategoryID
        VALUES (@name, @slug, @order)
      `);
    existingByKey.set(key, Number(insertRes.recordset[0].CategoryID));
    created.push(displayName);
  }

  const mapResult = await remapAllProducts();

  invalidateCatalogCaches();
  appCache.delete('categories:b2b_list');

  return {
    mikroCategories: mikroRes.recordset.length,
    b2bCategories: existingByKey.size,
    mappedProducts: mapResult.mapped,
    created,
  };
}

/**
 * Tüm aktif ürünleri kategorilere eşler.
 * Öncelik: yöneticinin elle atadığı eşleştirme > Mikro kategori kodu > ana grup > reyon >
 * kategori tablosundaki isim/kod eşleşmesi > "Genel".
 */
export async function remapAllProducts(): Promise<{ mapped: number; manualKept: number }> {
  const pool = await getPool();

  // SQL Server 2017 "TRIM" desteklemez ve burada çok satırlı IF/CTE karışımı ayrıştırma
  // hatası verdiği için eşleştirme JS tarafında yapılır.
  const [productsRes, categoriesRes] = await Promise.all([
    pool.request().query(`
      SELECT
        s.sto_kod AS ProductCode,
        LTRIM(RTRIM(COALESCE(s.sto_kategori_kodu, N''))) AS MikroCategory
      FROM dbo.STOKLAR s
      WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
    `),
    pool.request().query('SELECT CategoryID, Name FROM dbo.B2B_Categories ORDER BY SortOrder, CategoryID'),
  ]);

  const categories = categoriesRes.recordset as Array<{ CategoryID: number; Name: string }>;
  const byKey = new Map<string, number>();
  for (const c of categories) byKey.set(normalizeKey(c.Name), Number(c.CategoryID));
  const generalId = byKey.get('genel') ?? (categories[0] ? Number(categories[0].CategoryID) : null);

  const manualRes = await pool
    .request()
    .query('SELECT ProductCode FROM dbo.B2B_ProductCategoryMap WHERE IsManual = 1');
  const manualSet = new Set(
    (manualRes.recordset as Array<{ ProductCode: string }>).map((r) => String(r.ProductCode)),
  );

  const products = productsRes.recordset as Array<{ ProductCode: string; MikroCategory: string }>;

  // Mevcut kayıtlar (elle atananlar korunur)
  const existingRes = await pool
    .request()
    .query('SELECT ProductCode, CategoryID, IsManual FROM dbo.B2B_ProductCategoryMap');
  const existing = new Map<string, { categoryId: number; isManual: boolean }>();
  for (const r of existingRes.recordset as Array<{
    ProductCode: string;
    CategoryID: number;
    IsManual: boolean | number;
  }>) {
    existing.set(String(r.ProductCode), {
      categoryId: Number(r.CategoryID),
      isManual: Boolean(r.IsManual),
    });
  }

  const uniqueInsert = new Map<string, number>();
  const toUpdate: Array<{ code: string; categoryId: number }> = [];

  for (const p of products) {
    const code = String(p.ProductCode);
    if (manualSet.has(code)) continue;
    const key = normalizeKey(p.MikroCategory || '');
    const categoryId = (key && byKey.get(key)) || generalId;
    if (!categoryId) continue;

    const curr = existing.get(code);
    if (!curr) {
      uniqueInsert.set(code, categoryId);
    } else if (!curr.isManual && curr.categoryId !== categoryId) {
      toUpdate.push({ code, categoryId });
    }
  }

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const chunk = 300;
    const insertList = [...uniqueInsert.entries()];
    for (let i = 0; i < insertList.length; i += chunk) {
      const slice = insertList.slice(i, i + chunk);
      const req = tx.request();
      const values = slice
        .map(([code, cat], idx) => {
          req.input(`c${idx}`, sql.NVarChar(50), code);
          req.input(`k${idx}`, sql.Int, cat);
          return `(@c${idx}, @k${idx}, 0)`;
        })
        .join(', ');
      await req.query(`INSERT INTO dbo.B2B_ProductCategoryMap (ProductCode, CategoryID, IsManual) VALUES ${values}`);
    }

    for (const item of toUpdate) {
      await tx
        .request()
        .input('code', sql.NVarChar(50), item.code)
        .input('cat', sql.Int, item.categoryId)
        .query('UPDATE dbo.B2B_ProductCategoryMap SET CategoryID = @cat, UpdatedAt = SYSUTCDATETIME() WHERE ProductCode = @code AND IsManual = 0');
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  invalidateCatalogCaches();
  appCache.delete('categories:b2b_list');
  appCache.delete('categories:b2b_list:1');
  appCache.delete('categories:b2b_list:0');
  appCache.delete('categories:taxonomy_summary');

  return {
    mapped: uniqueInsert.size + toUpdate.length,
    manualKept: manualSet.size,
  };
}

export interface CategoryRow {
  CategoryID: number;
  Name: string;
  Slug: string;
  SortOrder: number;
  IsActive: boolean;
  ProductCount: number;
  ManualCount: number;
}

export async function listCategories(includeEmpty = true): Promise<CategoryRow[]> {
  const cacheKey = `categories:b2b_list:${includeEmpty ? 1 : 0}`;
  const cached = appCache.get<CategoryRow[]>(cacheKey);
  if (cached) return cached;

  const pool = await getPool();
  const res = await pool.request().query(`
    SELECT
      c.CategoryID,
      c.Name,
      c.Slug,
      c.SortOrder,
      CAST(c.IsActive AS BIT) AS IsActive,
      COUNT(m.ProductCode) AS ProductCount,
      SUM(CASE WHEN m.IsManual = 1 THEN 1 ELSE 0 END) AS ManualCount
    FROM dbo.B2B_Categories c
    LEFT JOIN dbo.B2B_ProductCategoryMap m ON m.CategoryID = c.CategoryID
    LEFT JOIN dbo.STOKLAR s ON s.sto_kod = m.ProductCode AND s.sto_iptal = 0 AND s.sto_pasif_fl = 0
    GROUP BY c.CategoryID, c.Name, c.Slug, c.SortOrder, c.IsActive
    HAVING ${includeEmpty ? '1 = 1' : 'COUNT(s.sto_kod) > 0'}
    ORDER BY c.SortOrder ASC, c.Name ASC
  `);

  const rows = (res.recordset as Array<Record<string, unknown>>).map((r) => ({
    CategoryID: Number(r.CategoryID),
    Name: String(r.Name),
    Slug: String(r.Slug ?? ''),
    SortOrder: Number(r.SortOrder ?? 100),
    IsActive: Boolean(r.IsActive),
    ProductCount: Number(r.ProductCount ?? 0),
    ManualCount: Number(r.ManualCount ?? 0),
  }));

  appCache.set(cacheKey, rows, 60_000);
  return rows;
}

export async function setProductCategory(
  productCode: string,
  categoryId: number | null,
  isManual = true,
): Promise<void> {
  const pool = await getPool();
  if (categoryId === null) {
    await pool
      .request()
      .input('code', sql.NVarChar(50), productCode)
      .query('DELETE FROM dbo.B2B_ProductCategoryMap WHERE ProductCode = @code');
  } else {
    await pool
      .request()
      .input('code', sql.NVarChar(50), productCode)
      .input('cat', sql.Int, categoryId)
      .input('manual', sql.Bit, isManual ? 1 : 0)
      .query(`
        MERGE dbo.B2B_ProductCategoryMap AS target
        USING (SELECT @code AS ProductCode) AS src
        ON target.ProductCode = src.ProductCode
        WHEN MATCHED THEN
          UPDATE SET CategoryID = @cat, IsManual = @manual, UpdatedAt = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN
          INSERT (ProductCode, CategoryID, IsManual) VALUES (@code, @cat, @manual);
      `);
  }
  invalidateCatalogCaches();
  appCache.delete('categories:b2b_list:1');
  appCache.delete('categories:b2b_list:0');
}
