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
  paused: boolean;
  createdAt: string;
  updatedAt: string;
  lastSuccessfulDeliveryAt: string | null;
  mostRecentFailureAt: string | null;
}

export type EventStatus = 'pending' | 'processing' | 'retrying' | 'paused' | 'delivered' | 'failed';

export interface HookEvent {
  id: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  attemptCount: number;
  nextAttemptAt: string | null;
  createdAt: string;
  replayOf?: string;
  replayInitiatedBy?: string;
  replayInitiatedAt?: string;
  replayInProgress?: boolean;
  lastError?: string;
}

export interface DeliveryAttempt {
  attemptNumber: number;
  status: 'started' | 'succeeded' | 'failed';
  responseStatus: number | null;
  errorMessage: string | null;
  duration: number;
  attemptedAt: string;
  retryAt: string | null;
  executionEventId: string;
}

export interface DashboardMetrics {
  windowDays: number;
  events: {
    total: number;
    delivered: number;
    failed: number;
    pending: number;
    retrying: number;
    paused: number;
    processing: number;
    deliverySuccessRate: number;
    averageDeliveryLatencyMs: number | null;
  };
  endpoints: { total: number; enabled: number };
  recentActivity: Array<{
    eventId: string;
    eventType: string;
    endpointId: string;
    attemptNumber: number;
    status: string;
    responseStatus: number | null;
    errorMessage: string | null;
    duration: number;
    attemptedAt: string;
  }>;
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
  updateEndpoint: (id: string, input: Partial<Pick<Endpoint, 'name' | 'url' | 'enabled' | 'paused'>>) =>
    request<{ endpoint: Endpoint }>(`/endpoints/${id}`, {
      method: 'PATCH',
      body: jsonBody(input)
    }),
  endpoint: (id: string) =>
    request<{ endpoint: Endpoint }>(`/endpoints/${id}`),
  pauseEndpoint: (id: string) =>
    request<{ endpoint: Endpoint }>(`/endpoints/${id}/pause`, { method: 'POST' }),
  resumeEndpoint: (id: string) =>
    request<{ endpoint: Endpoint }>(`/endpoints/${id}/resume`, { method: 'POST' }),
  testEndpoint: (id: string) =>
    request<{ result: {
      id: string;
      status: 'succeeded' | 'failed';
      responseStatus: number | null;
      errorMessage: string | null;
      duration: number;
      attemptedAt: string;
    } }>(`/endpoints/${id}/test`, { method: 'POST' }),
  deleteEndpoint: (id: string) =>
    request<void>(`/endpoints/${id}`, { method: 'DELETE' }),
  events: (query: URLSearchParams = new URLSearchParams()) =>
    request<EventList>(`/events${query.size ? `?${query.toString()}` : ''}`),
  createEvent: (input: { endpointId: string; eventType: string; payload: Record<string, unknown> }) =>
    request<{ event: HookEvent }>('/events', { method: 'POST', body: jsonBody(input) }),
  event: (id: string) =>
    request<{ event: HookEvent; endpoint: Pick<Endpoint, 'id' | 'name' | 'url' | 'enabled' | 'paused'> }>(
      `/events/${id}`
    ),
  attempts: (id: string, query: URLSearchParams = new URLSearchParams()) =>
    request<{ attempts: DeliveryAttempt[]; pagination: EventList['pagination'] }>(
      `/events/${id}/attempts${query.size ? `?${query.toString()}` : ''}`
    ),
  replayEvent: (id: string) =>
    request<{ event: HookEvent }>(`/events/${id}/replay`, { method: 'POST' }),
  dashboard: () => request<DashboardMetrics>('/dashboard')
};
