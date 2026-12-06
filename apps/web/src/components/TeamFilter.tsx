'use client';

import type { Team } from '@/lib/supabase';

/** "All teams / Kitchen / Nursing…" picker. Hidden when the company has no teams. */
export default function TeamFilter({
  teams,
  value,
  onChange,
}: {
  teams: Team[];
  value: string;
  onChange: (teamId: string) => void;
}) {
  if (teams.length === 0) return null;
  return (
    <label className="text-sm font-medium">
      Team
      <select
        className="block rounded-lg border border-gray-300 bg-white px-3 py-2"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">All teams</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.members.length})
          </option>
        ))}
      </select>
    </label>
  );
}
