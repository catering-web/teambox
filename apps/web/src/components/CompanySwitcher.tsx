'use client';

/**
 * Company name at the top. With several companies, every company is shown
 * side by side, so switching is a single tap. "+" joins or starts another.
 */
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';

import type { MyCompany } from '@/lib/supabase';
import CompanySetup from './CompanySetup';

export default function CompanySwitcher({
  companies,
  onSwitch,
  onChanged,
}: {
  companies: MyCompany[];
  onSwitch: (companyId: string) => void;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <>
      <div className="flex min-w-0 items-center gap-1">
        {companies.length === 1 ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-gray-900 text-xs font-bold text-white">
              {companies[0].name.slice(0, 1).toUpperCase()}
            </span>
            <span className="truncate text-sm font-semibold">{companies[0].name}</span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 rounded-lg bg-gray-100 p-0.5">
            {companies.map((c) => (
              <button
                key={c.id}
                onClick={() => !c.is_current && onSwitch(c.id)}
                className={`relative min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                  c.is_current ? 'bg-white text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-500 hover:text-gray-800'
                }`}
                title={c.is_current ? c.name : `Switch to ${c.name}`}
              >
                {c.name}
                {!c.is_current && c.unread > 0 && (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-red-600" aria-label="New notifications" />
                )}
              </button>
            ))}
          </div>
        )}
        <button
          onClick={() => setAdding(true)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-900"
          title="Join or start another company"
        >
          <Plus size={16} />
        </button>
      </div>

      {/* Drawn at page level so the side menu can't put it under the map. */}
      {adding &&
        createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/40 p-4" onClick={() => setAdding(false)}>
          <div className="w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <CompanySetup
              compact
              onDone={() => {
                setAdding(false);
                onChanged();
              }}
              onCancel={() => setAdding(false)}
            />
          </div>
        </div>,
          document.body,
        )}
    </>
  );
}
