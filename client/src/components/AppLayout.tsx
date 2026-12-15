import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';

const links = [
  { to: '/', label: 'Overview', end: true },
  { to: '/endpoints', label: 'Endpoints', end: false },
  { to: '/events', label: 'Events', end: false },
  { to: '/settings', label: 'Settings', end: false }
];

export function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function signOut(): void {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:flex">
      <aside className="bg-slate-950 text-white md:flex md:w-60 md:flex-col">
        <div className="flex items-center justify-between px-5 py-5 md:block md:px-6">
          <NavLink to="/" className="text-xl font-bold tracking-tight">
            Hook<span className="text-emerald-400">Relay</span>
          </NavLink>
          <span className="text-xs text-slate-400 md:mt-1 md:block">Webhook operations</span>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:block md:px-3 md:py-5">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                `block whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden border-t border-slate-800 p-4 md:mt-auto md:block">
          <p className="truncate text-sm font-medium">{user?.name}</p>
          <p className="truncate text-xs text-slate-400">{user?.email}</p>
          <button onClick={signOut} className="mt-3 inline-flex min-h-10 items-center rounded-md px-2 py-2 text-sm font-semibold text-slate-400 transition hover:bg-slate-900 hover:text-white">
            Sign out
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 md:px-9">
          <p className="text-sm text-slate-500">Event delivery workspace</p>
          <button onClick={signOut} className="inline-flex min-h-10 items-center rounded-md px-2 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-950 md:hidden">
            Sign out
          </button>
          <span className="hidden text-sm font-medium text-slate-600 md:block">{user?.name}</span>
        </header>
        <main className="mx-auto max-w-6xl px-5 py-8 md:px-9 md:py-10">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
