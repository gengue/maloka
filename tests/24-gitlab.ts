// A company's own GitLab, in Chrome: an administrator adds it, someone signs in, and git, glab and T3 Code's own pages work with it.
// Needs tests/compose.yaml, after 5-company.ts. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, docker, environment, login, pageFor, shot, t3For, until, type Person } from "./client.ts";

const site = "https://git.example.test", branch = `high-tide-${Date.now()}`;
const folder = `tables-${Date.now()}`; // T3 Code remembers for a minute that a folder had no repository
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const clean = async () => { for (const c of (await ana.api("admin/connectors")).body) if (/GitLab/.test(c.title)) await ana.api(`admin/connectors/${c.id}`, "DELETE"); };
await clean();
const browser = await chromium.launch({ channel: "chrome", args: [`--host-resolver-rules=MAP git.example.test:443 127.0.0.1:${process.env.GITLAB_PORT ?? 48188}`] });
const open = async (who: Person, path: string) => {
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 860 }, ignoreHTTPSErrors: true });
  page.on("dialog", (d) => d.accept());
  await page.goto(`${APP}/${path}`);
  return page;
};

// The administrator.
await ana.api("me", "PATCH", { mode: "simple" });
const page = await open(ana, "admin#integrations");
const dialog = page.locator("[role=dialog]:not([data-type])"), offer = (name) => page.getByRole("button", { name });
await offer(/^GitLab Read and change/).click();
const address = dialog.getByLabel("Address", { exact: true });
check("the tools of GitLab ask only for an address, and gitlab.com is there", await address.inputValue() === "https://gitlab.com" && await dialog.getByLabel("Client ID").count() === 0);
await shot(page, "1-tools");
await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
await offer(/^GitLab \(glab\)/).click();
check("glab says where to make the application", await dialog.locator("input").evaluateAll((all: HTMLInputElement[]) => all.map((one) => one.value).join()).then((said) => said.includes("/connected")) || (await dialog.innerText()).includes("/connected"), await dialog.innerHTML());
await address.fill(`${site}/`);
await dialog.getByLabel("Client ID").fill("app-id");
await dialog.getByLabel("Client secret").fill("app-secret");
await shot(page, "2-own");
await dialog.getByRole("button", { name: "Add", exact: true }).click();
await dialog.waitFor({ state: "detached" });
check("the company's own GitLab is in use", await page.getByText("Nobody connected yet").first().waitFor().then(() => true));
await shot(page, "3-in-use");

// The person.
await bruno.api("me", "PATCH", { mode: "simple" });
const his = await open(bruno, "skills#connections");
await his.getByText("GitLab (glab)").first().waitFor();
await shot(his, "4-connect");
await his.getByRole("listitem").filter({ hasText: "GitLab (glab)" }).getByRole("button", { name: "Connect" }).first().click();
await his.getByRole("link", { name: "Authorize" }).click();
await his.waitForURL(`${APP}/**`);
check("someone signs in with their own account", (await bruno.api("connectors")).body.some((c) => c.title === "GitLab (glab)" && c.ready) && !(await ana.api("connectors")).body.some((c) => c.title === "GitLab (glab)" && c.ready));
await shot(his, "5-connected");

// The environment starts again by itself, as soon as nothing works in it.
const starts = async (ready) => { for (let i = 0; i < 60; i++) { try { if (ready(docker("exec", environment(id.bruno), "env"))) return; } catch {} await new Promise((r) => setTimeout(r, 1000)); } throw new Error("it did not start again"); };
await starts((env) => env.includes("GITLAB_HOST=git.example.test"));
const chat = t3For(bruno.cookie); await chat.online;
// OpenCode knows GitLab's own models, and would offer them with the token that is for glab.
const offered = async (instance: string) => (await call(bruno, "server.getConfig").catch(() => null))?.exit?.value?.providers.find((one) => one.instanceId === instance)?.models.map((one) => one.slug) ?? [];
check("the token of a connection brings no models", await until(async () => (await offered("opencode")).length > 0, 60) && (await offered("opencode")).every((one) => one.startsWith("openrouter/")), await offered("opencode"));
await chat.client.addAssistant("tidal", "opencode");
check("nor to an assistant that the person adds", await until(async () => (await offered("tidal")).length > 0, 60) && !(await offered("tidal")).some((one) => one.startsWith("gitlab/")), await offered("tidal"));
await chat.client.removeAssistant("tidal"); // 32-providers needs someone without an account
const run = async (command: string) => (await chat.ask(`CALL shell ${JSON.stringify({ command, description: "x" })}`)).text;
const cloned = await run(`cd ~/work && git clone -q git@git.example.test:tides/tables.git ${folder} && ls ${folder}/skills`);
check("the assistant clones it, also with the address for SSH", cloned.includes("tide"), cloned);
const pushed = await run(`cd ~/work/${folder} && git checkout -q -b ${branch} && echo high > tide.txt && git add . && git -c user.name=Bruno -c user.email=bruno@example.test commit -qm 'High tide' && git push -q -u origin ${branch} && glab mr create --title 'High tide' --description 'It rises.' --yes 2>&1`);
check("and opens a merge request with glab", pushed.includes("/merge_requests/"), pushed);
const status = await run("glab auth status 2>&1; env | grep -c gitlab-key-of; grep -rl gitlab-key-of ~/.config ~/work /catalog 2>/dev/null; echo end");
check("glab knows who it is, and the key is nowhere in there", /as bruno/.test(status) && !status.includes("gitlab-key-of") && /\n0\s+end/.test(status), status);

// T3 Code's own pages, for people who write code.
const made = await chat.fetch("/api/projects/mutate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "project.create", commandId: crypto.randomUUID(), projectId: folder, title: "tables", workspaceRoot: `/home/node/work/${folder}`, createdAt: new Date().toISOString() }) });
check("the repository is a project", made.ok, made.status);
await bruno.api("me", "PATCH", { mode: "advanced" });
await his.goto(`${APP}/settings/source-control`);
check("T3 Code sees the sign-in", await his.getByText(/^Authenticated as/).first().waitFor().then(() => true, () => false), (await his.locator("body").innerText()).split("Source control providers").pop());
await shot(his, "6-settings");
await his.goto(`${APP}/pull-requests`);
check("and lists the merge requests", await his.getByRole("main").getByText("High tide").first().waitFor().then(() => true, () => false), await his.getByRole("main").innerText());
await shot(his, "7-requests");
await his.getByRole("main").getByText("High tide").first().click();
check("and shows one", await his.getByText("It rises.").first().waitFor().then(() => true, () => false));
await shot(his, "8-request");

// Skills come from there too.
await bruno.api("me", "PATCH", { mode: "simple" });
const from = (who: Person) => fetch(`${APP}/company/catalog/found?from=${encodeURIComponent(`${site}/tides/tables/-/tree/main/skills`)}`, { method: "POST", headers: { cookie: who.cookie } });
const found = await from(bruno);
check("skills are read from it, by who has access", found.ok && (await found.text()).includes('"Tide"') && !(await from(ana)).ok, found.status);

await clean();
await starts((env) => !env.includes("GITLAB_HOST"));
const after = await run(`cd ~/work/${folder} && git ls-remote origin 2>&1 | head -3; rm -rf ~/work/${folder}`);
check("once removed, nothing gets in", !after.includes("refs/heads"), after);
await browser.close(); process.exit();
