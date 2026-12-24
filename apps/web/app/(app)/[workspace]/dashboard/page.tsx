import type { Metadata } from 'next';
import { DashboardView } from '../../../../components/dashboard-view';

export const metadata: Metadata = { title: 'Dashboard · Thrustq' };

/** The charts a person kept from Insights (#711). */
export default async function DashboardPage({ params }: PageProps<'/[workspace]/dashboard'>) {
  const { workspace } = await params;
  return <DashboardView workspace={workspace} />;
}
