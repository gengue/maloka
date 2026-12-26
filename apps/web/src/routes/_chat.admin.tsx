import { createFileRoute } from "@tanstack/react-router";

import { AdminPage } from "../company/admin/AdminPage";

export const Route = createFileRoute("/_chat/admin")({ component: AdminPage });
