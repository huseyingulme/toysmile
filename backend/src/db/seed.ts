import { getDb } from './schema.js';
import { hashPassword } from '../utils/crypto.js';

interface SeedProduct {
  code: string;
  name: string;
  category: string;
  unit: string;
  stock: number;
  vat: number;
  image: string;
  desc: string;
  prices: [number, number, number]; // Müşteri A, Müşteri B, Müşteri C
}

const SEED_PRODUCTS: SeedProduct[] = [
  {
    code: 'PRD-1001',
    name: 'Endüstriyel LED Projektör 100W IP66',
    category: 'Elektrik & Aydınlatma',
    unit: 'Adet',
    stock: 250,
    vat: 20,
    image: '/products/led-projektor.svg',
    desc: '6500K soğuk beyaz, döküm alüminyum gövde, dış mekan IP66 koruma.',
    prices: [100, 95, 90],
  },
  {
    code: 'PRD-1002',
    name: 'Ağır Hizmet Çelik Dübel M12x110 (50li Kutu)',
    category: 'Hırdavat & Bağlantı',
    unit: 'Kutu',
    stock: 120,
    vat: 20,
    image: '/products/celik-dubel.svg',
    desc: 'Yüksek çekme dayanımlı galvaniz kaplı beton dübeli.',
    prices: [200, 190, 180],
  },
  {
    code: 'PRD-1003',
    name: 'Endüstriyel Streç Film 50cm 23 Mikron',
    category: 'Ambalaj & Sarf',
    unit: 'Rulo',
    stock: 80,
    vat: 20,
    image: '/products/strec-film.svg',
    desc: 'Palet sarma için yüksek yırtılma dirençli şeffaf streç film (3 kg).',
    prices: [50, 48, 45],
  },
  {
    code: 'PRD-1004',
    name: 'NYM Antigron Kablo 3x2.5mm (100m Top)',
    category: 'Elektrik & Aydınlatma',
    unit: 'Top',
    stock: 42,
    vat: 20,
    image: '/products/kablo.svg',
    desc: 'TSE belgeli, bakır iletkenli iç ve nemli ortam tesisat kablosu.',
    prices: [2450, 2320, 2190],
  },
  {
    code: 'PRD-1005',
    name: 'Otomatik Sigorta C16 1P 6kA',
    category: 'Elektrik & Aydınlatma',
    unit: 'Adet',
    stock: 640,
    vat: 20,
    image: '/products/sigorta.svg',
    desc: 'DIN ray montajlı termik manyetik devre kesici.',
    prices: [115, 108, 102],
  },
  {
    code: 'PRD-1006',
    name: 'Akıllı Çatı Vidası 5.5x50 EPDM Pullu (250 Adet)',
    category: 'Hırdavat & Bağlantı',
    unit: 'Kutu',
    stock: 195,
    vat: 20,
    image: '/products/vida-kutu.svg',
    desc: 'Sızdırmaz EPDM contalı matkap uçlu galvaniz vida.',
    prices: [340, 325, 305],
  },
  {
    code: 'PRD-1007',
    name: 'Paslanmaz İnoks Somun M10 DIN 934 (200 Adet)',
    category: 'Hırdavat & Bağlantı',
    unit: 'Kutu',
    stock: 8,
    vat: 20,
    image: '/products/somun.svg',
    desc: 'A2 304 kalite paslanmaz çelik altı köşe somun.',
    prices: [410, 390, 370],
  },
  {
    code: 'PRD-1008',
    name: 'Nötr Silikon Mastik Şeffaf 310ml (24lü Koli)',
    category: 'Endüstriyel Kimyasal',
    unit: 'Koli',
    stock: 55,
    vat: 20,
    image: '/products/silikon.svg',
    desc: 'UV dayanımlı, kokusuz cephe ve doğrama silikonu.',
    prices: [1920, 1840, 1750],
  },
  {
    code: 'PRD-1009',
    name: 'Poliüretan Montaj Köpüğü 750ml (12li Koli)',
    category: 'Endüstriyel Kimyasal',
    unit: 'Koli',
    stock: 36,
    vat: 20,
    image: '/products/kopuk.svg',
    desc: 'Yüksek verimli tabanca tipi dolgu ve yalıtım köpüğü.',
    prices: [1480, 1410, 1340],
  },
  {
    code: 'PRD-1010',
    name: 'Hızlı Yapıştırıcı Aktivatör Seti 200ml+50gr (25li)',
    category: 'Endüstriyel Kimyasal',
    unit: 'Koli',
    stock: 0,
    vat: 20,
    image: '/products/yapistirici.svg',
    desc: 'MDF, ahşap, kauçuk ve plastik için saniyeler içinde güçlü yapışma.',
    prices: [1650, 1580, 1490],
  },
  {
    code: 'PRD-1011',
    name: 'Akrilik Koli Bandı 45mmx100m Şeffaf (72li Koli)',
    category: 'Ambalaj & Sarf',
    unit: 'Koli',
    stock: 110,
    vat: 20,
    image: '/products/koli-bandi.svg',
    desc: 'Yüksek yapışma güçlü sessiz açılan ambalaj bandı.',
    prices: [1290, 1220, 1150],
  },
  {
    code: 'PRD-1012',
    name: 'Çift Oluklu Dopel Koli 60x40x40cm (20li Bağ)',
    category: 'Ambalaj & Sarf',
    unit: 'Bağ',
    stock: 74,
    vat: 20,
    image: '/products/koli.svg',
    desc: 'Ağır yük taşımaya uygun kraft dış yüzeyli sevkiyat kolisi.',
    prices: [860, 815, 780],
  },
  {
    code: 'PRD-1013',
    name: 'Nitril Kaplı İş Eldiveni Beden 10 (12 Çift)',
    category: 'İş Güvenliği',
    unit: 'Paket',
    stock: 310,
    vat: 20,
    image: '/products/eldiven.svg',
    desc: 'EN388 standartlı yağ ve aşınma dirençli montaj eldiveni.',
    prices: [380, 360, 340],
  },
  {
    code: 'PRD-1014',
    name: 'S3 Çelik Burunlu İş Ayakkabısı (Standart Seri)',
    category: 'İş Güvenliği',
    unit: 'Çift',
    stock: 45,
    vat: 10,
    image: '/products/ayakkabi.svg',
    desc: 'Kompozit ara taban, kaymaz PU taban, su itici deri saya.',
    prices: [940, 890, 845],
  },
  {
    code: 'PRD-1015',
    name: 'Polikarbonat Şeffaf İş Gözlüğü (10lu Kutu)',
    category: 'İş Güvenliği',
    unit: 'Kutu',
    stock: 62,
    vat: 20,
    image: '/products/gozluk.svg',
    desc: 'Buğu ve çizilme önleyici kaplamalı EN166 koruyucu gözlük.',
    prices: [490, 465, 440],
  },
  {
    code: 'PRD-1016',
    name: 'Kömürsüz Şarjlı Darbeli Matkap 18V 2x4.0Ah',
    category: 'El Aletleri',
    unit: 'Set',
    stock: 19,
    vat: 20,
    image: '/products/matkap.svg',
    desc: 'Çift Li-Ion akü, hızlı şarj cihazı ve ağır hizmet taşıma çantası.',
    prices: [4650, 4420, 4190],
  },
  {
    code: 'PRD-1017',
    name: 'Inox Metal Kesici Disk 115x1.0mm (50li Kutu)',
    category: 'El Aletleri',
    unit: 'Kutu',
    stock: 92,
    vat: 20,
    image: '/products/kesici-disk.svg',
    desc: 'Çapak bırakmayan hızlı kesim avuç taşlama diski.',
    prices: [720, 685, 650],
  },
  {
    code: 'PRD-1018',
    name: 'Krom Vanadyum Kombine Anahtar Takımı 12 Parça',
    category: 'El Aletleri',
    unit: 'Takım',
    stock: 0,
    vat: 20,
    image: '/products/anahtar-takimi.svg',
    desc: '8-22mm arası saten mat kaplamalı profesyonel anahtar seti.',
    prices: [1180, 1120, 1060],
  },
];

