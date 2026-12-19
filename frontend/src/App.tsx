import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { AdminPage } from './pages/AdminPage';
import { CartPage } from './pages/CartPage';
import { CatalogPage } from './pages/CatalogPage';
import { LoginPage } from './pages/LoginPage';
import { OrdersPage } from './pages/OrdersPage';
import { QuickOrderPage } from './pages/QuickOrderPage';

function Splash({ label }: { label: string }) {
  return (
    <div className="grid min-h-screen place-items-center bg-white">
      <div className="flex flex-col items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-ink-950 text-[14px] font-extrabold text-white">
          R
        </div>
        <div className="text-[12px] font-medium tracking-wide text-ink-400">{label}</div>
      </div>
    </div>
  );
}

function CatalogRoute() {
  const { loading } = useAuth();
  if (loading) return <Splash label="Portal hazırlanıyor…" />;
  return (
    <Layout>
      <CatalogPage />
    </Layout>
  );
}

function RequireCustomer({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Splash label="Oturum doğrulanıyor…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.Role === 'admin') return <Navigate to="/admin" replace />;
  return <Layout>{children}</Layout>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Splash label="Oturum doğrulanıyor…" />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.Role !== 'admin') return <Navigate to="/catalog" replace />;
  return <Layout>{children}</Layout>;
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CartProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/catalog" element={<CatalogRoute />} />
            <Route
              path="/quick-order"
              element={
                <RequireCustomer>
                  <QuickOrderPage />
                </RequireCustomer>
              }
            />
            <Route
              path="/cart"
              element={
                <RequireCustomer>
                  <CartPage />
                </RequireCustomer>
              }
            />
            <Route
              path="/orders"
              element={
                <RequireCustomer>
                  <OrdersPage />
                </RequireCustomer>
              }
            />
            <Route
              path="/admin"
              element={
                <RequireAdmin>
                  <AdminPage />
                </RequireAdmin>
              }
            />
            <Route path="*" element={<Navigate to="/catalog" replace />} />
          </Routes>
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
