// The company chooses who answers: OpenRouter, others in their own language, its own server, or nobody, each person with their own
// account. Also in Chrome. The providers are those of providers.ts. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, inside, login, pageFor, shot, sql, t3For, until } from "./client.ts";

const ana = await login("ana@example.test"), bruno = await login("bruno@example.test");
for (const who of [ana, bruno]) await who.api("me", "PATCH", { mode: "simple" });
sql("delete from settings where key in ('provider', 'prices', 'start') or key like 'models:%'; delete from spend_limits");
const id = sql("select id from users where email = 'bruno@example.test'");
const his = t3For(bruno.cookie), hers = t3For(ana.cookie);
await Promise.all([his.online, hers.online]);
const asked = async (kind: string) => (await (await fetch(`http://localhost:${process.env.OUTSIDE_PORT ?? 48184}/direct/asked`)).json()).filter((one) => one.kind === kind);
const change = (body: object) => ana.api("admin/provider", "PUT", body);
const seen = (model: string) => until(() => !inside(id, `grep -c '"${model}"' /catalog/opencode.json`).startsWith("exit"), 30);
const paid = () => sql("select model || ' ' || round(usd * 1000000) from usage where usd > 0 order by id").split("\n").filter(Boolean);
const tasks = async () => (await call(bruno, "scheduledTasks.subscribe")).values[0].tasks;

const OLD = "openrouter/deepseek/deepseek-v4.1-flash";
await call(bruno, "scheduledTasks.upsert", { id: "tides", title: "Tides", prompt: "The tides", enabled: true, projectId: "work", schedule: { type: "fixed_time", timeOfDay: "08:00" }, workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: { instanceId: "opencode", model: OLD } });
await call(bruno, "scheduledTasks.upsert", { id: "own", title: "Own", prompt: "x", enabled: false, projectId: "work", schedule: { type: "fixed_time", timeOfDay: "08:00" }, workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: { instanceId: "codex", model: "gpt-6.1-sol" } });
const first = await his.ask("before the change");
check("with OpenRouter, as always", first.text.includes("ECHO before the change"), first);

check("only administrators choose", (await bruno.api("admin/provider", "PUT", { kind: "none" })).status === 403);
check("a key that is not good changes nothing", (await change({ kind: "openai", key: "bad", models: ["wave-large"] })).status === 400 && (await ana.api("admin/models")).body.provider.kind === "openrouter");

