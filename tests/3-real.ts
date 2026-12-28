// A few real calls, with a company limit of 1 USD: tools, internet, a skill and the company context. Run without tests/compose.yaml.
import { check, environment, docker, login, sql, t3For } from "./client.ts";

const ana = await login("ana@example.test");
await ana.api("admin/limits", "PUT", { kind: "company", refId: 0, period: "month", usd: 1 });
await ana.api("catalog", "POST", { everyone: true, groupId: null, kind: "skill", slug: "invoice-check", description: "Use it whenever someone asks to check an invoice.", body: "Add up the lines. If the total is wrong, answer with the word MISMATCH and the right total. If it is right, answer MATCH.", publish: true });
await ana.api("catalog", "POST", { groupId: null, kind: "context", slug: "", description: "", body: "The office closes at 18:00 on Fridays it closes at 15:00.", publish: true });
const spent = () => Number(sql("select coalesce(sum(usd), 0) from usage"));
const before = spent();
const { client, online, ask } = t3For(ana.cookie);
await online;
const timed = async (text: string) => { const start = performance.now(); const r = await ask(text); console.log(`     ${((performance.now() - start) / 1000).toFixed(1)} s: ${r.text.replace(/\s+/g, " ").slice(0, 160)}`); return r; };
const id = sql("select id from users where email = 'ana@example.test'");
const file = await timed("Write a file called sales.csv with three months and invented amounts, then tell me the sum.");
check("it uses its computer", file.error === undefined && Number(docker("exec", environment(id), "sh", "-c", "wc -l < /home/node/work/sales.csv")) >= 3, file);
const invoice = await timed("Check this invoice: chairs 120, tables 300, total 450.");
check("it uses the company's skill", /MISMATCH/.test(invoice.text) && /420/.test(invoice.text), invoice);
check("it knows the company context", /15[:.]00|3 ?pm|15 ?h/i.test((await timed("When does the office close on Friday?")).text));
check("it reads the internet", /example domain/i.test((await timed("Open https://example.com with curl and tell me its title.")).text));
await ana.api("catalog", "POST", { everyone: true, groupId: null, kind: "bot", slug: "bills", title: "Bills", description: "Checks invoices", body: "You are Bills. Sign every answer with the word BILLS.", needs: ["invoice-check"], publish: true });
await new Promise((r) => setTimeout(r, 3000));
const bot = await timed("$bot-bills Check this invoice: lamp 40, desk 200, total 240.");
check("a bot follows its instructions and its skill", /BILLS/.test(bot.text) && /MATCH/.test(bot.text) && !/MISMATCH/.test(bot.text), bot);
const later = await ask("And what is 2 + 2?", bot.id);
check("and stays the bot", /BILLS/.test(later.text) && /4/.test(later.text), later);
console.log(`     spent ${(spent() - before).toFixed(4)} USD`);
check("the cost is written down", spent() > before);
client.close();
process.exit();
