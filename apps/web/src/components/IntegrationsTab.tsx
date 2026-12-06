'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, supabase } from '@/lib/supabase';
import { Badge } from './LiveTab';

type ApiKey = {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

const BASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export default function IntegrationsTab() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, refresh] = useChangeVersion('api_keys');

  useEffect(() => {
    let active = true;
    supabase
      .from('api_keys')
      .select('id, name, key_prefix, created_at, last_used_at, revoked_at')
      .order('created_at', { ascending: false })
      .then(({ data }) => active && setKeys((data as ApiKey[]) ?? []));
    return () => {
      active = false;
    };
  }, [version]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const { data, error } = await supabase.rpc('create_api_key', { p_name: name });
    if (error) {
      setError(errorMessage(error));
      return;
    }
    setNewKey(data as string);
    setName('');
    refresh();
  }

  async function revoke(k: ApiKey) {
    if (!confirm(`Revoke "${k.name}"? Any software using it will stop working immediately.`)) return;
    const { error } = await supabase.rpc('revoke_api_key', { p_id: k.id });
    if (error) setError(errorMessage(error));
    refresh();
  }

  const curl = (fn: string) =>
    `curl -X POST "${BASE_URL}/rest/v1/rpc/${fn}" \\
  -H "apikey: ${PUBLISHABLE_KEY}" \\
  -H "X-Api-Key: YOUR_TC_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"p_from":"2026-11-01","p_to":"2026-11-30"}'`;

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <section className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5">
        <h2 className="text-lg font-semibold">API keys</h2>
        <p className="text-sm text-gray-600">
          Give each of your business programs its own key, so you can revoke one without affecting the others.
          Keys can only <strong>read</strong> labor and shift data.
        </p>
        <form onSubmit={create} className="flex gap-2">
          <input
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2"
            placeholder="Name, e.g. P&L system"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800">Create key</button>
        </form>
        {error && <p className="text-sm text-red-600">{error}</p>}

        {newKey && (
          <div className="rounded-lg border border-green-300 bg-green-50 p-4">
            <p className="mb-2 text-sm font-semibold text-green-900">
              Copy this key now. For security it will never be shown again.
            </p>
            <div className="flex gap-2">
              <code className="flex-1 break-all rounded bg-white px-3 py-2 font-mono text-sm">{newKey}</code>
              <button
                className="rounded-lg border border-green-400 bg-white px-3 text-sm hover:bg-green-100"
                onClick={() => navigator.clipboard.writeText(newKey)}
              >
                Copy
              </button>
            </div>
            <button className="mt-2 text-sm text-green-800 underline" onClick={() => setNewKey(null)}>
              I saved it — hide
            </button>
          </div>
        )}

        <div className="overflow-hidden rounded-lg border border-gray-200">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 bg-gray-50/70 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Key</th>
                <th className="px-4 py-2 font-medium">Last used</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {keys.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-gray-500">No API keys yet.</td>
                </tr>
              )}
              {keys.map((k) => (
                <tr key={k.id} className="border-t border-gray-100">
                  <td className="px-4 py-2 font-medium">{k.name}</td>
                  <td className="px-4 py-2 font-mono text-xs text-gray-600">{k.key_prefix}…</td>
                  <td className="px-4 py-2 text-gray-600">
                    {k.last_used_at ? new Date(k.last_used_at).toLocaleString() : 'Never'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {k.revoked_at ? (
                      <Badge color="gray">Revoked</Badge>
                    ) : (
                      <button className="rounded px-2 py-1 text-red-600 hover:bg-red-50" onClick={() => revoke(k)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-gray-200 bg-white p-5 text-sm">
        <h2 className="text-lg font-semibold">How your software connects</h2>
        <p className="text-gray-600">
          Send a <strong>POST</strong> request with two headers: <code className="rounded bg-gray-100 px-1">apikey</code>{' '}
          (the public project key below, same for everyone) and <code className="rounded bg-gray-100 px-1">X-Api-Key</code>{' '}
          (your secret <code>tc_…</code> key). Dates are <code>YYYY-MM-DD</code>. Optional{' '}
          <code className="rounded bg-gray-100 px-1">p_timezone</code> (default <code>America/New_York</code>) decides
          which day a shift belongs to; a shift counts on the day it started. Up to 366 days per request.
        </p>

        <Endpoint
          title="Labor cost by day and job site"
          fn="api_labor_summary"
          description="One row per day per job site, completed shifts only. Use this for your P&L labor line."
          fields="work_date, job_site_id, job_site_name, employees, shifts, hours, labor_cost"
          curl={curl('api_labor_summary')}
        />
        <Endpoint
          title="Individual shifts"
          fn="api_shifts"
          description="Every shift in the range, including ones still in progress (no clock-out, hours or cost yet). Use this to reconcile."
          fields="shift_id, work_date, employee_id, employee_name, job_site_id, job_site_name, clock_in_at, clock_out_at, hours, hourly_rate, labor_cost, clocked_out_on_site"
          curl={curl('api_shifts')}
        />
        <p className="text-gray-600">
          Errors come back as JSON with a <code>message</code>, e.g. <code>Invalid or revoked API key</code> (HTTP 403).
          Labor cost uses the pay rate saved on each shift; shifts by people with no rate count as $0.
        </p>
      </section>
    </div>
  );
}

function Endpoint({ title, fn, description, fields, curl }: { title: string; fn: string; description: string; fields: string; curl: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="font-semibold">{title}</h3>
        <code className="rounded bg-gray-100 px-1.5 text-xs">POST /rest/v1/rpc/{fn}</code>
      </div>
      <p className="text-gray-600">{description}</p>
      <p className="text-xs text-gray-500">Returns: {fields}</p>
      <pre className="overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs text-gray-100">{curl}</pre>
    </div>
  );
}
