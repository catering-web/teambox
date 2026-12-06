import type { Metadata } from 'next';

import GetApp from '@/components/GetApp';

export const metadata: Metadata = { title: 'Get the TeamBox app' };

export default function GetAppPage() {
  return <GetApp />;
}
