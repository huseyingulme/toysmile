import { useMemo, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  LayoutGrid,
  LogOut,
  Search,
  Shield,
  ShoppingCart,
  User,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { formatNumberTR } from '../api/client';
import { AnnouncementBar } from './AnnouncementBar';
import { Logo } from './ui';

const CUSTOMER_NAV = [
  { to: '/catalog', label: 'Katalog', short: 'Katalog', icon: LayoutGrid },
  { to: '/quick-order', label: 'Hızlı Sipariş', short: 'Hızlı', icon: Zap },
  { to: '/orders', label: 'Siparişlerim', short: 'Sipariş', icon: ClipboardList },
];

const ADMIN_NAV = [
  { to: '/catalog', label: 'Katalog', short: 'Katalog', icon: LayoutGrid },
  { to: '/admin', label: 'Yönetim', short: 'Yönetim', icon: Shield },
];

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { totalUnits } = useCart();
  const navigate = useNavigate();
  const isAdmin = user?.Role === 'admin';
  const nav = isAdmin ? ADMIN_NAV : CUSTOMER_NAV;

  const initials = useMemo(() => {
    const source = user?.CustomerName || user?.FullName || user?.Username || '';
    return source
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('');
  }, [user]);

  const displayName = user?.CustomerName || user?.FullName || user?.Username || '';

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-40 border-b border-ink-100 bg-white/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6 lg:px-8">
          <Logo compact />

          <nav className="ml-2 hidden items-center gap-1 md:flex">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `inline-flex h-9 items-center gap-2 rounded-lg px-3 text-[13.5px] font-semibold transition-colors ${
                    isActive
                      ? 'bg-ink-950 text-white'
                      : 'text-ink-500 hover:bg-ink-50 hover:text-ink-900'
                  }`
                }
              >
                <item.icon className="h-4 w-4" strokeWidth={2.2} />
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => navigate('/catalog')}
              className="grid h-9 w-9 place-items-center rounded-lg text-ink-500 hover:bg-ink-50 hover:text-ink-900"
              aria-label="Katalogda ara"
            >
              <Search className="h-[18px] w-[18px]" strokeWidth={2.2} />
            </button>

            {!isAdmin && (
              <button
                type="button"
                onClick={() => navigate('/cart')}
                className="relative inline-flex h-9 items-center gap-2 rounded-lg border border-ink-200 px-2.5 text-[13px] font-semibold text-ink-900 transition-colors hover:border-ink-300 hover:bg-ink-50 sm:px-3"
                aria-label="Sepet"
              >
                <ShoppingCart className="h-4 w-4" strokeWidth={2.2} />
                <span className="hidden sm:inline">Sepet</span>
                {totalUnits > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1 text-[10.5px] font-bold text-white tabular sm:static sm:ml-0.5 sm:rounded-md sm:text-[11px]">
                    {formatNumberTR(totalUnits)}
                  </span>
                )}
              </button>
            )}

            <div className="flex items-center gap-1.5 border-l border-ink-100 pl-1.5 sm:gap-2 sm:pl-3">
              <div className="hidden text-right leading-tight sm:block">
                <div className="max-w-[190px] truncate text-[13px] font-semibold text-ink-900">
                  {displayName}
                </div>
                <div className="text-[11px] font-medium text-ink-400">
                  {isAdmin
                    ? 'Yönetici'
                    : user?.CustomerCode
                      ? `Cari ${user.CustomerCode}`
                      : 'Müşteri hesabı'}
                </div>
              </div>
              <div
                className="grid h-9 w-9 place-items-center rounded-full bg-ink-950 text-[12px] font-bold text-white"
                title={displayName}
              >
                {initials || 'RC'}
              </div>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  navigate('/login');
                }}
                className="grid h-9 w-9 place-items-center rounded-lg text-ink-400 hover:bg-ink-50 hover:text-ink-900"
                aria-label="Çıkış yap"
                title="Çıkış yap"
              >
                <LogOut className="h-[17px] w-[17px]" strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </div>
      </header>
      <AnnouncementBar />

      <main className="mx-auto max-w-[1400px] px-3 pb-[calc(72px+env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pt-6 md:pb-16 lg:px-8">
        {children}
      </main>

      {/* Mobil alt menü */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-100 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden">
        <div className={`grid ${isAdmin ? 'grid-cols-3' : 'grid-cols-4'}`}>
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex min-h-[56px] flex-col items-center justify-center gap-1 py-2 text-[10.5px] font-semibold transition-colors ${
                  isActive ? 'text-ink-950' : 'text-ink-400'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`grid h-7 w-9 place-items-center rounded-lg ${
                      isActive ? 'bg-ink-950 text-white' : ''
                    }`}
                  >
                    <item.icon className="h-[17px] w-[17px]" strokeWidth={2.2} />
                  </span>
                  {item.short}
                </>
              )}
            </NavLink>
          ))}
          {!isAdmin && (
            <NavLink
              to="/cart"
              className="relative flex min-h-[56px] flex-col items-center justify-center gap-1 py-2 text-[10.5px] font-semibold text-ink-400"
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`grid h-7 w-9 place-items-center rounded-lg ${
                      isActive ? 'bg-ink-950 text-white' : ''
                    }`}
                  >
                    <ShoppingCart className="h-[17px] w-[17px]" strokeWidth={2.2} />
                  </span>
                  Sepet
                  {totalUnits > 0 && (
                    <span className="absolute right-1/2 top-1 grid h-4 min-w-4 translate-x-4 place-items-center rounded-full bg-brand-600 px-1 text-[9.5px] font-bold text-white">
                      {formatNumberTR(totalUnits)}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          )}
          {isAdmin && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                `flex min-h-[56px] flex-col items-center justify-center gap-1 py-2 text-[10.5px] font-semibold ${
                  isActive ? 'text-ink-950' : 'text-ink-400'
                }`
              }
            >
              <User className="h-[17px] w-[17px]" strokeWidth={2.2} />
              Profil
            </NavLink>
          )}
        </div>
      </nav>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-ink-100 pb-4 sm:mb-7 sm:gap-4 sm:pb-6">
      <div className="min-w-0">
        {eyebrow && (
          <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.18em] text-brand-600 sm:mb-2 sm:text-[11px]">
            {eyebrow}
          </div>
        )}
        <h1 className="text-[21px] font-extrabold leading-tight text-ink-950 sm:text-[32px]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 hidden max-w-2xl text-sm text-ink-500 sm:mt-1.5 sm:block">
            {description}
          </p>
        )}
      </div>
      {actions}
    </div>
  );
}
