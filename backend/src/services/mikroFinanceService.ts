import { getPool, sql } from '../db/mssql.js';

/** Mikro ERP cari hareket evrak tipleri → kullanıcıya gösterilen adlar. */
export const EVRAK_TIP_LABELS: Record<number, string> = {
  0: 'Satış Faturası',
  1: 'Alış Faturası',
  4: 'Alış İade Faturası',
  31: 'Tediye Makbuzu',
  32: 'Tahsilat Makbuzu',
  33: 'Borç Dekontu',
  34: 'Alacak Dekontu',
  35: 'Cari Açılış Fişi',
  38: 'Masraf/Fatura',
  63: 'Perakende Satış (POS)',
  64: 'Satış İade',
  67: 'Kasa/Tahsilat',
};

export function evrakTipLabel(tip: number): string {
  return EVRAK_TIP_LABELS[tip] ?? `Diğer (${tip})`;
}

/** KDV pntr (Mikro vergi pointer) → yüzde. */
const KDV_RATES: Record<number, number> = { 0: 0, 1: 1, 3: 8, 4: 10, 5: 18, 6: 20, 7: 0 };

export type FinanceScope = 'all' | 'sales' | 'purchases' | 'collections' | 'payments';

export interface FinanceRow {
  LogId: number;
  EvrakTip: number;
  EvrakTypeName: string;
  EvrakNo: string;
  Date: string;
  CustomerCode: string;
  CustomerName: string;
  Description: string | null;
  Debit: number;
  Credit: number;
  Serial: string;
  Sequence: number;
  DueDate: string | null;
}

export interface FinancePage {
  items: FinanceRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  totals: { debit: number; credit: number; net: number };
}

function scopeClause(scope: FinanceScope): string {
  switch (scope) {
    case 'sales':
      // 0 = Satış Faturası, 63 = Perakende Satış (POS), 64 = Satış İade (eksi)
      return 'AND h.cha_evrak_tip IN (0, 63, 64)';
    case 'purchases':
      return 'AND h.cha_evrak_tip IN (1, 4)';
    case 'collections':
      return 'AND h.cha_evrak_tip IN (32, 34)';
    case 'payments':
      // 31 = Tediye Makbuzu, 33 = Borç Dekontu, 35 = Cari Açılış Fişi (borç), 38 = Masraf/Fatura
      return 'AND h.cha_evrak_tip IN (31, 33, 35, 38)';
    default:
      return '';
  }
}

/** Cari hareketleri (Mikro CARI_HESAP_HAREKETLERI) sayfalı olarak listeler. */
export async function getCariHareketler(args: {
  scope: FinanceScope;
  search: string;
  from: string | null;
  to: string | null;
  customerCode: string | null;
  page: number;
  pageSize: number;
}): Promise<FinancePage> {
  const pool = await getPool();
  const where = `
    WHERE h.cha_iptal = 0 AND h.cha_hidden = 0
      ${scopeClause(args.scope)}
      ${args.customerCode ? 'AND h.cha_kod = @customerCode' : ''}
      ${args.from ? 'AND h.cha_tarihi >= @from' : ''}
      ${args.to ? 'AND h.cha_tarihi < DATEADD(DAY, 1, @to)' : ''}
      ${args.search ? 'AND (h.cha_kod LIKE @search OR h.cha_belge_no LIKE @search OR h.cha_aciklama LIKE @search OR c.cari_unvan1 LIKE @search)' : ''}
  `;

  const req = pool
    .request()
    .input('offset', sql.Int, (args.page - 1) * args.pageSize)
    .input('pageSize', sql.Int, args.pageSize);
  if (args.customerCode) req.input('customerCode', sql.NVarChar(50), args.customerCode);
  if (args.from) req.input('from', sql.DateTime, args.from);
  if (args.to) req.input('to', sql.DateTime, args.to);
  if (args.search) req.input('search', sql.NVarChar(200), `%${args.search}%`);

  const rowsRes = await req.query(`
    SELECT
      h.cha_evrak_tip AS EvrakTip,
      COALESCE(
        NULLIF(LTRIM(RTRIM(h.cha_belge_no)), ''),
        LTRIM(RTRIM(CONCAT(ISNULL(h.cha_evrakno_seri, ''), CAST(h.cha_evrakno_sira AS VARCHAR(20)))))
      ) AS EvrakNo,
      h.cha_tarihi AS Date,
      h.cha_kod AS CustomerCode,
      COALESCE(
        NULLIF(LTRIM(RTRIM(CONCAT(ISNULL(c.cari_unvan1, ''), ' ', ISNULL(c.cari_unvan2, '')))), ''),
        h.cha_kod
      ) AS CustomerName,
      h.cha_aciklama AS Description,
      CAST(ISNULL(h.cha_meblag, 0) AS FLOAT) AS Amount,
      h.cha_tip AS Tip,
      h.cha_evrakno_seri AS Serial,
      h.cha_evrakno_sira AS Sequence,
      h.cha_vade AS DueDate
    FROM dbo.CARI_HESAP_HAREKETLERI h
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
    ${where}
    ORDER BY h.cha_tarihi DESC, h.cha_evrakno_sira DESC, h.cha_satir_no DESC
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
  `);

  const countReq = pool.request();
  if (args.customerCode) countReq.input('customerCode', sql.NVarChar(50), args.customerCode);
  if (args.from) countReq.input('from', sql.DateTime, args.from);
  if (args.to) countReq.input('to', sql.DateTime, args.to);
  if (args.search) countReq.input('search', sql.NVarChar(200), `%${args.search}%`);
  const countRes = await countReq.query(`
    SELECT COUNT(*) AS c,
      COALESCE(SUM(CASE WHEN h.cha_tip = 0 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) AS debit,
      COALESCE(SUM(CASE WHEN h.cha_tip = 1 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) AS credit
    FROM dbo.CARI_HESAP_HAREKETLERI h
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
    ${where}
  `);

  const total = Number(countRes.recordset[0]?.c ?? 0);
  const debit = Number(countRes.recordset[0]?.debit ?? 0);
  const credit = Number(countRes.recordset[0]?.credit ?? 0);

  const items: FinanceRow[] = (rowsRes.recordset as Array<Record<string, unknown>>).map((r, i) => {
    const amount = Number(r.Amount ?? 0);
    const tip = Number(r.Tip ?? 0);
    return {
      LogId: (args.page - 1) * args.pageSize + i + 1,
      EvrakTip: Number(r.EvrakTip ?? 0),
      EvrakTypeName: evrakTipLabel(Number(r.EvrakTip ?? 0)),
      EvrakNo: String(r.EvrakNo ?? ''),
      Date: r.Date instanceof Date ? r.Date.toISOString() : String(r.Date ?? ''),
      CustomerCode: String(r.CustomerCode ?? ''),
      CustomerName: String(r.CustomerName ?? '').trim(),
      Description: (r.Description as string | null) ?? null,
      Debit: tip === 0 ? amount : 0,
      Credit: tip === 1 ? amount : 0,
      Serial: String(r.Serial ?? ''),
      Sequence: Number(r.Sequence ?? 0),
      DueDate: r.DueDate instanceof Date ? r.DueDate.toISOString() : null,
    };
  });

  return {
    items,
    total,
    page: args.page,
    pageSize: args.pageSize,
    totalPages: Math.max(1, Math.ceil(total / args.pageSize)),
    totals: { debit, credit, net: debit - credit },
  };
}

