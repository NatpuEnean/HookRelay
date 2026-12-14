import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, type Endpoint, type EventStatus, type HookEvent } from '../lib/api';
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

export function DashboardPage() {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [totalEvents, setTotalEvents] = useState(0);
  const [pendingEvents, setPendingEvents] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([api.endpoints(), api.events(new URLSearchParams({ limit: '1' })), api.events(new URLSearchParams({ status: 'pending', limit: '1' }))])
      .then(([endpointResult, eventResult, pendingResult]) => {
        setEndpoints(endpointResult.endpoints);
        setTotalEvents(eventResult.pagination.total);
        setPendingEvents(pendingResult.pagination.total);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load dashboard data.'))
      .finally(() => setLoading(false));
  }, []);

  const stats = [
    { label: 'Total endpoints', value: endpoints.length },
    { label: 'Enabled endpoints', value: endpoints.filter((endpoint) => endpoint.enabled).length },
    { label: 'Total events', value: totalEvents },
    { label: 'Pending events', value: pendingEvents }
  ];

  return (
    <>
      <PageHeading title="Overview" description="A live snapshot of your HookRelay workspace." />
      {error && <Notice>{error}</Notice>}
      {loading ? <Loading label="Loading workspace metrics…" /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map((stat) => (
              <Panel key={stat.label}>
                <p className="text-sm font-medium text-slate-500">{stat.label}</p>
                <p className="mt-4 text-3xl font-semibold tracking-tight">{stat.value}</p>
              </Panel>
            ))}
          </div>
          <Panel className="mt-7">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-semibold">Endpoints</h2>
                <p className="mt-1 text-sm text-slate-500">Destination URLs connected to your workspace.</p>
              </div>
              <Link to="/endpoints/new" className="text-sm font-semibold text-emerald-800 hover:text-emerald-950">Add endpoint</Link>
            </div>
            {endpoints.length === 0 ? (
              <EmptyState>No endpoints yet. Create one to start accepting events.</EmptyState>
            ) : (
              <ul className="mt-5 divide-y divide-slate-100">
                {endpoints.slice(0, 5).map((endpoint) => (
                  <li key={endpoint.id} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{endpoint.name}</p>
                      <p className="mt-1 truncate text-sm text-slate-500">{endpoint.url}</p>
                    </div>
                    <StatusBadge status={endpoint.enabled ? 'enabled' : 'disabled'} />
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

  async function loadEndpoints(): Promise<void> {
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

  async function toggle(endpoint: Endpoint): Promise<void> {
    setError('');
    try {
      const result = await api.updateEndpoint(endpoint.id, { enabled: !endpoint.enabled });
      setEndpoints((current) => current.map((item) => item.id === endpoint.id ? result.endpoint : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to update endpoint.');
    }
  }

  async function remove(endpoint: Endpoint): Promise<void> {
    setError('');
    try {
      await api.deleteEndpoint(endpoint.id);
      setEndpoints((current) => current.filter((item) => item.id !== endpoint.id));
      setNotice(`${endpoint.name} was deactivated. Its event history is retained.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to deactivate endpoint.');
    }
  }

  return (
    <>
      <PageHeading
        title="Endpoints"
        description="Manage the webhook destinations that receive your events."
        action={<Link to="/endpoints/new" className="inline-flex items-center justify-center rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800">Create endpoint</Link>}
      />
      {error && <Notice>{error}</Notice>}
      {notice && <div className="mb-4"><Notice success>{notice}</Notice></div>}
      <Panel>
        {loading ? <Loading /> : endpoints.length === 0 ? (
          <EmptyState>No endpoints have been created yet.</EmptyState>
        ) : (
          <div className="divide-y divide-slate-100">
            {endpoints.map((endpoint) => (
              <div key={endpoint.id} className="flex flex-col gap-4 py-5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    <h2 className="font-semibold">{endpoint.name}</h2>
                    <StatusBadge status={endpoint.enabled ? 'enabled' : 'disabled'} />
                  </div>
                  <p className="mt-2 break-all text-sm text-slate-500">{endpoint.url}</p>
                  <p className="mt-1 text-xs text-slate-400">Created {formatDate(endpoint.createdAt)}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" className="bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50" onClick={() => void toggle(endpoint)}>
                    {endpoint.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button type="button" className="bg-white text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50" onClick={() => void remove(endpoint)}>
                    Deactivate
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
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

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
            <Button type="button" onClick={() => void navigator.clipboard.writeText(secret)}>Copy secret</Button>
            <Button type="button" className="bg-slate-100 text-slate-700 hover:bg-slate-200" onClick={() => navigate('/endpoints')}>Back to endpoints</Button>
          </div>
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

const statuses: EventStatus[] = ['pending', 'processing', 'retrying', 'delivered', 'failed'];

export function EventsPage() {
  const [events, setEvents] = useState<HookEvent[]>([]);
  const [endpoints, setEndpoints] = useState<Endpoint[]>([]);
  const [status, setStatus] = useState('');
  const [eventType, setEventType] = useState('');
  const [endpointId, setEndpointId] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.endpoints().then((result) => setEndpoints(result.endpoints)).catch(() => setEndpoints([]));
  }, []);

  useEffect(() => {
    const query = new URLSearchParams({ page: String(page), limit: '20', sort: 'desc' });
    if (status) query.set('status', status);
    if (eventType.trim()) query.set('eventType', eventType.trim());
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
  }, [page, status, eventType, endpointId]);

  function changeFilter(change: () => void): void {
    setPage(1);
    change();
  }

  const endpointNames = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint.name]));

  return (
    <>
      <PageHeading title="Events" description="Inspect persisted events and their current delivery state." />
      {error && <div className="mb-4"><Notice>{error}</Notice></div>}
      <Panel>
        <div className="mb-5 grid gap-3 md:grid-cols-3">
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
        {loading ? <Loading label="Loading events…" /> : events.length === 0 ? (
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
                <Button type="button" className="bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
                <Button type="button" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

export function EventDetailsPage() {
  const { id = '' } = useParams();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.event>> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.event(id)
      .then(setData)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to load event.'))
  }, [id]);

  return (
    <>
      <PageHeading title="Event details" description="Payload, endpoint, and scheduling metadata." action={<Link to="/events" className="text-sm font-semibold text-emerald-800">← Back to events</Link>} />
      {error ? <Notice>{error}</Notice> : !data ? <Loading label="Loading event…" /> : (
        <div className="grid gap-5 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{data.event.eventType}</h2>
              <StatusBadge status={data.event.status} />
            </div>
            <dl className="mt-6 grid gap-4 sm:grid-cols-2">
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Event ID</dt><dd className="mt-1 break-all font-mono text-sm">{data.event.id}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Attempt count</dt><dd className="mt-1 text-sm">{data.event.attemptCount}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Created</dt><dd className="mt-1 text-sm">{formatDate(data.event.createdAt)}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Next attempt</dt><dd className="mt-1 text-sm">{formatDate(data.event.nextAttemptAt)}</dd></div>
            </dl>
            <h3 className="mt-8 text-sm font-semibold">Payload</h3>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs leading-6 text-emerald-100">{JSON.stringify(data.event.payload, null, 2)}</pre>
          </Panel>
          <Panel>
            <h2 className="font-semibold">Endpoint</h2>
            <p className="mt-4 text-sm font-medium">{data.endpoint.name}</p>
            <p className="mt-2 break-all text-sm text-slate-500">{data.endpoint.url}</p>
            <div className="mt-4"><StatusBadge status={data.endpoint.enabled ? 'enabled' : 'disabled'} /></div>
          </Panel>
        </div>
      )}
    </>
  );
}
