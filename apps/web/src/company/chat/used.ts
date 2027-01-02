import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

type Tool = Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }>;
type Row = {
  item: { type: string; status?: string; input?: unknown } & Partial<Pick<Tool, "toolName">>;
};

/** What a chat worked with, by the names that its assistant uses. The last one first. */
export type Used = {
  /** Servers of tools, and services that were called by their address. */
  services: string[];
  /** Programs, and the other words that commands start with. */
  commands: string[];
  skills: string[];
  /** Of the company, by their path in its folder. */
  files: string[];
  /** What was saved in the memory. */
  saved: string[];
  /** It put a page or an app behind a link. */
  published: boolean;
};

/** Reads it from what the chat did. Each assistant writes it in its own way. */
export function usedIn(rows: readonly Row[]): Used {
  const services = new Set<string>();
  const commands = new Set<string>();
  const skills = new Set<string>();
  const files = new Set<string>();
  const saved = new Set<string>();
  let published = false;
  for (const { item } of rows) {
    if (item.status !== "completed") continue;
    if (item.type === "command_execution") {
      const command = String(item.input ?? "");
      for (const [, name = ""] of command.matchAll(/(?:^|[;|&\n(]|\blc ["'])\s*([\w.-]+)/g)) {
        commands.add(name);
      }
      published ||= /\/catalog\/publish (?!--)/.test(command); // it also reads what is there: --logs
      read(command);
    } else if (item.type === "dynamic_tool") {
      const input: Record<string, unknown> = Object(item.input ?? {});
      const name = item.toolName ?? "";
      // Claude Code: mcp__server__tool. Codex: server.tool.
      const [, server, tool] = /^(?:mcp__)?([\w-]+?)(?:__|\.)([\w-]+)$/.exec(name) ?? [];
      if (server) services.add(server);
      if (server === "memory" && tool === "remember") saved.add(String(input["text"] ?? ""));
      if (name === "execute") code(String(input["code"] ?? ""));
      else if (/^skill$/i.test(name)) skills.add(String(input["id"] ?? input["skill"] ?? ""));
      // Between quotes, since here a space is part of the name.
      else if (/^read$/i.test(name))
        read(`"${String(input["path"] ?? input["filePath"] ?? input["file_path"] ?? "")}"`);
    }
  }
  return {
    services: [...services].toReversed(),
    commands: [...commands].toReversed(),
    skills: [...skills].toReversed(),
    files: [...files].toReversed(),
    saved: [...saved].filter(Boolean).toReversed(),
    published,
  };

  /** OpenCode calls its tools from a program. */
  function code(text: string) {
    for (const [, dotted, quoted = ""] of text.matchAll(
      /\btools(?:\.([\w$]+)|\[["']([\w-]+)["']\])/g,
    )) {
      services.add(dotted ?? quoted);
    }
    for (const [, , said = ""] of text.matchAll(
      /\bmemory\.remember\(\s*\{[^}]*?\btext["']?\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g,
    )) {
      saved.add(said.replace(/\\n/g, " ").replace(/\\(.)/g, "$1"));
    }
  }

  function read(text: string) {
    for (const [, name = ""] of text.matchAll(/\/skills\/([\w-]+)\//g)) skills.add(name);
    for (const [, name = ""] of text.matchAll(/\/apis\/([\w-]+)\//g)) services.add(name);
    // With spaces only between quotes, and never a folder.
    for (const [, , quoted, plain = ""] of text.matchAll(
      /(?<![\w./:-])(?:(["'])\/company\/((?:(?!\1).)+)\1|\/company\/([^\s"'`;|&<>()*]+))/g,
    )) {
      const path = quoted ?? plain;
      if (/\.\w+$/.test(path) && !path.includes("*")) files.add(path);
    }
  }
}

/** Assistants do not take every sign in a name. */
export const sameName = (one: string, other: string) =>
  one.replace(/\W/g, "_").toLowerCase() === other.replace(/\W/g, "_").toLowerCase();
