import { createFileRoute } from "@tanstack/react-router";

import { YouPage } from "../company/account/YouPage";

export const Route = createFileRoute("/_chat/you")({ component: YouPage });
