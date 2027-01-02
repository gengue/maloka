// A person's other computer: allowing it there, a chat that works on it from a browser, and everything that cuts it. The computer is a
// container with T3 Code and the desktop app's own line; only the window is Chrome with a stand-in for the app.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { APP, check, docker, login, pageFor, PREFIX, shot, sql, wait } from "./client.ts";

const desktop = path.join(import.meta.dirname, "../apps/desktop");
if (!fs.existsSync(path.join(desktop, "node_modules/ws"))) execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--silent"], { cwd: desktop });
const { call } = await import("../apps/desktop/line.ts");

const PORT = Number(process.env.LAPTOP_PORT ?? 48199), TOKEN = "b".repeat(64), laptop = `${PREFIX}-laptop`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "maloka-laptop-"));
const clean = () => { try { docker("rm", "-fv", laptop); } catch {} fs.rmSync(home, { recursive: true, force: true }); };
clean();
process.on("exit", clean);

const ana = await login("ana@example.test");
sql("delete from settings where key = 'own-computers'");
await ana.api("me", "PATCH", { mode: "simple" });
const browser = await chromium.launch({ channel: "chrome" });

// ---- The computer ----
const local = `http://127.0.0.1:${PORT}/`;
let line: ReturnType<typeof call> | undefined, key = "", refused: boolean | undefined;
const kind = "urn:ietf:params:oauth";
const exchange = (token: string) =>
  fetch(`${local}oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: token,
    subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` }) }).then((r) => r.json()).then((r) => r.access_token as string);
const mutate = (access: string, what: string, body: object) =>
  fetch(`${local}api/${what}`, { method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const scopes = ["orchestration:read", "orchestration:operate", "settings:write", "terminal:read", "terminal:operate", "filesystem:read", "filesystem:write", "access:read", "diagnostics:read", "preview:operate", "providers:manage", "source-control:write"];

/** What apps/desktop/main.ts does with the same words, in a container. */
async function start({ pass, files, settings, remote }: { pass: string; files: Record<string, string>; settings: Record<string, unknown>; remote: boolean }) {
  const catalog = path.join(home, "catalog");
  const inside = (text: string) => text.replaceAll("{catalog}", "/catalog").replaceAll("{work}", "/home/node/Maloka").replaceAll(APP, "http://platform:8080");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(catalog, name)), { recursive: true });
    fs.writeFileSync(path.join(catalog, name), inside(text));
  }
  if (!docker("ps", "-q", "--filter", `name=^${laptop}$`).trim()) {
    const t3: any = {};
    for (const [name, value] of Object.entries(settings)) {
      const steps = name.split("."), last = steps.pop()!;
      steps.reduce((at, step) => (at[step] ??= {}), t3)[last] = value;
    }
    const image = docker("inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", `${PREFIX}-platform-1`).match(/^ENVIRONMENT_IMAGES=([^,\n]+)/m)![1]!;
    const child = spawn("docker", ["run", "-i", "--name", laptop, "--network", `${PREFIX}_main`, "-p", `127.0.0.1:${PORT}:${PORT}`, "-v", `${catalog}:/catalog:ro`,
      "-e", `OPENROUTER_API_KEY=${pass}`, "-e", "OPENCODE_CONFIG_DIR=/catalog", "-e", `SETTINGS=${JSON.stringify(t3)}`, image, "sh", "-c",
      'mkdir -p Maloka .t3/userdata && touch Maloka/.memory.md && printf %s "$SETTINGS" > .t3/userdata/settings.json && cd Maloka && exec t3 --bootstrap-fd 0'], { stdio: ["pipe", "ignore", "ignore"] });
    child.stdin.end(JSON.stringify({ mode: "desktop", noBrowser: true, port: PORT, t3Home: "/home/node/.t3", host: "0.0.0.0", desktopBootstrapToken: TOKEN, tailscaleServeEnabled: false, tailscaleServePort: 443 }) + "\n");
  }
  if (!(await wait(() => fetch(`${local}.well-known/t3/environment`).then((r) => r.ok, () => false)))) throw new Error("T3 Code did not start");
  const known = { id: "this-computer", label: "This computer", runningDistro: null, httpBaseUrl: local, wsBaseUrl: local.replace("http", "ws"), bootstrapToken: TOKEN };
  if (own) return known; // asked again, it only renews the files
  const first = await exchange(TOKEN);
  await mutate(first, "projects/mutate", { type: "project.create", commandId: crypto.randomUUID(), projectId: "work", title: "Maloka", workspaceRoot: "/home/node/Maloka" });
  own = await exchange((await mutate(first, "auth/pairing-token", { scopes: [...scopes, "access:write"] })).credential); // the page trades the token again, which ends the first
  hasStarted();
  if (remote) await serve(true);
  return known;
}
let own: string | undefined;
let hasStarted = () => {};
const started = new Promise<void>((good) => (hasStarted = good));
async function serve(on: boolean) {
  line?.end();
  line = undefined;
  if (!on) return;
  await started; // the person can be faster than T3 Code
  const { environmentId } = await fetch(`${local}.well-known/t3/environment`).then((r) => r.json());
  refused = undefined;
  line = call({ company: APP, key, environment: environmentId, port: PORT, code: () => mutate(own!, "auth/pairing-token", { scopes }).then((r) => r.credential), refused: (out) => (refused = out) });
}

