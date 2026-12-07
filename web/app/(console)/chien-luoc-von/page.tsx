import type { Metadata } from 'next';
import { StrategyPage } from '@/components/analytics/strategy-page';

export const metadata: Metadata = { title: 'Chiến lược vốn' };

export default function Page() {
  return <StrategyPage />;
}