export interface FinanceDetailLine {
  ProductCode: string;
  ProductName: string;
  Quantity: number;
  UnitPrice: number;
  Amount: number;
  TaxRate: number;
  TaxAmount: number;
  Discount: number;
  Gross: number;
  LineTotal: number;
  Discounts: number[];
}

export interface FinanceDetail {
  header: {
    EvrakTip: number;
    EvrakTypeName: string;
    EvrakNo: string;
    Date: string;
    CustomerCode: string;
    CustomerName: string;
    Description: string | null;
    Debit: number;
    Credit: number;
    DueDate: string | null;
    DocumentNo: string | null;
    Serial: string;
    Sequence: number;
  };
  lines: FinanceDetailLine[];
  payments: Array<{ Date: string; Type: string; Amount: number; Description: string | null }>;
  customerBalance: number;
  totals: {
    lineCount: number;
    quantity: number;
    gross: number;
    discount: number;
    tax: number;
    net: number;
    discounts: number[];
  };
}

/** Cari hareket tek satır detayı: ürün kalemleri + cari bakiye. */
export async function getFinanceDetail(args: {
  customerCode: string;
  evrakTip: number;
  evrakNo: string;
  date: string;
}): Promise<FinanceDetail | null> {
  const pool = await getPool();
  const headerRes = await pool
    .request()
    .input('kod', sql.NVarChar(50), args.customerCode)
    .input('tip', sql.Int, args.evrakTip)
    .input('belge', sql.NVarChar(100), args.evrakNo)
    .input('tarih', sql.DateTime, args.date)
    .query(`
      SELECT TOP 1
        h.cha_evrak_tip AS EvrakTip,
        h.cha_belge_no AS EvrakNo,
        h.cha_tarihi AS Date,
        h.cha_kod AS CustomerCode,
        LTRIM(RTRIM(CONCAT(ISNULL(c.cari_unvan1, ''), ' ', ISNULL(c.cari_unvan2, '')))) AS CustomerName,
        h.cha_aciklama AS Description,
        CAST(ISNULL(h.cha_meblag, 0) AS FLOAT) AS Amount,
        h.cha_tip AS Tip,
        h.cha_vade AS DueDate,
        h.cha_belge_no AS DocumentNo,
        h.cha_evrakno_seri AS Serial,
        h.cha_evrakno_sira AS Sequence
      FROM dbo.CARI_HESAP_HAREKETLERI h
      LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
      WHERE h.cha_iptal = 0 AND h.cha_hidden = 0
        AND h.cha_kod = @kod AND h.cha_evrak_tip = @tip
        AND ISNULL(h.cha_belge_no, '') = @belge
        AND CAST(h.cha_tarihi AS DATE) = CAST(@tarih AS DATE)
    `);

  const h = headerRes.recordset[0];
  if (!h) return null;

  const amount = Number(h.Amount ?? 0);
  const tip = Number(h.Tip ?? 0);

  const tipCandidates =
    args.evrakTip === 0 || args.evrakTip === 4
      ? [3, 4]
      : args.evrakTip === 1 || args.evrakTip === 63 || args.evrakTip === 64
        ? [4, 3]
        : [];

  let lines: FinanceDetailLine[] = [];
  for (const stokTip of tipCandidates) {
    const lineRes = await pool
      .request()
      .input('tip', sql.Int, stokTip)
      .input('seri', sql.NVarChar(50), String(h.Serial ?? ''))
      .input('sira', sql.Int, Number(h.Sequence) || 0)
      .query(`
        SELECT
          h.sth_stok_kod AS ProductCode,
          s.sto_isim AS ProductName,
          CAST(ISNULL(h.sth_miktar, 0) AS FLOAT) AS Quantity,
          CAST(ISNULL(h.sth_birimfiyat, 0) AS FLOAT) AS UnitPrice,
          CAST(ISNULL(h.sth_tutar, 0) AS FLOAT) AS Gross,
          CAST(ISNULL(h.sth_vergi, 0) AS FLOAT) AS TaxAmount,
          CAST(ISNULL(h.sth_iskonto1, 0) AS FLOAT) AS Discount,
          CAST(ISNULL(h.sth_iskonto1, 0) AS FLOAT) AS D1,
          CAST(ISNULL(h.sth_iskonto2, 0) AS FLOAT) AS D2,
          CAST(ISNULL(h.sth_iskonto3, 0) AS FLOAT) AS D3,
          CAST(ISNULL(h.sth_iskonto4, 0) AS FLOAT) AS D4,
          CAST(ISNULL(h.sth_iskonto5, 0) AS FLOAT) AS D5,
          CAST(ISNULL(h.sth_iskonto6, 0) AS FLOAT) AS D6,
          h.sth_vergi_pntr AS TaxPtr,
          CAST(ISNULL(h.sth_tutar, 0) + ISNULL(h.sth_vergi, 0) - ISNULL(h.sth_iskonto1, 0) AS FLOAT) AS Amount
        FROM dbo.STOK_HAREKETLERI h
        LEFT JOIN dbo.STOKLAR s ON s.sto_kod = h.sth_stok_kod
        WHERE h.sth_iptal = 0 AND h.sth_hidden = 0 AND h.sth_evraktip = @tip
          AND h.sth_evrakno_seri = @seri AND h.sth_evrakno_sira = @sira
        ORDER BY h.sth_satirno
      `);
    if (lineRes.recordset.length > 0) {
      lines = (lineRes.recordset as Array<Record<string, unknown>>).map((r) => {
        const gross = Number(r.Gross ?? 0);
        const taxAmount = Number(r.TaxAmount ?? 0);
        const discount = Number(r.Discount ?? 0);
        const lineAmount = Number(r.Amount ?? 0);
        const taxPtr = Number(r.TaxPtr ?? 0);
        const rate =
          KDV_RATES[taxPtr] ?? (gross > 0 ? Math.round((taxAmount / gross) * 100) : 0);
        const discounts = [
          Number(r.D1 ?? 0), Number(r.D2 ?? 0), Number(r.D3 ?? 0),
          Number(r.D4 ?? 0), Number(r.D5 ?? 0), Number(r.D6 ?? 0),
        ];
        return {
          ProductCode: String(r.ProductCode ?? ''),
          ProductName: String(r.ProductName ?? ''),
          Quantity: Number(r.Quantity ?? 0),
          UnitPrice: Number(r.UnitPrice ?? 0),
          Amount: lineAmount,
          TaxRate: rate,
          TaxAmount: taxAmount,
          Discount: discount,
          Gross: gross,
          LineTotal: lineAmount,
          Discounts: discounts,
        };
      });
      break;
    }
  }

  const balanceRes = await pool
    .request()
    .input('kod', sql.NVarChar(50), args.customerCode)
    .query(`
      SELECT
        COALESCE(SUM(CASE WHEN cha_tip = 0 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0) AS debit,
        COALESCE(SUM(CASE WHEN cha_tip = 1 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0) AS credit
      FROM dbo.CARI_HESAP_HAREKETLERI
      WHERE cha_iptal = 0 AND cha_hidden = 0 AND cha_kod = @kod
    `);
  const b = balanceRes.recordset[0] ?? {};
  const customerBalance = Number(b.debit ?? 0) - Number(b.credit ?? 0);

  const totals = lines.reduce(
    (acc, l) => {
      acc.lineCount += 1;
      acc.quantity += l.Quantity;
      acc.gross += l.Gross;
      acc.discount += l.Discount;
      acc.tax += l.TaxAmount;
      acc.net += l.Amount;
      for (let i = 0; i < 6; i += 1) acc.discounts[i] += l.Discounts[i] ?? 0;
      return acc;
    },
    { lineCount: 0, quantity: 0, gross: 0, discount: 0, tax: 0, net: 0, discounts: [0, 0, 0, 0, 0, 0] },
  );

  return {
    header: {
      EvrakTip: Number(h.EvrakTip ?? 0),
      EvrakTypeName: evrakTipLabel(Number(h.EvrakTip ?? 0)),
      EvrakNo: String(h.EvrakNo ?? ''),
      Date: h.Date instanceof Date ? h.Date.toISOString() : String(h.Date ?? ''),
      CustomerCode: String(h.CustomerCode ?? ''),
      CustomerName: String(h.CustomerName ?? '').trim(),
      Description: (h.Description as string | null) ?? null,
      Debit: tip === 0 ? amount : 0,
      Credit: tip === 1 ? amount : 0,
      DueDate: h.DueDate instanceof Date ? h.DueDate.toISOString() : null,
      DocumentNo: (h.DocumentNo as string | null) ?? null,
      Serial: String(h.Serial ?? ''),
      Sequence: Number(h.Sequence ?? 0),
    },
    lines,
    payments: [],
    customerBalance,
    totals,
  };
}