const PRICES = { openai: 2280, anthropic: 2330, google: 2280, custom: 3000 };
const own = { url: "http://llm:8090/direct/own/v1", prices: { "local/thing:7b": { input: 2, output: 10 } } };
for (const [kind, model, more, path] of [["openai", "wave-large", {}, "v1/responses"], ["anthropic", "reef-large", {}, "v1/messages"], ["google", "dune-large", {}, "v1beta/models/dune-large:streamGenerateContent"], ["custom", "local/thing:7b", own, "v1/chat/completions"]] as const) {
  const { prices: _, ...where } = { prices: 0, ...more };
  const look = await ana.api("admin/provider", "POST", { kind, key: "good-key", ...where });
  check(`${kind}: what it offers, with prices where they are known`, look.body.offered?.some((one) => one.id === model && one.input === (kind === "custom" ? null : 2)) && !look.body.offered.some((one) => /unpriced|embedding/.test(one.id)), look);
  const changed = await change({ kind, key: "good-key", models: [model], ...more });
  check(`${kind}: it is chosen`, changed.status === 204, changed);
  check(`${kind}: the automation of before has its model, and the person's own stays`, await until(async () => { const all = await tasks(); return all.find((t) => t.id === "tides").modelSelection.model === `company/${model}` && all.find((t) => t.id === "own").modelSelection.model === "gpt-6.1-sol"; }, 20), (await tasks()).map((t) => t.modelSelection));
  await seen(model);
  sql("delete from usage");
  let answer = await his.ask(`hello ${kind}`, undefined);
  answer = answer.error === undefined ? answer : answer;
  check(`${kind}: an old model says that it is not there any more`, answer.error !== undefined, answer);
  const start = async (text: string, thread?: string) => {
    const at = thread ?? (await his.client.start(text, `company/${model}`));
    if (thread) await his.client.send(thread, text, `company/${model}`);
    let last: any;
    const stop = his.client.thread(at, (c) => (last = c));
    await until(() => last && !last.working && (last.error !== undefined || last.messages.at(-1)?.role === "assistant" && last.messages.some((m) => m.text === text)), 40);
    stop();
    return { id: at, text: last?.messages.at(-1)?.text, error: last?.error };
  };
  answer = await start(`hello ${kind}`);
  check(`${kind}: it answers`, answer.text?.includes(`ECHO hello ${kind}`), answer);
  const again = await start(`CALL bash {"command":"echo tide-$((40+2))","description":"x"}`, answer.id);
  check(`${kind}: it uses a tool, and goes on with what that said`, again.text?.includes("DONE") && again.text.includes("tide-42"), again);
  const old = await start(`and now ${kind}`, first.id);
  check(`${kind}: a chat of before goes on with it`, old.text?.includes(`ECHO and now ${kind}`), old);
  const calls = await asked(kind === "custom" ? "own" : kind);
  check(`${kind}: in its own language`, calls.length >= 4 && calls.every((one) => one.path === path) && (kind !== "openai" || calls.every((one) => one.body.store === false)), calls.map((one) => one.path));
  check(`${kind}: each call counts with its price`, await until(() => paid().length >= 4, 10) && paid().every((one) => one === `${model} ${PRICES[kind]}`), paid());
}

const thinks = await ana.api("admin/models");
check("the key is nowhere to be read", !JSON.stringify(thinks.body).includes("good-key") && !sql("select value from settings where key = 'provider'").includes("good-key") && thinks.body.provider.key === true, thinks.body.provider);
check("nor does it go to another address", (await ana.api("admin/provider", "POST", { kind: "custom", url: "http://llm:8090/direct/openai/v1" })).status === 400);

await change({ kind: "openai", key: "good-key", models: ["wave-large", "gpt-6.1-sol"] });
const offers = async () => (await call(ana, "server.getConfig").catch(() => null))?.exit?.value?.providers.find((one) => one.instanceId === "opencode");
const sol = async () => (await offers().catch(() => null))?.models.find((one) => one.slug === "company/gpt-6.1-sol");
check("of a model that OpenCode knows, one can choose how much it thinks", await until(async () => JSON.stringify(await sol())?.includes('"high"'), 30), await sol());
const team = (await ana.api("admin/people")).body.groups.length ? null : await ana.api("admin/groups", "POST", { name: "Reef" });
if (team) {
  const reef = async () => (await ana.api("admin/people")).body.groups.find((one) => one.name === "Reef");
  const id = (await reef()).id;
  await sql(`update groups set models = '{openai/earlier}' where id = ${id}`);
  const chosen = await ana.api(`admin/groups/${id}`, "PATCH", { models: ["wave-large"] });
  check("a team gets models of the new provider, and keeps the earlier ones for later", chosen.status < 300 && String((await reef()).models) === "wave-large,openai/earlier", [chosen, await reef()]);
  check("but no others", (await ana.api(`admin/groups/${id}`, "PATCH", { models: ["wave-large", "openai/x"] })).status === 400);
}
// Memory by meaning, with a provider that has it.
await bruno.api("notes", "POST", { text: "The ferry leaves at nine" });
check("notes are found by their meaning with its own model", await until(() => sql("select count(*) from notes where meaning is not null and meaning_by = 'text-embedding-3-small'") !== "0", 15), sql("select text, meaning_by, meaning is null from notes"));

