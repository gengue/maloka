// The library: who made each file, pictures of pages and apps, and the page itself, in a real browser (Chrome has to be installed).
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
import { APP, check, environment, inside, login, pageFor, shot, sql, t3For, until } from "./client.ts";

const [bruno, carla] = await Promise.all(["bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
const chat = t3For(bruno.cookie); await chat.online;
const library = async (who = bruno) => (await who.api("library")).body;
const by = async (path: string) => (await library()).files.find((one) => one.path === path)?.by;

// Files. The assistant makes them with a command, which T3 Code does not call a change of a file.
const run = (command: string) => `CALL shell ${JSON.stringify({ command, description: "x" })}`;
inside(id, "rm -rf /home/node/work/tides.csv /home/node/work/lib-page /home/node/work/votes /home/node/work/old.txt");
const made = await chat.ask(`$bot-tide-keeper ${"\n"}${run("cd /home/node/work && echo a,b > tides.csv && mkdir -p nothing-yet lib-page/data && echo '{}' > lib-page/data/x.json && sleep 1")}`);
const maker = await by("tides.csv");
check("a file says which chat made it, and its bot", maker?.chat === made.id && maker.bot === "tide-keeper", { maker, made });
check("one deep in a folder too", (await by("lib-page/data/x.json"))?.chat === made.id);
await bruno.api("work/list-of-mine.txt", "PUT", { x: 1 });
check("what a person uploads says so", (await by("list-of-mine.txt"))?.person === "bruno", await by("list-of-mine.txt"));
inside(id, "cd /home/node/work && touch -d '2020-01-01' old.txt && sleep 2 && echo more >> list-of-mine.txt");
check("changed since, it is no longer that person's", (await by("list-of-mine.txt")) === null, await by("list-of-mine.txt"));
check("nobody is named when it cannot be known", (await by("old.txt")) === null);
await bruno.api("work/list-of-mine.txt", "DELETE"); await library();
check("a deleted file leaves nothing behind", sql(`select count(*) from uploads where account_id = ${id} and path = 'list-of-mine.txt'`) === "0");
check("another person sees none of it", !(await library(carla)).files.some((one) => one.path === "tides.csv"));

// Another device of the same person, which opened none of these chats.
const bots = async (who = bruno) => (await who.api("chats/bots")).body;
const told = await bots();
check("the server says which bot each chat is with", told.all && told.bots[made.id] === "tide-keeper", told);
check("but not to others", !(await bots(carla)).bots[made.id]);

// Pictures.
execSync(`COPYFILE_DISABLE=1 tar -C tests/apps -cf - votes | docker exec -i ${environment(id)} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
inside(id, `cd /home/node/work/votes && echo '{"start": "setsid -f sleep 987; node server.js"}' > app.json`);
const published = await chat.ask(run(`cd /home/node/work && echo '<body style="background:teal"><h1 style="color:white">Tides</h1><script type=module>import "./m.js"</script>' > lib-page/index.html && echo 'document.body.append("ran")' > lib-page/m.js && sh /catalog/publish lib-page "Tides of May" && sh /catalog/publish votes "Lunch votes"`));
const mine = async (title: string) => (await bruno.api("shares")).body.mine.find((one) => one.title === title);
const pictured = async (title: string) => until(async () => (await mine(title))?.pictured, 40);
check("a page gets a picture", await pictured("Tides of May"));
check("an app too", await pictured("Lunch votes"));
const page = await mine("Tides of May"), app = await mine("Lunch votes");
check("a page and an app say who made them", [page, app].every((one) => one) && Object.keys((await library()).published).includes(page.id) && (await library()).published[app.id]?.chat === published.id, (await library()).published);
const look = (who, share = page) => fetch(`${APP}/shared/${share.id}/look`, { headers: who ? { cookie: who.cookie } : {} });
const own = await look(bruno);
check("it is a picture", own.headers.get("content-type") === "image/webp" && (await own.arrayBuffer()).byteLength > 200);
check("only for those who may open the page", (await look(carla)).status === 404 && (await look(null)).status === 404);
check("nothing that took it goes on", await until(() => !/chrome-headless|server\.js|sleep 987/.test(inside(id, "ps -eo args")) && inside(id, "ls /tmp | grep -c ^tmp\\. || true") === "0", 10), inside(id, "ps -eo args; ls /tmp"));

// The page.
const browser = await chromium.launch({ channel: "chrome" });
await bruno.api("me", "PATCH", { mode: "simple" });
await bruno.api("work/small.txt", "PUT", { x: 1 });
const web = await pageFor(browser, bruno, { viewport: { width: 1280, height: 800 } });
await web.goto(APP);
await web.getByRole("link", { name: "Library" }).click();
const main = web.getByRole("main");
await main.getByText("tides.csv").waitFor();
check("everything is in one list", (await Promise.all(["Tides of May", "Lunch votes", "small.txt"].map((name) => main.getByText(name).first().isVisible()))).every(Boolean));
check("a page stands for its folder", (await main.getByText("lib-page").count()) === 0);
check("with pictures", await until(() => main.locator("img").evaluateAll((all) => all.length >= 2 && all.every((one) => (one as HTMLImageElement).naturalWidth === 600)), 15));
check("and who made it", await main.locator("li", { hasText: "small.txt" }).getByText("You").isVisible());
await shot(web, "library");
await main.getByRole("button", { name: "More: tides.csv" }).click();
await web.getByRole("menuitem", { name: "Open chat" }).click();
check("a file leads to its chat", await web.waitForURL(`**/${made.id}`).then(() => true));
await web.getByRole("link", { name: "Library" }).click();
await main.getByRole("button", { name: "Pages", exact: true }).click();
await main.getByText("Tides of May").first().waitFor();
await shot(web, "library-pages");
await main.getByRole("button", { name: "Files", exact: true }).click();
await main.getByRole("button", { name: /^lib-page/ }).click();
check("folders open", await main.getByText("index.html").waitFor().then(() => true));
await main.getByRole("button", { name: "Back" }).click();
check("an empty folder is there too", await main.getByText("nothing-yet").waitFor().then(() => true));
await main.getByRole("searchbox").fill("X.JSON");
check("the search looks inside folders", await main.getByText("x.json").waitFor().then(() => true));
// Images are read when their row comes into view, not all at once.
inside(id, "mkdir /home/node/work/many-images && cd /home/node/work/many-images && for i in $(seq 50); do echo R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7 | base64 -d > $i.gif; done");
await web.reload();
let read = 0;
web.on("request", (one) => { if (one.url().includes("/api/assets/")) read++; });
await main.getByRole("button", { name: /^many-images/ }).click();
const rows = main.locator("li", { hasText: ".gif" });
await rows.first().locator("img").waitFor(); await web.waitForTimeout(2000);
check("a folder with many images reads the ones in view", (await rows.count()) === 50 && read > 0 && read < 25, { rows: await rows.count(), read });
await rows.last().scrollIntoViewIfNeeded();
check("and the others on the way down", await rows.last().locator("img").waitFor().then(() => true));
inside(id, "rm -r /home/node/work/many-images");
await web.setViewportSize({ width: 390, height: 800 });
await web.goto(`${APP}/library`); await main.getByText("tides.csv").waitFor();
check("it fits a phone", await web.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await shot(web, "library-phone");
for (const one of [page, app]) await bruno.api(`shares/${one.id}`, "DELETE");
check("deleted, there is no picture either", (await look(bruno)).status === 404);
await browser.close(); chat.client.close(); process.exit();
