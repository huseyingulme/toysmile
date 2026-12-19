export interface PublicProductItem {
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

export interface ProductItem extends PublicProductItem {
  StockQuantity: number;
  VatRate: number;
  Description: string | null;
  CustomerPrice: number;
  Currency: string;
  /** Yönetici ürünü satışa kapattıysa false döner */
  IsSaleOpen: boolean;
  InactiveReason?: string | null;
}

export interface CatalogResponse {
  items: ProductItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface PublicCatalogResponse {
  items: PublicProductItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface TaxonomyItem {
  name: string;
  count: number;
}

export interface TaxonomySummary {
  categories: TaxonomyItem[];
  brands: TaxonomyItem[];
}

export type UserRole = 'customer' | 'admin';

export interface SafeUser {
  UserID: number;
  Username: string;
  Email: string;
  FullName: string;
  Role: UserRole;
  CustomerID: string | null;
  CustomerName: string | null;
  CustomerCode: string | null;
  PriceListNo: number | null;
  IsActive: boolean;
  LastLoginAt: string | null;
}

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

export interface OrderItemRecord {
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

export interface OrderRecord {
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
  CreatedByName?: string;
  Items: OrderItemRecord[];
}

export interface StockConflictDetail {
  productCode: string;
  productName: string;
  requested: number;
  available: number;
}

export interface AdminCustomer {
  CustomerID: string;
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

export interface AdminPriceListDef {
  PriceListNo: number;
  PriceListName: string;
}

export interface AdminPriceRow {
  ProductCode: string;
  ProductName: string;
  Unit: string;
  List1Price: number;
  List2Price: number;
  MikroAssignedPrice: number;
  CustomOverridePrice: number | null;
  EffectivePrice: number;
}

export interface AdminStockProduct {
  ProductCode: string;
  ProductName: string;
  Category: string;
  Brand: string;
  AutoCategory?: string | null;
  AutoBrand?: string | null;
  IsCategoryManual?: boolean;
  IsBrandManual?: boolean;
  Unit: string;
  MikroStock: number;
  ReservedQty: number;
  StockAdjustment: number;
  AvailableStock: number;
  B2BActive: boolean;
  InactiveReason?: string | null;
  Barcode?: string | null;
}

export interface AdminCategory {
  CategoryID: number;
  Name: string;
  Slug: string;
  SortOrder: number;
  IsActive: boolean;
  ProductCount: number;
  ManualCount: number;
}

export interface Announcement {
  AnnouncementID: number;
  Title?: string | null;
  Message: string;
  ImageUrl?: string | null;
  ButtonText?: string | null;
  LinkUrl: string | null;
  LinkLabel: string | null;
  Tone: 'dark' | 'brand' | 'warm';
  SortOrder: number;
  IsActive?: boolean;
  StartsAt?: string | null;
  EndsAt?: string | null;
}

export interface AdminImageItem {
  ProductCode: string;
  ProductName: string;
  Category: string;
  Brand: string;
  Barcode: string | null;
  ProductImage: string;
  ImageStatus: 'found' | 'not_found' | 'pending';
  IsManual: boolean;
  SourceUrl: string | null;
}

export interface AdminUserRecord {
  UserID: number;
  Username: string;
  Email: string;
  FullName: string;
  Role: UserRole;
  CustomerCode: string | null;
  IsActive: boolean;
  LastLoginAt: string | null;
  CreatedAt: string;
  CustomerName: string | null;
}

export interface AuditLogRecord {
  LogID: number;
  UserID: number | null;
  CustomerCode: string | null;
  Action: string;
  EntityType: string;
  EntityID: string | null;
  Details: string | null;
  CreatedAt: string;
  Username: string | null;
  CustomerName: string | null;
}

export interface AdminOverview {
  metrics: {
    totalOrders: number;
    todayOrders: number;
    pendingOrders: number;
    totalRevenue: number;
    todayRevenue: number;
    activeCustomers: number;
    activeProducts: number;
  };
  lowStockProducts: Array<{
    ProductCode: string;
    ProductName: string;
    StockQuantity: number;
    Unit: string;
  }>;
  recentOrders: OrderRecord[];
  health?: {
    unassignedProducts: number;
    unmappedProducts: number;
    closedProducts: number;
    activeAnnouncements: number;
  };
}
