import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "../company/files/library-page";

export const Route = createFileRoute("/_chat/library")({ component: LibraryPage });
