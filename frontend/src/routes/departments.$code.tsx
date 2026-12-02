import { createFileRoute, notFound } from "@tanstack/react-router";
import { DepartmentWorkspace } from "@/components/branch/DepartmentWorkspace";
import { isOffice } from "@/lib/departments";
export const Route = createFileRoute("/departments/$code")({
  component: function DepartmentRoute() {
    const { code } = Route.useParams();
    if (!isOffice(code)) throw notFound();
    return <DepartmentWorkspace key={code} code={code} />;
  },
});
