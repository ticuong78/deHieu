import type { Metadata } from 'next';
import { ExecutionPage } from '@/components/analytics/execution-page';

export const metadata: Metadata = { title: 'Chất lượng khớp lệnh' };

export default function Page() {
  return <ExecutionPage />;
}
