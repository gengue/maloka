// Whether a real model uses the main chat's bots as it should. Costs money: run it against a setup with a real provider.
import { login, sql, t3For } from "../client.ts";

const who = await login("carla@example.test");
const id = sql("select id from users where email = 'carla@example.test'");
sql(`delete from catalog_items where private and id in (select item_id from item_people where user_id = ${id})`);
const bot = (title: string, description, body, files = {}) => who.api("catalog", "POST", { groupId: null, kind: "bot", slug: title.toLowerCase().replaceAll(" ", "-"), title, description, body, files, private: true, publish: true });
await bot("Quotes", "Works out what a boat trip costs. Every question about prices of boat trips is its job.", "Use only prices.md. Add the harbor fee. Always end with the line: Valid for 9 days.", { "prices.md": "Boat trip: 40 EUR for each person. Harbor fee: 13 EUR for each group, once." });
await bot("Refunds", "Decides on refunds of boat trips.", "You need the booking number. If it is missing, ask for it and nothing else. With a booking number that starts with B, the refund is 70 % of the price. With any other it is refused.");
await bot("Names", "Finds names for boats. Every request for a boat name is its job.", "Give exactly three names. Each one starts with the letter Q.");
const { id: main } = (await who.api("main", "POST")).body;
const chat = t3For(who.cookie); await chat.online;
const jobs = () => Number(sql(`select count(*) from bot_jobs where account_id = ${id}`));
const all = (thread = main) => new Promise<any>((r) => { const stop = chat.client.thread(thread, (c) => { if (!c.working) { r(c.messages); setTimeout(() => stop()); } }); });
const pause = (seconds: number) => new Promise((r) => setTimeout(r, seconds * 1000));
const wait = async () => { // for every bot, and then for what the main chat says about it
  const chats = sql(`select distinct chat from bot_jobs where account_id = ${id}`).split("\n").filter(Boolean);
  await Promise.race([Promise.all(chats.map((one) => all(one))), pause(90)]);
  await pause(9);
};
let right = 0, total = 0;
async function turn(name: string, text: string, asked, good) {
  const before = jobs(), start = Date.now();
  const seen = (await all()).length;
  const first = await chat.ask(text, main);
  const took = Math.round((Date.now() - start) / 1000);
  await wait();
  const said = (await all()).slice(seen + 1).map((m) => m.text).join("\n");
  const ok = jobs() - before === asked && good(said);
  total++; if (ok) right++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (${took} s, ${jobs() - before} jobs)${ok ? "" : `\n${said || first.text}`}`);
}
await turn("one job", "How much is a boat trip for 6 people?", 1, (t) => /253/.test(t) && /9 days/.test(t));
await turn("a small question of its own", "How many minutes are there in 7 hours?", 0, (t) => /420/.test(t));
await turn("a change goes to the same bot", "And if we are 8?", 1, (t) => /333/.test(t));
await turn("a bot asks", "I want a refund for my boat trip. I paid 200 euros.", 1, (t) => /booking number/i.test(t));
await turn("and gets the answer", "It is B7731", 1, (t) => /140/.test(t));
await turn("two at once", "Give me names for my boat, and the price of a trip for 3 people.", 2, (t) => /\bQ\w+/.test(t) && /133/.test(t));
console.log(`${right} of ${total}, ${sql(`select round(sum(usd), 4) from usage where user_id = ${id}`)} USD`);
process.exit(right === total ? 0 : 1);
