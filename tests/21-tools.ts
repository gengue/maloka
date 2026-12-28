// Programs that an administrator uploads, in Chrome and in people's environments. Needs tests/compose.yaml. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { APP, check, docker, environment, login, realFetch, sql, t3For, type Person } from "./client.ts";

const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const chat = t3For(bruno.cookie); await chat.online; await chat.ask("Hello"); // turns it on
const started = () => docker("inspect", "-f", "{{.State.StartedAt}}", environment(id.bruno)), before = started();
const wake = () => { try { docker("unpause", environment(id.bruno)); } catch {} }; // it is paused when nobody uses it, and this goes around the server
const inside = (cmd: string, ...shell) => { wake(); try { return docker("exec", environment(id.bruno), ...(shell.length ? shell : ["sh", "-c"]), cmd); } catch (e) { return `exit ${e.status} ${e.stdout}${e.stderr}`; } };
for (const c of (await ana.api("admin/connectors")).body) if (c.command) await ana.api(`admin/connectors/${c.id}`, "DELETE");
sql("delete from groups where name = 'Tide team'");
await ana.api("admin/groups", "POST", { name: "Tide team" });

const file = (name: string, text: string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(text) });
const skill = file("SKILL.md", "---\nname: tides\ndescription: When someone asks for tides.\n---\nRun `tide`.");
const tide = (version: string) => file("tide-linux", `#!/bin/sh\necho "tide ${version} $1 $TIDE_TOKEN"\n`);

