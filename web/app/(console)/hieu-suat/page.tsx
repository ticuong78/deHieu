import type { Metadata } from 'next';
import { PerformancePage } from '@/components/analytics/performance-page';

export const metadata: Metadata = { title: 'Hiệu suất' };

export default function Page() {
  return <PerformancePage />;
}
