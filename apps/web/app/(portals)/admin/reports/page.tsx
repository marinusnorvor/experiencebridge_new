import { PortalBoundary } from "@/components/layouts/portal-boundary";
import { AdminReportsView } from "@/features/admin";

export const metadata = { title: "Reports | Admin" };

export default function AdminReportsPage() {
  return <PortalBoundary><AdminReportsView /></PortalBoundary>;
}
