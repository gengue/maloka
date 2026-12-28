import { createFileRoute } from "@tanstack/react-router";

import { SkillsPage } from "../company/catalog/skills-page";

export const Route = createFileRoute("/_chat/skills")({ component: SkillsPage });