export interface StockMovementRow {
  Date: string;
  ProductCode: string;
  ProductName: string;
  Direction: 'Giriş' | 'Çıkış';
  Document: string;
  CustomerCode: string;
  CustomerName: string;
  Quantity: number;
  UnitPrice: number;
  Amount: number;
  TaxAmount: number;
  Discount: number;
  Description: string | null;
}

export interface StockMovementPage {
  items: StockMovementRow[];
  total: number;
  totalPages: number;
  page: number;
  totals: { inQty: number; outQty: number; inAmount: number; outAmount: number };
}

/** Stok hareketleri (alış/satış dahil) sayfalı liste. */
export async function getStokHareketler(args: {
  search: string;
  from: string | null;
  to: string | null;
  direction: 'all' | 'in' | 'out';
  page: number;
  pageSize: number;
}): Promise<StockMovementPage> {
  const pool = await getPool();
  // Mikro stok hareketlerinde yön sth_tip ile tutulur: 0 = giriş, 1 = çıkış.
  const dir =
    args.direction === 'in'
      ? 'AND h.sth_tip = 0'
      : args.direction === 'out'
        ? 'AND h.sth_tip = 1'
        : '';
  const where = `
    WHERE h.sth_iptal = 0 AND h.sth_hidden = 0
      ${dir}
      ${args.from ? 'AND h.sth_tarih >= @from' : ''}
      ${args.to ? 'AND h.sth_tarih < DATEADD(DAY, 1, @to)' : ''}
      ${args.search ? 'AND (h.sth_stok_kod LIKE @search OR s.sto_isim LIKE @search OR h.sth_cari_kodu LIKE @search OR h.sth_belge_no LIKE @search)' : ''}
  `;

  const req = pool
    .request()
    .input('offset', sql.Int, (args.page - 1) * args.pageSize)
    .input('pageSize', sql.Int, args.pageSize);
  if (args.from) req.input('from', sql.DateTime, args.from);
  if (args.to) req.input('to', sql.DateTime, args.to);
  if (args.search) req.input('search', sql.NVarChar(200), `%${args.search}%`);

  const rowsRes = await req.query(`
    SELECT
      h.sth_tarih AS Date,
      h.sth_stok_kod AS ProductCode,
      s.sto_isim AS ProductName,
      h.sth_tip AS Tip,
      h.sth_belge_no AS Document,
      h.sth_cari_kodu AS CustomerCode,
      LTRIM(RTRIM(CONCAT(ISNULL(c.cari_unvan1, ''), ' ', ISNULL(c.cari_unvan2, '')))) AS CustomerName,
      CAST(ISNULL(h.sth_miktar, 0) AS FLOAT) AS Quantity,
      CAST(ISNULL(h.sth_birimfiyat, 0) AS FLOAT) AS UnitPrice,
      CAST(ISNULL(h.sth_tutar, 0) AS FLOAT) AS Amount,
      CAST(ISNULL(h.sth_vergi, 0) AS FLOAT) AS TaxAmount,
      CAST(ISNULL(h.sth_iskonto1, 0) AS FLOAT) AS Discount,
      h.sth_aciklama AS Description
    FROM dbo.STOK_HAREKETLERI h
    LEFT JOIN dbo.STOKLAR s ON s.sto_kod = h.sth_stok_kod
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.sth_cari_kodu
    ${where}
    ORDER BY h.sth_tarih DESC, h.sth_evrakno_sira DESC
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
  `);

  const countReq = pool.request();
  if (args.from) countReq.input('from', sql.DateTime, args.from);
  if (args.to) countReq.input('to', sql.DateTime, args.to);
  if (args.search) countReq.input('search', sql.NVarChar(200), `%${args.search}%`);
  const countRes = await countReq.query(`
    SELECT COUNT(*) AS c,
      COALESCE(SUM(CASE WHEN h.sth_tip = 0 THEN ISNULL(h.sth_miktar, 0) ELSE 0 END), 0) AS inQty,
      COALESCE(SUM(CASE WHEN h.sth_tip = 1 THEN ISNULL(h.sth_miktar, 0) ELSE 0 END), 0) AS outQty,
      COALESCE(SUM(CASE WHEN h.sth_tip = 0 THEN ISNULL(h.sth_tutar, 0) ELSE 0 END), 0) AS inAmount,
      COALESCE(SUM(CASE WHEN h.sth_tip = 1 THEN ISNULL(h.sth_tutar, 0) ELSE 0 END), 0) AS outAmount
    FROM dbo.STOK_HAREKETLERI h
    LEFT JOIN dbo.STOKLAR s ON s.sto_kod = h.sth_stok_kod
    ${where}
  `);

  const total = Number(countRes.recordset[0]?.c ?? 0);
  const items: StockMovementRow[] = (rowsRes.recordset as Array<Record<string, unknown>>).map((r) => {
    const tip = Number(r.Tip ?? 0);
    return {
      Date: r.Date instanceof Date ? r.Date.toISOString() : String(r.Date ?? ''),
      ProductCode: String(r.ProductCode ?? ''),
      ProductName: String(r.ProductName ?? ''),
      Direction: tip === 0 ? 'Giriş' : 'Çıkış',
      Document: String(r.Document ?? ''),
      CustomerCode: String(r.CustomerCode ?? ''),
      CustomerName: String(r.CustomerName ?? '').trim(),
      Quantity: Number(r.Quantity ?? 0),
      UnitPrice: Number(r.UnitPrice ?? 0),
      Amount: Number(r.Amount ?? 0),
      TaxAmount: Number(r.TaxAmount ?? 0),
      Discount: Number(r.Discount ?? 0),
      Description: (r.Description as string | null) ?? null,
    };
  });

  const c = countRes.recordset[0] ?? {};
  return {
    items,
    total,
    totalPages: Math.max(1, Math.ceil(total / args.pageSize)),
    page: args.page,
    totals: {
      inQty: Number(c.inQty ?? 0),
      outQty: Number(c.outQty ?? 0),
      inAmount: Number(c.inAmount ?? 0),
      outAmount: Number(c.outAmount ?? 0),
    },
  };
}

