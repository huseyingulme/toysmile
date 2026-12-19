import assert from 'node:assert/strict';
import 'dotenv/config';

const { createApp } = await import('./server.js');
const { getPool, closePool, sql } = await import('./db/mssql.js');

const app = await createApp();
const server = await new Promise<import('node:http').Server>((resolve) => {
  const s = app.listen(0, () => resolve(s));
});

const address = server.address();
if (!address || typeof address === 'string') {
  throw new Error('Port alınamadı');
}
const baseUrl = `http://127.0.0.1:${address.port}`;

async function req(urlPath: string, init: RequestInit = {}, cookie?: string) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (cookie) {
    headers.set('Cookie', cookie);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { ...init, headers });
  const setCookie = res.headers.get('set-cookie');
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, setCookie };
}

let createdOrderId: number | null = null;
let createdOrderNumber: string | null = null;

try {
  // 1. Misafirler genel ürün vitrinini ve otomatik marka/kategorileri görebilir,
  //    ANCAK fiyat ve stok adedini KESİNLİKLE göremez!
  const publicTax = await req('/api/catalog/public/taxonomy');
  assert.equal(publicTax.status, 200);
  assert.ok(publicTax.body.categories.length >= 5, 'Otomatik kategoriler oluşturulmuş olmalı');
  assert.ok(
    publicTax.body.brands.some((b: { name: string }) => b.name === 'LEGO' || b.name === 'DOLU'),
    'Otomatik markalar (LEGO/DOLU) tespit edilmiş olmalı',
  );

  const publicCat = await req('/api/catalog/public/products?search=0015');
  assert.equal(publicCat.status, 200);
  const pub0015 = publicCat.body.items.find((p: { ProductCode: string }) => p.ProductCode === '0015');
  assert.ok(pub0015, 'Misafir katalogda 0015 ürününü görebilmeli');
  assert.equal('CustomerPrice' in pub0015, false, 'Misafir cevabında fiyat alanı olmamalı');
  assert.equal('List1Price' in pub0015, false, 'Misafir cevabında Liste 1 fiyatı olmamalı');
  assert.equal('StockQuantity' in pub0015, false, 'Misafir cevabında stok adedi olmamalı');

  // 2. Misafir fiyatlı/stoklu müşteri API'sine erişemez
  const unauthCustomerCat = await req('/api/catalog/products');
  assert.equal(unauthCustomerCat.status, 401, 'Yetkisiz fiyatlı katalog erişimi 401 dönmeli');

  // 3. Müşteri A (2. fiyat = 28 TL) görür, Liste 1 parekende fiyatı dönmez
  const loginA = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'musteri_a', password: 'B2b12345!' }),
  });
  assert.equal(loginA.status, 200);
  const cookieA = loginA.setCookie!.split(';')[0];

  const catA = await req('/api/catalog/products?search=0015', {}, cookieA);
  assert.equal(catA.status, 200);
  const prodA = catA.body.items.find((p: { ProductCode: string }) => p.ProductCode === '0015');
  assert.ok(prodA, 'Mikro ürünü 0015 katalogda bulunmalı');
  assert.equal(prodA.CustomerPrice, 28, 'Müşteri A 2. fiyat (28 TL) görmeli');
  assert.equal('List1Price' in prodA, false, 'Parekende üstü çizili fiyat kaldırılmış olmalı');
  assert.ok(prodA.Barcode, 'Ürünün Mikro barkodu dönmeli');

  const loginC = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'musteri_c', password: 'B2b12345!' }),
  });
  assert.equal(loginC.status, 200);
  const cookieC = loginC.setCookie!.split(';')[0];

  // 4. Müşteri admin API'sine erişemez
  const forbiddenAdmin = await req('/api/admin/overview', {}, cookieA);
  assert.equal(forbiddenAdmin.status, 403);

  // 5. Admin görsel yükleme / listeleme testi
  const loginAdmin = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'admin', password: 'Admin12345!' }),
  });
  assert.equal(loginAdmin.status, 200);
  const cookieAdmin = loginAdmin.setCookie!.split(';')[0];

  const adminImgs = await req('/api/admin/images?search=0027', {}, cookieAdmin);
  assert.equal(adminImgs.status, 200);
  assert.ok(adminImgs.body.items.length >= 1);

  // 1x1 geçerli PNG testi yükleyip ardından temizle
  const tinyPngBase64 =
    'data:image/png;base64,' +
    Buffer.concat([
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
      Buffer.alloc(220, 0),
    ]).toString('base64');

  const upRes = await req(
    '/api/admin/images/0027/upload',
    {
      method: 'POST',
      body: JSON.stringify({ dataUrl: tinyPngBase64 }),
    },
    cookieAdmin,
  );
  assert.equal(upRes.status, 200);
  assert.equal(upRes.body.info.isManual, true);

  const delRes = await req('/api/admin/images/0027', { method: 'DELETE' }, cookieAdmin);
  assert.equal(delRes.status, 200);

  // 6. Eşzamanlı 2 sipariş: stok aşılmaz (biri 201, diğeri 409)
  const halfPlusOne = Math.floor(prodA.StockQuantity / 2) + 5;
  const [r1, r2] = await Promise.all([
    req(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify({ items: [{ productCode: '0015', quantity: halfPlusOne }] }),
      },
      cookieA,
    ),
    req(
      '/api/orders',
      {
        method: 'POST',
        body: JSON.stringify({ items: [{ productCode: '0015', quantity: halfPlusOne }] }),
      },
      cookieC,
    ),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409], 'Eşzamanlı siparişlerden biri 201, diğeri 409 olmalı');

  const succeeded = r1.status === 201 ? r1.body.order : r2.body.order;
  createdOrderId = succeeded.OrderID;
  createdOrderNumber = succeeded.OrderNumber;

  const cancelRes = await req(
    `/api/admin/orders/${createdOrderId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status: 'İptal edildi' }),
    },
    cookieAdmin,
  );
  assert.equal(cancelRes.status, 200);

  console.log('ALL_GUEST_BRAND_AND_ADMIN_IMAGE_CHECKS_PASSED');
} finally {
  if (createdOrderId) {
    const pool = await getPool();
    await pool
      .request()
      .input('id', sql.Int, createdOrderId)
      .query('DELETE FROM dbo.B2B_Orders WHERE OrderID = @id');
    if (createdOrderNumber) {
      await pool
        .request()
        .input('num', sql.NVarChar(100), createdOrderNumber)
        .query('DELETE FROM dbo.B2B_AuditLogs WHERE EntityID = @num');
    }
  }
  server.close();
  await closePool();
}
