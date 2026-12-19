import { getPool, sql } from '../db/mssql.js';
import { invalidateCatalogCaches } from '../utils/cache.js';

function normalizeText(input: string): string {
  return input
    .replaceAll('İ', 'I')
    .replaceAll('ı', 'I')
    .replaceAll('Ğ', 'G')
    .replaceAll('ğ', 'G')
    .replaceAll('Ü', 'U')
    .replaceAll('ü', 'U')
    .replaceAll('Ş', 'S')
    .replaceAll('ş', 'S')
    .replaceAll('Ö', 'O')
    .replaceAll('ö', 'O')
    .replaceAll('Ç', 'C')
    .replaceAll('ç', 'C')
    .toUpperCase();
}

const BRAND_RULES: Array<{ brand: string; test: (code: string, name: string) => boolean }> = [
  { brand: 'LEGO', test: (_c, n) => /\bLEGO\b/.test(n) },
  { brand: 'DOLU', test: (c, n) => c.startsWith('DOLU') || /\bDOLU\b/.test(n) },
  { brand: 'PİLSAN', test: (c, n) => c.startsWith('PILSAN') || /\bPILSAN\b/.test(n) },
  {
    brand: 'BARBIE',
    test: (_c, n) => /\bBARBIE\b/.test(n) || /\bBRB\b/.test(n),
  },
  { brand: 'HOT WHEELS', test: (_c, n) => /HOT\s*WHEELS/.test(n) },
  { brand: 'FISHER-PRICE', test: (_c, n) => /FISHER[\s-]*PRICE/.test(n) },
  {
    brand: 'DISNEY',
    test: (_c, n) =>
      /\b(DISNEY|FROZEN|STITCH|MINNIE|MICKEY|ENCANTO|MOANA|ELSA)\b/.test(n),
  },
  { brand: 'FEN TOYS', test: (c, n) => /^FEN\b/.test(c) || /\bFEN\s+TOYS?\b/.test(n) },
  { brand: 'NUVE', test: (_c, n) => /\bNUVE\b/.test(n) },
  { brand: 'SUKOSU', test: (_c, n) => /\bSUKOSU\b/.test(n) },
  { brand: 'ÜMİT BİSİKLET', test: (c, n) => c.startsWith('UMIT') || /\bUMIT\b/.test(n) },
  { brand: 'KS GAMES', test: (c, n) => /^KS\b/.test(c) || /\bKS\s*GAMES\b/.test(n) },
  { brand: 'NERF', test: (_c, n) => /\bNERF\b/.test(n) },
  { brand: 'INTEX', test: (_c, n) => /\bINTEX\b/.test(n) },
  { brand: 'MEGA BLOKS', test: (_c, n) => /\bMEGA\b/.test(n) },
  { brand: 'MINECRAFT', test: (_c, n) => /\bMINECRAFT\b/.test(n) },
  { brand: 'SONIC', test: (_c, n) => /\bSONIC\b/.test(n) },
  { brand: 'BATMAN', test: (_c, n) => /\bBATMAN\b/.test(n) },
  { brand: 'SPIDER-MAN', test: (_c, n) => /SPIDER[\s-]*MAN/.test(n) },
  { brand: 'HARRY POTTER', test: (_c, n) => /HARRY\s*POTTER/.test(n) },
  { brand: 'LOL SURPRISE', test: (_c, n) => /\bL\.?O\.?L\b/.test(n) },
  { brand: 'DEDE', test: (_c, n) => /\bDEDE\b/.test(n) },
  { brand: 'PLAY-DOH', test: (_c, n) => /PLAY[\s-]*DOH/.test(n) },
  { brand: 'UNO', test: (_c, n) => /\bUNO\b/.test(n) },
];

