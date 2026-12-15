import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'muted' | 'danger';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
};

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-emerald-700 text-white hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-700 disabled:hover:bg-slate-200',
  secondary: 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 disabled:bg-slate-100 disabled:text-slate-600 disabled:ring-slate-200 disabled:hover:bg-slate-100',
  muted: 'bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:bg-slate-100 disabled:text-slate-600 disabled:hover:bg-slate-100',
  danger: 'bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50 disabled:bg-rose-50 disabled:ring-rose-200 disabled:hover:bg-rose-50'
};

export function Button({
  children,
  variant = 'primary',
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-lg px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed ${buttonVariants[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className={`mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100 ${className}`}
        {...props}
      />
    </label>
  );
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

export function Notice({ children, success = false }: { children: ReactNode; success?: boolean }) {
  return (
    <div
      role="status"
      className={`rounded-lg px-4 py-3 text-sm ${
        success
          ? 'border border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border border-rose-200 bg-rose-50 text-rose-800'
      }`}
    >
      {children}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="py-12 text-center text-sm text-slate-500">{children}</div>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p className="py-12 text-center text-sm text-slate-500">{label}</p>;
}

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'delivered' || status === 'enabled'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'failed' || status === 'disabled'
        ? 'bg-rose-100 text-rose-800'
        : status === 'processing'
          ? 'bg-sky-100 text-sky-800'
          : 'bg-amber-100 text-amber-800';
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${tone}`}>
      {status}
    </span>
  );
}
