import type { Metadata } from 'next';
import { EquityPage } from '@/components/trading/equity-page';

export const metadata: Metadata = { title: 'Vốn theo ngày' };

export default function Page() {
  return <EquityPage />;
}
