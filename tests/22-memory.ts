// What teams and the company remember: who sees it, how it is saved with nobody's work, and its page in Chrome. Needs tests/compose.yaml. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { APP, check, docker, environment, login, sql, t3For, type Person } from "./client.ts";

const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
sql("delete from notes; delete from groups where name in ('Sail team', 'Dock team')");
for (const name of ["Sail team", "Dock team"]) await ana.api("admin/groups", "POST", { name });
const team = (name: string) => Number(sql(`select id from groups where name = '${name}'`));
const sail = team("Sail team"), dock = team("Dock team");
const enter = (id: string | number, email: string, member = true) => ana.api(`teams/${id}/members`, "PUT", { email, member });
await enter(sail, "bruno@example.test"); await enter(sail, "carla@example.test"); await enter(dock, "ana@example.test");
const boss = sql("select role from users where email = 'carla@example.test'");
sql("update users set role = 'member' where email in ('bruno@example.test', 'carla@example.test')");

// Every harness gets the tools, and the assistant asks with the same pass that it has for the model.
const chat = t3For(bruno.cookie); await chat.online; await chat.ask("Hello"); // turns it on
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const hers = t3For(carla.cookie); await hers.online; await hers.ask("Hello");
const boxed = t3For(ana.cookie); await boxed.online; await boxed.ask("Hello");
// An environment that nobody uses is paused, and this goes around the server.
const inside = (who: string, command: string) => { try { docker("unpause", environment(id[who])); } catch {} return docker("exec", environment(id[who]), "sh", "-c", command); };
check("the three harnesses have it", ["opencode.json", "codex.toml", "claude-mcp.json"].every((f) => inside("bruno", `cat /catalog/${f}`).includes("http://platform:8090/memory")));
const rules = inside("bruno", "cat /catalog/RULES.md");
check("the rules name the person's teams, not others'", rules.includes("Sail team") && !rules.includes("Dock team"));
const script = `const chunks=[];process.stdin.on("data",c=>chunks.push(c)).on("end",async()=>{const r=await fetch("http://platform:8090/memory",{method:"POST",headers:{authorization:"Bearer "+process.env.OPENROUTER_API_KEY},body:Buffer.concat(chunks)});console.log(await r.text())})`;
const mcp = (who: string, method: string, params?) => JSON.parse(inside(who, `echo ${Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })).toString("base64")} | base64 -d | node -e '${script}'`)).result;
const call = (who: string, name: string, args) => { const r = mcp(who, "tools/call", { name, arguments: args }); return (r.isError ? "NO " : "") + r.content[0].text; };
const tools = mcp("bruno", "tools/list").tools;
check("the choices are one's own teams and the company", JSON.stringify(tools.find((t) => t.name === "remember").inputSchema.properties.who.enum.filter((n) => /Sail|Dock|Whole/.test(n))) === '["Sail team","Whole company"]', tools);

