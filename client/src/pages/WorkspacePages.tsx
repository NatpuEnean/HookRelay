import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { api, type DashboardMetrics, type Endpoint, type EventStatus, type HookEvent } from '../lib/api';
import { Button, EmptyState, Field, Loading, Notice, Panel, StatusBadge } from '../components/ui';

function PageHeading({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-800">HookRelay workspace</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-slate-500">{description}</p>
      </div>
      {action}
    </div>
  );
}

function formatDate(value: string | null): string {
  if (!value) return 'Not scheduled';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function DashboardPage() {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.dashboard()
      .then(setMetrics)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load dashboard data.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <>
      <PageHeading title="Overview" description={`Workspace delivery metrics · rolling ${metrics?.windowDays ?? 30}-day event window`} />
      {error && <Notice>{error}</Notice>}
      {loading ? <Loading label="Loading workspace metrics…" /> : metrics && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Events', value: metrics.events.total },
              { label: 'Delivered', value: metrics.events.delivered },
              { label: 'Failed', value: metrics.events.failed },
              { label: 'Pending', value: metrics.events.pending },
              { label: 'Retrying', value: metrics.events.retrying },
              { label: 'Paused', value: metrics.events.paused },
              { label: 'Total endpoints', value: metrics.endpoints.total },
              { label: 'Enabled endpoints', value: metrics.endpoints.enabled },
              { label: 'Avg delivery latency', value: metrics.events.averageDeliveryLatencyMs === null ? '—' : `${metrics.events.averageDeliveryLatencyMs} ms` }
            ].map((stat) => (
              <Panel key={stat.label}>
                <p className="text-sm font-medium text-slate-500">{stat.label}</p>
                <p className="mt-4 text-3xl font-semibold tracking-tight">{stat.value}</p>
              </Panel>
            ))}
          </div>
          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Panel>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold">Delivery success rate</h2>
                  <p className="mt-1 text-sm text-slate-500">Delivered / (delivered + failed)</p>
                </div>
                <p className="text-3xl font-semibold text-emerald-800">{(metrics.events.deliverySuccessRate * 100).toFixed(1)}%</p>
              </div>
              <div className="mt-5 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Delivery success rate" aria-valuenow={Math.round(metrics.events.deliverySuccessRate * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-emerald-600" style={{ width: `${metrics.events.deliverySuccessRate * 100}%` }} />
              </div>
              <p className="mt-3 text-xs text-slate-500">{metrics.events.processing} currently processing</p>
            </Panel>
            <Panel>
              <h2 className="font-semibold">Event status distribution</h2>
              <div className="mt-4 space-y-3">
                {([
                  ['Delivered', metrics.events.delivered, 'bg-emerald-600'],
                  ['Failed', metrics.events.failed, 'bg-rose-500'],
                  ['Pending', metrics.events.pending, 'bg-amber-500'],
                  ['Retrying', metrics.events.retrying, 'bg-orange-500'],
                  ['Paused', metrics.events.paused, 'bg-violet-500'],
                  ['Processing', metrics.events.processing, 'bg-sky-500']
                ] as const).map(([label, count, color]) => (
                  <div key={label} className="grid grid-cols-[90px_1fr_36px] items-center gap-3 text-sm">
                    <span className="capitalize text-slate-600">{label}</span>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${color}`} style={{ width: `${metrics.events.total ? count / metrics.events.total * 100 : 0}%` }} />
                    </div>
                    <span className="text-right font-medium">{count}</span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
          <Panel className="mt-7">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-semibold">Recent delivery activity</h2>
                <p className="mt-1 text-sm text-slate-500">Latest attempts in the rolling {metrics.windowDays}-day window.</p>
              </div>
              <Link to="/events" className="text-sm font-semibold text-emerald-800 hover:text-emerald-950">View events</Link>
            </div>
            {metrics.recentActivity.length === 0 ? (
              <EmptyState>No delivery attempts in this time window.</EmptyState>
            ) : (
              <ul className="mt-5 divide-y divide-slate-100">
                {metrics.recentActivity.map((activity, index) => (
                  <li key={`${activity.eventId}-${activity.attemptNumber}-${index}`} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <Link to={`/events/${activity.eventId}`} className="text-sm font-semibold text-emerald-800 hover:text-emerald-950">{activity.eventType}</Link>
                      <p className="mt-1 text-xs text-slate-500">Attempt {activity.attemptNumber} · {formatDate(activity.attemptedAt)} · {activity.duration} ms{activity.responseStatus ? ` · HTTP ${activity.responseStatus}` : ''}</p>
                      {activity.errorMessage && <p className="mt-1 text-xs text-rose-700">{activity.errorMessage}</p>}
                    </div>
                    <StatusBadge status={activity.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

export function EndpointsPage() {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [testResults, setTestResults] = useState<Record<string, string>>({});
  const [busyEndpoint, setBusyEndpoint] = useState('');
  const [busyAction, setBusyAction] = useState<'test' | 'pause' | 'enabled' | 'deactivate' | null>(null);

  async function loadEndpoints(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const result = await api.endpoints();
      setEndpoints(result.endpoints);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load endpoints.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadEndpoints(); }, []);

  async function togglePause(endpoint: Endpoint): Promise<void> {
    const confirmed = endpoint.paused
      ? window.confirm(`Resume queued deliveries for ${endpoint.name}?`)
      : window.confirm(`Pause deliveries for ${endpoint.name}? Queued events will wait until you resume it.`);
    if (!confirmed) return;

    setBusyEndpoint(endpoint.id);
    setBusyAction('pause');
    setError('');
    try {
      const result = endpoint.paused
        ? await api.resumeEndpoint(endpoint.id)
        : await api.pauseEndpoint(endpoint.id);
      setEndpoints((current) => current.map((item) => item.id === endpoint.id ? result.endpoint : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update endpoint.');
    } finally {
      setBusyEndpoint('');
      setBusyAction(null);
    }
  }

  async function toggleEnabled(endpoint: Endpoint): Promise<void> {
    if (
      endpoint.enabled &&
      !window.confirm(`Disable ${endpoint.name}? New events will be rejected and queued deliveries may fail.`)
    ) {
      return;
    }

    setBusyEndpoint(endpoint.id);
    setBusyAction('enabled');
    setError('');
    try {
      const result = await api.updateEndpoint(endpoint.id, { enabled: !endpoint.enabled });
      setEndpoints((current) => current.map((item) => item.id === endpoint.id ? result.endpoint : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update endpoint.');
    } finally {
      setBusyEndpoint('');
      setBusyAction(null);
    }
  }

  async function test(endpoint: Endpoint): Promise<void> {
    setBusyEndpoint(endpoint.id);
    setBusyAction('test');
    setError('');
    try {
      const { result } = await api.testEndpoint(endpoint.id);
      setTestResults((current) => ({
        ...current,
        [endpoint.id]: result.status === 'succeeded'
          ? `Test delivered · HTTP ${result.responseStatus} · ${result.duration} ms`
          : `Test failed${result.responseStatus ? ` · HTTP ${result.responseStatus}` : ''}: ${result.errorMessage}`
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to test endpoint.');
    } finally {
      setBusyEndpoint('');
      setBusyAction(null);
    }
  }

  async function remove(endpoint: Endpoint): Promise<void> {
    if (!window.confirm(`Deactivate ${endpoint.name}? Existing event history will be retained.`)) return;
    setBusyEndpoint(endpoint.id);
    setBusyAction('deactivate');
    setError('');
    try {
      await api.deleteEndpoint(endpoint.id);
      setEndpoints((current) => current.filter((item) => item.id !== endpoint.id));
      setNotice(`${endpoint.name} was deactivated. Its event history is retained.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to deactivate endpoint.');
    } finally {
      setBusyEndpoint('');
      setBusyAction(null);
    }
  }

  return (
    <>
      <PageHeading
        title="Endpoints"
        description="Manage the webhook destinations that receive your events."
        action={<Link to="/endpoints/new" className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">Create endpoint</Link>}
      />
      {error && <Notice>{error}</Notice>}
      {notice && <div className="mb-4"><Notice success>{notice}</Notice></div>}
      <Panel>
        {loading ? <Loading /> : error && endpoints.length === 0 ? (
          <div className="space-y-4 py-8 text-center">
            <p className="text-sm text-slate-600">The endpoint list could not be loaded.</p>
            <Button type="button" variant="secondary" onClick={() => void loadEndpoints()}>Try again</Button>
          </div>
        ) : endpoints.length === 0 ? (
          <EmptyState>No endpoints have been created yet.</EmptyState>
        ) : (
          <div className="divide-y divide-slate-100">
            {endpoints.map((endpoint) => (
              <div key={endpoint.id} className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    <h2 className="font-semibold">{endpoint.name}</h2>
                    <StatusBadge status={!endpoint.enabled ? 'disabled' : endpoint.paused ? 'paused' : 'enabled'} />
                  </div>
                  <p className="mt-2 break-all text-sm text-slate-500">{endpoint.url}</p>
                  <p className="mt-1 text-xs text-slate-400">Created {formatDate(endpoint.createdAt)}</p>
                  <p className="mt-1 text-xs text-slate-500">Last success: {formatDate(endpoint.lastSuccessfulDeliveryAt)} · Most recent failure: {formatDate(endpoint.mostRecentFailureAt)}</p>
                  {!endpoint.enabled && <p className="mt-2 text-xs text-slate-500">Enable this endpoint to test or resume deliveries.</p>}
                  {testResults[endpoint.id] && <p className="mt-2 text-sm text-slate-700" role="status">{testResults[endpoint.id]}</p>}
                </div>
                <div className="flex flex-wrap gap-2 lg:shrink-0">
                  <Link to={`/endpoints/${endpoint.id}/edit`} className="inline-flex min-h-10 items-center justify-center rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">Edit</Link>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyEndpoint === endpoint.id || !endpoint.enabled}
                    aria-busy={busyEndpoint === endpoint.id && busyAction === 'test'}
                    onClick={() => void test(endpoint)}
                  >
                    {busyEndpoint === endpoint.id && busyAction === 'test' ? 'Testing…' : 'Test'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyEndpoint === endpoint.id || !endpoint.enabled}
                    aria-busy={busyEndpoint === endpoint.id && busyAction === 'pause'}
                    onClick={() => void togglePause(endpoint)}
                  >
                    {busyEndpoint === endpoint.id && busyAction === 'pause' ? 'Updating…' : endpoint.paused ? 'Resume' : 'Pause'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyEndpoint === endpoint.id}
                    aria-busy={busyEndpoint === endpoint.id && busyAction === 'enabled'}
                    onClick={() => void toggleEnabled(endpoint)}
                  >
                    {busyEndpoint === endpoint.id && busyAction === 'enabled' ? 'Updating…' : endpoint.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    disabled={busyEndpoint === endpoint.id}
                    aria-busy={busyEndpoint === endpoint.id && busyAction === 'deactivate'}
                    onClick={() => void remove(endpoint)}
                  >
                    {busyEndpoint === endpoint.id && busyAction === 'deactivate' ? 'Deactivating…' : 'Deactivate'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}

export function CreateEndpointPage() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [copyError, setCopyError] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function copySecret(): Promise<void> {
    setCopyError('');
    setCopied(false);
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setCopyError('Clipboard access failed. Select and copy the secret above.');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const result = await api.createEndpoint({ name: name.trim(), url: url.trim() });
      setSecret(result.secret);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to create endpoint.');
    } finally {
      setSubmitting(false);
    }
  }

  if (secret) {
    return (
      <>
        <PageHeading title="Endpoint created" description="Copy the signing secret now; it will not be shown again." />
        <Panel className="max-w-2xl">
          <Notice success>Endpoint “{name}” is ready. Save this secret in your application configuration.</Notice>
          <div className="mt-5 break-all rounded-lg bg-slate-950 p-4 font-mono text-sm text-emerald-300">{secret}</div>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button type="button" onClick={() => void copySecret()}>Copy secret</Button>
            <Button type="button" variant="muted" onClick={() => navigate('/endpoints')}>Back to endpoints</Button>
          </div>
          {copied && <p className="mt-3 text-sm text-emerald-800" role="status">Secret copied to clipboard.</p>}
          {copyError && <p className="mt-3 text-sm text-rose-700" role="status">{copyError}</p>}
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeading title="Create endpoint" description="Add an HTTP destination for future event delivery." />
      <Panel className="max-w-2xl">
        <form className="space-y-5" onSubmit={submit}>
          {error && <Notice>{error}</Notice>}
          <Field label="Endpoint name" maxLength={120} required value={name} onChange={(event) => setName(event.target.value)} placeholder="Production orders" />
          <Field label="Destination URL" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/webhooks" />
          <p className="-mt-2 text-xs text-slate-500">Only HTTP and HTTPS URLs are accepted. A signing secret is generated once after creation.</p>
          <Button type="submit" disabled={submitting}>{submitting ? 'Creating…' : 'Create endpoint'}</Button>
        </form>
      </Panel>
    </>
  );
}

export function EditEndpointPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [retryLoad, setRetryLoad] = useState(0);

  useEffect(() => {
    setLoading(true);
    setLoadError('');
    api.endpoint(id)
      .then(({ endpoint }) => {
        setName(endpoint.name);
        setUrl(endpoint.url);
        setEnabled(endpoint.enabled);
        setPaused(endpoint.paused);
      })
      .catch((reason: unknown) => setLoadError(reason instanceof Error ? reason.message : 'Unable to load endpoint.'))
      .finally(() => setLoading(false));
  }, [id, retryLoad]);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await api.updateEndpoint(id, { name: name.trim(), url: url.trim(), enabled, paused });
      navigate('/endpoints', { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update endpoint.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <PageHeading title="Edit endpoint" description="Update the destination and delivery state. The existing signing secret is unchanged." />
      {error && <div className="mb-4"><Notice>{error}</Notice></div>}
      {loading ? <Loading label="Loading endpoint…" /> : loadError ? (
        <Panel className="max-w-2xl">
          <Notice>{loadError}</Notice>
          <Button type="button" variant="secondary" className="mt-4" onClick={() => setRetryLoad((value) => value + 1)}>Try again</Button>
        </Panel>
      ) : (
        <Panel className="max-w-2xl">
          <form className="space-y-5" onSubmit={submit}>
            <Field label="Endpoint name" maxLength={120} required value={name} onChange={(event) => setName(event.target.value)} />
            <Field label="Destination URL" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} />
            <label className="flex items-center gap-3 text-sm text-slate-700">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              Endpoint enabled (disabled endpoints reject event ingestion)
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-700">
              <input type="checkbox" checked={paused} disabled={!enabled} onChange={(event) => setPaused(event.target.checked)} />
              Pause queued deliveries
            </label>
            <div className="flex gap-3">
              <Button type="submit" disabled={submitting}>{submitting ? 'Saving…' : 'Save changes'}</Button>
              <Button type="button" variant="secondary" onClick={() => navigate('/endpoints')}>Cancel</Button>
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}

const statuses: EventStatus[] = ['pending', 'processing', 'retrying', 'paused', 'delivered', 'failed'];

export function EventsPage() {
  const [events, setEvents] = useState<HookEvent[]>([]);
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [endpointsLoading, setEndpointsLoading] = useState(true);
  const [endpointsError, setEndpointsError] = useState('');
  const [status, setStatus] = useState('');
  const [eventType, setEventType] = useState('');
  const [search, setSearch] = useState('');
  const [endpointId, setEndpointId] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [selectedEndpointId, setSelectedEndpointId] = useState('');
  const [newEventType, setNewEventType] = useState('order.created');
  const [payloadText, setPayloadText] = useState(() => JSON.stringify({
    orderId: 'ORD-1001',
    amount: 1499,
    currency: 'INR'
  }, null, 2));
  const [submitting, setSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createdEvent, setCreatedEvent] = useState<HookEvent | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const submittingRef = useRef(submitting);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  async function loadEndpoints(): Promise<void> {
    setEndpointsLoading(true);
    setEndpointsError('');
    try {
      const result = await api.endpoints();
      setEndpoints(result.endpoints);
    } catch (reason) {
      setEndpointsError(reason instanceof Error ? reason.message : 'Unable to load endpoints.');
    } finally {
      setEndpointsLoading(false);
    }
  }

  useEffect(() => { void loadEndpoints(); }, []);

  useEffect(() => {
    if (!createModalOpen) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableSelector = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
    const focusables = () => Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? []);
    focusables()[0]?.focus();

    function handleDialogKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (!submittingRef.current) {
          event.preventDefault();
          setCreateModalOpen(false);
        }
        return;
      }

      if (event.key !== 'Tab') return;
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        event.preventDefault();
        dialogRef.current?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleDialogKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDialogKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [createModalOpen]);

  useEffect(() => {
    const query = new URLSearchParams({ page: String(page), limit: '20', sort: 'desc' });
    if (status) query.set('status', status);
    if (eventType.trim()) query.set('eventType', eventType.trim());
    if (search.trim()) query.set('search', search.trim());
    if (endpointId) query.set('endpointId', endpointId);
    setLoading(true);
    setError('');
    api.events(query)
      .then((result) => {
        setEvents(result.events);
        setTotalPages(Math.max(result.pagination.totalPages, 1));
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load events.'))
      .finally(() => setLoading(false));
  }, [page, status, eventType, endpointId, search, refreshKey]);

  function changeFilter(change: () => void): void {
    setPage(1);
    change();
  }

  const enabledEndpoints = endpoints.filter((endpoint) => endpoint.enabled);

  useEffect(() => {
    if (createModalOpen && !enabledEndpoints.some((endpoint) => endpoint.id === selectedEndpointId)) {
      setSelectedEndpointId(enabledEndpoints[0]?.id ?? '');
    }
  }, [createModalOpen, enabledEndpoints, selectedEndpointId]);

  function openCreateModal(): void {
    setCreateError('');
    setCreatedEvent(null);
    setSelectedEndpointId(enabledEndpoints[0]?.id ?? '');
    setCreateModalOpen(true);
  }

  async function submitEvent(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setCreateError('');

    let payload: unknown;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      setCreateError('Payload must be valid JSON.');
      return;
    }
    if (!isJsonObject(payload)) {
      setCreateError('Payload must be a JSON object.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.createEvent({
        endpointId: selectedEndpointId,
        eventType: newEventType.trim(),
        payload
      });
      setCreatedEvent(result.event);
      setCreateModalOpen(false);
      setRefreshKey((value) => value + 1);
    } catch (reason) {
      setCreateError(reason instanceof Error ? reason.message : 'Unable to create event.');
    } finally {
      setSubmitting(false);
    }
  }

  const endpointNames = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint.name]));

  return (
    <>
      <PageHeading
        title="Events"
        description="Inspect persisted events and their current delivery state."
        action={<Button type="button" onClick={openCreateModal}>Send test event</Button>}
      />
      {createdEvent && (
        <div className="mb-4">
          <Notice success>
            Event <Link className="font-semibold underline" to={`/events/${createdEvent.id}`}>{createdEvent.eventType}</Link> was created and queued
            {' '}with status <span className="font-semibold">{createdEvent.status}</span>.
          </Notice>
        </div>
      )}
      {error && <div className="mb-4"><Notice>{error}</Notice></div>}
      <Panel>
        <div className="mb-5 grid gap-3 md:grid-cols-4">
          <Field label="Search" value={search} onChange={(event) => changeFilter(() => setSearch(event.target.value))} placeholder="Event type or event ID" />
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Status
            <select className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal normal-case text-slate-800" value={status} onChange={(event) => changeFilter(() => setStatus(event.target.value))}>
              <option value="">All statuses</option>
              {statuses.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <Field label="Event type" value={eventType} onChange={(event) => changeFilter(() => setEventType(event.target.value))} placeholder="order.created" />
          <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Endpoint
            <select className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-normal normal-case text-slate-800" value={endpointId} onChange={(event) => changeFilter(() => setEndpointId(event.target.value))}>
              <option value="">All endpoints</option>
              {endpoints.map((endpoint) => <option key={endpoint.id} value={endpoint.id}>{endpoint.name}</option>)}
            </select>
          </label>
        </div>
        {loading ? <Loading label="Loading events…" /> : error ? (
          <div className="space-y-4 py-8 text-center">
            <p className="text-sm text-slate-600">Events could not be loaded.</p>
            <Button type="button" variant="secondary" onClick={() => setRefreshKey((value) => value + 1)}>Try again</Button>
          </div>
        ) : events.length === 0 ? (
          <EmptyState>No events match these filters.</EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="pb-3 pr-4 font-semibold">Event</th><th className="pb-3 pr-4 font-semibold">Endpoint</th><th className="pb-3 pr-4 font-semibold">Status</th><th className="pb-3 pr-4 font-semibold">Attempts</th><th className="pb-3 font-semibold">Created</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {events.map((event) => (
                    <tr key={event.id}>
                      <td className="py-4 pr-4"><Link className="font-semibold text-emerald-800 hover:text-emerald-950" to={`/events/${event.id}`}>{event.eventType}</Link><p className="mt-1 font-mono text-xs text-slate-400">{event.id}</p></td>
                      <td className="py-4 pr-4 text-slate-600">{endpointNames.get(event.endpointId) ?? 'Endpoint'}</td>
                      <td className="py-4 pr-4"><StatusBadge status={event.status} /></td>
                      <td className="py-4 pr-4 text-slate-600">{event.attemptCount}</td>
                      <td className="py-4 text-slate-500">{formatDate(event.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-sm">
              <span className="text-slate-500">Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
                <Button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Panel>
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4">
          <section
            ref={(element) => { dialogRef.current = element; }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-event-title"
            className="my-auto w-full max-w-2xl rounded-xl bg-white p-6 shadow-xl"
            tabIndex={-1}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="create-event-title" className="text-xl font-semibold">Send test event</h2>
                <p className="mt-1 text-sm text-slate-500">Create an event through the normal ingestion flow.</p>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                title="Close dialog"
                disabled={submitting}
                onClick={() => setCreateModalOpen(false)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-2xl leading-none text-slate-600 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:text-slate-400"
              >
                ×
              </button>
            </div>
            {endpointsLoading ? (
              <Loading label="Loading enabled endpoints…" />
            ) : enabledEndpoints.length === 0 ? (
              <div className="mt-5 space-y-4">
                {endpointsError ? (
                  <>
                    <Notice>{endpointsError}</Notice>
                    <Button type="button" onClick={() => void loadEndpoints()}>Try again</Button>
                  </>
                ) : (
                  <Notice>
                    No enabled endpoints are available. <Link className="font-semibold underline" to="/endpoints/new">Create an endpoint</Link> to send an event.
                  </Notice>
                )}
              </div>
            ) : (
              <form className="mt-5 space-y-5" onSubmit={(event) => void submitEvent(event)}>
                {createError && <Notice>{createError}</Notice>}
                <label className="block text-sm font-medium text-slate-700">
                  Endpoint
                  <select
                    required
                    value={selectedEndpointId}
                    onChange={(event) => setSelectedEndpointId(event.target.value)}
                    className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                  >
                    {enabledEndpoints.map((endpoint) => (
                      <option key={endpoint.id} value={endpoint.id}>{endpoint.name}</option>
                    ))}
                  </select>
                </label>
                <Field
                  label="Event type"
                  required
                  maxLength={200}
                  value={newEventType}
                  onChange={(event) => setNewEventType(event.target.value)}
                  placeholder="order.created"
                />
                <label className="block text-sm font-medium text-slate-700">
                  JSON payload
                  <textarea
                    required
                    rows={9}
                    value={payloadText}
                    onChange={(event) => setPayloadText(event.target.value)}
                    spellCheck={false}
                    className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100"
                  />
                </label>
                <div className="flex justify-end gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={submitting}
                    onClick={() => setCreateModalOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={submitting || !selectedEndpointId}>
                    {submitting ? 'Sending…' : 'Send event'}
                  </Button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}

export function EventDetailsPage() {
  const { id = '' } = useParams();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.event>> | null>(null);
  const [attempts, setAttempts] = useState<Awaited<ReturnType<typeof api.attempts>>['attempts']>([]);
  const [attemptPage, setAttemptPage] = useState(1);
  const [attemptTotalPages, setAttemptTotalPages] = useState(1);
  const [attemptStatus, setAttemptStatus] = useState('');
  const [error, setError] = useState('');
  const [replayNotice, setReplayNotice] = useState('');
  const [replaying, setReplaying] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const query = new URLSearchParams({ page: String(attemptPage), limit: '20' });
    if (attemptStatus) query.set('status', attemptStatus);
    Promise.all([api.event(id), api.attempts(id, query)])
      .then(([eventResult, attemptResult]) => {
        setData(eventResult);
        setAttempts(attemptResult.attempts);
        setAttemptTotalPages(Math.max(attemptResult.pagination.totalPages, 1));
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load event.'))
  }, [id, attemptPage, attemptStatus]);

  async function replay(): Promise<void> {
    if (!window.confirm('Replay this event now? The destination may receive the same event again.')) return;
    setReplaying(true);
    setError('');
    setReplayNotice('');
    try {
      const result = await api.replayEvent(id);
      setReplayNotice('Replay queued as a new delivery execution with the original event identity.');
      setReplaying(false);
      navigate(`/events/${result.event.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to replay event.');
      setReplaying(false);
    }
  }

  return (
    <>
      <PageHeading title="Event details" description="Payload, execution history, and delivery scheduling." action={<Link to="/events" className="text-sm font-semibold text-emerald-800">← Back to events</Link>} />
      {replayNotice && <div className="mb-4"><Notice success>{replayNotice}</Notice></div>}
      {error ? <Notice>{error}</Notice> : !data ? <Loading label="Loading event…" /> : (
        <div className="grid gap-5 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{data.event.eventType}</h2>
              <div className="flex items-center gap-3">
                <StatusBadge status={data.event.status} />
                {data.event.replayInProgress ? (
                  <span className="text-sm font-medium text-slate-500" role="status">Replay in progress</span>
                ) : ['failed', 'delivered'].includes(data.event.status) && (
                  <Button type="button" disabled={replaying} onClick={() => void replay()}>{replaying ? 'Queueing…' : 'Replay event'}</Button>
                )}
              </div>
            </div>
            <dl className="mt-6 grid gap-4 sm:grid-cols-2">
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Event ID</dt><dd className="mt-1 break-all font-mono text-sm">{data.event.id}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Attempt count</dt><dd className="mt-1 text-sm">{data.event.attemptCount}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Created</dt><dd className="mt-1 text-sm">{formatDate(data.event.createdAt)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Next attempt</dt><dd className="mt-1 text-sm">{formatDate(data.event.nextAttemptAt)}</dd></div>
              {data.event.replayOf && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Replay of</dt><dd className="mt-1 break-all font-mono text-sm">{data.event.replayOf}</dd></div>}
              {data.event.replayInitiatedAt && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Replay initiated</dt><dd className="mt-1 text-sm">{formatDate(data.event.replayInitiatedAt)}</dd></div>}
            </dl>
            {data.event.lastError && <p className="mt-5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">Latest delivery issue: {data.event.lastError}</p>}
            <h3 className="mt-8 text-sm font-semibold">Payload</h3>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs leading-6 text-emerald-100">{JSON.stringify(data.event.payload, null, 2)}</pre>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">Delivery timeline</h3>
              <label className="text-xs font-medium text-slate-600">
                Attempt status
                <select className="ml-2 rounded-md border border-slate-300 bg-white px-2 py-1 text-sm" value={attemptStatus} onChange={(event) => { setAttemptPage(1); setAttemptStatus(event.target.value); }}>
                  <option value="">All</option>
                  <option value="started">Started</option>
                  <option value="succeeded">Succeeded</option>
                  <option value="failed">Failed</option>
                </select>
              </label>
            </div>
            {attempts.length === 0 ? <EmptyState>No delivery attempts have been recorded.</EmptyState> : (
              <ol className="mt-4 space-y-4 border-l border-slate-200 pl-5">
                {attempts.map((attempt) => (
                  <li key={`${attempt.executionEventId}-${attempt.attemptNumber}`} className="relative">
                    <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-600" />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">Attempt {attempt.attemptNumber}</span>
                      <StatusBadge status={attempt.status} />
                      {attempt.responseStatus && <span className="text-xs text-slate-500">HTTP {attempt.responseStatus}</span>}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{formatDate(attempt.attemptedAt)} · {attempt.duration} ms</p>
                    {attempt.errorMessage && <p className="mt-1 text-sm text-rose-700">{attempt.errorMessage}</p>}
                    {attempt.retryAt && <p className="mt-1 text-xs text-amber-800">Retry scheduled for {formatDate(attempt.retryAt)}</p>}
                    {attempt.executionEventId !== data.event.id && <p className="mt-1 break-all font-mono text-[11px] text-slate-400">Execution {attempt.executionEventId}</p>}
                  </li>
                ))}
              </ol>
            )}
            {attempts.length > 0 && (
              <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-sm">
                <span className="text-slate-500">Attempt page {attemptPage} of {attemptTotalPages}</span>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" disabled={attemptPage <= 1} onClick={() => setAttemptPage((page) => page - 1)}>Previous</Button>
                  <Button type="button" disabled={attemptPage >= attemptTotalPages} onClick={() => setAttemptPage((page) => page + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Panel>
          <Panel>
            <h2 className="font-semibold">Endpoint</h2>
            <p className="mt-4 text-sm font-medium">{data.endpoint.name}</p>
            <p className="mt-2 break-all text-sm text-slate-500">{data.endpoint.url}</p>
            <div className="mt-4"><StatusBadge status={!data.endpoint.enabled ? 'disabled' : data.endpoint.paused ? 'paused' : 'enabled'} /></div>
          </Panel>
        </div>
      )}
    </>
  );
}

export function SettingsPage() {
  const { user } = useAuth();

  return (
    <>
      <PageHeading title="Settings" description="Profile, security, and browser session information." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <h2 className="font-semibold">User profile</h2>
          <dl className="mt-5 space-y-4 text-sm">
            <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Name</dt><dd className="mt-1">{user?.name ?? '—'}</dd></div>
            <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Email</dt><dd className="mt-1">{user?.email ?? '—'}</dd></div>
          </dl>
          <p className="mt-5 text-xs text-slate-500">Profile editing is not currently supported.</p>
        </Panel>
        <Panel>
          <h2 className="font-semibold">Security</h2>
          <ul className="mt-5 space-y-3 text-sm text-slate-600">
            <li>Authentication uses a signed bearer access token.</li>
            <li>The token is held in JavaScript memory and is not written to browser storage.</li>
            <li>Reloading this page ends the local session; sign in again to continue.</li>
            <li>Endpoint signing secrets are shown only once at endpoint creation and encrypted at rest.</li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