export interface FinanceSummary {
  salesCount: number;
  salesTotal: number;
  purchaseCount: number;
  purchaseTotal: number;
  collectionCount: number;
  collectionTotal: number;
  paymentCount: number;
  paymentTotal: number;
  orderCount: number;
  orderTotal: number;
  customerCount: number;
  receivables: number;
}

/** Cari hareket + sipariş toplamlarının özeti. */
export async function getFinanceSummary(): Promise<FinanceSummary> {
  const pool = await getPool();
  const r = await pool.request().query(`
    SELECT
      SUM(CASE WHEN cha_evrak_tip IN (0, 63) THEN 1 ELSE 0 END) AS salesCount,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (0, 63) THEN cha_meblag ELSE 0 END), 0) AS salesTotal,
      SUM(CASE WHEN cha_evrak_tip IN (1, 4) THEN 1 ELSE 0 END) AS purchaseCount,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (1, 4) THEN cha_meblag ELSE 0 END), 0) AS purchaseTotal,
      SUM(CASE WHEN cha_evrak_tip IN (32, 34) THEN 1 ELSE 0 END) AS collectionCount,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (32, 34) THEN cha_meblag ELSE 0 END), 0) AS collectionTotal,
      SUM(CASE WHEN cha_evrak_tip IN (31, 33) THEN 1 ELSE 0 END) AS paymentCount,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (31, 33) THEN cha_meblag ELSE 0 END), 0) AS paymentTotal
    FROM dbo.CARI_HESAP_HAREKETLERI
    WHERE cha_iptal = 0 AND cha_hidden = 0
  `);
  const o = await pool.request().query(`
    SELECT COUNT(*) AS c, COALESCE(SUM(GrandTotal), 0) AS t
    FROM dbo.B2B_Orders WHERE Status <> N'İptal edildi'
  `);
  const b = await pool.request().query(`
    SELECT
      COUNT(DISTINCT cha_kod) AS customerCount,
      COALESCE(SUM(CASE WHEN cha_tip = 0 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN cha_tip = 1 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0) AS receivables
    FROM dbo.CARI_HESAP_HAREKETLERI
    WHERE cha_iptal = 0 AND cha_hidden = 0
  `);
  const row = r.recordset[0] ?? {};
  const brow = b.recordset[0] ?? {};
  return {
    salesCount: Number(row.salesCount ?? 0),
    salesTotal: Number(row.salesTotal ?? 0),
    purchaseCount: Number(row.purchaseCount ?? 0),
    purchaseTotal: Number(row.purchaseTotal ?? 0),
    collectionCount: Number(row.collectionCount ?? 0),
    collectionTotal: Number(row.collectionTotal ?? 0),
    paymentCount: Number(row.paymentCount ?? 0),
    paymentTotal: Number(row.paymentTotal ?? 0),
    orderCount: Number(o.recordset[0]?.c ?? 0),
    orderTotal: Number(o.recordset[0]?.t ?? 0),
    customerCount: Number(brow.customerCount ?? 0),
    receivables: Number(brow.receivables ?? 0),
  };
}

