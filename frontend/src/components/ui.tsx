import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export function Logo({ compact = false, invert = false }: { compact?: boolean; invert?: boolean }) {
  return (
    <Link to="/catalog" className="group inline-flex items-center gap-2.5" aria-label="TOYSMILE">
      <span
        className={`grid h-8 w-8 place-items-center rounded-[10px] text-[13px] font-extrabold tracking-tight ${
          invert ? 'bg-white text-ink-950' : 'bg-ink-950 text-white'
        }`}
      >
        T
      </span>
      <span className={`flex-col leading-none ${compact ? 'flex sm:hidden' : 'flex'}`}>
        <span
          className={`text-[14px] font-extrabold tracking-[0.14em] sm:text-[15px] ${
            invert ? 'text-white' : 'text-ink-950'
          }`}
        >
          TOYSMILE
        </span>
      </span>
      {!compact && (
        <span className="hidden flex-col leading-none sm:flex">
          <span
            className={`text-[15px] font-extrabold tracking-[0.14em] ${
              invert ? 'text-white' : 'text-ink-950'
            }`}
          >
            TOYSMILE
          </span>
          <span
            className={`mt-1 text-[10px] font-medium tracking-[0.18em] ${
              invert ? 'text-white/60' : 'text-ink-400'
            }`}
          >
            B2B PORTAL
          </span>
        </span>
      )}
    </Link>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...rest
}: {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  type?: 'button' | 'submit';
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 focus-visible:ring-offset-2';
  const sizes = {
    sm: 'h-9 px-3.5 text-[13px]',
    md: 'h-11 px-4 text-sm',
    lg: 'h-12 px-6 text-[15px]',
  };
  const variants = {
    primary: 'bg-ink-950 text-white hover:bg-ink-800 active:scale-[0.99] shadow-sm',
    secondary: 'bg-brand-600 text-white hover:bg-brand-700 active:scale-[0.99] shadow-sm',
    outline: 'border border-ink-200 bg-white text-ink-900 hover:border-ink-300 hover:bg-ink-50',
    ghost: 'text-ink-600 hover:bg-ink-50 hover:text-ink-900',
    danger: 'bg-red-600 text-white hover:bg-red-700',
  };
  return (
    <button type={type} className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'brand';
  className?: string;
}) {
  const tones = {
    neutral: 'bg-ink-100 text-ink-600',
    positive: 'bg-emerald-50 text-emerald-700',
    warning: 'bg-amber-50 text-amber-700',
    danger: 'bg-red-50 text-red-700',
    brand: 'bg-brand-50 text-brand-700',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function SectionTitle({
  eyebrow,
  title,
  action,
}: {
  eyebrow?: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        {eyebrow && (
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-400">
            {eyebrow}
          </div>
        )}
        <h2 className="text-xl font-bold text-ink-950 sm:text-2xl">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-200 bg-ink-50/40 px-6 py-16 text-center">
      {icon && (
        <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl bg-white text-ink-400 shadow-sm">
          {icon}
        </div>
      )}
      <h3 className="text-base font-bold text-ink-900">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-sm text-ink-500">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Toast({
  message,
  tone = 'success',
  onClose,
}: {
  message: string;
  tone?: 'success' | 'error';
  onClose?: () => void;
}) {
  return (
    <div className="pointer-events-auto fixed bottom-6 left-1/2 z-[70] -translate-x-1/2 fade-up">
      <div
        className={`flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-xl ${
          tone === 'success' ? 'bg-ink-950' : 'bg-red-600'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${tone === 'success' ? 'bg-emerald-400' : 'bg-white'}`}
        />
        {message}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="ml-2 rounded-md px-1.5 py-0.5 text-xs text-white/60 hover:bg-white/10 hover:text-white"
          >
            Kapat
          </button>
        )}
      </div>
    </div>
  );
}
