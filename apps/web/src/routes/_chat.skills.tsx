import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "../company/catalog/SkillsPage";

export const Route = createFileRoute("/_chat/skills")({ component: SkillsPage });
