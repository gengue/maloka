import { createFileRoute } from "@tanstack/react-router";

import { AutomationsPage } from "../company/automations/automations-page";

export const Route = createFileRoute("/_chat/automations")({ component: AutomationsPage });
