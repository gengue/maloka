// Files and conversation survive deleting and recreating the containers. Also times a wake-up from stopped.
import { execFileSync } from "node:child_process";
import { ask, login } from "./client.mjs";
const dc = (...a) => execFileSync("docker", ["compose", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const { cookie } = await login("ana@example.test");
const first = await ask(cookie, "Remember this code: TOPACIO-31. Write it to keep2.txt.");
dc("rm", "-sf", "ana", "bruno"); dc("up", "-d", "ana", "bruno");
const patient = async (...args) => { for (let i = 0; i < 100; i++) { const r = await ask(cookie, ...args); if (!r.error) return r; await new Promise((s) => setTimeout(s, 100)); } throw new Error("no reply"); };
const again = await patient("Which code did I ask you to remember? Code only.", first.threadId);
console.log("after recreating: conversation", again.text.includes("TOPACIO-31"), "| file", dc("exec", "-T", "ana", "cat", "/home/node/work/keep2.txt").includes("TOPACIO-31"));
for (let i = 0; i < 3; i++) {
  dc("stop", "-t", "5", "ana");
  const t = performance.now();
  dc("start", "ana");
  await patient("Say ok.");
  const whole = performance.now() - t;
  const warm = await ask(cookie, "Say ok.");
  console.log("stopped to full reply", Math.round(whole), "ms | same message when running", warm.total, "ms");
}
