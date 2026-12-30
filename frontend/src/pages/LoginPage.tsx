import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Boxes, PackageCheck, ShieldCheck, Truck, Zap } from 'lucide-react';
import { apiRequest, formatNumberTR } from '../api/client';
import { ProductImage } from '../components/ProductImage';
import { Button, Logo } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import type { PublicCatalogResponse, PublicProductItem, TaxonomySummary } from '../types';

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [showForgot, setShowForgot] = useState(false);
  const [forgotInput, setForgotInput] = useState('');
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [regFullName, setRegFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPassword2, setRegPassword2] = useState('');

  const [showcase, setShowcase] = useState<PublicProductItem[]>([]);
  const [taxonomy, setTaxonomy] = useState<TaxonomySummary | null>(null);

  useEffect(() => {
    if (user) {
      // Sayfayı tamamen yenilemek yerine istemci içi yönlendirme yap.
      navigate(user.Role === 'admin' ? '/admin' : '/catalog', { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    apiRequest<PublicCatalogResponse>('/api/catalog/public/products?page=1&pageSize=8')
      .then((res) => setShowcase(res.items))
      .catch(() => undefined);
    apiRequest<TaxonomySummary>('/api/catalog/public/taxonomy')
      .then((res) => setTaxonomy(res))
      .catch(() => undefined);
  }, []);

  const productCount = useMemo(
    () => taxonomy?.categories.reduce((sum, c) => sum + c.count, 0) ?? 0,
    [taxonomy],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setInfo(null);
    try {
      await login(identifier.trim(), password, rememberMe);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Giriş yapılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (regPassword.length < 6) {
      setError('Şifre en az 6 karakter olmalıdır.');
      return;
    }
    if (regPassword !== regPassword2) {
      setError('Şifreler birbiriyle uyuşmuyor.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message?: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          email: regEmail.trim(),
          fullName: regFullName.trim(),
          username: regUsername.trim(),
          password: regPassword,
        }),
      });
      setInfo(res.message || 'Kayıt talebiniz alındı. Yönetici onayından sonra giriş yapabilirsiniz.');
      setMode('login');
      setRegFullName('');
      setRegEmail('');
      setRegUsername('');
      setRegPassword('');
      setRegPassword2('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kayıt tamamlanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ message?: string; demoResetToken?: string }>(
        '/api/auth/forgot-password',
        { method: 'POST', body: JSON.stringify({ identifier: forgotInput.trim() }) },
      );
      setInfo(
        res.demoResetToken
          ? `${res.message || 'Sıfırlama bağlantısı oluşturuldu.'} (Demo kod: ${res.demoResetToken})`
          : res.message || 'Sıfırlama bağlantısı e-posta adresinize gönderildi.',
      );
      setShowForgot(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'İşlem tamamlanamadı.');
    }
  };

  return (
    <div className="grid min-h-screen grid-cols-1 lg:grid-cols-[1.05fr_minmax(440px,0.95fr)]">
      {/* SOL: koyu vitrin paneli */}
      <div className="relative hidden overflow-hidden bg-ink-950 lg:flex lg:flex-col">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 12%, rgba(33,164,150,0.55), transparent 45%), radial-gradient(circle at 82% 78%, rgba(194,112,63,0.35), transparent 42%)',
          }}
        />
        <div className="relative flex flex-1 flex-col p-12 xl:p-16">
          <Logo invert />

          <div className="mt-16 max-w-xl xl:mt-24">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/70">
              Kurumsal toptan sipariş
            </div>
            <h1 className="text-[44px] font-extrabold leading-[1.05] tracking-tight text-white xl:text-[54px]">
              Cari fiyatınız,
              <br />
              canlı stok,
              <br />
              tek ekranda.
            </h1>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-white/60">
              Mikro ERP veritabanına doğrudan bağlı portal. Size özel fiyat listesi ve anlık stok
              bilgisiyle sipariş talebinizi saniyeler içinde oluşturun.
            </p>

            <div className="mt-9 grid max-w-lg grid-cols-3 gap-3">
              {[
                { label: 'Ürün', value: productCount > 0 ? formatNumberTR(productCount) : '—' },
                { label: 'Fiyat listesi', value: 'Cari bazlı' },
                { label: 'Stok', value: 'Canlı' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3"
                >
                  <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-white/45">
                    {stat.label}
                  </div>
                  <div className="mt-1 text-[15px] font-bold text-white">{stat.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Vitrin şeridi */}
          <div className="relative mt-auto pt-12">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/40">
                Katalogdan
              </span>
              <Link
                to="/catalog"
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-white/60 hover:text-white"
              >
                Vitrini gör <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="grid grid-cols-4 gap-3">
              {showcase.slice(0, 8).map((p) => (
                <div
                  key={p.ProductID}
                  className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.06]"
                  title={p.ProductName}
                >
                  <ProductImage
                    src={p.ProductImage}
                    alt={p.ProductName}
                    width={240}
                    aspect="aspect-square"
                    className="bg-white"
                    imgClassName="p-2"
                  />
                </div>
              ))}
              {showcase.length === 0 &&
                Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="aspect-square rounded-xl border border-white/10 shimmer opacity-20" />
                ))}
            </div>
          </div>
        </div>
      </div>

      {/* SAĞ: giriş formu */}
      <div className="flex flex-col justify-center bg-white px-6 py-12 sm:px-12 xl:px-20">
        <div className="mx-auto w-full max-w-[400px]">
          <div className="lg:hidden">
            <Logo />
          </div>

          <div className="mt-10 lg:mt-0">
            <h2 className="text-[28px] font-extrabold tracking-tight text-ink-950">
              {mode === 'login' ? 'Müşteri girişi' : 'Üye ol'}
            </h2>
            <p className="mt-2 text-sm text-ink-500">
              {mode === 'login'
                ? 'Fiyat ve stok bilgileri yalnızca yetkili müşteri hesaplarına açıktır.'
                : 'Kayıt talebiniz yönetici onayına düşer; onaydan sonra giriş yapabilirsiniz.'}
            </p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-2 rounded-xl bg-ink-50 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`h-10 rounded-lg text-[13px] font-bold transition-colors ${
                mode === 'login' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500 hover:text-ink-800'
              }`}
            >
              Giriş yap
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
                setInfo(null);
              }}
              className={`h-10 rounded-lg text-[13px] font-bold transition-colors ${
                mode === 'register' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500 hover:text-ink-800'
              }`}
            >
              Üye ol
            </button>
          </div>

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">İsim soyisim</span>
                <input
                  value={regFullName}
                  onChange={(e) => setRegFullName(e.target.value)}
                  autoComplete="name"
                  required
                  placeholder="Ahmet Yılmaz"
                  className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">E-posta</span>
                <input
                  type="email"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  autoComplete="email"
                  required
                  placeholder="ornek@firma.com"
                  className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">Kullanıcı adı</span>
                <input
                  value={regUsername}
                  onChange={(e) => setRegUsername(e.target.value)}
                  autoComplete="username"
                  required
                  minLength={3}
                  placeholder="ahmetyilmaz"
                  className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
                />
              </label>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">Şifre</span>
                  <input
                    type="password"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">Şifre (tekrar)</span>
                  <input
                    type="password"
                    value={regPassword2}
                    onChange={(e) => setRegPassword2(e.target.value)}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    placeholder="••••••••"
                    className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
                  />
                </label>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-700">
                  {error}
                </div>
              )}
              {info && (
                <div className="rounded-xl border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-[13px] font-medium text-brand-800">
                  {info}
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Kayıt yapılıyor…' : 'Kayıt ol'}
                {!submitting && <ArrowRight className="h-4 w-4" />}
              </Button>

              <p className="text-center text-[12.5px] text-ink-500">
                Zaten hesabınız var mı?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className="font-bold text-brand-700 hover:text-brand-800"
                >
                  Giriş yap
                </button>
              </p>
            </form>
          )}

          <form
            onSubmit={handleSubmit}
            className={`${mode === 'login' ? 'mt-8 space-y-4' : 'hidden'}`}
          >
            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">
                Kullanıcı adı veya e-posta
              </span>
              <input
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                autoComplete="username"
                required
                placeholder="musteri_a"
                className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[12.5px] font-semibold text-ink-700">Şifre</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                placeholder="••••••••"
                className="h-11 w-full rounded-xl border border-ink-200 bg-white px-3.5 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-300 focus:border-ink-900 focus:ring-4 focus:ring-ink-900/5"
              />
            </label>

            <div className="flex items-center justify-between pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-600">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-ink-300 text-ink-950 accent-ink-950"
                />
                Beni 30 gün hatırla
              </label>
              <button
                type="button"
                onClick={() => setShowForgot((v) => !v)}
                className="text-[13px] font-semibold text-brand-700 hover:text-brand-800"
              >
                Şifremi unuttum
              </button>
            </div>

            {showForgot && (
              <div className="rounded-xl border border-ink-200 bg-ink-50/60 p-3">
                <label className="block">
                  <span className="mb-1.5 block text-[12px] font-semibold text-ink-700">
                    Kayıtlı e-posta veya kullanıcı adı
                  </span>
                  <div className="flex gap-2">
                    <input
                      value={forgotInput}
                      onChange={(e) => setForgotInput(e.target.value)}
                      className="h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm outline-none focus:border-ink-900"
                      placeholder="ornek@firma.com"
                    />
                    <Button size="sm" variant="outline" onClick={handleForgot as never}>
                      Gönder
                    </Button>
                  </div>
                </label>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-700">
                {error}
              </div>
            )}
            {info && (
              <div className="rounded-xl border border-brand-100 bg-brand-50 px-3.5 py-2.5 text-[13px] font-medium text-brand-800">
                {info}
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={submitting}>
              {submitting ? 'Giriş yapılıyor…' : 'Giriş yap'}
              {!submitting && <ArrowRight className="h-4 w-4" />}
            </Button>

            <p className="pt-1 text-center text-[12.5px] text-ink-500">
              Hesabınız yok mu?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                  setInfo(null);
                }}
                className="font-bold text-brand-700 hover:text-brand-800"
              >
                Üye ol
              </button>
            </p>
          </form>

          <div className="mt-8 grid grid-cols-3 gap-2 text-[11px] font-medium text-ink-400">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> KVKK uyumlu
            </div>
            <div className="flex items-center gap-1.5">
              <Boxes className="h-3.5 w-3.5" /> ERP bağlı
            </div>
            <div className="flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5" /> 7 aşama
            </div>
          </div>
        </div>
      </div>

      {/* Küçük ekran vitrin */}
      <div className="border-t border-ink-100 bg-ink-50/50 px-6 py-8 lg:hidden">
        <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-ink-400">
          <PackageCheck className="h-4 w-4" /> Katalog vitrini
        </div>
        <div className="grid grid-cols-4 gap-2">
          {showcase.slice(0, 4).map((p) => (
            <div key={p.ProductID} className="overflow-hidden rounded-lg border border-ink-100 bg-white">
              <ProductImage src={p.ProductImage} alt={p.ProductName} width={160} aspect="aspect-square" imgClassName="p-1.5" />
            </div>
          ))}
        </div>
        <Link
          to="/catalog"
          className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-900"
        >
          Giriş yapmadan kataloğu gez <Zap className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
