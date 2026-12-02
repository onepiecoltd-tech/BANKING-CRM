import { createFileRoute } from "@tanstack/react-router";
import { AssignPage } from "@/components/pages/admin/AssignPage";

export const Route = createFileRoute("/corp/assign")({ component: AssignPage });
