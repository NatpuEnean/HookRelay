const API_BASE_URL = import.meta.env.VITE_API_URL ?? '/api';

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Endpoint {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type EventStatus = 'pending' | 'processing' | 'retrying' | 'delivered' | 'failed';

export interface HookEvent {
  id: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  attemptCount: number;
  nextAttemptAt: string | null;
  createdAt: string;
}

export interface EventList {
  events: HookEvent[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

interface ApiErrorBody {
  error?: { message?: string };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  if (response.status === 204) return undefined as T;

  const data = (await response.json()) as T & ApiErrorBody;
  if (!response.ok) {
    throw new Error(data.error?.message ?? `Request failed (${response.status}).`);
  }
  return data;
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}

export const api = {
  register: (input: { name: string; email: string; password: string }) =>
    request<{ user: User }>('/auth/register', { method: 'POST', body: jsonBody(input) }),
  login: (input: { email: string; password: string }) =>
    request<{ user: User; accessToken: string; expiresIn: number }>('/auth/login', {
      method: 'POST',
      body: jsonBody(input)
    }),
  endpoints: () => request<{ endpoints: Endpoint[] }>('/endpoints'),
  createEndpoint: (input: { name: string; url: string }) =>
    request<{ endpoint: Endpoint; secret: string }>('/endpoints', {
      method: 'POST',
      body: jsonBody(input)
    }),
  updateEndpoint: (id: string, input: Partial<Pick<Endpoint, 'name' | 'url' | 'enabled'>>) =>
    request<{ endpoint: Endpoint }>(`/endpoints/${id}`, {
      method: 'PATCH',
      body: jsonBody(input)
    }),
  deleteEndpoint: (id: string) =>
    request<void>(`/endpoints/${id}`, { method: 'DELETE' }),
  events: (query: URLSearchParams = new URLSearchParams()) =>
    request<EventList>(`/events${query.size ? `?${query.toString()}` : ''}`),
  event: (id: string) =>
    request<{ event: HookEvent; endpoint: Pick<Endpoint, 'id' | 'name' | 'url' | 'enabled'> }>(
      `/events/${id}`
    )
};
