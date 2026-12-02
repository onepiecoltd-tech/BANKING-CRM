import { createFileRoute, redirect } from "@tanstack/react-router";
export const Route = createFileRoute("/admin/assign")({
  beforeLoad: () => {
    throw redirect({ to: "/corp/assign", replace: true });
  },
});
