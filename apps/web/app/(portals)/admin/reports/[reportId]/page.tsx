import { PortalBoundary } from "@/components/layouts/portal-boundary";
import { AdminReportCaseView } from "@/features/admin";

export const metadata = { title: "Report | Admin" };

export default async function AdminReportCasePage({ params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return <PortalBoundary><AdminReportCaseView key={reportId} reportId={reportId} /></PortalBoundary>;
}
