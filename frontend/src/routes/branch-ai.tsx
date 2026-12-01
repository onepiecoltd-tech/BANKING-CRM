import { createFileRoute } from "@tanstack/react-router";
import { BranchAI } from "@/components/branch/BranchAI";

export const Route = createFileRoute("/branch-ai")({
  component: BranchAI,
});
