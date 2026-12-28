import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Boxes,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Image as ImageIcon,
  LayoutDashboard,
  Link2,
  Megaphone,
  Pencil,
  Tags,
  Trash2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Upload,
  Users,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { ApiError, apiRequest, formatDateTR, formatNumberTR, formatTRY } from '../api/client';
import { PageHeader } from '../components/Layout';
import { ProductImage } from '../components/ProductImage';
import { PrintableOrder } from '../components/PrintableOrder';
import { Badge, Button, EmptyState, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import {
  ORDER_STATUSES,
  type AdminCategory,
  type AdminCustomer,
  type AdminImageItem,
  type AdminOverview,
  type AdminPriceListDef,
  type AdminPriceRow,
  type AdminStockProduct,
  type AdminUserRecord,
  type Announcement,
  type AuditLogRecord,
  type OrderRecord,
  type OrderStatus,
} from '../types';

type AdminTab =
  | 'overview'
  | 'orders'
  | 'customers'
  | 'prices'
  | 'stock'
  | 'categories'
  | 'announcements'
  | 'images'
  | 'users'
  | 'pending'
  | 'audit'
  | 'finance';

const TABS: Array<{ key: AdminTab; label: string; icon: typeof LayoutDashboard; financeOnly?: boolean }> = [
  { key: 'overview', label: 'Genel Bakış', icon: LayoutDashboard },
  { key: 'orders', label: 'Siparişler', icon: ClipboardList },
  { key: 'customers', label: 'Cariler', icon: Building2 },
  { key: 'prices', label: 'Fiyat Listeleri', icon: Wallet },
  { key: 'stock', label: 'Stok & Ürün', icon: Boxes },
  { key: 'categories', label: 'Kategori & Marka', icon: Tags },
  { key: 'announcements', label: 'Duyurular', icon: Megaphone },
  { key: 'images', label: 'Görseller', icon: ImageIcon },
  { key: 'users', label: 'Kullanıcılar', icon: Users },
  { key: 'pending', label: 'Bekleyen Kullanıcılar', icon: UserCheck },
  { key: 'audit', label: 'İşlem Kayıtları', icon: Activity },
  { key: 'finance', label: 'Mikro Finans', icon: Wallet, financeOnly: true },
];

function isAccountActive(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function matchingCustomers(customers: AdminCustomer[], query: string, selectedCode: string) {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  const selected = customers.find((c) => c.CustomerCode === selectedCode);
  const matched = (
    q
      ? customers.filter(
          (c) =>
            c.CustomerName.toLocaleLowerCase('tr-TR').includes(q) ||
            c.CustomerCode.toLocaleLowerCase('tr-TR').includes(q),
        )
      : customers
  ).slice(0, 40);
  if (selected && !matched.some((c) => c.CustomerCode === selected.CustomerCode)) {
    return [selected, ...matched];
  }
  return matched;
}

function CariSelect({
  customers,
  query,
  onQuery,
  value,
  onChange,
}: {
  customers: AdminCustomer[];
  query: string;
  onQuery: (value: string) => void;
  value: string;
  onChange: (code: string) => void;
}) {
  const options = matchingCustomers(customers, query, value);
  return (
    <div className="space-y-1.5">
      <input
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder="Cari kod veya ünvan ara"
        className="h-9 w-full rounded-lg border border-ink-200 bg-white px-2.5 text-[12.5px] outline-none focus:border-ink-900"
      />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-lg border border-ink-200 bg-white px-2 text-[12.5px] outline-none focus:border-ink-900"
      >
        <option value="">Cari hesap seçin</option>
        {options.map((c) => (
          <option key={c.CustomerCode} value={c.CustomerCode}>
            {c.CustomerCode} · {c.CustomerName}
          </option>
        ))}
      </select>
    </div>
  );
}

function statusTone(status: OrderStatus) {
  switch (status) {
    case 'Tamamlandı':
      return 'positive' as const;
    case 'İptal edildi':
      return 'danger' as const;
    case 'Kargoya verildi':
      return 'brand' as const;
    case 'Onay bekliyor':
    case 'Sipariş alındı':
      return 'warning' as const;
    default:
      return 'neutral' as const;
  }
}

function MetricCard({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'neutral' | 'positive' | 'warning';
}) {
  const bar =
    tone === 'positive' ? 'bg-brand-500' : tone === 'warning' ? 'bg-amber-400' : 'bg-ink-950';
  return (
    <div className="relative overflow-hidden rounded-2xl border border-ink-100 p-4">
      <div className={`absolute left-0 top-0 h-full w-[3px] ${bar}`} />
      <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-400">{label}</div>
      <div className="mt-1.5 text-[24px] font-extrabold leading-none tabular text-ink-950">
        {value}
      </div>
      {hint && <div className="mt-1.5 text-[11.5px] text-ink-400">{hint}</div>}
    </div>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [orderFilter, setOrderFilter] = useState<string>('Tümü');

  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [priceLists, setPriceLists] = useState<AdminPriceListDef[]>([]);
  const [custSearch, setCustSearch] = useState('');

  const [priceCustomers, setPriceCustomers] = useState<AdminCustomer[]>([]);
  const [selectedCustomerCode, setSelectedCustomerCode] = useState('');
  const [priceRows, setPriceRows] = useState<AdminPriceRow[]>([]);
  const [priceSearch, setPriceSearch] = useState('');
  const [pricePage, setPricePage] = useState(1);
  const [priceTotalPages, setPriceTotalPages] = useState(1);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});

  const [stockProducts, setStockProducts] = useState<AdminStockProduct[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [stockPage, setStockPage] = useState(1);
  const [stockPageSize, setStockPageSize] = useState<12 | 24 | 36>(24);
  const [stockTotalPages, setStockTotalPages] = useState(1);
  const [stockTotal, setStockTotal] = useState(0);
  const [stockAdjDrafts, setStockAdjDrafts] = useState<Record<string, number>>({});

  const [imageItems, setImageItems] = useState<AdminImageItem[]>([]);
  const [imageSearch, setImageSearch] = useState('');
  const [imageFilter, setImageFilter] = useState<'all' | 'found' | 'missing' | 'manual'>('all');
  const [imageSaleFilter, setImageSaleFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [stockSaleFilter, setStockSaleFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [stockCategoryFilter, setStockCategoryFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [stockBrandFilter, setStockBrandFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [financeAllowed, setFinanceAllowed] = useState(false);
  const [finKind, setFinKind] = useState<'all' | 'sales' | 'purchases' | 'collections' | 'payments'>('all');
  const [finSearch, setFinSearch] = useState('');
  const [finPage, setFinPage] = useState(1);
  const [finItems, setFinItems] = useState<Array<Record<string, unknown>>>([]);
  const [finTotal, setFinTotal] = useState(0);
  const [finLoading, setFinLoading] = useState(false);
  const [finDetail, setFinDetail] = useState<{
    header: Record<string, unknown>;
    items?: Array<Record<string, unknown>>;
    lines?: Array<Record<string, unknown>>;
    stockLines?: Array<Record<string, unknown>>;
    balance?: number;
  } | null>(null);
  const [finDetailLoading, setFinDetailLoading] = useState(false);

  const openFinDetail = (row: Record<string, unknown>) => {
    setFinDetailLoading(true);
    const params = new URLSearchParams({
      customerCode: String(row.CustomerCode ?? ''),
      evrakTip: String(row.EvrakTip ?? 0),
      evrakNo: String(row.EvrakNo ?? row.DocumentNo ?? row.DocNo ?? ''),
      date: String(row.Date ?? row.DocDate ?? row.Tarih ?? ''),
    });
    fetch(`/api/admin/finance/cari-hareket-detay?${params.toString()}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res) setFinDetail(res);
      })
      .catch(() => {})
      .finally(() => setFinDetailLoading(false));
  };

  useEffect(() => {
    fetch('/api/admin/finance/access', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { allowed: false }))
      .then((res: { allowed?: boolean }) => setFinanceAllowed(Boolean(res?.allowed)))
      .catch(() => setFinanceAllowed(false));
  }, []);

  useEffect(() => {
    if (tab !== 'finance' || !financeAllowed) return;
    setFinLoading(true);
    const params = new URLSearchParams({
      scope: finKind,
      page: String(finPage),
      pageSize: '25',
    });
    if (finSearch.trim()) params.set('search', finSearch.trim());
    fetch(`/api/admin/finance/cari-hareketler?${params.toString()}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : { items: [], total: 0 }))
      .then((res: { items?: Array<Record<string, unknown>>; total?: number }) => {
        setFinItems(res?.items || []);
        setFinTotal(res?.total || 0);
      })
      .catch(() => {
        setFinItems([]);
        setFinTotal(0);
      })
      .finally(() => setFinLoading(false));
  }, [tab, financeAllowed, finKind, finPage, finSearch]);
  const [imagePage, setImagePage] = useState(1);
  const [imageTotalPages, setImageTotalPages] = useState(1);
  const [imageUrlDrafts, setImageUrlDrafts] = useState<Record<string, string>>({});
  const [busyImageCode, setBusyImageCode] = useState<string | null>(null);

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingPanelOpen, setPendingPanelOpen] = useState(false);
  const [editUser, setEditUser] = useState<AdminUserRecord | null>(null);
  const [editForm, setEditForm] = useState({
    FullName: '',
    Username: '',
    Email: '',
    Role: 'customer' as 'customer' | 'admin',
    CustomerCode: '',
    NewPassword: '',
  });
  const [editSaving, setEditSaving] = useState(false);
  const [approveCari, setApproveCari] = useState<Record<number, string>>({});
  const [cariQuery, setCariQuery] = useState<Record<string, string>>({});
  const [linkDraft, setLinkDraft] = useState<Record<number, string>>({});
  const [newUser, setNewUser] = useState({
    Username: '',
    Email: '',
    FullName: '',
    Password: '',
    Role: 'customer' as 'customer' | 'admin',
    CustomerCode: '',
  });

  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [allBrands, setAllBrands] = useState<Array<{ Name: string; ProductCount: number }>>([]);
  const [brandFilter, setBrandFilter] = useState('');
  const [brandEdit, setBrandEdit] = useState<{ name: string; newName: string } | null>(null);
  const [categorySearch, setCategorySearch] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');

  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [newAnnouncement, setNewAnnouncement] = useState({
    Title: '',
    Message: '',
    ImageUrl: '',
    ButtonText: '',
    LinkUrl: '',
    LinkLabel: '',
    Tone: 'dark' as Announcement['Tone'],
  });
  const [editingAnnouncementId, setEditingAnnouncementId] = useState<number | null>(null);
  const [newAnnouncementActive, setNewAnnouncementActive] = useState(true);
  const [categoryEdit, setCategoryEdit] = useState<{ id: number; name: string } | null>(null);

  const [printOrder, setPrintOrder] = useState<OrderRecord | null>(null);

  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3200);
  };

  const loadTabData = useCallback(
    async (activeTab: AdminTab) => {
      setError(null);
      setBusy(true);
      try {
        if (activeTab === 'overview') {
          const res = await apiRequest<AdminOverview>('/api/admin/overview');
          setOverview(res);
        } else if (activeTab === 'orders') {
          const qs = orderFilter !== 'Tümü' ? `?status=${encodeURIComponent(orderFilter)}` : '';
          const res = await apiRequest<{ orders: OrderRecord[] }>(`/api/admin/orders${qs}`);
          setOrders(res.orders);
        } else if (activeTab === 'customers') {
          const qs = custSearch.trim() ? `?search=${encodeURIComponent(custSearch.trim())}` : '';
          const res = await apiRequest<{
            customers: AdminCustomer[];
            priceLists: AdminPriceListDef[];
          }>(`/api/admin/customers${qs}`);
          setCustomers(res.customers);
          setPriceLists(res.priceLists);
        } else if (activeTab === 'prices') {
          const qs = new URLSearchParams({ page: String(pricePage), pageSize: '15' });
          if (selectedCustomerCode) qs.set('customerCode', selectedCustomerCode);
          if (priceSearch.trim()) qs.set('search', priceSearch.trim());
          const res = await apiRequest<{
            customers: AdminCustomer[];
            selectedCustomer: AdminCustomer;
            items: AdminPriceRow[];
            totalPages: number;
          }>(`/api/admin/prices?${qs.toString()}`);
          setPriceCustomers(res.customers);
          if (!selectedCustomerCode && res.selectedCustomer) {
            setSelectedCustomerCode(res.selectedCustomer.CustomerCode);
          }
          setPriceRows(res.items);
          setPriceTotalPages(res.totalPages);
          const drafts: Record<string, string> = {};
          for (const r of res.items) {
            drafts[r.ProductCode] =
              r.CustomOverridePrice !== null && r.CustomOverridePrice !== undefined
                ? String(r.CustomOverridePrice)
                : '';
          }
          setPriceDrafts(drafts);
        } else if (activeTab === 'stock') {
          const qs = new URLSearchParams({
            page: String(stockPage),
            pageSize: String(stockPageSize),
          });
          if (stockSaleFilter === 'active') qs.set('sale', 'active');
          if (stockSaleFilter === 'inactive') qs.set('sale', 'closed');
          if (stockCategoryFilter === 'unassigned') qs.set('missing', 'category');
          else if (stockBrandFilter === 'unassigned') qs.set('missing', 'brand');
          if (stockSearch.trim()) qs.set('search', stockSearch.trim());
          const res = await apiRequest<{
            products: AdminStockProduct[];
            total: number;
            totalPages: number;
          }>(`/api/admin/stock?${qs.toString()}`);
          setStockProducts(res.products);
          setStockTotalPages(res.totalPages);
          setStockTotal(res.total);
          const adj: Record<string, number> = {};
          for (const p of res.products) adj[p.ProductCode] = p.StockAdjustment;
          setStockAdjDrafts(adj);
        } else if (activeTab === 'images') {
          const qs = new URLSearchParams({
            page: String(imagePage),
            pageSize: '12',
            status: imageFilter,
          });
          if (imageSearch.trim()) qs.set('search', imageSearch.trim());
          const res = await apiRequest<{ items: AdminImageItem[]; totalPages: number }>(
            `/api/admin/images?${qs.toString()}`,
          );
          setImageItems(res.items);
          setImageTotalPages(res.totalPages);
          const urlDrafts: Record<string, string> = {};
          for (const it of res.items) {
            urlDrafts[it.ProductCode] =
              it.SourceUrl && it.SourceUrl.startsWith('http') ? it.SourceUrl : '';
          }
          setImageUrlDrafts(urlDrafts);
        } else if (activeTab === 'categories') {
          const res = await apiRequest<{ categories: AdminCategory[] }>('/api/admin/categories');
          setCategories(res.categories);
          const brandsRes = await apiRequest<{
            allBrands: Array<{ Name: string; ProductCount: number }>;
          }>('/api/admin/brands');
          setAllBrands(brandsRes.allBrands);
        } else if (activeTab === 'announcements') {
          const res = await apiRequest<{ announcements: Announcement[] }>(
            '/api/admin/announcements',
          );
          setAnnouncements(res.announcements);
        } else if (activeTab === 'users' || activeTab === 'pending') {
          const [uRes, cRes] = await Promise.all([
            apiRequest<{ users: AdminUserRecord[]; pendingCount: number }>('/api/admin/users'),
            apiRequest<{ customers: AdminCustomer[] }>('/api/admin/customers'),
          ]);
          setUsers(uRes.users);
          setPendingCount(uRes.pendingCount ?? uRes.users.filter((u) => u.Role !== 'admin' && !isAccountActive(u.IsActive)).length);
          const drafts: Record<number, string> = {};
          for (const u of uRes.users) drafts[u.UserID] = u.CustomerCode || '';
          setApproveCari(drafts);
          setLinkDraft(drafts);
          setCustomers(cRes.customers);
        } else if (activeTab === 'audit') {
          const res = await apiRequest<{ logs: AuditLogRecord[] }>('/api/admin/audit-logs');
          setAuditLogs(res.logs);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Veriler alınamadı.');
      } finally {
        setBusy(false);
      }
    },
    [
      orderFilter,
      custSearch,
      pricePage,
      priceSearch,
      selectedCustomerCode,
      stockPage,
      stockPageSize,
      stockSaleFilter,
      stockCategoryFilter,
      stockBrandFilter,
      stockSaleFilter,
      stockCategoryFilter,
      stockBrandFilter,
      stockSearch,
      imagePage,
      imageFilter,
      imageSearch,
      categorySearch,
    ],
  );

  useEffect(() => {
    loadTabData(tab);
  }, [tab, loadTabData]);

  useEffect(() => {
    apiRequest<{ pendingCount: number }>('/api/admin/users?scope=pending')
      .then((res) => setPendingCount(res.pendingCount ?? 0))
      .catch(() => undefined);
  }, []);

  const searchTimer = useRef<number | null>(null);
  const debouncedSearch = (fn: () => void) => {
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(fn, 350);
  };

  const handleOrderStatusChange = async (orderId: number, status: OrderStatus) => {
    try {
      await apiRequest(`/api/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`Sipariş durumu "${status}" olarak güncellendi.`);
      loadTabData('orders');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Durum güncellenemedi.');
    }
  };

  const handleUpdateCustomerSetting = async (
    customerCode: string,
    payload: { PriceListNo?: number; B2BActive?: boolean },
  ) => {
    try {
      await apiRequest(`/api/admin/customers/${encodeURIComponent(customerCode)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      notify(`${customerCode} cari B2B ayarı güncellendi.`);
      loadTabData('customers');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ayar güncellenemedi.');
    }
  };

  const handleSaveCustomerPrice = async (productCode: string) => {
    if (!selectedCustomerCode) return;
    const raw = priceDrafts[productCode]?.trim();
    const customerPrice = raw === '' ? null : Number(raw);
    if (customerPrice !== null && (!Number.isFinite(customerPrice) || customerPrice < 0)) {
      setError('Geçerli bir fiyat giriniz.');
      return;
    }
    try {
      await apiRequest('/api/admin/prices', {
        method: 'PUT',
        body: JSON.stringify({
          updates: [{ customerCode: selectedCustomerCode, productCode, customerPrice }],
        }),
      });
      notify(
        customerPrice === null
          ? `${productCode} özel fiyatı kaldırıldı.`
          : `${productCode} için özel fiyat ${formatTRY(customerPrice)} kaydedildi.`,
      );
      loadTabData('prices');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Fiyat kaydedilemedi.');
    }
  };

  const handleSaveStockSetting = async (p: AdminStockProduct, activeOverride?: boolean) => {
    try {
      await apiRequest(`/api/admin/stock/${encodeURIComponent(p.ProductCode)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          stockAdjustment: stockAdjDrafts[p.ProductCode] ?? p.StockAdjustment,
          b2bActive: activeOverride !== undefined ? activeOverride : p.B2BActive,
        }),
      });
      notify(`${p.ProductCode} stok/yayın ayarı güncellendi.`);
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Stok ayarı güncellenemedi.');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          ...newUser,
          CustomerCode:
            newUser.Role === 'customer' && newUser.CustomerCode ? newUser.CustomerCode : null,
          // Cari seçilmediyse hesap "bekleyen" olarak açılır; onay bölümünden aktif edilir.
          IsActive: newUser.Role === 'customer' ? Boolean(newUser.CustomerCode) : true,
        }),
      });
      setNewUser({
        Username: '',
        Email: '',
        FullName: '',
        Password: '',
        Role: 'customer',
        CustomerCode: '',
      });
      notify('Yeni kullanıcı hesabı tanımlandı.');
      loadTabData('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kullanıcı oluşturulamadı.');
    }
  };

  const handleChangeUserPassword = async (u: AdminUserRecord) => {
    const next = window.prompt(`${u.Username} için yeni şifre (en az 6 karakter):`);
    if (next === null) return;
    if (next.trim().length < 6) {
      setError('Şifre en az 6 karakter olmalıdır.');
      return;
    }
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, {
        method: 'PATCH',
        body: JSON.stringify({ NewPassword: next }),
      });
      notify(`${u.Username} şifresi güncellendi.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Şifre güncellenemedi.');
    }
  };

  const handleToggleUser = async (u: AdminUserRecord) => {
    const active = isAccountActive(u.IsActive);
    if (!active && u.Role !== 'admin' && !(approveCari[u.UserID] || u.CustomerCode)) {
      setError('Pasif hesabı aktif etmek için başvurular bölümünden cari hesap seçip onaylayın.');
      return;
    }
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, {
        method: 'PATCH',
        body: JSON.stringify({
          IsActive: !active,
          ...( !active && u.Role !== 'admin'
            ? { CustomerCode: approveCari[u.UserID] || u.CustomerCode }
            : {}),
        }),
      });
      notify(`${u.Username} ${active ? 'pasife alındı' : 'aktif edildi'}.`);
      loadTabData('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kullanıcı güncellenemedi.');
    }
  };

  const handleApproveUser = async (u: AdminUserRecord) => {
    const customerCode = (approveCari[u.UserID] || '').trim();
    if (!customerCode) {
      setError('Onaylamak için bir cari hesap seçin.');
      return;
    }
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, {
        method: 'PATCH',
        body: JSON.stringify({ IsActive: true, CustomerCode: customerCode, Role: 'customer' }),
      });
      notify(`${u.FullName} onaylandı ve cari hesaba bağlandı.`);
      loadTabData('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Başvuru onaylanamadı.');
    }
  };

  const handleRejectUser = async (u: AdminUserRecord) => {
    if (!window.confirm(`${u.FullName} başvurusu silinsin mi?`)) return;
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, { method: 'DELETE' });
      notify(`${u.Username} başvurusu reddedildi.`);
      loadTabData('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Başvuru silinemedi.');
    }
  };

  const handleOpenEditUser = (u: AdminUserRecord) => {
    setEditUser(u);
    setEditForm({
      FullName: u.FullName || '',
      Username: u.Username || '',
      Email: u.Email || '',
      Role: u.Role === 'admin' ? 'admin' : 'customer',
      CustomerCode: u.CustomerCode || '',
      NewPassword: '',
    });
  };

  const handleSaveEditUser = async () => {
    if (!editUser) return;
    if (!editForm.FullName.trim() || !editForm.Username.trim() || !editForm.Email.trim()) {
      setError('Ad soyad, kullanıcı adı ve e-posta zorunludur.');
      return;
    }
    if (editForm.NewPassword && editForm.NewPassword.length < 6) {
      setError('Yeni şifre en az 6 karakter olmalıdır.');
      return;
    }
    setEditSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        FullName: editForm.FullName.trim(),
        Username: editForm.Username.trim(),
        Email: editForm.Email.trim(),
        Role: editForm.Role,
        CustomerCode: editForm.Role === 'admin' ? null : editForm.CustomerCode.trim() || null,
      };
      if (editForm.NewPassword) payload.NewPassword = editForm.NewPassword;
      await apiRequest(`/api/admin/users/${editUser.UserID}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      notify(`${editForm.Username} kullanıcısı güncellendi.`);
      setEditUser(null);
      loadTabData(tab);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kullanıcı güncellenemedi.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteUser = async (u: AdminUserRecord) => {
    if (
      !window.confirm(
        `${u.FullName} (${u.Username}) kullanıcısı kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`,
      )
    ) {
      return;
    }
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, { method: 'DELETE' });
      notify(`${u.Username} kullanıcısı silindi.`);
      loadTabData(tab);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kullanıcı silinemedi.');
    }
  };

  const handleLinkUserCari = async (u: AdminUserRecord) => {
    const customerCode = (linkDraft[u.UserID] || '').trim();
    if (u.Role === 'customer' && isAccountActive(u.IsActive) && !customerCode) {
      setError('Aktif müşteri hesabının cari bağlantısı kaldırılamaz. Önce hesabı pasife alın.');
      return;
    }
    try {
      await apiRequest(`/api/admin/users/${u.UserID}`, {
        method: 'PATCH',
        body: JSON.stringify({ CustomerCode: customerCode || null }),
      });
      notify(`${u.Username} cari hesabı güncellendi.`);
      loadTabData('users');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cari hesap bağlanamadı.');
    }
  };

  const handleUploadImageFile = (productCode: string, file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      setBusyImageCode(productCode);
      try {
        await apiRequest(`/api/admin/images/${encodeURIComponent(productCode)}/upload`, {
          method: 'POST',
          body: JSON.stringify({ dataUrl }),
        });
        notify(`${productCode} görseli yüklendi.`);
        loadTabData('images');
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Görsel yüklenemedi.');
      } finally {
        setBusyImageCode(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveImageUrl = async (productCode: string) => {
    const imageUrl = (imageUrlDrafts[productCode] || '').trim();
    if (!imageUrl) {
      setError('Lütfen geçerli bir görsel URL adresi girin.');
      return;
    }
    setBusyImageCode(productCode);
    try {
      await apiRequest(`/api/admin/images/${encodeURIComponent(productCode)}/url`, {
        method: 'PUT',
        body: JSON.stringify({ imageUrl }),
      });
      notify(`${productCode} görseli URL üzerinden güncellendi.`);
      loadTabData('images');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'URL kaydedilemedi.');
    } finally {
      setBusyImageCode(null);
    }
  };

  const handleBarcodeRefresh = async (productCode: string) => {
    setBusyImageCode(productCode);
    try {
      const res = await apiRequest<{ info: { status: string } }>(
        `/api/admin/images/${encodeURIComponent(productCode)}/barcode-refresh`,
        { method: 'POST' },
      );
      notify(
        res.info?.status === 'found'
          ? `${productCode} için barkoddan yeni görsel bulundu.`
          : `${productCode} için barkoddan görsel bulunamadı.`,
      );
      loadTabData('images');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Barkod görsel araması başarısız.');
    } finally {
      setBusyImageCode(null);
    }
  };

  const handleResetImage = async (productCode: string) => {
    setBusyImageCode(productCode);
    try {
      await apiRequest(`/api/admin/images/${encodeURIComponent(productCode)}`, {
        method: 'DELETE',
      });
      notify(`${productCode} görseli sıfırlandı.`);
      loadTabData('images');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Görsel sıfırlanamadı.');
    } finally {
      setBusyImageCode(null);
    }
  };

  const handleSyncTaxonomy = async () => {
    try {
      const res = await apiRequest<{ count: number }>('/api/admin/taxonomy/sync', {
        method: 'POST',
      });
      notify(`${res.count} ürün için marka ve kategoriler güncellendi.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sınıflandırma yenilenemedi.');
    }
  };

  const handleSyncCategories = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{
        mikroCategories: number;
        b2bCategories: number;
        mappedProducts: number;
        created: string[];
      }>('/api/admin/categories/sync', { method: 'POST' });
      notify(
        `Mikro'dan ${res.mikroCategories} kategori alındı, ${res.created.length} yeni eklendi, ${res.mappedProducts} ürün eşleştirildi.`,
      );
      loadTabData('categories');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kategoriler yenilenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ Name: newCategoryName.trim() }),
      });
      setNewCategoryName('');
      notify('Kategori eklendi.');
      loadTabData('categories');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kategori eklenemedi.');
    }
  };

  const handleRenameCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryEdit || categoryEdit.name.trim().length < 2) return;
    try {
      await apiRequest(`/api/admin/categories/${categoryEdit.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ Name: categoryEdit.name.trim() }),
      });
      notify('Kategori adı güncellendi.');
      setCategoryEdit(null);
      loadTabData('categories');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kategori güncellenemedi.');
    }
  };

  const handleDeleteCategory = async (c: AdminCategory) => {
    const warn =
      c.ProductCount > 0
        ? `"${c.Name}" silinsin mi? Bu kategorideki ${c.ProductCount} ürün "Genel" kategorisine taşınacak.`
        : `"${c.Name}" silinsin mi?`;
    if (!window.confirm(warn)) return;
    try {
      await apiRequest(`/api/admin/categories/${c.CategoryID}`, { method: 'DELETE' });
      notify('Kategori silindi.');
      loadTabData('categories');
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kategori silinemedi.');
    }
  };

  const handleRenameBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brandEdit || !brandEdit.newName.trim()) return;
    try {
      const res = await apiRequest<{ affected: number }>(
        `/api/admin/brands/${encodeURIComponent(brandEdit.name)}`,
        { method: 'PATCH', body: JSON.stringify({ NewName: brandEdit.newName.trim() }) },
      );
      notify(`Marka yeniden adlandırıldı (${res.affected ?? 0} ürün).`);
      setBrandEdit(null);
      loadTabData('categories');
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Marka güncellenemedi.');
    }
  };

  const handleDeleteBrand = async (name: string) => {
    if (!window.confirm(`"${name}" markası silinsin mi? Ürünler otomatik markaya döner.`)) return;
    try {
      await apiRequest(`/api/admin/brands/${encodeURIComponent(name)}`, { method: 'DELETE' });
      notify('Marka silindi.');
      loadTabData('categories');
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Marka silinemedi.');
    }
  };

  const handleToggleCategory = async (c: AdminCategory) => {
    try {
      await apiRequest(`/api/admin/categories/${c.CategoryID}`, {
        method: 'PATCH',
        body: JSON.stringify({ IsActive: !c.IsActive }),
      });
      notify(`${c.Name} ${c.IsActive ? 'gizlendi' : 'yayına alındı'}.`);
      loadTabData('categories');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kategori güncellenemedi.');
    }
  };

  const handleReorderCategory = async (c: AdminCategory, delta: number) => {
    try {
      await apiRequest(`/api/admin/categories/${c.CategoryID}`, {
        method: 'PATCH',
        body: JSON.stringify({ SortOrder: Math.max(0, c.SortOrder + delta) }),
      });
      loadTabData('categories');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sıralama güncellenemedi.');
    }
  };

  const handleSetProductCategory = async (productCode: string, categoryId: number | null) => {
    try {
      await apiRequest(`/api/admin/products/${encodeURIComponent(productCode)}/category`, {
        method: 'PUT',
        body: JSON.stringify({ categoryId, isManual: true }),
      });
      notify(`${productCode} kategorisi güncellendi.`);
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ürün kategorisi güncellenemedi.');
    }
  };

  const handleSetProductBrand = async (productCode: string, brand: string) => {
    try {
      await apiRequest(`/api/admin/products/${encodeURIComponent(productCode)}/brand`, {
        method: 'PUT',
        body: JSON.stringify({ brand: brand || null }),
      });
      notify(`${productCode} markası güncellendi.`);
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ürün markası güncellenemedi.');
    }
  };

  const handleToggleSale = async (p: AdminStockProduct) => {
    const reason =
      p.B2BActive && !p.InactiveReason
        ? window.prompt('Satışa kapatma sebebi (opsiyonel):', '') ?? undefined
        : undefined;
    if (p.B2BActive && reason === undefined) return;
    try {
      await apiRequest(`/api/admin/stock/${encodeURIComponent(p.ProductCode)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          b2bActive: !p.B2BActive,
          inactiveReason: !p.B2BActive ? null : reason?.trim() || 'Yönetici tarafından kapatıldı',
        }),
      });
      notify(
        `${p.ProductCode} ${p.B2BActive ? 'satışa kapatıldı' : 'satışa açıldı'}.`,
      );
      loadTabData('stock');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Satış durumu güncellenemedi.');
    }
  };

  const handleAnnouncementImageUpload = async (file: File | null) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError('Görsel en fazla 4 MB olabilir.');
      return;
    }
    // Görseli tarayıcıda 900px'e küçültüp sıkıştır: duyuru şeridi için fazlasıyla yeter,
    // sunucuya ve veritabanına giden veri 2 MB yerine ~100 KB olur.
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read'));
        reader.readAsDataURL(file);
      });
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode'));
        el.src = dataUrl;
      });
      const maxSide = 900;
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      ctx.drawImage(img, 0, 0, w, h);
      const compressed = canvas.toDataURL('image/jpeg', 0.86);
      setNewAnnouncement((p) => ({ ...p, ImageUrl: compressed }));
    } catch {
      // Küçültülemezse (svg gibi) olduğu gibi dene
      const reader = new FileReader();
      reader.onload = () =>
        setNewAnnouncement((p) => ({ ...p, ImageUrl: String(reader.result || '') }));
      reader.onerror = () => setError('Görsel okunamadı.');
      reader.readAsDataURL(file);
    }
  };

  const resetAnnouncementForm = () => {
    setNewAnnouncement({
      Title: '',
      Message: '',
      ImageUrl: '',
      ButtonText: '',
      LinkUrl: '',
      LinkLabel: '',
      Tone: 'dark',
    });
    setNewAnnouncementActive(true);
    setEditingAnnouncementId(null);
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnnouncement.Message.trim()) return;
    const payload = {
      Title: newAnnouncement.Title.trim() || null,
      Message: newAnnouncement.Message.trim(),
      ImageUrl: newAnnouncement.ImageUrl.trim() || null,
      ButtonText: newAnnouncement.ButtonText.trim() || null,
      LinkUrl: newAnnouncement.LinkUrl.trim() || null,
      LinkLabel: newAnnouncement.LinkLabel.trim() || null,
      Tone: newAnnouncement.Tone,
      IsActive: newAnnouncementActive,
    };
    try {
      if (editingAnnouncementId) {
        await apiRequest(`/api/admin/announcements/${editingAnnouncementId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('Duyuru güncellendi.');
      } else {
        await apiRequest('/api/admin/announcements', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('Duyuru yayına alındı.');
      }
      resetAnnouncementForm();
      loadTabData('announcements');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Duyuru kaydedilemedi: ${err.message}`
          : 'Duyuru kaydedilemedi.',
      );
    }
  };

  const handleEditAnnouncement = (a: Announcement) => {
    setEditingAnnouncementId(a.AnnouncementID);
    setNewAnnouncementActive(Boolean(a.IsActive));
    setNewAnnouncement({
      Title: a.Title ?? '',
      Message: a.Message,
      ImageUrl: a.ImageUrl ?? '',
      ButtonText: a.ButtonText ?? '',
      LinkUrl: a.LinkUrl ?? '',
      LinkLabel: a.LinkLabel ?? '',
      Tone: a.Tone,
    });
  };

  const handleToggleAnnouncement = async (a: Announcement) => {
    try {
      await apiRequest(`/api/admin/announcements/${a.AnnouncementID}`, {
        method: 'PATCH',
        body: JSON.stringify({ IsActive: !a.IsActive }),
      });
      loadTabData('announcements');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Duyuru güncellenemedi.');
    }
  };

  const handleDeleteAnnouncement = async (a: Announcement) => {
    if (!window.confirm(`"${a.Message}" duyurusu silinsin mi?`)) return;
    try {
      await apiRequest(`/api/admin/announcements/${a.AnnouncementID}`, { method: 'DELETE' });
      notify('Duyuru silindi.');
      loadTabData('announcements');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Duyuru silinemedi.');
    }
  };

  const handleOpenPrint = async (orderId: number) => {
    try {
      const res = await apiRequest<{ order: OrderRecord }>(`/api/admin/orders/${orderId}`);
      setPrintOrder(res.order);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sipariş açılamadı.');
    }
  };

  const metrics = overview?.metrics;

  const selectedPriceCustomer = useMemo(
    () => priceCustomers.find((c) => c.CustomerCode === selectedCustomerCode),
    [priceCustomers, selectedCustomerCode],
  );

  const applications = useMemo(
    () => users.filter((u) => u.Role !== 'admin' && !isAccountActive(u.IsActive)),
    [users],
  );

  return (
    <div>
      <PageHeader
        eyebrow="Yönetim"
        title="Kontrol paneli"
        description={`Mikro ERP bağlı · ${user?.FullName || 'Yönetici'}`}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => loadTabData(tab)} disabled={busy}>
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Yenile
            </Button>
            <Button size="sm" onClick={handleSyncTaxonomy}>
              <RotateCcw className="h-4 w-4" /> Sınıflandır
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[212px_1fr]">
        <aside>
          <nav className="flex gap-1 overflow-x-auto pb-1 no-scrollbar lg:sticky lg:top-[92px] lg:flex-col lg:overflow-visible">
            {TABS.filter((t) => !t.financeOnly || financeAllowed).map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold transition-colors ${
                  tab === t.key
                    ? 'bg-ink-950 text-white'
                    : 'text-ink-500 hover:bg-ink-50 hover:text-ink-900'
                }`}
              >
                <t.icon className="h-4 w-4" strokeWidth={2.1} />
                {t.label}
                {(t.key === 'users' || t.key === 'pending') && pendingCount > 0 && (
                  <span
                    className={`ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                      tab === t.key ? 'bg-white text-ink-950' : 'bg-amber-500 text-white'
                    }`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </aside>

        <section className="min-w-0">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-medium text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MetricCard
                  label="Bugünkü sipariş"
                  value={formatNumberTR(metrics?.todayOrders ?? 0)}
                  hint={`Toplam ${formatNumberTR(metrics?.totalOrders ?? 0)} sipariş`}
                />
                <MetricCard
                  label="Bugünkü ciro"
                  value={formatTRY(metrics?.todayRevenue ?? 0)}
                  hint={`Toplam ${formatTRY(metrics?.totalRevenue ?? 0)}`}
                  tone="positive"
                />
                <MetricCard
                  label="Onay bekleyen"
                  value={formatNumberTR(metrics?.pendingOrders ?? 0)}
                  hint="İşlem gerektiriyor"
                  tone="warning"
                />
                <MetricCard
                  label="Aktif cari"
                  value={formatNumberTR(metrics?.activeCustomers ?? 0)}
                  hint={`${formatNumberTR(metrics?.activeProducts ?? 0)} aktif ürün`}
                />
              </div>

              {overview?.health && overview.health.unassignedProducts > 0 && (
                <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-amber-900">
                    <span className="font-bold">
                      {formatNumberTR(overview.health.unassignedProducts)} ürün kategorisiz.
                    </span>{' '}
                    Mikro'da bu ürünlerin kategori alanı boş olduğu için "Genel" altında
                    duruyorlar. Stok sekmesindeki kategori seçicisinden elle atayabilirsiniz.
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('stock')}
                    className="rounded-lg bg-amber-900 px-2.5 py-1 text-[11.5px] font-bold text-white hover:bg-amber-950"
                  >
                    Ürünlere git
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <MetricCard
                  label="Satışa kapalı"
                  value={formatNumberTR(overview?.health?.closedProducts ?? 0)}
                  hint="Ürün satışa kapatıldı"
                  tone="warning"
                />
                <MetricCard
                  label="Aktif duyuru"
                  value={formatNumberTR(overview?.health?.activeAnnouncements ?? 0)}
                  hint="Header şeridinde görünüyor"
                />
                <MetricCard
                  label="Kategorisiz ürün"
                  value={formatNumberTR(overview?.health?.unassignedProducts ?? 0)}
                  hint={`${formatNumberTR(overview?.health?.unmappedProducts ?? 0)} hiç eşlenmemiş`}
                />
                <MetricCard
                  label="Toplam ürün"
                  value={formatNumberTR(metrics?.activeProducts ?? 0)}
                  hint="Mikro aktif stok"
                />
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.4fr_1fr]">
                <div className="rounded-2xl border border-ink-100">
                  <div className="flex items-center justify-between border-b border-ink-100 px-4 py-3">
                    <h3 className="text-[13.5px] font-extrabold text-ink-950">Son siparişler</h3>
                    <button
                      type="button"
                      onClick={() => setTab('orders')}
                      className="text-[12px] font-semibold text-brand-700 hover:text-brand-800"
                    >
                      Tümü →
                    </button>
                  </div>
                  <div className="divide-y divide-ink-50">
                    {(overview?.recentOrders ?? []).length === 0 && (
                      <div className="px-4 py-8 text-center text-[12.5px] text-ink-400">
                        Henüz sipariş yok.
                      </div>
                    )}
                    {(overview?.recentOrders ?? []).map((o) => (
                      <div key={o.OrderID} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[12px] font-bold text-ink-950">
                              {o.OrderNumber}
                            </span>
                            <Badge tone={statusTone(o.Status)}>{o.Status}</Badge>
                          </div>
                          <div className="mt-0.5 truncate text-[11.5px] text-ink-400">
                            {o.CustomerName} · {formatDateTR(o.CreatedAt)}
                          </div>
                        </div>
                        <div className="text-[13px] font-extrabold tabular text-ink-950">
                          {formatTRY(o.GrandTotal)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-ink-100">
                  <div className="border-b border-ink-100 px-4 py-3">
                    <h3 className="text-[13.5px] font-extrabold text-ink-950">Kritik stok</h3>
                  </div>
                  <div className="divide-y divide-ink-50">
                    {(overview?.lowStockProducts ?? []).length === 0 && (
                      <div className="flex items-center gap-2 px-4 py-8 text-[12.5px] text-ink-400">
                        <CheckCircle2 className="h-4 w-4 text-brand-600" /> Kritik stok yok.
                      </div>
                    )}
                    {(overview?.lowStockProducts ?? []).map((p) => (
                      <div key={p.ProductCode} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[12.5px] font-semibold text-ink-900">
                            {p.ProductName}
                          </div>
                          <div className="font-mono text-[10.5px] text-ink-400">{p.ProductCode}</div>
                        </div>
                        <Badge tone="warning">
                          {formatNumberTR(p.StockQuantity)} {p.Unit}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'orders' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {['Tümü', ...ORDER_STATUSES].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setOrderFilter(s)}
                    className={`rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                      orderFilter === s
                        ? 'bg-ink-950 text-white'
                        : 'border border-ink-200 text-ink-600 hover:bg-ink-50'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="overflow-hidden rounded-2xl border border-ink-100">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Sipariş</th>
                      <th className="px-3 py-2.5 font-semibold">Cari</th>
                      <th className="px-3 py-2.5 font-semibold">Tarih</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Tutar</th>
                      <th className="px-3 py-2.5 font-semibold">Durum</th>
                      <th className="px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {orders.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-10 text-center text-ink-400">
                          Bu filtrede sipariş bulunmuyor.
                        </td>
                      </tr>
                    )}
                    {orders.map((o) => (
                      <tr key={o.OrderID} className="border-b border-ink-50 last:border-0 hover:bg-ink-50/40">
                        <td className="px-3 py-2.5">
                          <div className="font-mono text-[12px] font-bold text-ink-950">
                            {o.OrderNumber}
                          </div>
                          <div className="text-[11px] text-ink-400">{o.Items.length} kalem</div>
                        </td>
                        <td className="max-w-[220px] px-3 py-2.5">
                          <div className="truncate font-semibold text-ink-800">{o.CustomerName}</div>
                          <div className="font-mono text-[10.5px] text-ink-400">{o.CustomerCode}</div>
                        </td>
                        <td className="px-3 py-2.5 text-ink-500">{formatDateTR(o.CreatedAt)}</td>
                        <td className="px-3 py-2.5 text-right font-bold tabular text-ink-950">
                          {formatTRY(o.GrandTotal)}
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            value={o.Status}
                            onChange={(e) =>
                              handleOrderStatusChange(o.OrderID, e.target.value as OrderStatus)
                            }
                            className="h-8 rounded-lg border border-ink-200 bg-white px-2 text-[12px] font-semibold text-ink-800 outline-none focus:border-ink-900"
                          >
                            {ORDER_STATUSES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenPrint(o.OrderID)}
                            className="inline-flex items-center gap-1 rounded-lg border border-ink-200 px-2 py-1 text-[11.5px] font-semibold text-ink-700 hover:bg-ink-50"
                            title="Siparişi yazdır"
                          >
                            <Printer className="h-3.5 w-3.5" /> Yazdır
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'customers' && (
            <div className="space-y-3">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                <input
                  value={custSearch}
                  onChange={(e) => {
                    setCustSearch(e.target.value);
                    debouncedSearch(() => loadTabData('customers'));
                  }}
                  placeholder="Cari kodu veya unvan"
                  className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                />
              </div>

              <div className="overflow-x-auto rounded-2xl border border-ink-100">
                <table className="w-full min-w-[760px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Cari</th>
                      <th className="px-3 py-2.5 font-semibold">Fiyat listesi</th>
                      <th className="px-3 py-2.5 font-semibold">İletişim</th>
                      <th className="px-3 py-2.5 font-semibold">B2B</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customers.map((c) => (
                      <tr key={c.CustomerCode} className="border-b border-ink-50 last:border-0">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-ink-900">{c.CustomerName}</div>
                          <div className="font-mono text-[10.5px] text-ink-400">{c.CustomerCode}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <select
                            value={c.PriceListNo}
                            onChange={(e) =>
                              handleUpdateCustomerSetting(c.CustomerCode, {
                                PriceListNo: Number(e.target.value),
                              })
                            }
                            className="h-8 rounded-lg border border-ink-200 bg-white px-2 text-[12px] font-semibold outline-none focus:border-ink-900"
                          >
                            {priceLists.map((l) => (
                              <option key={l.PriceListNo} value={l.PriceListNo}>
                                {l.PriceListNo} · {l.PriceListName}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2.5 text-ink-500">
                          <div>{c.Email || '—'}</div>
                          <div className="text-[11px] text-ink-400">{c.Phone || ''}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateCustomerSetting(c.CustomerCode, {
                                B2BActive: !Boolean(c.IsActive),
                              })
                            }
                            className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold ${
                              c.IsActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-ink-100 text-ink-500'
                            }`}
                          >
                            {c.IsActive ? 'Aktif' : 'Pasif'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {customers.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-10 text-center text-ink-400">
                          Cari bulunamadı.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'prices' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedCustomerCode}
                  onChange={(e) => {
                    setSelectedCustomerCode(e.target.value);
                    setPricePage(1);
                  }}
                  className="h-10 max-w-xs rounded-xl border border-ink-200 bg-white px-2.5 text-[13px] font-semibold outline-none focus:border-ink-900"
                >
                  {priceCustomers.map((c) => (
                    <option key={c.CustomerCode} value={c.CustomerCode}>
                      {c.CustomerName}
                    </option>
                  ))}
                </select>
                <div className="relative max-w-xs flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    value={priceSearch}
                    onChange={(e) => {
                      setPriceSearch(e.target.value);
                      setPricePage(1);
                      debouncedSearch(() => loadTabData('prices'));
                    }}
                    placeholder="Ürün ara"
                    className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                  />
                </div>
                {selectedPriceCustomer && (
                  <Badge tone="brand">
                    Liste {selectedPriceCustomer.PriceListNo} ·{' '}
                    {selectedPriceCustomer.PriceListName}
                  </Badge>
                )}
              </div>

              <div className="overflow-x-auto rounded-2xl border border-ink-100">
                <table className="w-full min-w-[720px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Ürün</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Liste 1</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Atanan</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Özel fiyat</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Geçerli</th>
                      <th className="px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {priceRows.map((r) => (
                      <tr key={r.ProductCode} className="border-b border-ink-50 last:border-0">
                        <td className="max-w-[260px] px-3 py-2">
                          <div className="truncate font-semibold text-ink-900">{r.ProductName}</div>
                          <div className="font-mono text-[10.5px] text-ink-400">{r.ProductCode}</div>
                        </td>
                        <td className="px-3 py-2 text-right tabular text-ink-500">
                          {formatTRY(r.List1Price)}
                        </td>
                        <td className="px-3 py-2 text-right tabular text-ink-700">
                          {formatTRY(r.MikroAssignedPrice)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            value={priceDrafts[r.ProductCode] ?? ''}
                            onChange={(e) =>
                              setPriceDrafts((prev) => ({
                                ...prev,
                                [r.ProductCode]: e.target.value,
                              }))
                            }
                            placeholder="—"
                            inputMode="decimal"
                            className="h-8 w-24 rounded-lg border border-ink-200 px-2 text-right text-[12px] tabular outline-none focus:border-ink-900"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular text-ink-950">
                          {formatTRY(r.EffectivePrice)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleSaveCustomerPrice(r.ProductCode)}
                          >
                            Kaydet
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-[12.5px] text-ink-500">
                <span>Sayfa {pricePage} / {priceTotalPages}</span>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pricePage <= 1}
                    onClick={() => setPricePage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pricePage >= priceTotalPages}
                    onClick={() => setPricePage((p) => p + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'stock' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
              <div className="relative max-w-sm flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                <input
                  value={stockSearch}
                  onChange={(e) => {
                    setStockSearch(e.target.value);
                    setStockPage(1);
                    debouncedSearch(() => loadTabData('stock'));
                  }}
                  placeholder="Ürün kodu veya adı"
                  className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                />
              </div>
              <span className="text-[12px] text-ink-500">
                {formatNumberTR(stockTotal)} ürün · kategori ve markayı satır içinden
                düzenleyin
              </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/60 p-0.5">
                  {(
                    [
                      ['all', 'Tümü'],
                      ['active', 'Satışta'],
                      ['inactive', 'Satışa kapalı'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setStockSaleFilter(key);
                        setStockPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold ${
                        stockSaleFilter === key
                          ? 'bg-emerald-600 text-white'
                          : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/60 p-0.5">
                  {(
                    [
                      ['all', 'Kategori: Tümü'],
                      ['assigned', 'Kategorili'],
                      ['unassigned', 'Kategorisiz'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setStockCategoryFilter(key);
                        setStockPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold ${
                        stockCategoryFilter === key
                          ? 'bg-ink-950 text-white'
                          : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/60 p-0.5">
                  {(
                    [
                      ['all', 'Marka: Tümü'],
                      ['assigned', 'Markalı'],
                      ['unassigned', 'Markasız'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setStockBrandFilter(key);
                        setStockPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] font-semibold ${
                        stockBrandFilter === key
                          ? 'bg-brand-600 text-white'
                          : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <datalist id="brandOptions">
                {allBrands.map((b) => (
                  <option key={b.Name} value={b.Name} />
                ))}
              </datalist>

              <div className="overflow-x-auto rounded-2xl border border-ink-100">
                <table className="w-full min-w-[820px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Ürün</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Mikro stok</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Rezerve</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Düzeltme</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Kullanılabilir</th>
                      <th className="px-3 py-2.5 font-semibold">Yayın</th>
                      <th className="px-3 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {stockProducts
                      .filter((p) => {
                        const hasCat = Boolean(p.Category && p.Category !== 'Genel');
                        if (stockCategoryFilter === 'assigned' && !hasCat) return false;
                        const hasBrand = Boolean(p.Brand && p.Brand !== 'Diğer Markalar');
                        if (stockBrandFilter === 'assigned' && !hasBrand) return false;
                        return true;
                      })
                      .map((p) => (
                      <tr key={p.ProductCode} className="border-b border-ink-50 last:border-0">
                        <td className="max-w-[420px] px-3 py-2">
                          <div className="truncate font-semibold text-ink-900">{p.ProductName}</div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10.5px] text-ink-400">
                              {p.ProductCode}
                            </span>
                            <select
                              value={
                                p.IsCategoryManual
                                  ? (categories.find((c) => c.Name === p.Category)?.CategoryID ?? '')
                                  : ''
                              }
                              onChange={(e) =>
                                handleSetProductCategory(
                                  p.ProductCode,
                                  e.target.value ? Number(e.target.value) : null,
                                )
                              }
                              className={`h-6 max-w-[180px] rounded border px-1 text-[10.5px] outline-none focus:border-ink-900 ${
                                p.IsCategoryManual
                                  ? 'border-brand-300 bg-brand-50 text-brand-800'
                                  : 'border-ink-200 bg-white text-ink-600'
                              }`}
                              title="Kategori ata (elle atananlar renkli)"
                            >
                              <option value="">
                                Otomatik{p.AutoCategory ? ` (${p.AutoCategory})` : ''}
                              </option>
                              {categories.map((c) => (
                                <option key={c.CategoryID} value={c.CategoryID}>
                                  {c.Name}
                                </option>
                              ))}
                            </select>
                            <input
                              list="brandOptions"
                              key={`${p.ProductCode}-${p.Brand}-${p.IsBrandManual ? 1 : 0}`}
                              defaultValue={p.IsBrandManual ? p.Brand : ''}
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v !== (p.IsBrandManual ? p.Brand : '')) {
                                  handleSetProductBrand(p.ProductCode, v);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                              }}
                              className={`h-6 max-w-[150px] rounded border px-1 text-[10.5px] outline-none focus:border-ink-900 ${
                                p.IsBrandManual
                                  ? 'border-brand-300 bg-brand-50 text-brand-800'
                                  : 'border-ink-200 bg-white text-ink-600'
                              }`}
                              placeholder={
                                p.IsBrandManual ? 'Marka' : `Otomatik: ${p.Brand || 'Diğer'}`
                              }
                              title={`Otomatik marka: ${p.Brand || 'Diğer Markalar'} — elle yazarsanız bu marka sabitlenir`}
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right tabular text-ink-600">
                          {formatNumberTR(p.MikroStock)}
                        </td>
                        <td className="px-3 py-2 text-right tabular text-ink-500">
                          {formatNumberTR(p.ReservedQty)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <input
                            value={stockAdjDrafts[p.ProductCode] ?? 0}
                            onChange={(e) => {
                              const v = Number(e.target.value.replace(/[^\d-]/g, '')) || 0;
                              setStockAdjDrafts((prev) => ({ ...prev, [p.ProductCode]: v }));
                            }}
                            className="h-8 w-20 rounded-lg border border-ink-200 px-2 text-right text-[12px] tabular outline-none focus:border-ink-900"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular text-ink-950">
                          {formatNumberTR(p.AvailableStock)}
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => handleToggleSale(p)}
                            className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold ${
                              p.B2BActive
                                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                : 'bg-red-50 text-red-700 hover:bg-red-100'
                            }`}
                            title={
                              p.B2BActive
                                ? 'Ürünü satışa kapat'
                                : p.InactiveReason || 'Ürünü satışa aç'
                            }
                          >
                            {p.B2BActive ? 'Satışta' : 'Satışa kapalı'}
                          </button>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleSaveStockSetting(p)}
                          >
                            Kaydet
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-ink-500">
                <div className="flex items-center gap-2">
                  <span>Sayfa {stockPage} / {stockTotalPages}</span>
                  <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-ink-50/60 p-0.5">
                    {([12, 24, 36] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          setStockPageSize(sz);
                          setStockPage(1);
                        }}
                        className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                          stockPageSize === sz
                            ? 'bg-ink-950 text-white'
                            : 'text-ink-600 hover:bg-white'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stockPage <= 1}
                    onClick={() => setStockPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stockPage >= stockTotalPages}
                    onClick={() => setStockPage((p) => p + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'categories' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative max-w-xs flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    value={categorySearch}
                    onChange={(e) => setCategorySearch(e.target.value)}
                    placeholder="Kategori ara"
                    className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                  />
                </div>
                <Button size="sm" variant="outline" onClick={handleSyncCategories} disabled={busy}>
                  <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Mikro'dan
                  kategorileri al
                </Button>
                <form onSubmit={handleCreateCategory} className="flex gap-1.5">
                  <input
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="Yeni kategori adı"
                    className="h-10 w-44 rounded-xl border border-ink-200 px-3 text-[13px] outline-none focus:border-ink-900"
                  />
                  <Button size="sm" type="submit">
                    <Plus className="h-4 w-4" /> Ekle
                  </Button>
                </form>
              </div>

              <p className="text-[12px] leading-relaxed text-ink-500">
                Kategoriler Mikro'daki <span className="font-mono">STOK_KATEGORILERI</span>{' '}
                tablosundan gelir. Ürünleri Stok sekmesinden tek tek farklı kategoriye
                taşıyabilirsiniz; elle taşınan ürünler yeni senkronizasyonda korunur.
              </p>

              <div className="overflow-hidden rounded-2xl border border-ink-100">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Kategori</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Ürün</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Elle atanan</th>
                      <th className="px-3 py-2.5 text-center font-semibold">Sıra</th>
                      <th className="px-3 py-2.5 font-semibold">Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories
                      .filter((c) =>
                        categorySearch.trim()
                          ? c.Name.toLowerCase().includes(categorySearch.trim().toLowerCase())
                          : true,
                      )
                      .map((c) => (
                        <tr key={c.CategoryID} className="border-b border-ink-50 last:border-0">
                          <td className="px-3 py-2">
                            {categoryEdit?.id === c.CategoryID ? (
                              <form onSubmit={handleRenameCategory} className="flex items-center gap-1">
                                <input
                                  value={categoryEdit.name}
                                  onChange={(e) =>
                                    setCategoryEdit({ id: c.CategoryID, name: e.target.value })
                                  }
                                  autoFocus
                                  className="h-7 w-32 rounded border border-ink-300 px-1.5 text-[12px] outline-none focus:border-ink-900"
                                />
                                <button
                                  type="submit"
                                  className="rounded bg-ink-950 px-1.5 py-0.5 text-[11px] font-bold text-white"
                                >
                                  Kaydet
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCategoryEdit(null)}
                                  className="rounded border border-ink-200 px-1.5 py-0.5 text-[11px] font-semibold text-ink-500"
                                >
                                  Vazgeç
                                </button>
                              </form>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-ink-900">{c.Name}</span>
                                <button
                                  type="button"
                                  onClick={() => setCategoryEdit({ id: c.CategoryID, name: c.Name })}
                                  className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                                  title="Adı düzenle"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategory(c)}
                                  className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-400 hover:bg-red-50 hover:text-red-600"
                                  title="Sil"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right tabular text-ink-600">
                            {formatNumberTR(c.ProductCount)}
                          </td>
                          <td className="px-3 py-2 text-right tabular text-ink-400">
                            {formatNumberTR(c.ManualCount)}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleReorderCategory(c, -10)}
                                className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-500 hover:bg-ink-50"
                                title="Yukarı"
                              >
                                <ChevronLeft className="h-3 w-3 rotate-90" />
                              </button>
                              <span className="w-8 text-center tabular text-[11.5px] text-ink-500">
                                {c.SortOrder}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleReorderCategory(c, 10)}
                                className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-500 hover:bg-ink-50"
                                title="Aşağı"
                              >
                                <ChevronRight className="h-3 w-3 rotate-90" />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => handleToggleCategory(c)}
                              className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold ${
                                c.IsActive
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-ink-100 text-ink-500'
                              }`}
                            >
                              {c.IsActive ? 'Yayında' : 'Gizli'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    {categories.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-10 text-center text-ink-400">
                          Kategori yok. "Mikro'dan kategorileri al" ile başlayın.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* ------------------------- MARKALAR ------------------------- */}
              <div className="mt-8 space-y-3 border-t border-ink-100 pt-6">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative max-w-xs flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                    <input
                      value={brandFilter}
                      onChange={(e) => setBrandFilter(e.target.value)}
                      placeholder="Marka ara"
                      className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                    />
                  </div>
                  <div className="text-[12.5px] text-ink-500">
                    {formatNumberTR(allBrands.length)} marka ·{' '}
                    {formatNumberTR(allBrands.reduce((sum, b) => sum + (b.ProductCount ?? 0), 0))}{' '}
                    ürün
                  </div>
                </div>

                <p className="text-[12px] leading-relaxed text-ink-500">
                  Marka adını değiştirmek tüm ürünlerde toplu olarak uygulanır. Silmek, o
                  markayı taşıyan ürünleri otomatik markaya döndürür. Ürün bazlı marka
                  değişikliği için <span className="font-semibold">Stok &amp; Ürün</span>{' '}
                  sekmesindeki marka alanını kullanın.
                </p>

                <div className="overflow-hidden rounded-2xl border border-ink-100">
                  <table className="w-full text-[12.5px]">
                    <thead>
                      <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                        <th className="px-3 py-2.5 font-semibold">Marka</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Ürün</th>
                        <th className="px-3 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {allBrands
                        .filter((b) =>
                          brandFilter.trim()
                            ? b.Name.toLowerCase().includes(
                                brandFilter.trim().toLocaleLowerCase('tr'),
                              )
                            : true,
                        )
                        .map((b) => (
                          <tr key={b.Name} className="border-b border-ink-50 last:border-0">
                            <td className="px-3 py-2">
                              {brandEdit?.name === b.Name ? (
                                <form
                                  onSubmit={handleRenameBrand}
                                  className="flex items-center gap-1"
                                >
                                  <input
                                    value={brandEdit.newName}
                                    onChange={(e) =>
                                      setBrandEdit({ name: b.Name, newName: e.target.value })
                                    }
                                    autoFocus
                                    className="h-7 w-36 rounded border border-ink-300 px-1.5 text-[12px] outline-none focus:border-ink-900"
                                  />
                                  <button
                                    type="submit"
                                    className="rounded bg-ink-950 px-1.5 py-0.5 text-[11px] font-bold text-white"
                                  >
                                    Kaydet
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setBrandEdit(null)}
                                    className="rounded border border-ink-200 px-1.5 py-0.5 text-[11px] font-semibold text-ink-500"
                                  >
                                    Vazgeç
                                  </button>
                                </form>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-ink-900">{b.Name}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBrandEdit({ name: b.Name, newName: b.Name })
                                    }
                                    className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                                    title="Markayı yeniden adlandır"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBrand(b.Name)}
                                    className="grid h-6 w-6 place-items-center rounded border border-ink-200 text-ink-400 hover:bg-red-50 hover:text-red-600"
                                    title="Markayı sil"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right tabular text-ink-600">
                              {formatNumberTR(b.ProductCount)}
                            </td>
                            <td className="px-3 py-2" />
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'announcements' && (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_320px]">
              <div className="space-y-2">
                {announcements.length === 0 && (
                  <EmptyState
                    icon={<Megaphone className="h-6 w-6" />}
                    title="Duyuru yok"
                    description="Header'da görünecek ilk kampanyanızı ekleyin."
                  />
                )}
                {announcements.map((a) => (
                  <div
                    key={a.AnnouncementID}
                    className="flex items-start gap-3 rounded-2xl border border-ink-100 p-3"
                  >
                    <div
                      className={`mt-0.5 h-8 w-1.5 shrink-0 rounded-full ${
                        a.Tone === 'brand'
                          ? 'bg-brand-500'
                          : a.Tone === 'warm'
                            ? 'bg-amber-400'
                            : 'bg-ink-950'
                      }`}
                    />
                    {a.ImageUrl && (
                      <img
                        src={a.ImageUrl}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-lg border border-ink-100 object-contain"
                        loading="lazy"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      {a.Title && (
                        <div className="text-[11px] font-bold uppercase tracking-wide text-ink-400">
                          {a.Title}
                        </div>
                      )}
                      <div className="text-[13px] font-semibold text-ink-900">{a.Message}</div>
                      {a.LinkUrl && (
                        <div className="truncate text-[11.5px] text-ink-400">
                          {a.ButtonText || a.LinkLabel || 'Detay'} → {a.LinkUrl}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleEditAnnouncement(a)}
                      className="grid h-7 w-7 place-items-center rounded-lg border border-ink-200 text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                      title="Düzenle"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleAnnouncement(a)}
                      className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold ${
                        a.IsActive ? 'bg-emerald-50 text-emerald-700' : 'bg-ink-100 text-ink-500'
                      }`}
                    >
                      {a.IsActive ? 'Yayında' : 'Gizli'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAnnouncement(a)}
                      className="grid h-7 w-7 place-items-center rounded-lg border border-ink-200 text-ink-400 hover:bg-red-50 hover:text-red-600"
                      title="Sil"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateAnnouncement}
                className="space-y-2.5 self-start rounded-2xl border border-ink-100 p-4"
              >
                <div className="mb-1 flex items-center justify-between text-[13px] font-extrabold text-ink-950">
                  <span className="flex items-center gap-1.5">
                    <Megaphone className="h-4 w-4" />
                    {editingAnnouncementId ? 'Duyuruyu düzenle' : 'Yeni duyuru'}
                  </span>
                  {editingAnnouncementId && (
                    <button
                      type="button"
                      onClick={resetAnnouncementForm}
                      className="text-[11.5px] font-semibold text-ink-400 hover:text-ink-900"
                    >
                      Vazgeç
                    </button>
                  )}
                </div>
                <input
                  value={newAnnouncement.Title}
                  onChange={(e) => setNewAnnouncement((p) => ({ ...p, Title: e.target.value }))}
                  placeholder="Başlık (opsiyonel) — örn. KARGO BİZDEN"
                  className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <input
                  value={newAnnouncement.ImageUrl}
                  onChange={(e) => setNewAnnouncement((p) => ({ ...p, ImageUrl: e.target.value }))}
                  placeholder="Görsel adresi — https://… veya /duyuru.png"
                  className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <label className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-ink-300 text-[12px] font-semibold text-ink-600 hover:border-ink-900 hover:text-ink-900">
                  <ImageIcon className="h-3.5 w-3.5" /> Bilgisayardan görsel seç (otomatik küçültülür)
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={(e) => handleAnnouncementImageUpload(e.target.files?.[0] ?? null)}
                  />
                </label>
                {newAnnouncement.ImageUrl && (
                  <img
                    src={newAnnouncement.ImageUrl}
                    alt=""
                    className="h-14 w-full rounded-lg border border-ink-100 object-contain"
                  />
                )}
                <textarea
                  value={newAnnouncement.Message}
                  onChange={(e) =>
                    setNewAnnouncement((p) => ({ ...p, Message: e.target.value }))
                  }
                  placeholder="Örn. 500 TL üzeri siparişlerde kargo bizden."
                  rows={3}
                  required
                  maxLength={300}
                  className="w-full rounded-lg border border-ink-200 p-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <input
                  value={newAnnouncement.ButtonText}
                  onChange={(e) =>
                    setNewAnnouncement((p) => ({ ...p, ButtonText: e.target.value }))
                  }
                  placeholder="Buton yazısı (opsiyonel) — örn. Kataloğa git"
                  className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <input
                  value={newAnnouncement.LinkLabel}
                  onChange={(e) =>
                    setNewAnnouncement((p) => ({ ...p, LinkLabel: e.target.value }))
                  }
                  placeholder="Bağlantı yazısı (opsiyonel)"
                  className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <input
                  value={newAnnouncement.LinkUrl}
                  onChange={(e) =>
                    setNewAnnouncement((p) => ({ ...p, LinkUrl: e.target.value }))
                  }
                  placeholder="https://… veya /catalog?category=…"
                  className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                />
                <select
                  value={newAnnouncement.Tone}
                  onChange={(e) =>
                    setNewAnnouncement((p) => ({
                      ...p,
                      Tone: e.target.value as Announcement['Tone'],
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-ink-200 px-2 text-[12.5px] font-semibold outline-none focus:border-ink-900"
                >
                  <option value="dark">Koyu şerit</option>
                  <option value="brand">Marka rengi</option>
                  <option value="warm">Sıcak (sarı)</option>
                </select>
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-ink-200 px-2.5 py-2 text-[12.5px] font-semibold text-ink-700">
                  <span>Yayında (header'da görünsün)</span>
                  <input
                    type="checkbox"
                    checked={newAnnouncementActive}
                    onChange={(e) => setNewAnnouncementActive(e.target.checked)}
                    className="h-4 w-4 accent-ink-950"
                  />
                </label>
                <Button type="submit" size="sm" className="w-full">
                  {editingAnnouncementId
                    ? 'Değişiklikleri kaydet'
                    : newAnnouncementActive
                      ? 'Yayınla'
                      : 'Taslak olarak kaydet'}
                </Button>
              </form>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'images' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative max-w-xs flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    value={imageSearch}
                    onChange={(e) => {
                      setImageSearch(e.target.value);
                      setImagePage(1);
                      debouncedSearch(() => loadTabData('images'));
                    }}
                    placeholder="Ürün ara"
                    className="h-10 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[13px] outline-none focus:border-ink-900"
                  />
                </div>
                {(
                  [
                    ['all', 'Tümü'],
                    ['found', 'Görsel var'],
                    ['missing', 'Eksik'],
                    ['manual', 'Elle yüklenen'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setImageFilter(key);
                      setImagePage(1);
                    }}
                    className={`rounded-lg px-2.5 py-1.5 text-[12px] font-semibold ${
                      imageFilter === key
                        ? 'bg-ink-950 text-white'
                        : 'border border-ink-200 text-ink-600 hover:bg-ink-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <div className="flex items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/60 p-0.5">
                  {(
                    [
                      ['all', 'Tümü'],
                      ['active', 'Satışta'],
                      ['inactive', 'Satışa kapalı'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setImageSaleFilter(key)}
                      className={`rounded-lg px-2 py-1 text-[11.5px] font-semibold ${
                        imageSaleFilter === key
                          ? 'bg-emerald-600 text-white'
                          : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {imageItems
                  .filter((it) => {
                    const active = (it as { B2BActive?: boolean }).B2BActive ?? true;
                    if (imageSaleFilter === 'active') return active;
                    if (imageSaleFilter === 'inactive') return !active;
                    return true;
                  })
                  .map((it) => (
                  <div key={it.ProductCode} className="rounded-2xl border border-ink-100 p-2.5">
                    <ProductImage
                      src={it.ProductImage}
                      alt={it.ProductName}
                      width={320}
                      aspect="aspect-square"
                      className="rounded-xl"
                      imgClassName="p-2"
                    />
                    <div className="mt-2 truncate text-[12px] font-semibold text-ink-900">
                      {it.ProductName}
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10.5px] text-ink-400">{it.ProductCode}</span>
                      <Badge
                        tone={
                          it.ImageStatus === 'found'
                            ? 'positive'
                            : it.ImageStatus === 'pending'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {it.ImageStatus === 'found'
                          ? it.IsManual
                            ? 'Elle'
                            : 'Var'
                          : it.ImageStatus === 'pending'
                            ? 'Bekliyor'
                            : 'Yok'}
                      </Badge>
                    </div>

                    <div className="mt-2 space-y-1.5">
                      <div className="flex gap-1.5">
                        <label className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border border-ink-200 text-[11.5px] font-semibold text-ink-700 hover:bg-ink-50">
                          <Upload className="h-3.5 w-3.5" /> Yükle
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => handleUploadImageFile(it.ProductCode, e.target.files?.[0] ?? null)}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => handleBarcodeRefresh(it.ProductCode)}
                          disabled={busyImageCode === it.ProductCode}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-ink-200 text-ink-500 hover:bg-ink-50 disabled:opacity-40"
                          title="Barkoddan yeniden ara"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetImage(it.ProductCode)}
                          disabled={busyImageCode === it.ProductCode}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-ink-200 text-ink-500 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                          title="Sıfırla"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          value={imageUrlDrafts[it.ProductCode] ?? ''}
                          onChange={(e) =>
                            setImageUrlDrafts((prev) => ({
                              ...prev,
                              [it.ProductCode]: e.target.value,
                            }))
                          }
                          placeholder="https://…"
                          className="h-8 min-w-0 flex-1 rounded-lg border border-ink-200 px-2 text-[11.5px] outline-none focus:border-ink-900"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveImageUrl(it.ProductCode)}
                          disabled={busyImageCode === it.ProductCode}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-ink-200 text-ink-500 hover:bg-ink-50 disabled:opacity-40"
                          title="URL'den kaydet"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between text-[12.5px] text-ink-500">
                <span>Sayfa {imagePage} / {imageTotalPages}</span>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={imagePage <= 1}
                    onClick={() => setImagePage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={imagePage >= imageTotalPages}
                    onClick={() => setImagePage((p) => p + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'pending' && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-[14px] font-extrabold text-ink-950">
                      <UserCheck className="h-4 w-4 text-amber-700" />
                      Bekleyen Kullanıcılar
                      <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] text-white">
                        {applications.length}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-ink-500">
                      Cari hesabı bağlanmamış, onay bekleyen müşteri kayıtları. Cari seçip onaylayınca
                      hesap aktif olur ve giriş yapabilir.
                    </p>
                  </div>
                </div>
                {applications.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-amber-200 bg-white px-3 py-6 text-center text-[12.5px] text-ink-400">
                    Bekleyen kullanıcı yok.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {applications.map((u) => (
                      <div key={u.UserID} className="rounded-xl border border-amber-100 bg-white p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-extrabold text-ink-950">{u.FullName}</div>
                            <div className="font-mono text-[11px] text-ink-400">{u.Username}</div>
                            <div className="text-[12px] text-ink-600">{u.Email}</div>
                          </div>
                          <div className="text-right text-[11px] text-ink-400">
                            {u.CreatedAt ? formatDateTR(u.CreatedAt) : '—'}
                          </div>
                        </div>
                        <div className="mt-3">
                          <CariSelect
                            customers={customers}
                            query={cariQuery[String(u.UserID)] || ''}
                            onQuery={(value) => setCariQuery((prev) => ({ ...prev, [String(u.UserID)]: value }))}
                            value={approveCari[u.UserID] || ''}
                            onChange={(code) => {
                              setApproveCari((prev) => ({ ...prev, [u.UserID]: code }));
                              setLinkDraft((prev) => ({ ...prev, [u.UserID]: code }));
                            }}
                          />
                        </div>
                        <div className="mt-3 flex gap-2">
                          <Button type="button" size="sm" onClick={() => handleApproveUser(u)}>
                            Onayla ve aktif et
                          </Button>
                          <button
                            type="button"
                            onClick={() => handleRejectUser(u)}
                            className="rounded-lg border border-red-200 px-3 py-1.5 text-[12px] font-bold text-red-700 hover:bg-red-50"
                          >
                            Reddet
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'users' && (
            <div className="space-y-5">
              <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                <button
                  type="button"
                  onClick={() => setPendingPanelOpen((v) => !v)}
                  aria-expanded={pendingPanelOpen}
                  className="mb-3 flex w-full items-center justify-between gap-3 text-left"
                >
                  <div>
                    <div className="flex items-center gap-2 text-[14px] font-extrabold text-ink-950">
                      <CheckCircle2 className="h-4 w-4 text-amber-700" />
                      Bekleyen Kullanıcılar
                      <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] text-white">
                        {applications.length}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-ink-500">
                      Cari hesap bağlanmamış kayıtlar. Paneli açmak için tıklayın; cari bağlayıp
                      onaylayabilir veya silebilirsiniz.
                    </p>
                  </div>
                  <ChevronRight
                    className={`h-5 w-5 shrink-0 text-amber-700 transition-transform ${
                      pendingPanelOpen ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                {!pendingPanelOpen ? null : applications.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-amber-200 bg-white px-3 py-6 text-center text-[12.5px] text-ink-400">
                    Onay bekleyen başvuru yok.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {applications.map((u) => (
                      <div key={u.UserID} className="rounded-xl border border-amber-100 bg-white p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[13px] font-extrabold text-ink-950">{u.FullName}</div>
                            <div className="font-mono text-[11px] text-ink-400">{u.Username}</div>
                            <div className="text-[12px] text-ink-600">{u.Email}</div>
                          </div>
                          <div className="text-right text-[11px] text-ink-400">
                            {u.CreatedAt ? formatDateTR(u.CreatedAt) : '—'}
                          </div>
                        </div>
                        <div className="mt-3">
                          <CariSelect
                            customers={customers}
                            query={cariQuery[String(u.UserID)] || ''}
                            onQuery={(value) => setCariQuery((prev) => ({ ...prev, [String(u.UserID)]: value }))}
                            value={approveCari[u.UserID] || ''}
                            onChange={(code) => {
                              setApproveCari((prev) => ({ ...prev, [u.UserID]: code }));
                              setLinkDraft((prev) => ({ ...prev, [u.UserID]: code }));
                            }}
                          />
                        </div>
                        <div className="mt-3 flex gap-2">
                          <Button type="button" size="sm" onClick={() => handleApproveUser(u)}>
                            Onayla ve aktif et
                          </Button>
                          <button
                            type="button"
                            onClick={() => handleRejectUser(u)}
                            className="rounded-lg border border-red-200 px-3 py-1.5 text-[12px] font-bold text-red-700 hover:bg-red-50"
                          >
                            Reddet
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_340px]">
              <div className="overflow-x-auto rounded-2xl border border-ink-100">
                <table className="w-full min-w-[980px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Kullanıcı</th>
                      <th className="px-3 py-2.5 font-semibold">Rol</th>
                      <th className="px-3 py-2.5 font-semibold">Cari</th>
                      <th className="px-3 py-2.5 font-semibold">Son giriş</th>
                      <th className="px-3 py-2.5 font-semibold">Durum</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.UserID} className="border-b border-ink-50 last:border-0">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-ink-900">{u.FullName}</div>
                          <div className="font-mono text-[10.5px] text-ink-400">{u.Username}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={u.Role === 'admin' ? 'brand' : 'neutral'}>
                            {u.Role === 'admin' ? 'Yönetici' : 'Müşteri'}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5">
                          {u.Role === 'admin' ? (
                            <span className="text-ink-400">—</span>
                          ) : (
                            <div className="min-w-[220px] space-y-1.5">
                              <div className="text-[11px] font-semibold text-ink-500">
                                {u.CustomerName || 'Cari bağlı değil'}
                              </div>
                              <CariSelect
                                customers={customers}
                                query={cariQuery[`link-${u.UserID}`] || ''}
                                onQuery={(value) =>
                                  setCariQuery((prev) => ({ ...prev, [`link-${u.UserID}`]: value }))
                                }
                                value={linkDraft[u.UserID] || ''}
                                onChange={(code) => setLinkDraft((prev) => ({ ...prev, [u.UserID]: code }))}
                              />
                              <button
                                type="button"
                                onClick={() => handleLinkUserCari(u)}
                                disabled={(linkDraft[u.UserID] || '') === (u.CustomerCode || '')}
                                className="inline-flex items-center gap-1 rounded-lg border border-ink-200 px-2 py-1 text-[11px] font-bold text-ink-700 hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Link2 className="h-3 w-3" /> Cari bağla
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[11.5px] text-ink-400">
                          {u.LastLoginAt ? formatDateTR(u.LastLoginAt) : '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleUser(u)}
                              disabled={u.Role === 'admin' && isAccountActive(u.IsActive)}
                              title={
                                u.Role === 'admin' && isAccountActive(u.IsActive)
                                  ? 'Yönetici hesapları pasife alınamaz.'
                                  : undefined
                              }
                              className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition-colors ${
                                isAccountActive(u.IsActive)
                                  ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-emerald-600 hover:text-white'
                              } ${u.Role === 'admin' && isAccountActive(u.IsActive) ? 'cursor-not-allowed opacity-60' : ''}`}
                            >
                              {isAccountActive(u.IsActive) ? 'Aktif' : 'Pasif · Onayla'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditUser(u)}
                              className="rounded-lg border border-ink-200 px-2.5 py-1 text-[11.5px] font-bold text-ink-700 hover:bg-ink-50"
                            >
                              Düzenle
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChangeUserPassword(u)}
                              className="rounded-lg border border-ink-200 px-2.5 py-1 text-[11.5px] font-bold text-ink-700 hover:bg-ink-50"
                            >
                              Şifre
                            </button>
                            {!(u.Role === 'admin' && isAccountActive(u.IsActive)) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                title="Kullanıcıyı sil"
                                className="rounded-lg border border-red-200 px-2.5 py-1 text-[11.5px] font-bold text-red-700 hover:bg-red-50"
                              >
                                Sil
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {editUser && (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/40 p-4 sm:items-center">
                  <div className="w-full max-w-lg rounded-2xl border border-ink-100 bg-white p-4 shadow-xl">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="text-[14px] font-extrabold text-ink-950">
                        Kullanıcıyı düzenle
                        <span className="ml-2 font-mono text-[11px] font-normal text-ink-400">
                          #{editUser.UserID}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditUser(null)}
                        className="rounded-lg border border-ink-200 p-1.5 text-ink-500 hover:bg-ink-50"
                        aria-label="Kapat"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(
                        [
                          ['FullName', 'Ad soyad', 'text'],
                          ['Username', 'Kullanıcı adı', 'text'],
                          ['Email', 'E-posta', 'email'],
                          ['NewPassword', 'Yeni şifre (boş = değişmez)', 'password'],
                        ] as const
                      ).map(([key, label, type]) => (
                        <input
                          key={key}
                          value={editForm[key]}
                          onChange={(e) => setEditForm((prev) => ({ ...prev, [key]: e.target.value }))}
                          placeholder={label}
                          type={type}
                          className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                        />
                      ))}
                    </div>

                    <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <select
                        value={editForm.Role}
                        onChange={(e) =>
                          setEditForm((prev) => ({
                            ...prev,
                            Role: e.target.value as 'customer' | 'admin',
                          }))
                        }
                        className="h-9 w-full rounded-lg border border-ink-200 px-2 text-[12.5px] font-semibold outline-none focus:border-ink-900"
                      >
                        <option value="customer">Müşteri</option>
                        <option value="admin">Yönetici</option>
                      </select>
                      {editForm.Role === 'customer' && (
                        <select
                          value={editForm.CustomerCode}
                          onChange={(e) =>
                            setEditForm((prev) => ({ ...prev, CustomerCode: e.target.value }))
                          }
                          className="h-9 w-full rounded-lg border border-ink-200 px-2 text-[12.5px] outline-none focus:border-ink-900"
                        >
                          <option value="">Cari seçin</option>
                          {customers.map((c) => (
                            <option key={c.CustomerCode} value={c.CustomerCode}>
                              {c.CustomerCode} · {c.CustomerName}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditUser(null)}
                        className="h-9 rounded-xl border border-ink-200 px-3 text-[12.5px] font-bold text-ink-700 hover:bg-ink-50"
                      >
                        Vazgeç
                      </button>
                      <Button type="button" size="sm" onClick={handleSaveEditUser} disabled={editSaving}>
                        {editSaving ? 'Kaydediliyor...' : 'Kaydet'}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              <form onSubmit={handleCreateUser} className="space-y-2.5 rounded-2xl border border-ink-100 p-4">
                <div className="mb-1 flex items-center gap-1.5 text-[13px] font-extrabold text-ink-950">
                  <Plus className="h-4 w-4" /> Yeni kullanıcı
                </div>
                {(
                  [
                    ['FullName', 'Ad soyad'],
                    ['Username', 'Kullanıcı adı'],
                    ['Email', 'E-posta'],
                    ['Password', 'Şifre'],
                  ] as const
                ).map(([key, label]) => (
                  <input
                    key={key}
                    value={newUser[key]}
                    onChange={(e) => setNewUser((prev) => ({ ...prev, [key]: e.target.value }))}
                    placeholder={label}
                    type={key === 'Password' ? 'password' : 'text'}
                    required
                    className="h-9 w-full rounded-lg border border-ink-200 px-2.5 text-[12.5px] outline-none focus:border-ink-900"
                  />
                ))}
                <select
                  value={newUser.Role}
                  onChange={(e) =>
                    setNewUser((prev) => ({ ...prev, Role: e.target.value as 'customer' | 'admin' }))
                  }
                  className="h-9 w-full rounded-lg border border-ink-200 px-2 text-[12.5px] font-semibold outline-none focus:border-ink-900"
                >
                  <option value="customer">Müşteri</option>
                  <option value="admin">Yönetici</option>
                </select>
                {newUser.Role === 'customer' && (
                  <>
                    <select
                      value={newUser.CustomerCode}
                      onChange={(e) => setNewUser((prev) => ({ ...prev, CustomerCode: e.target.value }))}
                      className="h-9 w-full rounded-lg border border-ink-200 px-2 text-[12.5px] outline-none focus:border-ink-900"
                    >
                      <option value="">Cari seçin (sonra da bağlanabilir)</option>
                      {customers.map((c) => (
                        <option key={c.CustomerCode} value={c.CustomerCode}>
                          {c.CustomerName}
                        </option>
                      ))}
                    </select>
                    {!newUser.CustomerCode && (
                      <p className="text-[11.5px] text-amber-700">
                        Cari seçilmezse hesap <b>bekleyen</b> olarak açılır; Bekleyen Kullanıcılar
                        bölümünden cari bağlayıp onaylayabilirsiniz.
                      </p>
                    )}
                  </>
                )}
                <Button type="submit" size="sm" className="w-full">
                  Kullanıcı oluştur
                </Button>
              </form>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="overflow-hidden rounded-2xl border border-ink-100">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                    <th className="px-3 py-2.5 font-semibold">Tarih</th>
                    <th className="px-3 py-2.5 font-semibold">Kullanıcı</th>
                    <th className="px-3 py-2.5 font-semibold">İşlem</th>
                    <th className="px-3 py-2.5 font-semibold">Detay</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-10 text-center text-ink-400">
                        Kayıt bulunmuyor.
                      </td>
                    </tr>
                  )}
                  {auditLogs.map((l) => (
                    <tr key={l.LogID} className="border-b border-ink-50 last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-[11.5px] text-ink-400">
                        {formatDateTR(l.CreatedAt)}
                      </td>
                      <td className="px-3 py-2 font-semibold text-ink-800">
                        {l.Username || '—'}
                        {l.CustomerName && (
                          <div className="text-[10.5px] font-normal text-ink-400">
                            {l.CustomerName}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded-md bg-ink-100 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-600">
                          {l.Action}
                        </span>
                      </td>
                      <td className="max-w-[380px] truncate px-3 py-2 text-ink-500">
                        {l.Details || l.EntityID || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'users' && users.length === 0 && !busy && (
            <div className="mt-4">
              <EmptyState icon={<Shield className="h-6 w-6" />} title="Kullanıcı yok" />
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}
          {tab === 'finance' && financeAllowed && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 rounded-xl border border-ink-200 bg-ink-50/60 p-0.5">
                  {(
                    [
                      ['all', 'Tümü'],
                      ['sales', 'Satışlar'],
                      ['purchases', 'Alışlar'],
                      ['collections', 'Tahsilat (Alınan Ödeme)'],
                      ['payments', 'Tediye (Yapılan Ödeme)'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setFinKind(key);
                        setFinPage(1);
                      }}
                      className={`rounded-lg px-2.5 py-1.5 text-[12px] font-semibold ${
                        finKind === key
                          ? 'bg-ink-950 text-white'
                          : 'text-ink-600 hover:bg-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <input
                    value={finSearch}
                    onChange={(e) => {
                      setFinSearch(e.target.value);
                      setFinPage(1);
                    }}
                    placeholder="Cari, belge no, açıklama..."
                    className="h-9 w-full rounded-xl border border-ink-200 pl-9 pr-3 text-[12.5px] outline-none focus:border-ink-900"
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-ink-100">
                <table className="w-full min-w-[780px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase tracking-wide text-ink-400">
                      <th className="px-3 py-2.5 font-semibold">Tarih</th>
                      <th className="px-3 py-2.5 font-semibold">Evrak Türü</th>
                      <th className="px-3 py-2.5 font-semibold">Belge No</th>
                      <th className="px-3 py-2.5 font-semibold">Cari</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Borç</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Alacak</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Detay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {finLoading ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-ink-400">
                          Yükleniyor...
                        </td>
                      </tr>
                    ) : finItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-6 text-center text-ink-400">
                          Kayıt bulunamadı.
                        </td>
                      </tr>
                    ) : (
                      finItems.map((row, idx) => (
                        <tr
                          key={idx}
                          onClick={() => openFinDetail(row)}
                          className="cursor-pointer border-b border-ink-50 last:border-0 hover:bg-amber-50/50"
                        >
                          <td className="px-3 py-2 text-[11.5px] text-ink-500">
                            {row.DocDate || row.Date || row.Tarih
                              ? formatDateTR(String(row.DocDate || row.Date || row.Tarih))
                              : '—'}
                          </td>
                          <td className="px-3 py-2 font-semibold text-ink-800">
                            {String(row.EvrakTypeName || '—')}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11.5px] text-ink-600">
                            {String(row.DocNo || row.DocumentNo || row.BelgeNo || '—')}
                          </td>
                          <td className="max-w-[260px] truncate px-3 py-2 text-ink-700">
                            {String(row.CustomerName || row.CustomerCode || '—')}
                          </td>
                          <td className="px-3 py-2 text-right tabular font-semibold text-ink-950">
                            {Number(row.Debit || 0) > 0 ? formatTRY(Number(row.Debit)) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right tabular font-semibold text-emerald-700">
                            {Number(row.Credit || 0) > 0 ? formatTRY(Number(row.Credit)) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openFinDetail(row);
                              }}
                              className="rounded-lg border border-ink-200 bg-white px-2.5 py-1 text-[11.5px] font-bold text-ink-700 hover:bg-ink-950 hover:text-white"
                            >
                              Detay
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between text-[12px] text-ink-500">
                <span>Toplam {formatNumberTR(finTotal)} kayıt</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={finPage <= 1}
                    onClick={() => setFinPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span>Sayfa {finPage}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={finPage * 25 >= finTotal}
                    onClick={() => setFinPage((p) => p + 1)}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              {finDetailLoading && (
                <div className="text-[12px] text-ink-500">Evrak detayı yükleniyor...</div>
              )}

              {finDetail && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setFinDetail(null)}>
                  <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between border-b border-ink-100 pb-3">
                      <div>
                        <div className="text-[15px] font-extrabold text-ink-950">
                          {String(finDetail.header?.EvrakTypeName || 'Evrak Detayı')}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {String(finDetail.header?.CustomerName || finDetail.header?.CustomerCode || '')} · Belge: {String(finDetail.header?.DocNo || '—')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFinDetail(null)}
                        className="rounded-lg border border-ink-200 px-2.5 py-1 text-[12px] font-bold text-ink-600 hover:bg-ink-50"
                      >
                        Kapat
                      </button>
                    </div>

                    {(() => {
                      const detailLines = finDetail.items || finDetail.lines || finDetail.stockLines || [];
                      return detailLines.length > 0 ? (
                      <div className="mt-4 overflow-x-auto rounded-xl border border-ink-100">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="border-b border-ink-100 bg-ink-50/60 text-left text-[11px] uppercase text-ink-400">
                              <th className="px-3 py-2 font-semibold">Ürün</th>
                              <th className="px-3 py-2 text-right font-semibold">Miktar</th>
                              <th className="px-3 py-2 text-right font-semibold">Birim Fiyat</th>
                              <th className="px-3 py-2 text-right font-semibold">İskonto</th>
                              <th className="px-3 py-2 text-right font-semibold">KDV</th>
                              <th className="px-3 py-2 text-right font-semibold">Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailLines.map((it, i) => (
                              <tr key={i} className="border-b border-ink-50 last:border-0">
                                <td className="px-3 py-2 font-semibold text-ink-800">
                                  {String(it.ProductName || it.ProductCode || '—')}
                                </td>
                                <td className="px-3 py-2 text-right tabular">{formatNumberTR(Number(it.Quantity || 0))}</td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(
                                    Number(it.UnitPrice || 0) ||
                                      (Number(it.Quantity || 0) > 0
                                        ? Number(it.Amount ?? it.Total ?? 0) / Number(it.Quantity)
                                        : 0),
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right tabular text-amber-700">
                                  {formatTRY(Number(it.Discount ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular">
                                  {formatTRY(Number(it.TaxAmount ?? it.Vat ?? 0))}
                                </td>
                                <td className="px-3 py-2 text-right tabular font-bold text-ink-950">
                                  {formatTRY(Number(it.Amount ?? it.Total ?? 0))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-xl bg-ink-50 p-3 text-[12px] text-ink-500">
                        Bu evrak için stok kalemi bulunamadı.
                      </div>
                    );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {printOrder && (
        <PrintableOrder order={printOrder} onClose={() => setPrintOrder(null)} />
      )}

      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