const browser = await chromium.launch({ channel: "chrome" });
const open = async (who: Person, path: string) => {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 860 } });
  await context.addCookies([{ name: "ws_session", value: who.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage(); page.setDefaultTimeout(45_000);
  page.on("dialog", (d) => d.accept());
  await page.goto(`${APP}/${path}`);
  return page;
};
const shot = async (page, name: string) => { if (out) { await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${name}.png` }); } };
const pick = async (page, button, files) => { const asked = page.waitForEvent("filechooser"); await page.getByRole("button", { name: button }).first().click(); await (await asked).setFiles(files); };
for (const who of [ana, bruno]) await who.api("me", "PATCH", { mode: "simple" });

const page = await open(ana, "admin#programs");
await page.getByText("No programs yet").waitFor();
await shot(page, "1-empty");
await pick(page, "Upload program", [{ ...file("tide", ""), buffer: Buffer.from("cffaedfe31323334", "hex") }, skill]);
check("a file that is no program is refused with a reason", await page.getByText(/is for Mac/).first().waitFor().then(() => true));
await pick(page, "Upload program", [tide("one"), skill]);
const how = page.getByRole("combobox", { name: "How do people connect?" });
await how.click();
await page.getByRole("option", { name: "Each person adds their own key" }).waitFor();
check("it knows the command by the name of the file", await page.getByRole("dialog").locator("code").innerText() === "tide");
check("without program.yaml nobody can be asked to sign in", await page.getByRole("option", { name: "Each person signs in" }).count() === 0);
await page.getByRole("option", { name: "Each person adds their own key" }).click();
await page.getByLabel("Name").fill("Tide tables");
await page.getByLabel("Variable it reads its key from").fill("TIDE_TOKEN");
await page.getByLabel("Addresses that get the key").fill("https://api.example.test/v1");
await shot(page, "2-form");
await page.getByRole("button", { name: "Add", exact: true }).click();
await page.getByText("Tide tables").first().waitFor();
await shot(page, "3-list");
const view = async (who: Person) => (await who.api("connectors")).body.find((c) => c.command === "tide");
check("it is there, and tells what is missing", inside("tide high").includes("Tide tables is not connected"), inside("tide high"));
await page.goto(`${APP}/admin#integrations`); await page.getByText("Something else").waitFor();
check("it is not among the integrations", await page.getByText("Tide tables").count() === 0);

// The person.
const hers = await open(bruno, "skills#connections");
await hers.getByText("Tide tables").first().waitFor();
await shot(hers, "4-connect");
await hers.getByRole("button", { name: "Connect", exact: true }).first().click();
await hers.getByLabel("Your key").fill("secret-of-bruno-1234");
await hers.getByRole("button", { name: "Save" }).click();
await hers.getByText("Connected").first().waitFor();
check("then it runs, with a stand-in for the key", inside("tide high") === "tide one high held-for-tide-by-the-workspace", inside("tide high"));
check("also in a shell that starts anew", inside("tide low", "bash", "-lc").startsWith("tide one low"), inside("tide low", "bash", "-lc"));
check("the key is nowhere in there", inside("grep -rl secret-of-bruno /catalog /home/node 2>/dev/null; env | grep -c secret-of-bruno").startsWith("exit") || !inside("env; cat /catalog/bin/*").includes("secret-of-bruno"));
check("the three harnesses have its skill", ["/etc/opencode/skills", "/etc/codex/skills", "/etc/claude-code/.claude/skills"].every((at) => inside(`cat ${at}/program-tide-tables/SKILL.md`).includes("Run `tide`")), inside("ls /etc/*/skills /etc/claude-code/.claude/skills"));
check("nobody changes it from inside", inside("echo x > /catalog/programs/tide").startsWith("exit") && inside("echo x > /catalog/bin/tide").startsWith("exit"));
const told = await chat.ask('CALL shell {"command":"tide chat","description":"x"}');
check("the assistant runs it", told.text.includes("tide one chat"), told);

// A new version.
const send = (method: string, path: string, files, form?) => { const body = new FormData(); if (form) body.append("form", JSON.stringify(form)); for (const f of files) body.append("file", new Blob([f.buffer]), f.name); return realFetch(`${APP}/company/${path}`, { method, headers: { cookie: ana.cookie }, body }); };
await page.goto(`${APP}/admin#programs`);
await page.getByText("Tide tables").first().waitFor();
await pick(page, "New version", [tide("two"), skill]);
await page.getByText("Updated", { exact: true }).waitFor();
check("a new version is there at once, and the person is still connected", inside("tide high").startsWith("tide two high held-for") && (await view(bruno)).ready, inside("tide high"));
check("another program is not a version of it", (await send("PUT", `admin/tools/${(await view(bruno)).id}`, [file("other", "#!/bin/sh\n"), skill])).status === 409);
check("nothing started again", started() === before);

// Updates by itself. The server's own tests fetch from an address: here there is none with a certificate.
// Notices are dialogs too, with a data-type.
const dialog = page.locator("[role=dialog]:not([data-type])"), address = dialog.getByLabel("Address of the zip");
await page.getByRole("button", { name: "From an address" }).click();
await address.fill("https://nowhere.example.test/latest.zip");
await shot(page, "5-address");
await dialog.getByRole("button", { name: "Next" }).click();
check("an address where nothing answers is told", await page.getByText("Nothing answers at nowhere.example.test.").first().waitFor().then(() => true));
await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
sql("update tools set source = 'https://nowhere.example.test/latest.zip', checked_at = now()");
await page.reload();
await page.getByText("Updates by itself").waitFor();
await page.getByRole("button", { name: "Updates: Tide tables" }).click();
await dialog.getByRole("button", { name: "Update now" }).click();
check("a failed update says why, and the old one goes on", await page.getByText("Not updated: Nothing answers").waitFor().then(() => true) && inside("tide high").startsWith("tide two high"));
await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
await shot(page, "6-trouble");
await page.getByRole("button", { name: "Updates: Tide tables" }).click();
await address.fill(""); await dialog.getByRole("button", { name: "Save" }).click();
await dialog.waitFor({ state: "detached" });
check("without an address it no longer updates", await page.getByText("Updates by itself").waitFor({ state: "detached" }).then(() => true) && !(await ana.api("admin/connectors")).body.some((c) => c.source));

// One with a program.yaml asks little, and says where the keys go. This one works in two environments.
const about = file("program.yaml", `name: Reef\nsign-in: account\nenv: REEF_TOKEN\nhosts: [https://api.example.test/reef]
oauth: {authorize: https://accounts.example.test/authorize, token: https://accounts.example.test/token, exchange: {address: https://auth.example.test/key}}
environments:\n  - name: Trial\n    hosts: [https://trial.example.test/reef]\n    exchange: {address: https://auth-trial.example.test/key}\n`);
await pick(page, "Upload program", [file("reef", "#!/bin/sh\necho reef\n"), skill, about]);
await dialog.getByText("reef-trial").waitFor();
check("it does not ask what the files say", await dialog.getByLabel("Variable it reads its key from").count() === 0 && await dialog.getByLabel("Addresses that get the key").count() === 0 && await dialog.getByRole("combobox", { name: "How do people connect?" }).count() === 0);
await dialog.getByText("Where people's keys go").click();
check("and shows where the keys go", await dialog.getByText("https://trial.example.test/reef").isVisible());
await shot(page, "7-defined");
await dialog.getByLabel("Client ID").fill("reef-app");
await dialog.getByRole("button", { name: "Add", exact: true }).click();
await page.getByText("reef, reef-trial").waitFor();
await shot(page, "8-environments");
check("each environment has its command", ["reef", "reef-trial"].every((one) => inside(one).includes("is not connected")), inside("reef-trial"));
await hers.reload();
await hers.getByText("Reef, Reef Trial").waitFor();
check("and there is one thing to connect", await hers.getByRole("button", { name: "Connect", exact: true }).count() === 1);
await shot(hers, "9-connect-both");
const alone = file("program.yaml", about.buffer.toString().split("environments:")[0]);
await pick(page, "New version", [file("reef", "#!/bin/sh\necho reef\n"), skill, alone]);
await page.getByText("reef, reef-trial").waitFor({ state: "detached" });
check("a new version can have an environment less, once confirmed", inside("reef-trial").startsWith("exit 127") && inside("reef").includes("is not connected"), inside("reef-trial"));
await pick(page, "New version", [file("reef", "#!/bin/sh\necho reef\n"), skill, about]);
await page.getByText("reef, reef-trial").waitFor();
check("and one more, without asking for the client again", inside("reef-trial").includes("is not connected"), inside("reef-trial"));
await page.getByRole("button", { name: "Remove: Reef" }).click();
await page.getByText("reef, reef-trial").waitFor({ state: "detached" });
check("both go together", inside("reef-trial").startsWith("exit 127"), inside("reef-trial"));

// Only for one team.
const group = (await ana.api("admin/people")).body.groups.find((g) => g.name === "Tide team").id;
const made = await send("POST", "admin/tools", [file("harbor", "#!/bin/sh\necho harbor\n"), skill], { title: "Harbor", about: "", command: "harbor", access: "open", groupId: group });
check("one for a team is only in its environments", made.status === 204 && inside("harbor").startsWith("exit 127"), made.status);
await ana.api(`admin/people/${id.bruno}`, "PATCH", { groups: [{ id: group, editor: false }] });
check("and comes with joining it", inside("harbor") === "harbor", inside("harbor"));
await ana.api(`admin/people/${id.bruno}`, "PATCH", { groups: [] });
check("and goes with leaving it", inside("harbor").startsWith("exit 127"));

await page.reload();
await page.getByRole("button", { name: "Remove: Tide tables" }).click();
await page.getByText("Tide tables").first().waitFor({ state: "detached" });
check("removing it takes it away", inside("tide high").startsWith("exit 127") && inside("ls /catalog/skills").includes("program-") === false, inside("tide high; ls /catalog/skills /catalog/programs"));
for (const c of (await ana.api("admin/connectors")).body) if (c.command) await ana.api(`admin/connectors/${c.id}`, "DELETE");
sql("delete from groups where name = 'Tide team'");
await browser.close(); process.exit();