// Now a person changes it in the page.
const browser = await chromium.launch({ channel: "chrome" });
const page = await pageFor(browser, ana, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: process.env.OUT ? 2 : 1 });
const wrong: string[] = [];
page.on("pageerror", (error) => wrong.push(error.message));
page.setDefaultTimeout(20_000);
const dialog = page.getByRole("dialog"), click = (at: { getByRole: typeof page.getByRole }, name: string) => at.getByRole("button", { name, exact: true }).click();
const choose = async (name: string) => { await dialog.getByRole("combobox").click(); await page.getByRole("option", { name }).click(); };
await page.goto(`${APP}/admin#models`);
await page.getByText("wave large").first().waitFor();
await shot(page, "1-models");
await click(page, "Change");
await choose("Anthropic");
await dialog.getByLabel("Key").fill("good-key");
await shot(page, "2-provider");
await click(dialog, "Next");
await dialog.getByText("reef small").click();
await shot(page, "3-choose");
await click(dialog, "Save");
await dialog.waitFor({ state: "detached" });
check("in the page: another provider", await page.getByText("reef small").first().waitFor().then(() => true) && (await ana.api("admin/models")).body.provider.kind === "anthropic");
await click(page, "Change");
await choose("Another address");
await dialog.getByLabel("Address").fill(own.url);
await dialog.getByLabel("Key").fill("good-key");
await click(dialog, "Next");
await dialog.getByText("local/other").click();
await dialog.getByLabel("local/other, input").fill("1.5");
await shot(page, "4-prices");
await click(dialog, "Save");
await dialog.waitFor({ state: "detached" });
const custom = (await ana.api("admin/models")).body;
check("in the page: an address of the company's own, with prices", custom.provider.url === own.url && custom.offered.find((one) => one.id === "local/other")?.input === 1.5, custom);
await shot(page, "5-own");
await click(page, "Change");
await choose("Nobody");
await shot(page, "6-nobody");
await click(dialog, "Save");
await dialog.waitFor({ state: "detached" });
await page.getByText("Off: chat apps").waitFor();
await shot(page, "7-off");
check("Teams needs no models", Array.isArray((await ana.api("admin/people")).body.models));
check("in the page: nobody", (await ana.api("me")).body.ai === false && (await ana.api("admin/models")).body.provider.kind === "none");
check("then nothing is asked for in the company's name", (await ana.api("catalog/draft", "POST", { text: "tides" })).status === 409 && (await bruno.api("main", "POST", {})).status === 409);
check("and the company's assistant is off, with no models", await until(async () => { const now = await offers().catch(() => null); return now && !now.enabled && now.models.length === 0; }, 30), await offers());
check("and the assistant offers no model of the company's", await until(() => !inside(id, "cat /catalog/opencode.json").includes('"model"'), 20), inside(id, "cat /catalog/opencode.json"));
// Not Ana: 1-basic gave her an assistant of her own.
const hisPage = await pageFor(browser, bruno);
await hisPage.goto(APP);
check("who has no account is sent to connect one", await hisPage.getByRole("link", { name: "Connect your AI account" }).or(hisPage.getByRole("button", { name: "Connect your AI account" })).waitFor().then(() => true, () => false));
await shot(hisPage, "8-connect");
await hisPage.getByText("Connect your AI account").click();
await hisPage.getByRole("heading", { name: "AI accounts" }).first().waitFor();
await shot(hisPage, "9-accounts");
await page.goto(`${APP}/admin#chat-apps`);
await page.getByText("Off until the company has a").waitFor();
await shot(page, "10-chat-apps");

check("and back to OpenRouter, with the models of before", (await change({ kind: "openrouter", models: ["deepseek/deepseek-v4.1-flash"] })).status === 204);
await seen("openrouter/deepseek/deepseek-v4.1-flash");
const last = await his.ask("as always", first.id);
check("where the first chat goes on", last.text.includes("ECHO as always"), last);
check("the page had no errors", wrong.length === 0, wrong);
await browser.close();
sql("delete from settings where key = 'provider'");
for (const one of ["tides", "own"]) await call(bruno, "scheduledTasks.delete", { id: one });
his.client.close(); hers.client.close();
process.exit();
