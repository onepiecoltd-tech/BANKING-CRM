import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/corp/settings")({
  beforeLoad: () => { throw redirect({ to: "/settings", replace: true }); },
});