/** Cari hesap bakiyeleri (en çok borçlu / alacaklı). */
export async function getCariBakiyeler(args: {
  search: string;
  sort: 'debit' | 'credit';
  page: number;
  pageSize: number;
}): Promise<{
  items: Array<{
    CustomerCode: string;
    CustomerName: string;
    Debit: number;
    Credit: number;
    Balance: number;
    LastDate: string | null;
  }>;
  total: number;
  totalPages: number;
}> {
  const pool = await getPool();
  const where = args.search
    ? "WHERE h.cha_iptal = 0 AND h.cha_hidden = 0 AND (h.cha_kod LIKE @search OR c.cari_unvan1 LIKE @search)"
    : 'WHERE h.cha_iptal = 0 AND h.cha_hidden = 0';

  const req = pool
    .request()
    .input('offset', sql.Int, (args.page - 1) * args.pageSize)
    .input('pageSize', sql.Int, args.pageSize);
  if (args.search) req.input('search', sql.NVarChar(200), `%${args.search}%`);

  const order =
    args.sort === 'credit'
      ? 'COALESCE(SUM(CASE WHEN h.cha_tip = 0 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN h.cha_tip = 1 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) DESC'
      : 'COALESCE(SUM(CASE WHEN h.cha_tip = 0 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN h.cha_tip = 1 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) ASC';
  const rowsRes = await req.query(`
    SELECT
      h.cha_kod AS CustomerCode,
      LTRIM(RTRIM(CONCAT(ISNULL(c.cari_unvan1, ''), ' ', ISNULL(c.cari_unvan2, '')))) AS CustomerName,
      CAST(COALESCE(SUM(CASE WHEN h.cha_tip = 0 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) AS FLOAT) AS Debit,
      CAST(COALESCE(SUM(CASE WHEN h.cha_tip = 1 THEN ISNULL(h.cha_meblag, 0) ELSE 0 END), 0) AS FLOAT) AS Credit,
      MAX(h.cha_tarihi) AS LastDate
    FROM dbo.CARI_HESAP_HAREKETLERI h
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
    ${where}
    GROUP BY h.cha_kod, c.cari_unvan1, c.cari_unvan2
    ORDER BY ${order}
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
  `);

  const countReq = pool.request();
  if (args.search) countReq.input('search', sql.NVarChar(200), `%${args.search}%`);
  const countRes = await countReq.query(`
    SELECT COUNT(DISTINCT h.cha_kod) AS c
    FROM dbo.CARI_HESAP_HAREKETLERI h
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
    ${where}
  `);

  const items = (rowsRes.recordset as Array<Record<string, unknown>>).map((r) => {
    const debit = Number(r.Debit ?? 0);
    const credit = Number(r.Credit ?? 0);
    return {
      CustomerCode: String(r.CustomerCode ?? ''),
      CustomerName: String(r.CustomerName ?? '').trim(),
      Debit: debit,
      Credit: credit,
      Balance: debit - credit,
      LastDate: r.LastDate instanceof Date ? r.LastDate.toISOString() : null,
    };
  });

  const total = Number(countRes.recordset[0]?.c ?? 0);
  return {
    items,
    total,
    totalPages: Math.max(1, Math.ceil(total / args.pageSize)),
  };
}

