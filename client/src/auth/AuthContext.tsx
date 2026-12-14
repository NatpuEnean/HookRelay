import { createContext, useContext, useState, type ReactNode } from 'react';
import { api, setAccessToken, type User } from '../lib/api';

interface AuthContextValue {
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);

  async function login(email: string, password: string): Promise<void> {
    const result = await api.login({ email, password });
    setAccessToken(result.accessToken);
    setUser(result.user);
  }

  async function register(name: string, email: string, password: string): Promise<void> {
    await api.register({ name, email, password });
  }

  function logout(): void {
    setAccessToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider.');
  return context;
}
