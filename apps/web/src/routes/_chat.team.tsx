import { createFileRoute } from "@tanstack/react-router";

import { TeamPage } from "../company/account/TeamPage";

export const Route = createFileRoute("/_chat/team")({ component: TeamPage });
