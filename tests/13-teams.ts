// Sharing with a team: access follows who is in it, which administrators decide in the app.
import { APP, check, login, sql, type Person } from "./client.ts";

const people = ["ana", "bruno", "carla"].map((name) => `${name}@example.test`);
const [ana, bruno, carla] = await Promise.all(people.map((email) => login(email)));
sql("delete from catalog_items where private");
sql("delete from groups where name in ('Harbor', 'Kitchen', 'Bridge')");
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const seen = async (who: Person, title: string) => (await who.api("catalog")).body.items.find((i) => i.title === title);
const make = async (who: Person, kind: string, title: string, more = {}) => {
  const { status } = await who.api("catalog", "POST", { groupId: null, kind, slug: title.toLowerCase(), title, description: title, body: `${title} rules.`, private: true, publish: true, ...more });
  return status === 204 ? seen(who, title) : { status };
};
const share = (who: Person, item, list, others: any[] = []) => who.api(`catalog/${item.id}/people`, "PUT", { private: true, people: [{ email: "bruno@example.test", role: "own" }, ...list, ...others] });
const put = (name: string, groups) => ana.api(`admin/people/${id[name]}`, "PATCH", { groups });

await ana.api("admin/groups", "POST", { name: "Harbor" });
const teams = async (who: Person) => (await who.api("teams")).body;
const harbor = (await teams(bruno)).find((team) => team.name === "Harbor");
check("anyone sees the names of the teams, and how many are in them", harbor?.people === 0 && Object.keys(harbor).length === 3, harbor);
const lamp = await make(bruno, "bot", "Lamp"), rope = await make(bruno, "skill", "Rope");
check("shared with a team one is not in", (await share(bruno, lamp, [{ groupId: harbor.id, role: "use" }])).status === 204 && (await share(bruno, rope, [{ groupId: harbor.id, role: "edit" }])).status === 204);
check("nobody has it before joining", !(await seen(carla, "Lamp")));
await put("carla", [{ id: harbor.id, editor: false }]);
check("who joins the team gets everything shared with it", (await seen(carla, "Lamp"))?.role === "use" && (await seen(carla, "Rope"))?.role === "edit");
check("it says which team it comes from", (await seen(carla, "Lamp")).teams.join() === "Harbor");
await carla.api(`catalog/${lamp.id}/mine`, "PUT");
await put("carla", []);
check("who leaves the team loses it", !(await seen(carla, "Lamp")) && !(await seen(carla, "Rope")) && (await carla.api(`catalog/${lamp.id}/mine`, "PUT")).status === 403);

// Links.
const copy = async (list) => bruno.api(`shares?${new URLSearchParams([["kind", "file"], ["source", "tide.md"], ["title", "Tide"], ["access", "people"], ...list.map((one) => ["with", one])])}`, "POST", {});
const opens = async (who: Person, link) => (await fetch(`${APP}/shared/${link}`, { headers: { cookie: who.cookie }, redirect: "manual" })).status === 200;
const link = (await copy(["harbor"])).body.id;
check("a link is for a team too, by its name", link && (await bruno.api("shares")).body.mine[0].people.join() === `team:${harbor.id}`, (await bruno.api("shares")).body.mine);
check("it opens for who is in the team and nobody else", !(await opens(carla, link)) && (await put("carla", [{ id: harbor.id, editor: false }]), await opens(carla, link)) && (await carla.api("shares")).body.others.some((one) => one.id === link));
await put("carla", []);
check("not after leaving", !(await opens(carla, link)) && !(await carla.api("shares")).body.others.some((one) => one.id === link));
check("a team that does not exist is refused", (await copy(["nowhere"])).status === 400);

// Without each member adding it.
check("not everyone may add it for a whole team", (await share(bruno, lamp, [{ groupId: harbor.id, role: "use", given: true }])).status === 403);
await put("bruno", [{ id: harbor.id, editor: true }]);
check("who runs the team may", (await share(bruno, lamp, [{ groupId: harbor.id, role: "use", given: true }])).status === 204);
await put("carla", [{ id: harbor.id, editor: false }]);
const hers = await seen(carla, "Lamp");
check("a new member already has it", hers.mine && hers.given, hers);
await carla.api("wake", "POST").catch(() => {});
await put("bruno", []);
check("whoever owns it can still save the rest", (await share(bruno, lamp, [{ groupId: harbor.id, role: "use", given: true }], [{ email: "ana@example.test", role: "use" }])).status === 204);
await put("carla", []);

// A new name, and moving someone from one team to another.
check("only an administrator changes teams", (await bruno.api(`admin/groups/${harbor.id}`, "PATCH", { name: "Mine" })).status === 403 && (await bruno.api("admin/groups", "POST", { name: "Mine" })).status === 403);
await ana.api("admin/groups", "POST", { name: "Kitchen" });
const kitchen = (await teams(ana)).find((team) => team.name === "Kitchen");
check("a name is taken once, and is not empty", (await ana.api(`admin/groups/${harbor.id}`, "PATCH", { name: "Kitchen" })).status === 409 && (await ana.api(`admin/groups/${harbor.id}`, "PATCH", { name: " " })).status === 400);
const model = (await ana.api("admin/people")).body.models[0];
await ana.api(`admin/groups/${harbor.id}`, "PATCH", { models: [model] });
await put("carla", [{ id: harbor.id, editor: false }]);
check("a team gets a new name", (await ana.api(`admin/groups/${harbor.id}`, "PATCH", { name: "Bridge" })).status === 204 && (await teams(ana)).find((team) => team.id === harbor.id)?.name === "Bridge");
check("and keeps its models, its people and what is shared with it", (await ana.api("admin/people")).body.groups.find((g) => g.id === harbor.id).models.join() === model && (await seen(carla, "Lamp"))?.teams.join() === "Bridge");
await put("carla", [{ id: kitchen.id, editor: false }]);
await login("carla@example.test");
check("who changes team loses what the old one had, and signing in changes nothing", !(await seen(carla, "Lamp")) && (await teams(ana)).find((team) => team.id === kitchen.id).people === 1);

// Faces.
const face = async (icon) => (await make(bruno, "bot", `Face ${Math.random()}`.replace(".", ""), { slug: "face", settings: { icon } })).status;
check("a face, a small picture or an emoji", !(await face("face:star:mint:happy")) && !(await face("data:image/webp;base64,UklGRg==")) && !(await face("🦜")));
check("nothing else", (await face("https://example.test/a.png")) === 400 && (await face("data:image/svg+xml;base64,PHN2Zz4=")) === 400 && (await face("<img src=x>")) === 400);

sql("delete from catalog_items where private; delete from groups where name in ('Harbor', 'Kitchen', 'Bridge')");
process.exit();
