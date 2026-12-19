# RAMCO B2B Sipariş Portalı ve Yönetim Paneli

Mevcut veritabanı (ERP / stok / müşteri fiyat) yapısına doğrudan entegre edilmek üzere tasarlanmış tam kapsamlı B2B sipariş portalı ve yönetim paneli.

## Özellikler

### Müşteri Portalı
1. **Giriş Sayfası (`/login`)**:
   - Giriş yapmayan ziyaretçiler ürün ve fiyatları kesinlikle göremez.
   - Kullanıcı adı veya e-posta + şifre, *Beni hatırla* (30 gün), *Şifremi unuttum* sıfırlama akışı.
2. **Ürün Listeleme (`/catalog`)**:
   - Ürün fotoğrafı, adı, SKU kodu, canlı stok durumu, müşteriye özel birim fiyat, adet seçici ve sepete ekle.
   - Ürün adı/kodu ile arama, kategori filtresi, *Sadece stokta olanlar* filtresi, sayfalama, kart/tablo görünümü ve çoklu ürün seçimi.
3. **Hızlı Sipariş (`/quick-order`)**:
   - Ürün kodu/adı yazarak canlı stok ve müşteriye özel fiyat ile çok satırlı toplu sipariş oluşturma + metinden toplu kod yapıştırma (`PRD-1001;10`).
4. **Sepet ve Sipariş Onayı (`/cart`)**:
   - Ara toplam, KDV kırılımı, genel toplam, sipariş notu ve ödeme adımı olmadan doğrudan sipariş talebi oluşturma.
   - Sunucu tarafında veritabanı seviyesinde **atomik stok kontrolü** (`BEGIN IMMEDIATE` + `StockQuantity >= requested`) ile eşzamanlı siparişlerde stok aşımı engellenir.
5. **Siparişlerim (`/orders`)**:
   - 7 aşamalı sipariş durum takibi (`Sipariş alındı`, `Onay bekliyor`, `Onaylandı`, `Hazırlanıyor`, `Kargoya verildi`, `Tamamlandı`, `İptal edildi`).

### Yönetim Paneli (`/admin`)
- **Genel Bakış**: Günlük/toplam sipariş, ciro, bekleyen onaylar, kritik stok uyarıları.
- **Sipariş Yönetimi**: Durum güncelleme (iptal edilen siparişlerde stoklar atomik olarak iade edilir).
- **Müşteriler**: Müşteri hesaplarını ekleme ve aktif/pasif yönetimi.
- **Fiyat Listeleri**: Müşteri × Ürün bazlı özel fiyat matrisi.
- **Stok Kontrolü**: Mevcut veritabanındaki (`Products`) stokları izleme ve güncelleme.
- **Kullanıcılar & İşlem Kayıtları**: Giriş yetkileri ve audit log takibi.

## Çalıştırma

```bash
# Geliştirme modu (API: http://localhost:4000, Web: http://localhost:5173)
npm run dev

# Derleme ve üretim modunda tek sunucudan çalıştırma (http://localhost:4000)
npm run build
npm start
```

## Demo Hesapları

| Rol | Kullanıcı Adı | Şifre | Açıklama |
| --- | --- | --- | --- |
| Müşteri A | `musteri_a` | `B2b12345!` | Anadolu Yapı Market A.Ş. (Özel Fiyat A) |
| Müşteri B | `musteri_b` | `B2b12345!` | Marmara Toptan Ticaret Ltd. (Özel Fiyat B) |
| Müşteri C | `musteri_c` | `B2b12345!` | Ege Dağıtım ve Lojistik A.Ş. (Özel Fiyat C) |
| Yönetici | `admin` | `Admin12345!` | Yönetim Paneli |
