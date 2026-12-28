import { createFileRoute } from "@tanstack/react-router";

import { YouPage } from "../company/account/you-page";

export const Route = createFileRoute("/_chat/you")({ component: YouPage });
