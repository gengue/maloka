// The pictures of the README, of an invented company, in light mode. Run by scripts/screenshots.sh.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { APP, docker, environment, login, pageFor, sql, t3For, until, type Person } from "./client.ts";

const out = new URL("../docs/images/", import.meta.url);
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((name) => login(`${name}@example.test`))) as [Person, Person, Person];
const only = process.argv.slice(2);

const BOTS = [
  { title: "Travel planner", icon: "face:star:sky:happy", description: "Compares ferries, trains and hotels, and drafts the booking", starters: ["Compare the three ferry offers and recommend one"] },
  { title: "Welcome host", icon: "face:bloom:iris:calm", description: "Prepares the first week of new colleagues", starters: ["Draft a welcome email for the new colleagues"] },
  { title: "Number cruncher", icon: "face:pebble:amber:happy", description: "Turns spreadsheets into short reports with charts", starters: ["What changed in last month's sales?"] },
  { title: "Contract reader", icon: "face:cloud:mint:happy", description: "Finds dates, prices and risks in a contract", starters: ["What can we cancel, and until when?"] },
  { title: "Translator", icon: "face:pebble:rose:curious", description: "Translates in the words that the company uses", starters: ["Translate this letter into Spanish"] },
];
const SKILLS = [
  { title: "House style", everyone: true, description: "Write the way the company writes, in English and Spanish" },
  { title: "Meeting notes", description: "Turn a recording or rough notes into decisions and next steps" },
  { title: "Invoice check", description: "Compare an invoice with its order before it is paid" },
  { title: "Holiday policy", description: "Answer questions about days off and vacation" },
  { title: "Slides", description: "Make a presentation from notes, with our colors" },
  { title: "Safety report", description: "Write down what happened on a boat, step by step" },
  { title: "Reply to a complaint", description: "Answer an unhappy customer by email, politely and with a solution" },
  { title: "Weekly numbers", description: "Turn the week's bookings into a chart and three sentences" },
];
const CHATS = ["Make a page with the checks before a boat leaves", "$bot-welcome-host Make a page for the first week of a new colleague", "$bot-number-cruncher Show on a page where our guests come from",
  "Make a page with the winter timetable", "Make a page with the autumn bookings", "$bot-travel-planner Make a page that invites everyone to the team day", "Summarize yesterday's customer calls", "How were bookings this autumn? Show me"];
/** These wait for the person or go on working while the pictures are taken. */
const OPEN = ["Check the 214 invoices of November against their orders", "Book the room for the board meeting"];
const PLAN = "Plan the team day on 14 May: ferry, invitation and budget";
const CODE = "Groups of 20 or more should get 10% off. Add a test too.";
const slug = (title: string) => title.toLowerCase().replaceAll(" ", "-");

await company();
// Without the flag, Chrome draws half of a chart in a chat when the picture has two dots for each pixel.
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-features=IsolateSandboxedIframes"] });
mkdirSync(out, { recursive: true });
const shot = async (name: string, who: Person, path: string, ready: (page: Page) => Promise<unknown>) => {
  if (only.length > 0 && !only.includes(name)) return;
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light", reducedMotion: "reduce" });
  page.setDefaultTimeout(60_000);
  await page.goto(`${APP}${path}`);
  await ready(page);
  await page.waitForTimeout(2500); // fonts, faces and what slides in
  writeFileSync(new URL(`${name}.webp`, out), await webp(await page.context().newPage(), await page.screenshot()));
  await page.context().close();
  console.log(name);
};
const says = (text: string) => (page: Page) => page.getByText(text).last().waitFor();
await shot("assistant", bruno, "/", async (page) => { await page.getByRole("button", { name: "Assistant" }).first().click(); await says("I will tell you when they finish")(page); });
await shot("chat", bruno, "/", async (page) => { await page.getByRole("link", { name: /bookings this autumn/ }).first().click(); await says("carried the season")(page); await page.locator("iframe").waitFor(); });
await shot("library", bruno, "/library#pages", says("Before the boat leaves"));
await shot("marketplace", bruno, "/skills", says("Invoice check"));
await shot("usage", ana, "/admin#usage", says("Monthly limits"));
await shot("developers", carla, "/", async (page) => { await page.getByText(/10% off/).first().click(); await says("Both tests pass")(page); await page.getByRole("button", { name: /^Changes/ }).first().click(); for (const file of ["src/price.ts", "test/price.test.ts"]) await page.getByRole("button", { name: `Expand ${file}` }).click(); });
await browser.close();
process.exit();

