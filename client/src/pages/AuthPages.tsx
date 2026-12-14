import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Button, Field, Notice } from '../components/ui';

function AuthFrame({ children, title, caption }: { children: React.ReactNode; title: string; caption: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-5 py-12">
      <div className="w-full max-w-md">
        <Link to="/login" className="text-xl font-bold tracking-tight text-white">
          Hook<span className="text-emerald-400">Relay</span>
        </Link>
        <div className="mt-8 rounded-2xl bg-white p-7 shadow-2xl sm:p-9">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm text-slate-500">{caption}</p>
          {children}
        </div>
      </div>
    </main>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate('/', { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame title="Welcome back" caption="Sign in to manage your webhook endpoints and events.">
      <form className="mt-7 space-y-5" onSubmit={submit}>
        {error && <Notice>{error}</Notice>}
        <Field label="Email address" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
        <Button type="submit" className="w-full" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        New to HookRelay? <Link to="/register" className="font-semibold text-emerald-800">Create an account</Link>
      </p>
    </AuthFrame>
  );
}

export function RegisterPage() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      await register(name.trim(), email.trim(), password);
      setSuccess('Your account is ready. Sign in to continue.');
      window.setTimeout(() => navigate('/login'), 700);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthFrame title="Create your account" caption="Start organizing your webhook endpoints and events.">
      <form className="mt-7 space-y-5" onSubmit={submit}>
        {error && <Notice>{error}</Notice>}
        {success && <Notice success>{success}</Notice>}
        <Field label="Name" autoComplete="name" maxLength={120} required value={name} onChange={(event) => setName(event.target.value)} />
        <Field label="Email address" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        <Field label="Password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)} />
        <Button type="submit" className="w-full" disabled={submitting}>{submitting ? 'Creating account…' : 'Create account'}</Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-500">
        Already have an account? <Link to="/login" className="font-semibold text-emerald-800">Sign in</Link>
      </p>
    </AuthFrame>
  );
}
