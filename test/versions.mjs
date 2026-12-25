// Moves the same two people through several T3 Code versions. The gateway and the screen never change.
// usage: versions.mjs <version>...   Starts from empty volumes: it deletes this prototype's own data.
import { execFileSync } from "node:child_process";
import { ask, login } from "./client.mjs";
const compose = (version, ...args) =>
  execFileSync("docker", ["compose", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, T3_VERSION: version } }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const versions = process.argv.slice(2);
compose(versions[0], "down", "-v", "-t", "5");
let thread, failed = 0;
for (const version of versions) {
  compose(version, "up", "-d", "-t", "5");
  let info;
  for (let i = 0; i < 80 && !info; i++) {
    try { info = JSON.parse(compose(version, "exec", "-T", "gateway", "wget", "-qO-", "http://ana:3773/.well-known/t3/environment")); } catch { await sleep(250); }
  }
  let session;
  for (let i = 0; i < 40 && session?.status !== 200; i++) session = await login("ana@example.test").catch(() => sleep(250));
  const tries = [];
  const attempt = async (...args) => {
    for (let i = 1; ; i++) {
      const r = await ask(session.cookie, ...args);
      if (!r.error || i === 5) { tries.push(i); return r; }
      await sleep(1000);
    }
  };
  const fresh = await attempt("Give me a company greeting in one sentence.");
  const skill = fresh.text.includes("ORQUIDEA-7");
  let kept = "first version";
  if (thread) {
    const old = await attempt("Which code did I ask you to remember? Reply with the code only.", thread);
    const file = compose(version, "exec", "-T", "ana", "cat", "/home/node/work/keep.txt");
    kept = `conversation ${old.text.includes("ZAFIRO-19")} file ${file.includes("ZAFIRO-19")}`;
    if (!old.text.includes("ZAFIRO-19") || !file.includes("ZAFIRO-19")) failed++;
  } else {
    const first = await attempt("Remember this code: ZAFIRO-19. Also write it to keep.txt.");
    thread = first.threadId;
  }
  if (fresh.error || !skill || info?.serverVersion !== version) failed++;
  console.log(`${info?.serverVersion} protocol ${info?.orchestrationProtocolVersion} | reply ${!fresh.error} pieces ${fresh.pieces} | skill ${skill} | kept: ${kept} | tries ${tries}`);
}
process.exit(failed ? 1 : 0);
