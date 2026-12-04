import { createFileRoute } from "@tanstack/react-router";
import { ChannelSettings } from "@/components/branch/ChannelSettings";

export const Route = createFileRoute("/channels")({ component: ChannelSettings });
