import type { Metadata } from 'next';
import { CapitalPage } from '@/components/analytics/capital-page';

export const metadata: Metadata = { title: 'Vốn & rủi ro' };

export default function Page() {
  return <CapitalPage />;
}