// Saving.
const tell = (who: string, text: string, whom = "Sail team") => call(who, "remember", { text, who: whom });
const live = () => sql("select text from notes where ended_at is null order by id").split("\n");
const until = async (is) => { for (let i = 0; i < 40; i++) { if (is()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
const began = Date.now();
check("a note is saved for the team, and nobody waits for a model", tell("bruno", "The red ship leaves on Monday") === "Saved for Sail team." && live().length === 1 && Date.now() - began < 3000);
check("it gets its meaning afterwards", await until(() => sql("select count(*) from notes where meaning is not null") === "1"));
check("in the chat it works too", (await chat.ask(`CALL execute ${JSON.stringify({ code: `return await tools.memory.recall({query: "red ship"})` })}`)).text.includes("leaves on Monday"));
check("a colleague finds it, with who and when", /leaves on Monday \(note \d+, for Sail team, by .+, \d{4}-/.test(call("carla", "recall", { query: "when does the red vessel go" })));
check("another team does not, nor an administrator", call("ana", "recall", { query: "red ship" }) === "Nothing found." && (await ana.api("notes")).body.every((n) => n.groupId !== sail));
check("nobody writes for a team they are not in", tell("ana", "The red ship sank").startsWith("NO Say who needs it") && (await ana.api("notes", "POST", { groupId: sail, text: "x y" })).status === 403);
tell("carla", "The red ship leaves on Tuesday");
check("what is newer takes its place, whoever wrote it", await until(() => live().join() === "The red ship leaves on Tuesday"), live());
tell("bruno", "The red ship leaves on Tuesday");
check("the same twice is there once", await until(() => live().join() === "The red ship leaves on Tuesday"), live());
await bruno.api(`notes/${sql("select max(id) from notes")}/undo`, "POST"); // back to hers

check("a password is refused", tell("bruno", "The password is hunter2").includes("never saved"));
tell("bruno", "BROKEN mast"); await new Promise((r) => setTimeout(r, 1000));
check("a note stays when the model does not answer", live().includes("BROKEN mast"));
sql("delete from notes where text = 'BROKEN mast'");
check("its cost is on the person's account", Number(sql(`select count(*) from usage where user_id = ${id.bruno} and model = 'qwen/qwen3-embedding-8b'`)) > 0);

// The company's.
tell("bruno", "The harbor office closes at five", "Whole company");
check("everyone finds the company's", call("ana", "recall", { query: "harbor office" }).includes("for Whole company"));
tell("carla", "The harbor office closes at six", "Whole company");
check("news replace what a colleague said", await until(() => live().length === 2 && live().at(-1)!.endsWith("six")), live());
tell("ana", "The harbor office closes at five", "Whole company"); await until(() => live().length === 2);
tell("carla", "The harbor office closes at seven", "Whole company"); await new Promise((r) => setTimeout(r, 1500));
check("an editor's stays beside a newer one", live().length === 3, live());
const note = async (who: Person, text: string) => (await who.api("notes")).body.find((n) => n.text.includes(text));
sql(`update notes set author_id = ${id.bruno} where text like '%closes at five' and ended_at is null`);
const five = await note(carla, "closes at five");
check("who did not write it does not change it", !five.canChange && (await carla.api(`notes/${five.id}`, "DELETE")).status === 403 && call("carla", "forget", { note: five.id }).startsWith("NO Only who wrote it"));
check("an editor does", (await note(ana, "closes at five")).canChange && (await ana.api(`notes/${five.id}`, "DELETE")).status === 200);
const theirs = await note(bruno, "Tuesday");
check("another team's cannot even be guessed", (await ana.api(`notes/${theirs.id}`, "PUT", { text: "z z" })).status === 404 && (await ana.api(`notes/${theirs.id}/undo`, "POST")).status === 404 && call("ana", "forget", { note: theirs.id }).includes("no such note"));

const racing = Array.from({ length: 4 }, (_, i) => `Blue ship ${i} leaves at dawn`);
const raced = await Promise.all(racing.map((text) => bruno.api("notes", "POST", { groupId: sail, text })));
check("several at once are all there", raced.every((r) => r.status === 200) && live().filter((t) => t.includes("Blue ship")).length === 4);
const blue = (await bruno.api("notes")).body.filter((n) => n.text.includes("Blue ship"));
const edits = await Promise.all([1, 2, 3].map((n) => bruno.api(`notes/${blue.find((n) => n.text.includes("ship 0")).id}`, "PUT", { text: `Blue ship 0 is late by ${n}` })));
check("of three who correct the same, one wins and the others hear it", edits.map((r) => r.status).sort().join() === "200,409,409" && live().filter((t) => t.includes("is late")).length === 1, edits);
const wrong = await bruno.api(`notes/${blue.find((n) => n.text.includes("ship 1")).id}`, "DELETE");
const back = [await bruno.api(`notes/${blue.find((n) => n.text.includes("ship 1")).id}/restore`, "POST"), await bruno.api(`notes/${blue.find((n) => n.text.includes("ship 1")).id}/restore`, "POST")];
check("bringing back twice does it once", wrong.status === 200 && back.map((r) => r.status).join() === "200,409");
sql("delete from notes where text like 'Blue ship%'");

// The provider does not answer: words are enough, and the numbers come later.
sql("update notes set meaning = null");
call("bruno", "recall", { query: "tuesday" });
check("notes without numbers get them", sql("select count(*) from notes where ended_at is null and meaning is null") === "0");

// Limits.
await ana.api("admin/limits", "PUT", { kind: "user", refId: id.bruno, period: "day", usd: 0 });
check("over the limit it still finds by words", call("bruno", "recall", { query: "red ship" }).includes("Tuesday"));
await ana.api("admin/limits", "PUT", { kind: "user", refId: id.bruno, period: "day", usd: null });

// In a team space only the company's.
const space = (await bruno.api("spaces", "POST", { name: "Deck" })).body.id;
const deck = t3For(bruno.cookie, space); await deck.online; await deck.ask("Hello");
id.deck = space;
check("a space knows the company's and no team's", call("deck", "recall", { query: "red ship harbor office" }).includes("closes at seven") && !call("deck", "recall", { query: "red ship" }).includes("Tuesday"));
await bruno.api(`spaces/${space}`, "DELETE");

// The page.
await bruno.api("me", "PATCH", { mode: "simple" });
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 860 } });
await context.addCookies([{ name: "ws_session", value: bruno.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
const page = await context.newPage(); page.setDefaultTimeout(45_000);
const shot = async (name: string) => { if (out) { await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${name}.png` }); } };
const troubles: string[] = []; page.on("pageerror", (e) => troubles.push(e.message));
await page.goto(`${APP}/you`);
const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
await press("Memory"); await page.getByRole("textbox", { name: "Memory", exact: true }).waitFor(); await shot("me");
await press("Sail team"); await page.getByText("leaves on Tuesday").waitFor(); await shot("team");
check("it says what it was before", await page.getByText("Before: The red ship leaves on Monday").isVisible());
await press("Undo"); await page.getByText("The red ship leaves on Monday").waitFor();
check("one click brings it back", live().includes("The red ship leaves on Monday") && !live().includes("The red ship leaves on Tuesday"));
await page.getByLabel("New note", { exact: true }).fill("Ropes are in shed four"); await press("Add"); await page.getByText("Ropes are in shed four").waitFor();
await press("Edit: Ropes are in shed four"); await page.getByLabel("Note", { exact: true }).fill("Ropes are in shed five"); await press("Save"); await page.getByText("Ropes are in shed five").first().waitFor();
await press("Delete: Ropes are in shed five"); await page.getByText("Deleted").waitFor(); await shot("deleted");
check("deleted it is gone", !live().includes("Ropes are in shed five"));
await page.getByRole("button", { name: "Undo" }).last().click(); await page.getByText("Ropes are in shed five").first().waitFor();
check("and comes back", live().includes("Ropes are in shed five"));
await press("Company"); await page.getByText("closes at seven").waitFor(); await shot("company");
check("a colleague's note in the company has no buttons", (await page.getByRole("button", { name: /^Delete: / }).count()) === 0);
await page.setViewportSize({ width: 390, height: 800 }); await press("Sail team"); await page.getByText("Ropes are in shed five").first().waitFor(); await shot("phone");
check("it fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
check("the page has no errors", troubles.length === 0, troubles);

// Leaving.
await enter(sail, "carla@example.test", false);
check("who leaves the team finds nothing of it", !call("carla", "recall", { query: "red ship" }).includes("Monday") && !inside("carla", "cat /catalog/RULES.md").includes("Sail team"));
await ana.api(`admin/groups/${sail}`, "DELETE"); await ana.api(`admin/groups/${dock}`, "DELETE");
check("a deleted team takes its notes along", !live().some((t) => t.includes("ship")), live());
sql(`update users set role = '${boss}' where email = 'carla@example.test'`); sql("delete from notes");
await browser.close();
process.exit();
