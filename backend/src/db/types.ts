export type UserRole = 'customer' | 'admin';

export const ORDER_STATUSES = [
  'Sipariş alındı',
  'Onay bekliyor',
  'Onaylandı',
  'Hazırlanıyor',
  'Kargoya verildi',
  'Tamamlandı',
  'İptal edildi',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Müşteriye dönen güvenli ürün görünümü (Mikro STOKLAR + STOK_HAREKETLERI_OZET + müşteriye özel fiyat) */
export interface CustomerProductView {
  ProductID: string; // sto_kod
  ProductCode: string; // sto_kod
  ProductName: string; // sto_isim
  Barcode: string | null;
  Category: string;
  Brand: string;
  Unit: string;
  StockQuantity: number;
  VatRate: number;
  ProductImage: string;
  ImageStatus?: 'found' | 'not_found' | 'pending';
  Description: string | null;
  CustomerPrice: number;
  Currency: string;
  PriceSource?: string;
  IsSaleOpen?: boolean;
  InactiveReason?: string | null;
}

export interface DbCustomer {
  CustomerID: string; // cari_kod
  CustomerCode: string;
  CustomerName: string;
  TaxOffice: string | null;
  TaxNumber: string | null;
  Phone: string | null;
  Email: string | null;
  Address: string | null;
  PriceListNo: number;
  PriceListName: string;
  IsActive: number;
}

export interface SafeUser {
  UserID: number;
  Username: string;
  Email: string;
  FullName: string;
  Role: UserRole;
  CustomerID: string | null; // cari_kod
  CustomerName: string | null;
  CustomerCode: string | null;
  PriceListNo: number | null;
  IsActive: boolean;
  LastLoginAt: string | null;
}

export interface OrderItemInput {
  productCode: string;
  quantity: number;
}

export interface DbOrder {
  OrderID: number;
  OrderNumber: string;
  CustomerCode: string;
  CustomerName: string;
  UserID: number;
  Status: OrderStatus;
  Subtotal: number;
  VatTotal: number;
  GrandTotal: number;
  OrderNote: string | null;
  CreatedAt: string;
  UpdatedAt: string;
}

export interface DbOrderItem {
  OrderItemID: number;
  OrderID: number;
  ProductCode: string;
  ProductName: string;
  Barcode?: string | null;
  Unit: string;
  Quantity: number;
  UnitPrice: number;
  VatRate: number;
  LineSubtotal: number;
  LineVat: number;
  LineTotal: number;
}

export interface OrderWithItems extends DbOrder {
  CreatedByName?: string;
  Items: DbOrderItem[];
}

export type CatalogSort = 'default' | 'newest' | 'price_asc' | 'price_desc' | 'stock_desc';

export interface CatalogQuery {
  customerCode: string;
  search?: string;
  category?: string;
  brand?: string;
  inStockOnly?: boolean;
  sort?: CatalogSort;
  page?: number;
  pageSize?: number;
}

export interface PublicCatalogQuery {
  search?: string;
  category?: string;
  brand?: string;
  page?: number;
  pageSize?: number;
}

export interface PublicProductView {
  ProductID: string;
  ProductCode: string;
  ProductName: string;
  Barcode: string | null;
  Category: string;
  Brand: string;
  Unit: string;
  ProductImage: string;
  ImageStatus?: 'found' | 'not_found' | 'pending';
}

export interface PublicCatalogResult {
  items: PublicProductView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface CatalogResult {
  items: CustomerProductView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface StockConflictErrorDetail {
  productCode: string;
  productName: string;
  requested: number;
  available: number;
}
