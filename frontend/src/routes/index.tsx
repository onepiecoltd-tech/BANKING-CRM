import { createFileRoute } from "@tanstack/react-router";
import { BranchPage } from "@/components/branch/BranchPage";

export const Route = createFileRoute("/")({
  component: BranchPage,
});