// ---------------------------------------------------------------------------
// Mikro ERP "her şey" ekranı: tüm evrak tipleri, satır satır kalemler,
// KDV/iskonto dökümü, cari bakiye, gelen/kesilen faturalar, kasa/banka.
// Yalnızca yetkili kullanıcı (FINANCE_ONLY_USERNAME) erişir.
// ---------------------------------------------------------------------------

export interface FinanceKpi {
  label: string;
  count: number;
  total: number;
  tone: 'brand' | 'emerald' | 'amber' | 'rose' | 'sky' | 'violet';
}

export interface FinanceOverview {
  kpis: FinanceKpi[];
  evrakTipleri: Array<{ EvrakTip: number; EvrakTypeName: string; Count: number; Total: number }>;
  aylik: Array<{ Ay: string; Satis: number; Alis: number; Tahsilat: number; Tediye: number }>;
  enCokSatan: Array<{ ProductCode: string; ProductName: string; Quantity: number; Total: number }>;
  enCokAlan: Array<{ CustomerCode: string; CustomerName: string; Total: number }>;
  kdvToplam: { matrah: number; kdv: number; iskonto: number };
  kasa: Array<{ Kod: string; Ad: string; Bakiye: number }>;
  banka: Array<{ Kod: string; Ad: string; Bakiye: number }>;
}