// ---- Signing in there ----
const there = await browser.newContext({ locale: "en-US", viewport: { width: 1100, height: 720 } });
await there.exposeFunction("appStart", start);
await there.exposeFunction("appRemote", serve);
let isDownloaded = () => {};
const downloaded = new Promise<void>((good) => (isDownloaded = good));
let restarts = 0;
await there.exposeFunction("appDownloaded", () => downloaded);
await there.exposeFunction("appRestart", () => void restarts++);
await there.exposeFunction("appKeep", (text: string) => void (key = text));
await there.addInitScript(() => {
  const w = window as any;
  if (window === top) w.maloka = { start: w.appStart, remote: w.appRemote, keep: w.appKeep, name: async () => "MacBook Air", renew: async () => {}, downloaded: w.appDownloaded, restart: w.appRestart };
});
const app = await there.newPage();
const here = await pageFor(browser, ana, { viewport: { width: 1100, height: 720 } });
for (const page of [app, here]) page.setDefaultTimeout(30_000);
const places = here.getByRole("group", { name: "Where it works" });
try {
  await here.goto(APP);
  await places.getByRole("button", { name: "Works in: Cloud" }).click();
  await shot(here, "computers-menu");
  await here.getByRole("menuitem", { name: "Add a computer" }).click();
  const adding = here.getByRole("dialog");
  check("it says what to do on the other computer", await adding.getByText("/get").waitFor().then(() => adding.innerText()).then((text) => /ana@example\.test/.test(text) && /Allow/.test(text)));
  await shot(here, "computers-add");

  await app.goto(`${APP}/desktop`);
  // The person agrees in the browser where they are signed in, so not in the window that this opens.
  await there.route("**/desktop/allow/**", (route) => route.abort());
  const [asked] = await Promise.all([app.waitForResponse("**/desktop/ask"), app.getByRole("button", { name: "Sign in" }).click()]);
  const { link } = await asked.json();
  await fetch(link, { method: "POST", headers: { cookie: ana.cookie, origin: APP } });
  await app.waitForURL(`${APP}/`);
  check("the app got a key of its own", key.startsWith("key_"));
  const question = app.getByRole("dialog").filter({ hasText: "Use this computer from your other devices?" });
  await question.waitFor();
  await shot(app, "computers-allow");
  check("it is not there before anyone allows it", (await ana.api("computers")).body.list.at(-1).remote === false);
  await question.getByRole("button", { name: "Allow" }).click();

  // ---- A new version of the app ----
  const update = app.getByRole("button", { name: "Restart to update" });
  check("nothing about a new version while there is none", (await update.count()) === 0);
  isDownloaded();
  await update.waitFor();
  await shot(app, "computers-update");
  await update.click();
  await app.waitForTimeout(500);
  check("the app restarts for its new version", restarts === 1);
  check("a browser says nothing about it", (await here.getByRole("button", { name: "Restart to update" }).count()) === 0);

  await adding.getByText("MacBook Air is ready").waitFor();
  check("the first browser notices", true);
  await shot(here, "computers-ready");
  await adding.getByRole("button", { name: "Start a chat" }).click();
  await places.getByRole("button", { name: "Works in: MacBook Air" }).waitFor();
  await here.locator("[contenteditable=true]").first().click();
  await here.keyboard.type("count my files");
  await here.keyboard.press("Enter");
  check("a chat works there, with the company's model", await here.getByText("ECHO count my files").waitFor().then(() => true));
  check("and says where", await here.getByRole("button", { name: "Works in: MacBook Air" }).waitFor().then(() => true));
  check("it is on that computer and not in the cloud", docker("exec", laptop, "sh", "-c", "cat .t3/userdata/*.sqlite* | grep -ac 'count my files'").trim() !== "0");
  await shot(here, "computers-chat");

  // ---- One name for each computer, also the one in front of the person ----
  await app.goto(APP);
  await app.getByRole("group", { name: "Where it works" }).getByRole("button", { name: /^Works in: / }).click();
  const own = app.getByRole("menuitemradio", { name: /MacBook Air/ });
  check("the app shows its computer once, by its name", await own.filter({ hasText: "This computer" }).waitFor().then(async () => (await own.count()) === 1));
  await shot(app, "computers-menu-app");
  await own.click();
  check("and it can be chosen there", await app.getByRole("button", { name: "Works in: MacBook Air" }).waitFor().then(() => true));
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  check("a browser shows it once too", await here.getByRole("menuitemradio", { name: /MacBook Air/ }).waitFor().then(async () => (await here.getByRole("menu").getByText(/MacBook Air|This computer/).count()) === 1));
  await shot(here, "computers-menu-browser");
  await here.keyboard.press("Escape");
  check("the use counts for the person", Number(sql("select count(*) from computers where used_at is not null")) > 0);

  await here.goto(`${APP}/you#devices`);
  await here.getByText("MacBook Air").first().waitFor();
  await shot(here, "computers-settings", { fullPage: true });

  // ---- A project in a folder that is there already, with a repository. Nothing in it changes ----
  const inThere = (cmd: string) => docker("exec", "-u", "node", laptop, "sh", "-c", cmd);
  inThere(`mkdir -p code/shop/src && cd code/shop && git init -q && printf '# Shop\\n' > README.md && echo draft > src/notes.txt && ln -s README.md link && git add . && git -c user.name=a -c user.email=a@example.test commit -qm first && echo more >> src/notes.txt`);
  // T3 Code keeps its own points to go back to in .git, as for any chat. The person's branch, index and files are theirs.
  const look = () => inThere("cd code/shop && find . -path ./.git -prune -o -printf '%p %y %m %s %T@ %l\\n' | sort && find . -path ./.git -prune -o -type f -exec sha256sum {} + | sort && git status --porcelain && git rev-parse HEAD && git branch -a");
  const before = look();
  await app.goto(APP);
  const side = app.locator("[data-app-sidebar]");
  await side.getByRole("button", { name: "New project" }).click();
  const making = app.getByRole("dialog", { name: "New project" });
  await making.getByRole("button", { name: "Where: Cloud" }).click();
  await app.getByRole("menuitemradio", { name: /MacBook Air/ }).click();
  const choosing = app.getByRole("dialog", { name: "Folder on MacBook Air" });
  await making.getByRole("button", { name: "Folder", exact: true }).click();
  for (const name of ["code", "shop"]) await choosing.getByRole("option", { name, exact: true }).click();
  await choosing.getByRole("button", { name: "Use “shop”" }).waitFor();
  await shot(app, "computers-project-folder");
  await choosing.getByRole("button", { name: "Use “shop”" }).click();
  check("it is called like its folder", (await making.getByLabel("Name").inputValue()) === "shop");
  await making.getByLabel("Goal").fill("Sell the first boat");
  await shot(app, "computers-project-new");
  await making.getByRole("button", { name: "Create" }).click();
  await app.locator("[contenteditable=true]", { hasText: "Sell the first boat" }).waitFor();
  check("nothing starts in a folder of the person until they send it", (await app.getByText("ECHO Sell").count()) === 0);
  await app.locator("button:enabled[aria-label='Submit message']").waitFor();
  await app.locator("[contenteditable=true]").first().click();
  await app.keyboard.press("Enter");
  check("its main chat works on the goal, there", await app.getByText("ECHO Sell the first boat").waitFor().then(() => true));
  const shopRow = side.getByRole("button", { name: /shop/ }).first();
  check("the sidebar says on which computer it is", await shopRow.getByRole("img", { name: "On MacBook Air" }).waitFor().then(() => true));
  check("and the chat too", await app.getByRole("button", { name: "Works in: MacBook Air" }).waitFor().then(() => true));
  const rulesThere = () => fs.readFileSync(path.join(home, "catalog/RULES.md"), "utf8");
  check("its other chats get the goal with the rules", await wait(() => rulesThere().includes("## In /home/node/code/shop\n\nSell the first boat"), 10), rulesThere().slice(-300));
  await shot(app, "computers-project");
  await side.getByRole("button", { name: "New chat in shop" }).click({ force: true });
  await app.locator("[contenteditable=true]").first().click();
  await app.keyboard.type("look at the notes");
  await app.keyboard.press("Enter");
  check("a new chat in it works in its folder", await app.getByText("ECHO look at the notes").waitFor().then(() => true));
  await app.getByRole("button", { name: "About this project" }).click();
  const about = app.getByRole("dialog", { name: "About this project" });
  await about.getByText("/home/node/code/shop").waitFor();
  check("T3 Code finds the repository of the folder", await about.getByText("Repositories").waitFor().then(() => true));
  await shot(app, "computers-project-about");
  await about.getByLabel("Name").fill("Boat shop");
  await about.getByLabel("Goal").fill("Sell ten boats");
  await about.getByRole("button", { name: "Save" }).click();
  await side.getByRole("button", { name: /Boat shop/ }).first().waitFor();
  check("a changed goal arrives", await wait(() => rulesThere().includes("Sell ten boats") && !rulesThere().includes("first boat"), 10));
  await side.getByRole("button", { name: "New project" }).click();
  await making.getByRole("button", { name: "Where: Cloud" }).click();
  await app.getByRole("menuitemradio", { name: /MacBook Air/ }).click();
  await making.getByRole("button", { name: "Folder", exact: true }).click();
  check("looking begins next to the last project there", await choosing.getByRole("option", { name: "shop", exact: true }).waitFor().then(() => true));
  await findFolders();
  await app.keyboard.press("Escape");
  check("leaving the folders does not close the window", await choosing.waitFor({ state: "detached" }).then(() => making.isVisible()));
  inThere("mkdir -p 'Maloka/Boat trips' && echo mine > 'Maloka/Boat trips/a.txt' && touch 'Maloka/Boat trips (2)'");
  await making.getByLabel("Name").fill("Boat: trips");
  await making.getByLabel("Goal").fill("Plan the trips");
  inThere("git clone -q --bare code/shop tides.git");
  const addRepo = async (dialog: typeof making, address: string) => {
    await dialog.getByRole("button", { name: "Add a repository" }).click();
    const adding = app.getByRole("dialog", { name: "Repositories" });
    await adding.getByLabel("Search or paste an address").fill(address);
    await adding.getByRole("checkbox").first().click();
    return adding;
  };
  await addRepo(making, "file:///home/node/tides.git");
  await shot(app, "computers-project-repos");
  await app.keyboard.press("Escape");
  await shot(app, "computers-project-repo");
  await making.getByRole("button", { name: "Create" }).click();
  await side.getByRole("button", { name: /Boat: trips/ }).first().waitFor();
  check("in a new folder it starts by itself", await app.getByText("ECHO Plan the trips").waitFor().then(() => true));
  check("a new folder is next to one with the same name, which stays", inThere("ls -d Maloka/Boat*; cat 'Maloka/Boat trips/a.txt'; ls -A 'Maloka/Boat trips (3)'").trim() === "Maloka/Boat trips\nMaloka/Boat trips (2)\nMaloka/Boat trips (3)\nmine\ntides");
  check("with its repository, brought by that computer", inThere("cat 'Maloka/Boat trips (3)/tides/README.md'").trim() === "# Shop");
  await app.getByRole("button", { name: "About this project" }).click();
  check("T3 Code finds it there", await about.getByText("tides", { exact: true }).waitFor().then(() => true));
  await (await addRepo(about, "file:///home/node/nowhere.git")).getByRole("button", { name: "Add", exact: true }).click();
  check("one that it cannot bring is said", await app.getByText(/^fatal: .*nowhere/).last().waitFor().then(() => true));
  await shot(app, "computers-project-repo-fails");
  await about.getByRole("button", { name: "Cancel" }).click();
  // Among hundreds: by its name, by its path and with the keyboard alone.
  async function findFolders() {
    const field = choosing.getByRole("combobox", { name: "Find a folder" }), rows = choosing.getByRole("option");
    const use = (name: string) => choosing.getByRole("button", { name: `Use “${name}”`, exact: true });
    const value = (text: string) => wait(async () => (await field.inputValue()) === text, 5);
    inThere("cd code && mkdir -p $(seq -f 'client-%03g' 300) client-250/sea-trips client-250/sea-maps .secret");
    await field.fill("shop");
    check("a folder has one project", await choosing.getByText("Boat shop is in this folder").waitFor().then(() => use("shop").isDisabled()));
    await field.fill("~/code/client-");
    check("all of hundreds of folders are there", await wait(async () => (await rows.count()) === 300, 10), await rows.count());
    await field.fill("~/code/cl250");
    check("a folder is found without writing it well", await rows.first().getByText("client-250").waitFor().then(() => true));
    check("and can be used at once, by its name", await use("client-250").isEnabled());
    await shot(app, "computers-project-find");
    await field.press("Enter");
    await use("client-250").waitFor();
    check("Enter opens it and chooses nothing", await value("") && await making.count() === 0 && (await rows.count()) === 2);
    await field.fill("se");
    await field.press("Tab");
    check("Tab writes what both have in common", await value("sea-"), await field.inputValue());
    await field.press("ArrowDown");
    await field.press("Enter");
    check("the arrows choose the one to open", await use("sea-trips").waitFor().then(() => true));
    await field.press("Backspace");
    check("Backspace goes to the folder above", await use("client-250").waitFor().then(() => true));
    await field.fill("sea-maps/..");
    await field.fill("../client-00");
    check("and a path can start at the open folder", await rows.first().getByText("client-001").waitFor().then(() => true));
    await field.fill("/home/node/code/client-007");
    check("a path that is pasted can be used at once", await use("client-007").isEnabled({ timeout: 5000 }));
    await field.fill("~/nowhere/at/all");
    check("one that is not there is said", await choosing.getByText("There is no folder here.").waitFor().then(() => choosing.getByRole("button", { name: "Use folder" }).isDisabled()));
    await field.press("Escape");
    check("Escape empties the field first", await value("") && await choosing.isVisible());
    check("hidden folders are not in the way", (await rows.getByText(".secret").count()) === 0);
    await choosing.getByRole("navigation").getByRole("button", { name: "code" }).click();
    await use("code").waitFor();
  }
  // A new folder in one that is there.
  await side.getByRole("button", { name: "New project" }).click();
  await making.getByRole("button", { name: "Where: Cloud" }).click();
  await app.getByRole("menuitemradio", { name: /MacBook Air/ }).click();
  await making.getByRole("button", { name: "Folder", exact: true }).click();
  await choosing.getByRole("button", { name: "Use “code”" }).waitFor();
  await choosing.getByRole("button", { name: "New folder" }).click();
  await choosing.getByLabel("Name of the new folder").fill("Shop");
  check("a new folder does not take the name of another", await choosing.getByText("There is a folder with this name.").waitFor().then(() => choosing.getByRole("button", { name: "Use “Shop”" }).isDisabled()));
  await choosing.getByLabel("Name of the new folder").fill("harbor");
  await shot(app, "computers-project-new-folder");
  await choosing.getByRole("button", { name: "Use “harbor”" }).click();
  await making.getByLabel("Goal").fill("Paint the harbor");
  await making.getByRole("button", { name: "Create" }).click();
  check("a new folder can be made in any other, and there it starts by itself", await app.getByText("ECHO Paint the harbor").waitFor().then(() => inThere("ls -d code/harbor").trim() === "code/harbor"));
  // ---- A bot works there in a chat of its own, without our server ----
  await ana.api("catalog", "POST", { groupId: null, kind: "bot", slug: "porter", title: "Porter", description: "Opens gates", body: "Porter rules.", files: {}, private: true, publish: true });
  await app.goto(APP);
  await side.getByRole("button", { name: /Boat shop/ }).first().click();
  await app.locator("[contenteditable=true]").first().click();
  await app.keyboard.type(`CALL execute ${JSON.stringify({ code: 'return await tools[Object.keys(tools).find((name) => name.startsWith("t3-code"))].delegate_task({ title: "Porter", task: "You are Porter. open the gate" })' })}`);
  await app.locator("button:enabled[aria-label='Submit message']").waitFor();
  await app.keyboard.press("Enter");
  check("its answer arrives in the chat that asked", await app.getByText("Finished").first().waitFor().then(() => true));
  await app.getByRole("button", { name: /^Chats: / }).click();
  await app.waitForTimeout(1500);
  await shot(app, "computers-project-bot");
  check("the bot has its own chat in the project", await app.getByText("Porter", { exact: true }).first().waitFor().then(() => true));
  await app.getByRole("button", { name: /^Chats: / }).click();
  const archive = async () => {
    await side.getByRole("button", { name: /Boat shop/ }).first().click();
    await app.getByRole("button", { name: "About this project" }).click();
    await about.getByRole("button", { name: "Archive project" }).click();
    await app.getByText("Nothing in its folder changes").waitFor();
    await shot(app, "computers-project-archive");
    await app.getByRole("button", { name: "Archive", exact: true }).click();
  };
  await archive();
  await side.getByRole("button", { name: "1 archived" }).click();
  await side.getByRole("button", { name: /Boat shop/ }).first().click();
  await app.getByRole("button", { name: "Restore" }).click();
  check("it is archived and comes back", await app.getByRole("button", { name: "Restore" }).waitFor({ state: "detached" }).then(() => side.getByRole("button", { name: /archived/ }).count()).then((n) => n === 0));
  const after = look();
  check("the folder is exactly as it was", after === before, { before, after });
  await here.goto(APP);
  check("a browser elsewhere has it too", await here.locator("[data-app-sidebar]").getByRole("button", { name: /Boat shop/ }).first().waitFor().then(() => true));

  // ---- Signing in again gives another address, and the page finds it ----
  const [computer] = (await ana.api("computers")).body.list.filter((one: any) => one.name === "MacBook Air");
  const again = await login("ana@example.test");
  await here.context().addCookies([{ name: "ws_session", value: again.cookie.split("=")[1]!, domain: "localhost", path: "/", httpOnly: true }]);
  await ana.api("logout", "POST");
  check("the old address ends with its session", await fetch(`${computer.address}/.well-known/t3/environment`).then((r) => r.status === 404));
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  await here.getByRole("menuitemradio", { name: /MacBook Air/ }).click();
  await places.locator("button[aria-busy=false]", { hasText: "MacBook Air" }).waitFor();
  await here.locator("[contenteditable=true]").first().click();
  await here.keyboard.type("hello again");
  await here.keyboard.press("Enter");
  check("after signing in again it still works", await here.getByText("ECHO hello again").waitFor().then(() => true));

  // ---- It goes away, comes back, and is turned off ----
  line!.end();
  docker("pause", laptop); // on Linux the browser also finds the container without the line
  await wait(async () => !(await again.api("computers")).body.list.at(-1).online);
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  check("off, it is there but cannot be chosen", await here.getByRole("menuitemradio", { name: /MacBook Air.*Offline/ }).waitFor().then(async () => here.getByRole("menuitemradio", { name: /MacBook Air/ }).isDisabled()));
  await shot(here, "computers-offline");
  await here.keyboard.press("Escape");
  const offRow = here.locator("[data-app-sidebar]").getByRole("button", { name: /Boat shop/ }).first();
  check("a project on it says so", await offRow.getByText("Offline").waitFor().then(() => true));
  await offRow.click();
  await here.getByRole("button", { name: "About this project" }).click();
  check("and cannot be changed meanwhile", await here.getByRole("dialog", { name: "About this project" }).getByLabel("Goal").isDisabled());
  await shot(here, "computers-project-offline");
  await here.keyboard.press("Escape");
  docker("unpause", laptop);
  await serve(true);
  check("it comes back", await wait(async () => (await again.api("computers")).body.list.at(-1).online));

  check("the company turns it off for everyone", (await again.api("admin/settings", "PUT", { ownComputers: false })).status === 204 && (await wait(() => refused !== undefined, 10)) && refused === false);
  check("and nothing leads there", !(await again.api("computers")).body.offered && (await again.api(`computers/${computer.id}/connect`, "POST")).status === 403);
  await again.api("admin/settings", "PUT", { ownComputers: true });
  await serve(true);
  await wait(async () => (await again.api("computers")).body.list.at(-1).online);
  check("signed out from the browser, the app loses its key", (await again.api(`computers/${computer.id}`, "DELETE")).status === 204 && (await wait(() => refused !== undefined, 10)) && refused === true);
  const audit = sql("select string_agg(action, ',') from audit where action like '%computer%'");
  check("all of it is in the record", ["sign-in on a computer", "use a computer from others", "connect to a computer", "sign out a computer"].every((one) => audit.includes(one)), audit);
} catch (error) {
  const list = await here.locator("[data-app-sidebar]").innerText().catch(() => "");
  const known = await here.evaluate(() => localStorage.getItem("company:computers")).catch(() => "");
  check("no error", false, { error: String(error).slice(0, 200), list: list.slice(-200), known });
  if (process.env.OUT) { await here.screenshot({ path: `${process.env.OUT}/failed-here.png` }); await app.screenshot({ path: `${process.env.OUT}/failed-there.png` }); }
}
await browser.close();
line?.end();
process.exit();