async function company() {
  sql("update users set name = initcap(split_part(email, '@', 1)) || case split_part(email, '@', 1) when 'ana' then ' Duarte' when 'bruno' then ' Keller' else ' Lindqvist' end where email like '%@example.test'");
  await Promise.all([ana, bruno].map((who) => who.api("me", "PATCH", { mode: "simple" })));
  await carla.api("me", "PATCH", { mode: "advanced" });
  for (const { title, icon, description, starters } of BOTS)
    await ana.api("catalog", "POST", { groupId: null, kind: "bot", slug: slug(title), title, description, body: description, settings: { icon, starters }, publish: true });
  for (const { title, description, everyone } of SKILLS)
    await ana.api("catalog", "POST", { groupId: null, kind: "skill", slug: slug(title), title, description, body: description, everyone, publish: true });
  // One that a person published and nobody verified yet, so that the others show that they are.
  await ana.api("admin/settings", "PUT", { openMarket: true });
  await bruno.api("catalog", "POST", { groupId: null, kind: "skill", slug: "packing-list", title: "Packing list", description: "Say what to take on a work trip", body: "Ask for the days and the weather.", publish: true });
  // More people than can sign in here, and what they spent.
  for (const name of ["Sales", "Operations", "Finance"]) await ana.api("admin/groups", "POST", { name });
  const more = ["Diego Marín", "Elif Aydin", "Femi Okafor", "Greta Olsen", "Hana Mori", "Ivo Petrov"];
  await ana.api("admin/people", "POST", { emails: more.map((name) => `${name.split(" ")[0]!.toLowerCase()}@example.test`) });
  for (const name of more) sql(`update users set name = '${name}' where email = '${name.split(" ")[0]!.toLowerCase()}@example.test'`);
  sql("insert into group_members (group_id, user_id) select g.id, u.id from groups g, users u where not u.space and u.id % 3 = g.id % 3 on conflict do nothing");
  sql("insert into installs (user_id, item_id) select u.id, i.id from users u, catalog_items i where not u.space and (u.id * 7 + i.id * 5) % 4 > 0 on conflict do nothing");
  for (const { title } of BOTS) await bruno.api(`catalog/${(await bruno.api("catalog")).body.items.find((item) => item.title === title).id}/mine`, "PUT");
  await ana.api("admin/limits", "PUT", { kind: "person", refId: 0, period: "month", usd: 40 });
  await ana.api("admin/limits", "PUT", { kind: "company", refId: 0, period: "month", usd: 500 });
  sql(`insert into usage (user_id, model, input_tokens, output_tokens, usd, at) select u.id, (array['deepseek/deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash', 'anthropic/claude-sonnet-5'])[1 + (u.id + d) % 3], 90000, 9000,
    (0.2 + (u.id * 13 + d * 7) % 11 * 0.09) * (0.3 + u.id * 5 % 9 * 0.25) * case when extract(isodow from now() - d * interval '1 day') > 5 then 0.1 else 1 end, now() - d * interval '1 day' from users u, generate_series(0, 29) d where not u.space`);

  const mine = t3For(bruno.cookie);
  await mine.online;
  const his = environment(sql("select id from users where email = 'bruno@example.test'"));
  execSync(`COPYFILE_DISABLE=1 tar --no-xattrs -C tests/scenes -cf - . | docker exec -i -u node ${his} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
  docker("exec", "-u", "node", his, "sh", "-c", "cd /home/node/work && seq 1810 > bookings.csv");
  for (const text of CHATS) answered(await mine.ask(text));
  await until(async () => (await bruno.api("shares")).body.mine.filter((one) => one.pictured).length === 6);
  for (const text of OPEN) await mine.client.start(text, "deepseek/deepseek-v4.1-flash");
  answered(await mine.ask(PLAN, (await bruno.api("main", "POST")).body.id));
  if (sql("select count(*) from bot_jobs") !== "3") throw new Error("The bots got no work");
  mine.client.close();
  const hers = t3For(carla.cookie);
  await hers.online;
  const inside = (command: string) => docker("exec", "-u", "node", environment(sql("select id from users where email = 'carla@example.test'")), "sh", "-c", command);
  inside(`cd /home/node/work && mkdir -p src test && printf 'export const total = (people: number, price: number) => people * price;\\n' > src/price.ts
    git init -q -b main 2>/dev/null; git add -A && git -c user.name=Carla -c user.email=carla@example.test commit -qm "Work out the price of a group"`);
  answered(await hers.ask(CODE));
  inside("cd /home/node/work && node --test"); // what the answer says has to be true
  hers.client.close();
}

function answered({ text, error }: { text: string; error?: string }) {
  if (error || !text || text.startsWith("ECHO")) throw new Error(error ?? `No prepared answer: ${text}`);
}

/** Chrome makes it, a tenth of the size of a PNG. */
async function webp(page: Page, png: Buffer) {
  const data = await page.evaluate(async (from) => {
    const picture = await createImageBitmap(await (await fetch(from)).blob());
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.82 })).arrayBuffer());
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  }, `data:image/png;base64,${png.toString("base64")}`);
  return Buffer.from(data, "latin1");
}