/** Finans ekranının tüm özet verisi: KPI'lar, evrak tipleri, aylık akış, en çok satan/alan, KDV, kasa/banka. */
export async function getFinanceOverview(): Promise<FinanceOverview> {
  const pool = await getPool();

  const kpiRes = await pool.request().query(`
    SELECT
      SUM(CASE WHEN cha_evrak_tip IN (0, 63) THEN 1 ELSE 0 END) AS satisAdet,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (0, 63) THEN cha_meblag ELSE 0 END), 0) AS satisTutar,
      SUM(CASE WHEN cha_evrak_tip IN (1, 4) THEN 1 ELSE 0 END) AS alisAdet,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (1, 4) THEN cha_meblag ELSE 0 END), 0) AS alisTutar,
      SUM(CASE WHEN cha_evrak_tip IN (32, 34) THEN 1 ELSE 0 END) AS tahsilatAdet,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (32, 34) THEN cha_meblag ELSE 0 END), 0) AS tahsilatTutar,
      SUM(CASE WHEN cha_evrak_tip IN (31, 33) THEN 1 ELSE 0 END) AS tediyeAdet,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (31, 33) THEN cha_meblag ELSE 0 END), 0) AS tediyeTutar,
      COALESCE(SUM(CASE WHEN cha_tip = 0 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN cha_tip = 1 THEN ISNULL(cha_meblag, 0) ELSE 0 END), 0) AS bakiye
    FROM dbo.CARI_HESAP_HAREKETLERI WHERE cha_iptal = 0 AND cha_hidden = 0
  `);
  const k = kpiRes.recordset[0] ?? {};

  const tipRes = await pool.request().query(`
    SELECT cha_evrak_tip AS EvrakTip, COUNT(*) AS Count, COALESCE(SUM(cha_meblag), 0) AS Total
    FROM dbo.CARI_HESAP_HAREKETLERI WHERE cha_iptal = 0 AND cha_hidden = 0
    GROUP BY cha_evrak_tip ORDER BY COUNT(*) DESC
  `);

  const aylikRes = await pool.request().query(`
    SELECT TOP 12
      FORMAT(cha_tarihi, 'yyyy-MM') AS Ay,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (0, 63) THEN cha_meblag ELSE 0 END), 0) AS Satis,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (1, 4) THEN cha_meblag ELSE 0 END), 0) AS Alis,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (32, 34) THEN cha_meblag ELSE 0 END), 0) AS Tahsilat,
      COALESCE(SUM(CASE WHEN cha_evrak_tip IN (31, 33) THEN cha_meblag ELSE 0 END), 0) AS Tediye
    FROM dbo.CARI_HESAP_HAREKETLERI
    WHERE cha_iptal = 0 AND cha_hidden = 0 AND cha_tarihi >= DATEADD(MONTH, -12, GETDATE())
    GROUP BY FORMAT(cha_tarihi, 'yyyy-MM')
    ORDER BY Ay DESC
  `);

  const satanRes = await pool.request().query(`
    SELECT TOP 15
      h.sth_stok_kod AS ProductCode,
      MAX(s.sto_isim) AS ProductName,
      CAST(SUM(ISNULL(h.sth_miktar, 0)) AS FLOAT) AS Quantity,
      CAST(SUM(ISNULL(h.sth_tutar, 0)) AS FLOAT) AS Total
    FROM dbo.STOK_HAREKETLERI h
    LEFT JOIN dbo.STOKLAR s ON s.sto_kod = h.sth_stok_kod
    WHERE h.sth_iptal = 0 AND h.sth_hidden = 0 AND h.sth_tip = 1
    GROUP BY h.sth_stok_kod
    ORDER BY Total DESC
  `);

  const alanRes = await pool.request().query(`
    SELECT TOP 15
      h.cha_kod AS CustomerCode,
      LTRIM(RTRIM(CONCAT(ISNULL(c.cari_unvan1, ''), ' ', ISNULL(c.cari_unvan2, '')))) AS CustomerName,
      CAST(SUM(ISNULL(h.cha_meblag, 0)) AS FLOAT) AS Total
    FROM dbo.CARI_HESAP_HAREKETLERI h
    LEFT JOIN dbo.CARI_HESAPLAR c ON c.cari_kod = h.cha_kod
    WHERE h.cha_iptal = 0 AND h.cha_hidden = 0 AND h.cha_evrak_tip IN (0, 63)
    GROUP BY h.cha_kod, c.cari_unvan1, c.cari_unvan2
    ORDER BY Total DESC
  `);

  const kdvRes = await pool.request().query(`
    SELECT
      CAST(COALESCE(SUM(ISNULL(sth_tutar, 0)), 0) AS FLOAT) AS matrah,
      CAST(COALESCE(SUM(ISNULL(sth_vergi, 0)), 0) AS FLOAT) AS kdv,
      CAST(COALESCE(SUM(ISNULL(sth_iskonto1, 0)), 0) AS FLOAT) AS iskonto
    FROM dbo.STOK_HAREKETLERI WHERE sth_iptal = 0 AND sth_hidden = 0
  `);
  const kdv = kdvRes.recordset[0] ?? {};

  const kasa: FinanceOverview['kasa'] = [];
  const banka: FinanceOverview['banka'] = [];

  return {
    kpis: [
      { label: 'Kesilen Fatura (Satış)', count: Number(k.satisAdet ?? 0), total: Number(k.satisTutar ?? 0), tone: 'brand' },
      { label: 'Gelen Fatura (Alış)', count: Number(k.alisAdet ?? 0), total: Number(k.alisTutar ?? 0), tone: 'sky' },
      { label: 'Tahsilat', count: Number(k.tahsilatAdet ?? 0), total: Number(k.tahsilatTutar ?? 0), tone: 'emerald' },
      { label: 'Tediye (Ödeme)', count: Number(k.tediyeAdet ?? 0), total: Number(k.tediyeTutar ?? 0), tone: 'rose' },
      { label: 'Cari Bakiye (Net)', count: 0, total: Number(k.bakiye ?? 0), tone: 'amber' },
    ],
    evrakTipleri: (tipRes.recordset as Array<Record<string, unknown>>).map((r) => ({
      EvrakTip: Number(r.EvrakTip ?? 0),
      EvrakTypeName: evrakTipLabel(Number(r.EvrakTip ?? 0)),
      Count: Number(r.Count ?? 0),
      Total: Number(r.Total ?? 0),
    })),
    aylik: (aylikRes.recordset as Array<Record<string, unknown>>).map((r) => ({
      Ay: String(r.Ay ?? ''),
      Satis: Number(r.Satis ?? 0),
      Alis: Number(r.Alis ?? 0),
      Tahsilat: Number(r.Tahsilat ?? 0),
      Tediye: Number(r.Tediye ?? 0),
    })),
    enCokSatan: (satanRes.recordset as Array<Record<string, unknown>>).map((r) => ({
      ProductCode: String(r.ProductCode ?? ''),
      ProductName: String(r.ProductName ?? ''),
      Quantity: Number(r.Quantity ?? 0),
      Total: Number(r.Total ?? 0),
    })),
    enCokAlan: (alanRes.recordset as Array<Record<string, unknown>>).map((r) => ({
      CustomerCode: String(r.CustomerCode ?? ''),
      CustomerName: String(r.CustomerName ?? '').trim(),
      Total: Number(r.Total ?? 0),
    })),
    kdvToplam: {
      matrah: Number(kdv.matrah ?? 0),
      kdv: Number(kdv.kdv ?? 0),
      iskonto: Number(kdv.iskonto ?? 0),
    },
    kasa,
    banka,
  };
}

