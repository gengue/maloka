import { createFileRoute } from "@tanstack/react-router";

import { FilesPage } from "../company/files/FilesPage";

export const Route = createFileRoute("/_chat/files")({ component: FilesPage });
