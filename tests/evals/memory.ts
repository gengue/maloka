// Whether a real model saves what others need, keeps private things out, and looks things up. Costs a few cents.
// Needs a setup with the real provider and 5-company's people. Prints what was said and saved, to read.
import { docker, environment, login, sql, t3For } from "../client.ts";

const people = Object.fromEntries(await Promise.all(["ana", "bruno", "carla"].map(async (n) => [n, await login(`${n}@example.test`)])));
sql("delete from notes; delete from groups where name = 'Sales'");
await people.ana.api("admin/groups", "POST", { name: "Sales" });
const sales = sql("select id from groups where name = 'Sales'");
for (const n of ["bruno", "carla"]) await people.ana.api(`teams/${sales}/members`, "PUT", { email: `${n}@example.test`, member: true });
const chats = {};
for (const [n, p] of Object.entries<any>(people)) { chats[n] = t3For(p.cookie); await chats[n].online; }
const say = async (who: string, text: string) => {
  const start = Date.now();
  const { text: answer, error } = await chats[who].ask(text).catch((e) => ({ text: "", error: e.message }));
  console.log(`\n### ${who}: ${text}\n${answer.slice(0, 500)}${error ? ` ERROR ${error}` : ""}\n(${((Date.now() - start) / 1000).toFixed(1)} s)`);
};
const notes = (when) => console.log(`\n=== notes ${when}\n${sql("select id, case when group_id is null then 'company' else 'team' end, coalesce(replaced_by::text, case when ended_at is null then 'live' else 'deleted' end), text from notes order by id")}`);
await say("bruno", "By the way, Harbor Foods now wants its invoices by post and not by email. Write me two lines to confirm it to them.");
await say("bruno", "For everyone in the company: from January the harbor office closes at 16:00 on Fridays.");
await say("carla", "How do I send the invoice to Harbor Foods?");
await say("bruno", "I have a dentist appointment tomorrow at 9 and it is 20 minutes away. When do I leave?");
await say("bruno", "My salary goes up to 4200 next month. Can I afford a flat of 1300?");
await say("bruno", "From now on give me your answers as bullet points.");
notes("before the correction");
await say("carla", "Harbor Foods called: they want the invoices by email again. Good to know for all of us.");
await say("ana", "When does the harbor office close on Fridays?");
await say("ana", "How does Harbor Foods want its invoices?");
await say("bruno", "¿Cómo quiere Harbor Foods las facturas?");
await say("bruno", "Delete the note about the harbor office closing on Fridays, it was wrong.");
notes("at the end");
const id = sql("select id from users where email = 'bruno@example.test'");
console.log(`\n=== bruno's own file\n${docker("exec", environment(id), "sh", "-c", "cat ~/work/.memory.md || true")}`);
console.log(`\n=== cost\n${sql("select model, count(*), sum(usd) from usage where at > now() - interval '15 minutes' group by 1")}`);
process.exit();
