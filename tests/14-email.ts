// Writing to the assistant by email, with a real mail server. Needs tests/compose.yaml, after 5-company.ts.
import { connect } from "node:net";
import { check, docker, environment, login, sql, wait, type Person } from "./client.ts";

const ana = await login("ana@example.test");
const MAILS = `http://localhost:${process.env.MAIL_API_PORT ?? 48187}/api`;
/** Nothing for who has not received any yet: then the server does not know them. */
const inbox = async (email: string) => { const r = await fetch(`${MAILS}/user/${email}/messages`); return r.ok ? r.json() : []; };
const readable = (mime) => mime.replace(/base64\r\n\r\n([\s\S]*?)\r\n\r\n?--/g, (_, body) => `\n${Buffer.from(body, "base64")}\n--`);
await fetch(`${MAILS}/mail/purge`, { method: "POST" });

/** Sends one the way a mail server does. `verdict` is what the company's own server wrote on top. */
async function send(from, text: string, { verdict = "dmarc=pass", id = crypto.randomUUID(), head = "", subject = "A question", file }: { verdict?: string; id?: string; head?: string; subject?: string; file?: string[] } = {}) {
  const domain = from.split("@")[1];
  const body = file
    ? `Content-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n--b\r\nContent-Type: text/csv\r\nContent-Disposition: attachment; filename="${file[0]}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(file[1]).toString("base64")}\r\n--b--`
    : `Content-Type: text/plain; charset=utf-8\r\n\r\n${text}`;
  const message = `Authentication-Results: mx.example.test; ${verdict} header.from=${domain}\r\nFrom: ${from}\r\nTo: helper@example.test\r\nSubject: ${subject}\r\nMessage-ID: <${id}@${domain}>\r\n${head}MIME-Version: 1.0\r\n${body}\r\n.`;
  const socket = connect(Number(process.env.MAIL_PORT ?? 48186), "127.0.0.1");
  const said = () => new Promise<any>((good, bad) => (socket.once("data", (d) => (/^[23]/.test(String(d)) ? good(null) : bad(new Error(String(d))))), socket.once("error", bad)));
  await said();
  for (const line of ["HELO test", `MAIL FROM:<${from}>`, "RCPT TO:<helper@example.test>", "DATA", message, "QUIT"]) (socket.write(`${line}\r\n`), await said());
  return `${id}@${domain}`;
}

for (const c of (await ana.api("admin/channels")).body) if (c.kind === "email") await ana.api(`admin/channels/${c.id}`, "DELETE");
const mail = { address: "helper@example.test", password: "secret", imap: "imap://mail:3143", smtp: "smtp://mail:3025", checker: "mx.example.test" };
const add = (who: Person, more = {}) => who.api("admin/channels", "POST", { kind: "email", title: "Mailbox", mail: { ...mail, ...more } });
check("a wrong password is refused", (await add(ana, { password: "no" })).status === 502);
check("a server that is not encrypted has to be named as such", (await add(ana, { imap: "mail:3143" })).status === 502);
check("the mailbox connects", (await add(ana)).status === 204);
const shown = (await ana.api("admin/channels")).body.find((c) => c.kind === "email");
check("its password is not shown nor stored in the clear", shown && !JSON.stringify(shown).includes("secret") && !sql("select encode(secret, 'escape') from channels").includes("secret"), shown);

check("the same one does not connect twice", (await add(ana)).status === 409);

const first = await send("bruno@example.test", "What is in the table?", { file: ["año.csv", "a,b\n1,2\n"] });
const answer = await wait(async () => (await inbox("bruno@example.test"))[0], 90);
const text = readable(answer?.mimeMessage ?? "");
check("a message is answered to its sender", answer?.subject === "Re: A question" && text.includes("What is in the table?"), answer);
check("as an answer to it, written by a program", text.includes(`In-Reply-To: <${first}>`) && text.includes("Auto-Submitted: auto-replied") && text.includes("text/html"));
const path = text.match(/inbox\/email-[0-9a-f]{8}\/año\.csv/)?.[0];
check("what came with it is in their files", path && docker("exec", environment(sql("select id from users where email = 'bruno@example.test'")), "cat", `/home/node/work/${path}`).includes("1,2"), text);

const own = text.match(/Message-ID: <([^>]+)>/i)[1];
await send("bruno@example.test", `And the second?\r\n\r\nOn Monday, helper wrote:\r\n> the old answer`, { subject: "Re: A question", head: `In-Reply-To: <${own}>\r\nReferences: <${first}> <${own}>\r\n` });
const next = await wait(async () => (await inbox("bruno@example.test"))[1], 90);
const again = readable(next?.mimeMessage ?? "");
check("an answer goes on in the same chat, without the quoted text", again.includes("And the second?") && !again.includes("the old answer") && sql("select count(*) from channel_chats c join channels h on h.id = c.channel_id where h.kind = 'email'") === "1", again);

const before = (await inbox("bruno@example.test")).length;
await send("bruno@example.test", "forged", { verdict: "dmarc=fail" });
await send("mallory@evil.test", "let me in");
await send("bruno@example.test", "I am away", { head: "Auto-Submitted: auto-replied\r\n" });
await send("bruno@example.test", "the last one");
await wait(async () => (await inbox("bruno@example.test")).some((m) => readable(m.mimeMessage).includes("the last one")), 90);
const after = await inbox("bruno@example.test");
check("a forged one, a stranger and an automatic one get no answer", after.length === before + 1 && (await inbox("mallory@evil.test")).length === 0 && !after.some((m) => /forged|I am away/.test(readable(m.mimeMessage))), after.length);

await ana.api(`admin/channels/${shown.id}`, "DELETE");
check("and it can be disconnected", !(await ana.api("admin/channels")).body.some((c) => c.kind === "email"));

// One of a team space.
for (const s of (await ana.api("me")).body.spaces) if (s.name === "Mail desk") await ana.api(`spaces/${s.id}`, "DELETE");
const spaceId = (await ana.api("spaces", "POST", { name: "Mail desk" })).body.id;
await login("bruno@example.test");
check("a team space gets a mailbox", (await ana.api("admin/channels", "POST", { kind: "email", title: "Harbor desk", spaceId, membersOnly: true, mail })).status === 204 && (await ana.api("admin/channels")).body.find((c) => c.kind === "email")?.space === "Mail desk");
check("it is not offered as the way to one's own assistant", !(await ana.api("apps")).body.mail.length);
await send("bruno@example.test", "knock knock", { subject: "Not a member" });
await send("ana@example.test", "When does the ferry leave?", { subject: "Ferry" });
const desk = await wait(async () => (await inbox("ana@example.test")).find((m) => m.subject === "Re: Ferry"), 90);
check("its assistant answers, with the name of the mailbox", /From: "?Harbor desk/.test(desk?.mimeMessage ?? "") && sql("select account_id from channel_chats c join channels h on h.id = c.channel_id where h.kind = 'email'") === String(spaceId), desk);
check("only to members, if it was set so", Boolean(await wait(async () => (await inbox("bruno@example.test")).some((m) => readable(m.mimeMessage).includes("Only members of Mail desk")), 90)));
await ana.api(`spaces/${spaceId}`, "DELETE");
check("and leaves with the space", !(await ana.api("admin/channels")).body.some((c) => c.kind === "email"));
process.exit();
