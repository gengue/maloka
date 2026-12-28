// Gets what goes in the app beside our window: T3 Code's own server release and OpenCode, both as they are published and in the
// versions that the cloud uses, and T3 Code's way to reach other devices, made from its source. Usage: parts.ts [--x64 | --arm64]
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const here = import.meta.dirname;
const read = (file: string) => fs.readFileSync(path.join(here, "../..", file), "utf8");
const t3 = /T3_VERSION: *([^ }]+)/.exec(read("compose.yaml"))![1]!;
const opencode = /OPENCODE_VERSION=(\S+)/.exec(read("apps/environment/Dockerfile"))![1]!;

const arch = process.argv.find((one) => /^--(x64|arm64)$/.test(one))?.slice(2) ?? process.arch;
const system = process.platform;
const windows = system === "win32";
if (system === "darwin" && arch === "x64") throw new Error("T3 Code publishes no server for Macs with Intel");
const to = path.join(here, ".run", `${system === "darwin" ? "mac" : windows ? "win" : "linux"}-${arch}`);
const made = path.join(to, "versions.json");
const versions = JSON.stringify({ t3, opencode });

const ssh = getSsh();
if (!fs.existsSync(made) || fs.readFileSync(made, "utf8") !== versions) {
  fs.rmSync(to, { recursive: true, force: true });
  await Promise.all([getT3(), getOpenCode()]);
  fs.writeFileSync(made, versions);
}
await ssh;
console.log(`T3 Code ${t3} and OpenCode ${opencode} are in ${to}`);

async function getT3() {
  const name = `t3-${t3}-${system}-${arch}.${windows ? "zip" : "tar.gz"}`;
  const from = `https://github.com/pingdotgg/t3code/releases/download/v${t3}`;
  const [file, sums] = await Promise.all([get(`${from}/${name}`), get(`${from}/SHA256SUMS`)]);
  const sum = sums.toString().split("\n").find((line) => line.endsWith(name))?.split(" ")[0];
  unpack(file, name, "sha256", "hex", sum, "t3");
}

async function getOpenCode() {
  // The baseline build also runs on processors without AVX2.
  const name = `@opencode/cli-${windows ? "windows" : system}-${arch}${arch === "x64" ? "-baseline" : ""}`;
  const { dist } = JSON.parse(String(await get(`https://registry.npmjs.org/${name}/${opencode}`)));
  unpack(await get(dist.tarball), "opencode.tgz", "sha512", "base64", dist.integrity.replace("sha512-", ""), "opencode");
}

/** ssh.ts and the part of T3 Code that it uses, in one file. T3 Code does not publish that part by itself. */
async function getSsh() {
  const source = fs.readFileSync(path.join(here, "ssh.ts"), "utf8");
  const file = path.join(here, ".run/ssh.cjs");
  const banner = `// T3 Code ${t3}, ${createHash("sha256").update(source).digest("hex")}`;
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8").startsWith(banner)) return;
  const from = path.join(here, ".run/t3-source");
  fs.rmSync(from, { recursive: true, force: true });
  const run = promisify(execFile);
  await run("git", ["-c", "core.longpaths=true", "clone", "-q", "--depth", "1", "--branch", `v${t3}`, "https://github.com/pingdotgg/t3code", from]);
  // A name with an ending on Windows, which only its shell finds. There is nothing in it to escape.
  await run("corepack pnpm install --frozen-lockfile --ignore-scripts --filter @t3tools/ssh...", { cwd: from, shell: true, maxBuffer: 1e8,
    env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" } });
  const entry = path.join(from, "packages/ssh/src/maloka.ts");
  fs.writeFileSync(entry, source);
  const { build } = await import("esbuild");
  await build({ entryPoints: [entry], outfile: file, bundle: true, platform: "node", target: "node24", format: "cjs", banner: { js: banner }, legalComments: "eof" });
  fs.rmSync(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
}

async function get(url: string) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${answer.status} for ${url}`);
  return Buffer.from(await answer.arrayBuffer());
}

function unpack(file: Buffer, name: string, algorithm: string, encoding: "hex" | "base64", sum: string | undefined, folder: string) {
  if (!sum || createHash(algorithm).update(file).digest(encoding) !== sum) throw new Error(`${name} is not what was published`);
  const into = path.join(to, folder);
  fs.mkdirSync(into, { recursive: true });
  const archive = path.join(to, name);
  fs.writeFileSync(archive, file);
  // Windows has this tar too, and it opens zip files. Git's own, which may be found first there, does not.
  execFileSync(windows ? path.join(process.env.SystemRoot!, "System32/tar.exe") : "tar", ["-xf", archive, "-C", into, "--strip-components=1"]);
  fs.rmSync(archive);
}
