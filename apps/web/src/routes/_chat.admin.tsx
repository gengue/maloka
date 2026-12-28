import { createFileRoute } from "@tanstack/react-router";

import { AdminPage } from "../company/admin/admin-page";

export const Route = createFileRoute("/_chat/admin")({ component: AdminPage });