export function detectBrandAndCategory(params: {
  code: string;
  name: string;
  mikroCategory?: string | null;
  mikroBrand?: string | null;
}): { brand: string; category: string } {
  const codeNorm = normalizeText(params.code || '');
  const nameNorm = normalizeText(params.name || '');
  const combined = `${codeNorm} ${nameNorm}`;

  // 1. Marka tespiti
  let brand = params.mikroBrand?.trim() || '';
  if (!brand) {
    for (const rule of BRAND_RULES) {
      if (rule.test(codeNorm, nameNorm)) {
        brand = rule.brand;
        break;
      }
    }
  }
  if (!brand) {
    brand = 'Diğer Markalar';
  }

  // 2. Kategori tespiti
  const rawCat = normalizeText(params.mikroCategory?.trim() || '');
  let category = '';

  if (rawCat.includes('AKULU')) category = 'Akülü Araçlar';
  else if (rawCat.includes('BISIKLET')) category = 'Bisiklet & Scooter';
  else if (rawCat.includes('KOPUK')) category = 'Deniz, Bahçe & Köpük';
  else if (rawCat.includes('MAGNET')) category = 'Hediyelik & Parti';

  if (!category) {
    if (/\b(AKULU|6V|12V|VOLT)\b/.test(combined)) {
      category = 'Akülü Araçlar';
    } else if (/\b(BISIKLET|SCOOTER|KAYKAY|PATEN)\b/.test(combined) || codeNorm.startsWith('BIS')) {
      category = 'Bisiklet & Scooter';
    } else if (/\b(LEGO|BLOK|YAPIM|PARCA)\b/.test(combined)) {
      category = 'Lego & Yapım Blokları';
    } else if (
      /\b(ARABA|ARABASI|TRAKTOR|KAMYON|PIST|YARIS|CEK\s*BIRAK|METAL|KUMANDALI|KUM|SARJLI|TREN|GEMISI|UCAK|HOT\s*WHEELS)\b/.test(
        combined,
      )
    ) {
      category = 'Arabalar & Yarış Pistleri';
    } else if (
      /\b(BEBEK|BARBIE|BRB|MUTFAK|CAY\s*SET|MAKYAJ|POLLY|EVCIL|LAVABO|OYUN\s*EV)\b/.test(combined)
    ) {
      category = 'Bebek & Evcilik';
    } else if (/\b(PELUS|AYI|KOALA|KOPEK|SUKOSU|SQUISH)\b/.test(combined)) {
      category = 'Peluş Oyuncaklar';
    } else if (
      /\b(PUZZLE|SATRANC|HAFIZA|KUTU\s*OYUN|OYUNU|TIK\s*TAK|UNO)\b/.test(combined) ||
      /^KS\b/.test(codeNorm)
    ) {
      category = 'Puzzle & Kutu Oyunları';
    } else if (/\b(EGITICI|FISHER|AHSAP|AKIL|CIM\s*ADAM|ILK)\b/.test(combined)) {
      category = 'Eğitici & Okul Öncesi';
    } else if (
      /\b(TABANCA|NERF|ROBOT|FUTBOL|TOP|TOPU|DART|SPIDER|BATMAN|AVENGERS|SILAH)\b/.test(combined)
    ) {
      category = 'Aksiyon & Spor';
    } else if (/\b(KOPUK|BALON|KAYDIRAK|HAVUZ|INTEX|PIKNIK|CIT|EVIM)\b/.test(combined)) {
      category = 'Deniz, Bahçe & Köpük';
    } else if (/\b(HEDIYE|PAKET|MAGNET|SLIMY|HAMUR|PLAY[\s-]*DOH)\b/.test(combined)) {
      category = 'Hediyelik & Parti';
    } else {
      category = 'Genel Oyuncak';
    }
  }

  return { brand, category };
}

let taxonomySynced = false;

export async function ensureProductTaxonomySynced(force = false): Promise<number> {
  if (taxonomySynced && !force) return 0;
  const pool = await getPool();

  const statsRes = await pool.request().query(`
    SELECT
      (SELECT COUNT(*) FROM dbo.STOKLAR WHERE sto_iptal = 0 AND sto_pasif_fl = 0) AS activeStocks,
      (SELECT COUNT(*) FROM dbo.B2B_ProductTaxonomy) AS taxCount
  `);

  const activeStocks = Number(statsRes.recordset[0]?.activeStocks ?? 0);
  const taxCount = Number(statsRes.recordset[0]?.taxCount ?? 0);

  if (!force && taxCount >= activeStocks && taxCount > 0) {
    taxonomySynced = true;
    return 0;
  }

  const rowsRes = await pool.request().query(`
    SELECT s.sto_kod, s.sto_isim, s.sto_kategori_kodu, s.sto_marka_kodu
    FROM dbo.STOKLAR s
    WHERE s.sto_iptal = 0 AND s.sto_pasif_fl = 0
  `);

  const rows = rowsRes.recordset as Array<{
    sto_kod: string;
    sto_isim: string;
    sto_kategori_kodu: string | null;
    sto_marka_kodu: string | null;
  }>;

  // 200'erli batch'lerle hızlı güncelle
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await tx.request().query('TRUNCATE TABLE dbo.B2B_ProductTaxonomy;');

    const chunkSize = 200;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const req = tx.request();
      const valuesSql: string[] = [];
      chunk.forEach((r, idx) => {
        const { brand, category } = detectBrandAndCategory({
          code: r.sto_kod,
          name: r.sto_isim,
          mikroCategory: r.sto_kategori_kodu,
          mikroBrand: r.sto_marka_kodu,
        });
        req.input(`c${idx}`, sql.NVarChar(50), r.sto_kod);
        req.input(`cat${idx}`, sql.NVarChar(100), category);
        req.input(`br${idx}`, sql.NVarChar(100), brand);
        valuesSql.push(`(@c${idx}, @cat${idx}, @br${idx})`);
      });

      await req.query(`
        INSERT INTO dbo.B2B_ProductTaxonomy (ProductCode, AutoCategory, AutoBrand)
        VALUES ${valuesSql.join(', ')};
      `);
    }

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  taxonomySynced = true;
  invalidateCatalogCaches();
  return rows.length;
}
