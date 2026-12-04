import { createFileRoute } from "@tanstack/react-router";
import { CorpConversationsPage } from "@/components/pages/corp/CorpConversationsPage";

export const Route = createFileRoute("/corp/conversations")({
  validateSearch: (s: Record<string, unknown>): { customer?: string; campaign?: number } => ({ campaign: Number.isInteger(Number(s.campaign)) && Number(s.campaign)>0 ? Number(s.campaign) : undefined, customer: typeof s.customer === "string" ? s.customer : undefined }),
  component: function CorpConversationsRoute() {
    const { customer, campaign } = Route.useSearch();
    return <CorpConversationsPage customerId={customer} campaign={campaign} />;
  },
});
