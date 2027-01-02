// The marketplace in a real browser (Chrome has to be installed): icons, what is verified, who publishes, and what everyone has.
// With OUT, screenshots go there.
import { chromium, type Page } from "playwright-core";
import { APP, check, login, pageFor, shot, sql, until } from "./client.ts";

const out = process.env.OUT;
const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
const open = async (name: string, colorScheme: "light" | "dark" = "light") => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode: "simple" });
  const page = await pageFor(browser, who, { colorScheme, viewport: { width: 1280, height: 900 }, deviceScaleFactor: out ? 2 : 1 }); page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => wrong.push(error.message));
  return { who, page };
};

sql("delete from catalog_items where kind <> 'context'; delete from settings where key = 'open-market'");
const [ana, bruno] = [await open("ana"), await open("bruno")];
const add = async (who: typeof ana, kind: string, title: string, description: string, more = {}) => {
  const slug = title.toLowerCase().replace(/[^a-z]+/g, "-");
  const { status, body } = await who.who.api("catalog", "POST", { groupId: null, kind, slug, title, description, body: `How we do it: ${description}.`, publish: true, ...more });
  if (status !== 204) throw new Error(`${title}: ${status} ${JSON.stringify(body)}`);
};
const item = async (who: typeof ana, title: string) => (await who.who.api("catalog")).body.items.find((one) => one.title === title);

await add(ana, "skill", "Offer writer", "Write an offer for a customer in our style");
await add(ana, "skill", "Pull request notes", "Summarize what changed in a GitHub repository");
await add(ana, "skill", "Holiday policy", "Answer questions about days off and vacation");
await add(ana, "skill", "Invoice check", "Find mistakes in an invoice before it is paid");
await add(ana, "skill", "Meeting minutes", "Turn a transcript into minutes with tasks", { body: "Read the whole transcript first.\n\nThen write, in this order:\n1. What was decided, one line each.\n2. The tasks, with who does them and until when.\n3. What is still open.\n\nLeave out small talk. If nobody took a task, say so.\nKeep it under one page.", settings: { icon: "logo:googlemeet" } });
await add(ana, "bot", "Welcome guide", "Helps new colleagues in their first weeks", { settings: { icon: "face:titi:natural:auto" } });
const chosen = { github: (await item(ana, "Pull request notes")).icon, words: (await item(ana, "Invoice check")).icon, author: (await item(ana, "Meeting minutes")).icon };
check("icons without a model, and the author's own", chosen.github === "logo:github" && chosen.words === "glyph:receipt" && chosen.author === "logo:googlemeet", chosen);

// Reviewed: nothing says verified, because all is.
await bruno.page.goto(`${APP}/skills`);
await bruno.page.getByRole("button", { name: "Invoice check", exact: true }).waitFor();
const drawn = (image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0);
check("the logo of a service is there", await bruno.page.locator('img[src="/assets/logos/github.svg"]').first().evaluate(drawn));
check("while everything is reviewed, nothing says so", (await bruno.page.getByText(/verified/i).count()) === 0);
await shot(bruno.page, "1-marketplace");
await bruno.page.getByRole("button", { name: "Meeting minutes", exact: true }).click();
await shot(bruno.page, "12-skill");
await bruno.page.keyboard.press("Escape");
await bruno.page.getByRole("button", { name: "Welcome guide", exact: true }).click();
await shot(bruno.page, "13-bot");
await bruno.page.keyboard.press("Escape");

// Reviews off, by an administrator.
await ana.page.goto(`${APP}/admin#marketplace`);
await ana.page.getByText("Someone says yes before").waitFor();
await ana.page.getByRole("switch", { name: "Require review" }).click();
await ana.page.getByText("People publish on their own.").waitFor();
check("an administrator turns reviews off", (await ana.who.api("catalog")).body.open);

// A person publishes on their own, with an icon that they choose.
await bruno.page.reload();
await bruno.page.getByRole("button", { name: "Create" }).first().click();
await bruno.page.getByRole("menuitem", { name: "New skill" }).click();
const editor = bruno.page.getByRole("dialog");
await shot(bruno.page, "14-new-skill");
await editor.getByLabel("Name").fill("Board tidy-up");
await editor.getByLabel("Description").fill("Close old tasks on our board");
await editor.getByLabel("Instructions").fill("Close what nobody touched in a month.");
await editor.getByRole("button", { name: "Change icon" }).click();
await editor.getByLabel("Search icons and logos").fill("trell");
await editor.getByRole("button", { name: "trello", exact: true }).click();
await shot(bruno.page, "2-choose-icon");
await editor.getByRole("combobox", { name: "Who can see it?" }).click();
await bruno.page.getByRole("option", { name: "Everyone" }).click();
await editor.getByRole("button", { name: "Publish" }).click();
await bruno.page.getByRole("button", { name: "Board tidy-up", exact: true }).waitFor();
const his = await item(ana, "Board tidy-up");
check("it is published at once, with its icon and not verified", his?.revision > 0 && his.icon === "logo:trello" && !his.verified && !his.everyone, his);
await add(bruno, "skill", "Travel report", "Write down the costs of a trip", {});
await add(bruno, "bot", "Lunch planner", "Finds a place for the whole team", { settings: { icon: "face:oso:coral:hat" } });

