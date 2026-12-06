'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState, type FormEvent } from 'react';

import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, supabase, type Site } from '@/lib/supabase';
import { Badge } from './LiveTab';

const MapView = dynamic(() => import('./MapView'), { ssr: false });

type Draft = { id?: string; name: string; address: string; lat: number | null; lng: number | null; radius_m: number };
const EMPTY: Draft = { name: '', address: '', lat: null, lng: null, radius_m: 150 };

async function fetchSites(): Promise<Site[]> {
  const { data } = await supabase.from('job_sites').select('*').order('name');
  return (data as Site[]) ?? [];
}

export default function SitesTab() {
  const [sites, setSites] = useState<Site[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Re-fetch live when any manager changes a job site.
  const [version, load] = useChangeVersion('job_sites');

  useEffect(() => {
    let active = true;
    fetchSites().then((s) => active && setSites(s));
    return () => {
      active = false;
    };
  }, [version]);

  async function findAddress() {
    if (!draft.address.trim()) return;
    setError(null);
    try {
      // Free address lookup from OpenStreetMap (light use only).
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(draft.address)}`,
      );
      const results: { lat: string; lon: string; display_name: string }[] = await res.json();
      if (!results.length) {
        setError('Address not found. Try adding the city and state, or click the map instead.');
        return;
      }
      const lat = Number(results[0].lat);
      const lng = Number(results[0].lon);
      setDraft((d) => ({ ...d, lat, lng }));
      setFocus({ lat, lng });
    } catch {
      setError('Address lookup failed. Click the map to place the site instead.');
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (draft.lat == null || draft.lng == null) {
      setError('Set the location: search the address or click on the map.');
      return;
    }
    setBusy(true);
    setError(null);
    const row = {
      name: draft.name.trim(),
      address: draft.address.trim() || null,
      lat: draft.lat,
      lng: draft.lng,
      radius_m: draft.radius_m,
    };
    const { error } = draft.id
      ? await supabase.from('job_sites').update(row).eq('id', draft.id)
      : await supabase.from('job_sites').insert(row);
    setBusy(false);
    if (error) {
      setError(errorMessage(error));
      return;
    }
    setDraft(EMPTY);
    load();
  }

  async function toggleActive(site: Site) {
    const { error } = await supabase.from('job_sites').update({ active: !site.active }).eq('id', site.id);
    if (error) setError(errorMessage(error));
    load();
  }

  async function remove(site: Site) {
    if (!confirm(`Delete "${site.name}"? Past timesheets keep their hours but lose the site name.`)) return;
    const { error } = await supabase.from('job_sites').delete().eq('id', site.id);
    if (error) setError(errorMessage(error));
    if (draft.id === site.id) setDraft(EMPTY);
    load();
  }

  const input = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 outline-none focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[360px_1fr]">
      <div className="flex flex-col gap-6">
        <form onSubmit={save} className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="text-lg font-semibold">{draft.id ? 'Edit job site' : 'Add a job site'}</h2>
          <label className="text-sm font-medium">
            Name
            <input className={input} required placeholder="e.g. Main kitchen" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="text-sm font-medium">
            Address
            <div className="flex gap-2">
              <input
                className={input}
                placeholder="Street, city, state"
                value={draft.address}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    findAddress();
                  }
                }}
              />
              <button type="button" onClick={findAddress} className="rounded-lg border border-gray-300 px-3 hover:bg-gray-50">
                Find
              </button>
            </div>
          </label>
          <p className="text-xs text-gray-500">
            {draft.lat == null ? 'Or click on the map to place the site.' : 'Click the map to fine-tune the exact spot.'}
          </p>
          <label className="text-sm font-medium">
            Geofence radius: {draft.radius_m} m ({Math.round(draft.radius_m * 3.281)} ft)
            <input
              type="range"
              min={25}
              max={1000}
              step={25}
              value={draft.radius_m}
              onChange={(e) => setDraft({ ...draft, radius_m: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="flex-1 rounded-md bg-gray-900 text-sm px-4 py-2 font-medium text-white hover:bg-gray-800 disabled:opacity-60">
              {draft.id ? 'Save changes' : 'Add job site'}
            </button>
            {(draft.id || draft.lat != null) && (
              <button type="button" onClick={() => setDraft(EMPTY)} className="rounded-lg border border-gray-300 px-4 py-2 hover:bg-gray-50">
                Cancel
              </button>
            )}
          </div>
        </form>

        <div className="rounded-lg border border-gray-200 bg-white">
          {sites.length === 0 && <p className="p-5 text-sm text-gray-500">No job sites yet. Add your first one above.</p>}
          {sites.map((s) => (
            <div key={s.id} className="flex items-center gap-3 border-b border-gray-100 p-4 last:border-0">
              <button className="flex-1 text-left" onClick={() => setFocus({ lat: s.lat, lng: s.lng })}>
                <div className="font-medium">{s.name}</div>
                <div className="text-xs text-gray-500">
                  {s.address || `${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}`} · {s.radius_m} m
                </div>
              </button>
              {!s.active && <Badge color="gray">Inactive</Badge>}
              <div className="flex gap-1 text-xs">
                <button
                  className="rounded px-2 py-1 text-blue-600 hover:bg-blue-50"
                  onClick={() => {
                    setDraft({ id: s.id, name: s.name, address: s.address ?? '', lat: s.lat, lng: s.lng, radius_m: s.radius_m });
                    setFocus({ lat: s.lat, lng: s.lng });
                  }}
                >
                  Edit
                </button>
                <button className="rounded px-2 py-1 text-gray-600 hover:bg-gray-100" onClick={() => toggleActive(s)}>
                  {s.active ? 'Disable' : 'Enable'}
                </button>
                <button className="rounded px-2 py-1 text-red-600 hover:bg-red-50" onClick={() => remove(s)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <MapView
        sites={sites.filter((s) => s.id !== draft.id)}
        draft={draft.lat != null && draft.lng != null ? { lat: draft.lat, lng: draft.lng, radius_m: draft.radius_m } : null}
        onPick={(lat, lng) => setDraft((d) => ({ ...d, lat, lng }))}
        focus={focus}
        className="h-[640px] w-full rounded-lg border border-gray-300"
      />
    </div>
  );
}