export interface CekSenetRow {
  Tip: string;
  No: string;
  Banka: string;
  Borclu: string;
  Vade: string | null;
  Tutar: number;
  Odenen: number;
  Kalan: number;
  Durum: string;
  CariKodu: string;
}

/** Mikro ödeme emirleri (çek/senet) — vade, tutar, ödenen, kalan. */
export async function getCekSenetler(args: {
  search: string;
  page: number;
  pageSize: number;
}): Promise<{ items: CekSenetRow[]; total: number; totalPages: number; totals: { tutar: number; odenen: number; kalan: number } }> {
  const pool = await getPool();
  const where = args.search
    ? "WHERE sck_iptal = 0 AND (sck_no LIKE @search OR sck_borclu LIKE @search OR sck_banka_adres1 LIKE @search OR sck_sahip_cari_kodu LIKE @search)"
    : 'WHERE sck_iptal = 0';
  const req = pool
    .request()
    .input('offset', sql.Int, (args.page - 1) * args.pageSize)
    .input('pageSize', sql.Int, args.pageSize);
  if (args.search) req.input('search', sql.NVarChar(200), `%${args.search}%`);
  const rows = await req.query(`
    SELECT
      sck_tip AS Tip, sck_no AS No, sck_banka_adres1 AS Banka, sck_borclu AS Borclu,
      sck_vade AS Vade, CAST(ISNULL(sck_tutar, 0) AS FLOAT) AS Tutar,
      CAST(ISNULL(sck_odenen, 0) AS FLOAT) AS Odenen,
      sck_sahip_cari_kodu AS CariKodu
    FROM dbo.ODEME_EMIRLERI
    ${where}
    ORDER BY sck_vade ASC
    OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
  `);
  const cReq = pool.request();
  if (args.search) cReq.input('search', sql.NVarChar(200), `%${args.search}%`);
  const c = await cReq.query(`
    SELECT COUNT(*) AS c, COALESCE(SUM(ISNULL(sck_tutar,0)),0) AS tutar,
           COALESCE(SUM(ISNULL(sck_odenen,0)),0) AS odenen
    FROM dbo.ODEME_EMIRLERI ${where}
  `);
  const total = Number(c.recordset[0]?.c ?? 0);
  const tutar = Number(c.recordset[0]?.tutar ?? 0);
  const odenen = Number(c.recordset[0]?.odenen ?? 0);
  const items: CekSenetRow[] = (rows.recordset as Array<Record<string, unknown>>).map((r) => {
    const t = Number(r.Tutar ?? 0);
    const o = Number(r.Odenen ?? 0);
    const tip = Number(r.Tip ?? 0);
    return {
      Tip: tip === 0 ? 'Çek' : tip === 2 ? 'Senet' : `Diğer (${tip})`,
      No: String(r.No ?? ''),
      Banka: String(r.Banka ?? ''),
      Borclu: String(r.Borclu ?? ''),
      Vade: r.Vade instanceof Date ? r.Vade.toISOString() : null,
      Tutar: t,
      Odenen: o,
      Kalan: t - o,
      Durum: o >= t && t > 0 ? 'Ödendi' : 'Bekliyor',
      CariKodu: String(r.CariKodu ?? ''),
    };
  });
  return {
    items,
    total,
    totalPages: Math.max(1, Math.ceil(total / args.pageSize)),
    totals: { tutar, odenen, kalan: tutar - odenen },
  };
}