// A new bot is an animal that no other is, and wears what goes with its work until someone chooses.
await bruno.page.reload();
await bruno.page.getByRole("button", { name: "Create" }).first().click();
await bruno.page.getByRole("menuitem", { name: "New bot" }).click();
const byHand = bruno.page.getByRole("button", { name: "Fill it in myself" }); // only where the company has a model to write it
await byHand.or(editor.getByLabel("Name")).first().waitFor();
if (await byHand.isVisible()) await byHand.click();
const looks = editor.getByRole("button", { name: "Change look" });
const face = async () => (await looks.locator("svg[data-face]").getAttribute("data-face")) ?? "";
const [first] = (await face()).split(" ");
check("a new bot is an animal that no other bot is", !["titi", "oso"].includes(first!) && first !== "", first);
await editor.getByLabel("Name").fill("Contract reader");
await editor.getByLabel("Description").fill("Finds dates and risks in a contract");
check("it wears what goes with its work", await face() === `${first} tie`, await face());
await looks.click();
await editor.getByRole("button", { name: "Tucán" }).click();
await editor.getByRole("button", { name: /^Hat/ }).click();
await shot(bruno.page, "15-choose-face");
check("or what its author chooses", await face() === "tucan hat", await face());
await editor.getByRole("button", { name: /^Automatic/ }).click();
await editor.getByRole("tab", { name: "Instructions" }).or(editor.getByRole("button", { name: "Instructions", exact: true })).first().click();
await editor.getByLabel("Instructions").fill("Read the contract.");
await editor.getByRole("button", { name: /^(Publish|Create)$/ }).click();
await editor.waitFor({ state: "detached" });
const reader = await item(bruno, "Contract reader");
check("and it is kept", reader?.settings.icon === "face:tucan:natural:auto", reader?.settings);
await bruno.page.locator('svg[data-face="tucan tie"]').first().waitFor();
check("everyone sees a bot with its work", await bruno.page.locator('svg[data-face="titi scarf"]').first().isVisible());
await shot(bruno.page, "16-bots");

// Now that there are both, the difference shows.
await bruno.page.reload();
await bruno.page.getByText("Not verified").first().waitFor();
await shot(bruno.page, "3-verified-first");
await bruno.page.getByRole("button", { name: /^Filter/ }).click();
await bruno.page.getByRole("menuitemcheckbox", { name: "Only verified" }).click();
await bruno.page.keyboard.press("Escape");
await bruno.page.getByRole("button", { name: "Board tidy-up", exact: true }).waitFor({ state: "detached" });
check("the filter leaves only what is verified", (await bruno.page.getByRole("button", { name: "Invoice check", exact: true }).count()) === 1);
await shot(bruno.page, "4-only-verified");

// Whoever adds something that nobody verified is told so.
const asked: string[] = [];
ana.page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.accept(); });
const carla = await open("carla");
carla.page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.accept(); });
await carla.page.goto(`${APP}/skills#skills`);
const card = (page: Page, title: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name: title, exact: true }) });
await card(carla.page, "Invoice check").getByRole("button", { name: /^Add:/ }).click();
await card(carla.page, "Invoice check").getByRole("img", { name: "Added" }).waitFor();
const before = asked.length;
await card(carla.page, "Board tidy-up").getByRole("button", { name: /^Add:/ }).click();
await card(carla.page, "Board tidy-up").getByRole("img", { name: "Added" }).waitFor();
check("only what is not verified asks first", before === 0 && asked.length === 1 && asked[0]!.includes("A colleague made this"), asked);

