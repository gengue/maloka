import { createFileRoute } from "@tanstack/react-router";

import { FilesPage } from "../company/files/files-page";

export const Route = createFileRoute("/_chat/files")({ component: FilesPage });
