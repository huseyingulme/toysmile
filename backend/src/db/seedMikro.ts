import { hashPassword } from '../utils/crypto.js';
import { getPool, sql } from './mssql.js';

export async function ensureSeedData(): Promise<void> {
  const pool = await getPool();
  const countRes = await pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.B2B_Users');
  if ((countRes.recordset[0]?.cnt ?? 0) > 0) {
    return;
  }

  // MikroDesktop_2021 içindeki gerçek carilerden 3 örnek B2B kullanıcısı bağla
  const list1CustRes = await pool.request().query(`
    SELECT TOP 1 cari_kod, LTRIM(RTRIM(CONCAT(cari_unvan1, ' ', cari_unvan2))) AS unvan
    FROM dbo.CARI_HESAPLAR
    WHERE cari_iptal = 0 AND cari_satis_fk = 1 AND LTRIM(RTRIM(cari_unvan1)) <> ''
      AND cari_kod <> '01'
    ORDER BY CASE WHEN cari_kod = '8590235575' THEN 0 ELSE 1 END, cari_kod
  `);

  const list2CustRes = await pool.request().query(`
    SELECT TOP 1 cari_kod, LTRIM(RTRIM(CONCAT(cari_unvan1, ' ', cari_unvan2))) AS unvan
    FROM dbo.CARI_HESAPLAR
    WHERE cari_iptal = 0 AND cari_satis_fk = 2 AND LTRIM(RTRIM(cari_unvan1)) <> ''
      AND cari_kod <> '03'
    ORDER BY CASE WHEN cari_kod = 'SA 0002' THEN 0 ELSE 1 END, cari_kod
  `);

  const list3CustRes = await pool.request().query(`
    SELECT TOP 1 cari_kod, LTRIM(RTRIM(CONCAT(cari_unvan1, ' ', cari_unvan2))) AS unvan
    FROM dbo.CARI_HESAPLAR
    WHERE cari_iptal = 0 AND LTRIM(RTRIM(cari_unvan1)) <> ''
      AND cari_kod NOT IN ('01', '03', @c1, @c2)
    ORDER BY cari_kod
  `.replace('@c1', `'${(list1CustRes.recordset[0]?.cari_kod || '').replaceAll("'", "''")}'`)
   .replace('@c2', `'${(list2CustRes.recordset[0]?.cari_kod || '').replaceAll("'", "''")}'`));

  const custA = list1CustRes.recordset[0] || { cari_kod: '01', unvan: 'PAREKENDE SATIŞ' };
  const custB = list2CustRes.recordset[0] || { cari_kod: '03', unvan: 'MÜŞTERİ LİSTE' };
  const custC = list3CustRes.recordset[0] || custB;

  const custPass = hashPassword('B2b12345!');
  const adminPass = hashPassword('Admin12345!');

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // Müşteri C için Liste 4 (Özel) veya özel müşteri fiyat örneği tanımla
    await tx
      .request()
      .input('codeC', sql.NVarChar(50), custC.cari_kod)
      .query(`
        MERGE dbo.B2B_CustomerSettings AS target
        USING (SELECT @codeC AS CustomerCode) AS src
        ON target.CustomerCode = src.CustomerCode
        WHEN NOT MATCHED THEN
          INSERT (CustomerCode, PriceListNo, B2BActive) VALUES (src.CustomerCode, 2, 1);
      `);

    // Örnek ürün (0015 / 0001) için Müşteri C'ye özel ekstra indirimli fiyat örneği
    await tx
      .request()
      .input('codeC', sql.NVarChar(50), custC.cari_kod)
      .query(`
        INSERT INTO dbo.B2B_CustomerPrices (CustomerCode, ProductCode, CustomerPrice, Currency)
        SELECT @codeC, s.sto_kod,
          CAST(ROUND(f.sfiyat_fiyati * 0.90, 2) AS DECIMAL(18,2)),
          'TRY'
        FROM dbo.STOKLAR s
        INNER JOIN dbo.STOK_SATIS_FIYAT_LISTELERI f ON f.sfiyat_stokkod = s.sto_kod AND f.sfiyat_listesirano = 2 AND f.sfiyat_iptal = 0
        WHERE s.sto_kod IN ('0015', '0001', '00007') AND f.sfiyat_fiyati > 0
          AND NOT EXISTS (
            SELECT 1 FROM dbo.B2B_CustomerPrices cp WHERE cp.CustomerCode = @codeC AND cp.ProductCode = s.sto_kod
          );
      `);

    const seedUsers = [
      {
        username: 'musteri_a',
        email: 'musteriA@ramcob2b.com',
        fullName: `${custA.unvan} (Liste 1)`,
        hash: custPass,
        role: 'customer',
        customerCode: custA.cari_kod,
      },
      {
        username: 'musteri_b',
        email: 'musteriB@ramcob2b.com',
        fullName: `${custB.unvan} (Liste 2)`,
        hash: custPass,
        role: 'customer',
        customerCode: custB.cari_kod,
      },
      {
        username: 'musteri_c',
        email: 'musteriC@ramcob2b.com',
        fullName: `${custC.unvan} (Özel Fiyat)`,
        hash: custPass,
        role: 'customer',
        customerCode: custC.cari_kod,
      },
      {
        username: 'admin',
        email: 'admin@ramcob2b.com',
        fullName: 'Sistem Yöneticisi',
        hash: adminPass,
        role: 'admin',
        customerCode: null,
      },
    ];

    for (const u of seedUsers) {
      await tx
        .request()
        .input('uname', sql.NVarChar(100), u.username)
        .input('email', sql.NVarChar(150), u.email)
        .input('fname', sql.NVarChar(200), u.fullName)
        .input('pwdHash', sql.NVarChar(300), u.hash)
        .input('urole', sql.NVarChar(20), u.role)
        .input('custCode', sql.NVarChar(50), u.customerCode)
        .query(`
          INSERT INTO dbo.B2B_Users (Username, Email, FullName, PasswordHash, Role, CustomerCode, IsActive)
          VALUES (@uname, @email, @fname, @pwdHash, @urole, @custCode, 1)
        `);
    }

    await tx.request().query(`
      INSERT INTO dbo.B2B_AuditLogs (UserID, CustomerCode, Action, EntityType, EntityID, Details)
      VALUES (NULL, NULL, 'MIKRO_B2B_INIT', 'Database', 'MikroDesktop_2021', N'MikroDesktop_2021 B2B tabloları ve başlangıç kullanıcıları oluşturuldu.')
    `);

    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('seedMikro.ts');

if (isDirectRun) {
  await ensureSeedData();
  console.log('MikroDesktop_2021 B2B seed tamamlandı.');
  process.exit(0);
}
