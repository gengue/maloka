import { createFileRoute } from "@tanstack/react-router";

import { TeamPage } from "../company/account/team-page";

export const Route = createFileRoute("/_chat/team")({ component: TeamPage });