// An administrator verifies it, from the list or after a look.
await ana.page.goto(`${APP}/admin#reviews`);
await ana.page.getByText("Not verified").waitFor();
await shot(ana.page, "5-not-verified");
await ana.page.getByRole("button", { name: "Verify: Travel report" }).click();
await ana.page.getByRole("button", { name: "Verify: Travel report" }).waitFor({ state: "detached" });
await ana.page.getByRole("button", { name: /^Board tidy-up/ }).click();
await ana.page.getByRole("switch", { name: "Verified" }).click();
await ana.page.getByRole("dialog").getByRole("img", { name: "Verified" }).waitFor();
await shot(ana.page, "6-look-and-verify");
const look = ana.page.getByRole("dialog"), said = await look.innerText();
check("what it does, who wrote it and its instructions are in sight", said.includes("Close old tasks on our board") && /bruno · /i.test(said) && said.includes("Close what nobody touched"), said);
check("to take it away is not among the buttons in sight", !said.includes("Remove for everyone") && await look.getByRole("button", { name: "More" }).click().then(() => ana.page.getByRole("menuitem", { name: "Remove for everyone" }).waitFor()).then(() => true));
await ana.page.keyboard.press("Escape");
check("verified", (await item(bruno, "Board tidy-up")).verified && (await item(bruno, "Travel report")).verified);

// What everyone has.
await ana.page.goto(`${APP}/admin#marketplace`); await ana.page.reload();
for (const [words, title] of [["welc", "Welcome guide"], ["holi", "Holiday policy"], ["pull", "Pull request notes"]] as const) {
  await ana.page.getByLabel("Add a bot or a skill").fill(words);
  await ana.page.getByRole("button", { name: `For everyone: ${title}` }).click();
  await ana.page.getByRole("button", { name: `No longer for everyone: ${title}` }).waitFor();
}
await ana.page.getByLabel("Add a bot or a skill").fill("");
await shot(ana.page, "7-everyone-has");
await carla.page.reload();
await card(carla.page, "Holiday policy").getByRole("img", { name: "For everyone" }).waitFor();
check("everyone has it, and nobody adds or removes it", (await item(carla, "Holiday policy")).mine && (await card(carla.page, "Holiday policy").getByRole("button", { name: /^Add:/ }).count()) === 0);
await shot(carla.page, "8-for-everyone");
await ana.page.getByRole("button", { name: "No longer for everyone: Pull request notes" }).click();
await ana.page.getByRole("button", { name: "No longer for everyone: Pull request notes" }).waitFor({ state: "detached" });
check("and no longer", !(await item(carla, "Pull request notes")).mine);

// Many skills can be browsed by topic. A model would have chosen them.
await ana.page.goto(`${APP}/skills#skills`);
await ana.page.getByRole("button", { name: "Invoice check", exact: true }).waitFor();
const topics = ana.page.getByRole("group", { name: "Topics" });
check("a few skills need no topics", (await topics.count()) === 0);
sql(`with i as (insert into catalog_items (kind, slug, topic) select 'skill', 'tide-' || n, (array['Data', 'Customers', ''])[n % 3 + 1] from generate_series(1, 27) n returning id, slug),
  r as (insert into catalog_revisions (item_id, title, description, body, author_id, state) select id, 'Tide ' || slug, 'About tides', 'x', (select min(id) from users), 'published' from i returning id, item_id)
  select count(*) from r`);
sql("update catalog_items i set current_revision = r.id from catalog_revisions r where r.item_id = i.id and i.slug like 'tide-%'");
await ana.page.reload();
await topics.waitFor();
check("many have them, and what has none is in the last one", (await topics.getByRole("button").allTextContents()).join() === "Customers,Data,Other");
await shot(ana.page, "12-topics");
await topics.getByRole("button", { name: "Data" }).click();
const tides = ana.page.getByRole("button", { name: /^Tide tide-\d+$/ });
await until(async () => (await tides.count()) === 9);
check("one shows only its own", (await tides.count()) === 9 && (await ana.page.getByRole("button", { name: "Invoice check", exact: true }).count()) === 0);
await shot(ana.page, "13-topic");
await topics.getByRole("button", { name: "Data" }).click();
check("and again, all", await ana.page.getByRole("button", { name: "Invoice check", exact: true }).waitFor().then(() => true));

// Connections show whose they are.
await ana.who.api("admin/connectors", "POST", { kind: "mcp", title: "GitLab", url: "https://gitlab.example.test/api/mcp", access: "open" });
await ana.page.goto(`${APP}/admin#integrations`);
check("a connection has its logo", await card(ana.page, "Remove: GitLab").locator('img[src="/assets/logos/gitlab.svg"]').evaluate(drawn));
await shot(ana.page, "9-connections");
if (out) {
  const night = await open("bruno", "dark");
  await night.page.goto(`${APP}/skills`);
  await night.page.getByRole("button", { name: "Invoice check", exact: true }).waitFor();
  await shot(night.page, "10-dark");
  await night.page.setViewportSize({ width: 390, height: 844 });
  await shot(night.page, "11-phone");
}
check("no page broke", wrong.length === 0, wrong);

sql("delete from catalog_items where kind <> 'context'; delete from connectors where title = 'GitLab'; delete from settings where key = 'open-market'");
await browser.close(); process.exit();
