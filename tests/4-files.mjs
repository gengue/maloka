// The simple web finds, opens and downloads files. Works on any running setup.
import { APP, check, environment, docker, login, realFetch, sql, t3For } from "./client.mjs";

const { cookie } = await login("carla@example.test");
const { client, online, use } = t3For(cookie);
await online;
use();
const id = sql("select id from users where email = 'carla@example.test'");
await client.files("");
docker("exec", environment(id), "sh", "-c", "cd /home/node/work && mkdir -p sub && echo a,b > list.csv && echo hi > 'sub/año #1.txt' && echo '<p>x' > page.html");
const top = await client.files("");
check("folders come first", top[0].folder && top.some((e) => e.path === "list.csv" && !e.folder), top);
check("a folder shows what it holds", (await client.files("sub"))[0]?.path === "sub/año #1.txt");
const get = async (path, download) => fetch(APP + (await client.fileAddress(path, download)), { headers: { cookie } });
const file = await get("sub/año #1.txt", true);
check("a file downloads", (await file.text()) === "hi\n" && file.headers.get("content-disposition")?.startsWith("attachment"));
check("also by its full path", (await (await get("/home/node/work/list.csv", true)).text()) === "a,b\n");
const page = await get("page.html", false);
check("a page opens shut in, away from the session", page.status === 200 && page.headers.get("content-security-policy")?.includes("sandbox"), page.headers.get("content-security-policy"));
check("what a browser cannot show is refused", await get("list.csv", false).then(() => false, () => true));
check("a missing file is refused", await get("nothing.csv", true).then(() => false, () => true));
const address = APP + (await client.fileAddress("list.csv", true));
const other = await login("bruno@example.test");
check("it does not open without signing in", (await realFetch(address, { redirect: "manual" })).status === 401);
check("nor for another person", !(await (await realFetch(address, { headers: { cookie: other.cookie } })).text()).includes("a,b"));
client.close();
process.exit();