export function ensureSeedData(): void {
  const db = getDb();
  const productCount = (db.prepare('SELECT COUNT(*) as c FROM Products').get() as { c: number }).c;
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM Users').get() as { c: number }).c;

  if (productCount > 0 && userCount > 0) {
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Müşteriler
    const insertCustomer = db.prepare(`
      INSERT INTO Customers (CustomerCode, CustomerName, TaxOffice, TaxNumber, Phone, Address, IsActive)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);

    const custAId = Number(
      insertCustomer.run(
        'MUS-A01',
        'Anadolu Yapı Market A.Ş.',
        'Ankara Vergi Dairesi',
        '1234567890',
        '0312 444 01 01',
        'Ostim OSB 100. Yıl Bulvarı No:45, Ankara',
      ).lastInsertRowid,
    );

    const custBId = Number(
      insertCustomer.run(
        'MUS-B02',
        'Marmara Toptan Ticaret Ltd.',
        'İkitelli Vergi Dairesi',
        '2345678901',
        '0212 555 02 02',
        'İkitelli OSB Demirciler Sitesi B Blok No:18, İstanbul',
      ).lastInsertRowid,
    );

    const custCId = Number(
      insertCustomer.run(
        'MUS-C03',
        'Ege Dağıtım ve Lojistik A.Ş.',
        'Bornova Vergi Dairesi',
        '3456789012',
        '0232 666 03 03',
        'Kemalpaşa OSB Sanayi Cad. No:112, İzmir',
      ).lastInsertRowid,
    );

    // 2. Ürünler & Müşteriye Özel Fiyatlar
    const insertProduct = db.prepare(`
      INSERT INTO Products (ProductCode, ProductName, Category, Unit, StockQuantity, VatRate, ProductImage, Description, IsActive)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const insertPrice = db.prepare(`
      INSERT INTO CustomerPrices (CustomerID, ProductID, CustomerPrice, Currency)
      VALUES (?, ?, ?, 'TRY')
    `);

    const productIds: number[] = [];
    for (const p of SEED_PRODUCTS) {
      const pid = Number(
        insertProduct.run(p.code, p.name, p.category, p.unit, p.stock, p.vat, p.image, p.desc)
          .lastInsertRowid,
      );
      productIds.push(pid);
      insertPrice.run(custAId, pid, p.prices[0]);
      insertPrice.run(custBId, pid, p.prices[1]);
      insertPrice.run(custCId, pid, p.prices[2]);
    }

    // 3. Kullanıcılar
    const insertUser = db.prepare(`
      INSERT INTO Users (Username, Email, FullName, PasswordHash, Role, CustomerID, IsActive)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);

    const customerPass = hashPassword('B2b12345!');
    const adminPass = hashPassword('Admin12345!');

    const userAId = Number(
      insertUser.run(
        'musteri_a',
        'musteriA@anadoluyapi.com',
        'Ahmet Yılmaz (Müşteri A)',
        customerPass,
        'customer',
        custAId,
      ).lastInsertRowid,
    );

    const userBId = Number(
      insertUser.run(
        'musteri_b',
        'musteriB@marmaratoptan.com',
        'Zeynep Demir (Müşteri B)',
        customerPass,
        'customer',
        custBId,
      ).lastInsertRowid,
    );

    insertUser.run(
      'musteri_c',
      'musteriC@egedagitim.com',
      'Mehmet Kaya (Müşteri C)',
      customerPass,
      'customer',
      custCId,
    );

    insertUser.run(
      'admin',
      'admin@ramcob2b.com',
      'Sistem Yöneticisi',
      adminPass,
      'admin',
      null,
    );

    // 4. Örnek geçmiş siparişler
    const insertOrder = db.prepare(`
      INSERT INTO Orders (OrderNumber, CustomerID, UserID, Status, Subtotal, VatTotal, GrandTotal, OrderNote, CreatedAt, UpdatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertOrderItem = db.prepare(`
      INSERT INTO OrderItems (OrderID, ProductID, ProductCode, ProductName, Unit, Quantity, UnitPrice, VatRate, LineSubtotal, LineVat, LineTotal)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Sipariş 1 - Müşteri A - Onay bekliyor
    const o1Id = Number(
      insertOrder.run(
        'SIP-2026-1001',
        custAId,
        userAId,
        'Onay bekliyor',
        2000,
        400,
        2400,
        'Şantiye kapısına teslim edilsin, irsaliye eklenmeli.',
        '2026-12-17 09:15:00',
        '2026-12-17 09:15:00',
      ).lastInsertRowid,
    );
    insertOrderItem.run(
      o1Id,
      productIds[0],
      SEED_PRODUCTS[0].code,
      SEED_PRODUCTS[0].name,
      SEED_PRODUCTS[0].unit,
      10,
      100,
      20,
      1000,
      200,
      1200,
    );
    insertOrderItem.run(
      o1Id,
      productIds[1],
      SEED_PRODUCTS[1].code,
      SEED_PRODUCTS[1].name,
      SEED_PRODUCTS[1].unit,
      5,
      200,
      20,
      1000,
      200,
      1200,
    );

    // Sipariş 2 - Müşteri A - Kargoya verildi
    const o2Id = Number(
      insertOrder.run(
        'SIP-2026-0994',
        custAId,
        userAId,
        'Kargoya verildi',
        1000,
        200,
        1200,
        'Depo teslim.',
        '2026-12-15 14:30:00',
        '2026-12-16 11:00:00',
      ).lastInsertRowid,
    );
    insertOrderItem.run(
      o2Id,
      productIds[2],
      SEED_PRODUCTS[2].code,
      SEED_PRODUCTS[2].name,
      SEED_PRODUCTS[2].unit,
      20,
      50,
      20,
      1000,
      200,
      1200,
    );

    // Sipariş 3 - Müşteri B - Hazırlanıyor
    const o3Id = Number(
      insertOrder.run(
        'SIP-2026-1002',
        custBId,
        userBId,
        'Hazırlanıyor',
        4640,
        928,
        5568,
        'Acil sevkiyat rica ederiz.',
        '2026-12-17 08:40:00',
        '2026-12-17 10:10:00',
      ).lastInsertRowid,
    );
    insertOrderItem.run(
      o3Id,
      productIds[3],
      SEED_PRODUCTS[3].code,
      SEED_PRODUCTS[3].name,
      SEED_PRODUCTS[3].unit,
      2,
      2320,
      20,
      4640,
      928,
      5568,
    );

    db.prepare(`
      INSERT INTO AuditLogs (UserID, CustomerID, Action, EntityType, EntityID, Details)
      VALUES (NULL, NULL, 'SYSTEM_SEED', 'Database', 'init', 'Mevcut veritabanı başlangıç verileri yüklendi')
    `).run();

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Script olarak doğrudan çalıştırılırsa seed et
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('seed.ts');

if (isDirectRun) {
  ensureSeedData();
  console.log('Veritabanı başlangıç verileri hazırlandı.');
}
