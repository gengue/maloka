// What a person puts behind their chats, in a real browser (Chrome has to be installed): a scene or a photo of their own, with words that can still be read.
import { chromium, type Page } from "playwright-core";
import { APP, check, login, pageFor, shot, sql, t3For, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
const ana = await login("ana@example.test"), bruno = await login("bruno@example.test");
await ana.api("me", "PATCH", { mode: "simple", background: "" });
const [day, night] = await Promise.all((["light", "dark"] as const).map(async (colorScheme) => {
  const page = await pageFor(browser, ana, { viewport: { width: 1440, height: 900 }, colorScheme });
  page.on("pageerror", (error) => wrong.push(error.message));
  return page;
})) as [Page, Page];
const t3 = t3For(ana.cookie); await t3.online;
const chat = await t3.ask("Some words to read. ".repeat(12));
const environment = (await (await t3.fetch("/.well-known/t3/environment")).json()).environmentId;
const home = async (page: Page) => { await page.goto(APP); await page.locator("[data-company-home]").waitFor(); };
const saved = async () => (await ana.api("me")).body.background as string;
const photos = () => Number(sql("select count(*) from backgrounds b join users u on u.id = b.user_id where b.photo is not null and u.email = 'ana@example.test'"));
const put = (who: { cookie: string }, content: Buffer) =>
  fetch(`${APP}/company/me/background`, { method: "PUT", headers: { cookie: who.cookie, "content-type": "application/octet-stream" }, body: new Uint8Array(content) });
const open = (who: { cookie: string }, background: string) =>
  fetch(`${APP}/company/me/background/${background.replace("photo:", "")}`, { headers: { cookie: who.cookie } });

// ---- A scene ----
await home(day);
check("at first there is nothing behind a chat", (await day.locator(".company-background").count()) === 0);
await day.goto(`${APP}/settings/appearance`);
const choices = day.getByRole("group", { name: "Background" });
const choice = (name: string) => choices.getByRole("button", { name, exact: true });
await choice("Amazon").click(); await choice("Cocora").click();
await until(async () => (await saved()) === "cocora", 20, 0.5);
check("of two quick choices the last one stays", (await saved()) === "cocora" && (await choice("Cocora").getAttribute("aria-pressed")) === "true");
await home(day); await home(night);
check("it is behind a new chat, and in another browser too", (await day.locator(".company-background svg").count()) === 1 && (await night.locator(".company-background svg").count()) === 1);
await shot(day, "scene-day"); await shot(night, "scene-night");
check("a scene that does not exist is refused", (await ana.api("me", "PATCH", { background: "moon" })).status === 400 && (await saved()) === "cocora");
check("nobody else has it", (await bruno.api("me")).body.background === "");

// ---- A photo: black and white squares, the worst there is to read on ----
const squares = Buffer.from(await day.evaluate(() => {
  const canvas = document.createElement("canvas"); canvas.width = 4000; canvas.height = 2400;
  const pen = canvas.getContext("2d")!;
  for (let x = 0; x < 4000; x += 200) for (let y = 0; y < 2400; y += 200) { pen.fillStyle = (x + y) % 400 ? "white" : "black"; pen.fillRect(x, y, 200, 200); }
  return canvas.toDataURL("image/png").split(",")[1]!;
}), "base64");
await day.goto(`${APP}/settings/appearance`);
const picking = day.waitForEvent("filechooser");
await choice("Your photo").click();
await (await picking).setFiles({ name: "squares.png", mimeType: "image/png", buffer: squares });
const shown = choices.locator('[aria-pressed="true"] img');
await shown.waitFor();
await until(async () => shown.evaluate((image: HTMLImageElement) => image.naturalWidth > 0), 20, 0.5);
check("one's own photo is made small enough for a screen", (await shown.evaluate((image: HTMLImageElement) => image.naturalWidth)) === 2560);
const photo = await saved();
const reply = await open(ana, photo);
check("and is only a picture, for the person whose it is", reply.status === 200 && reply.headers.get("content-type") === "image/jpeg" && (await open(bruno, photo)).status === 404, [reply.status, reply.headers.get("content-type")]);

/** How well words of a color are read on what is behind them, at its worst. The words themselves are hidden for the picture. */
async function contrast(page: Page, words: string) {
  const at = page.locator(words).last();
  await at.waitFor();
  const box = (await at.boundingBox())!;
  const hide = await page.addStyleTag({ content: "[data-chat-column] > :not(.company-background) { opacity: 0 !important }" });
  await page.waitForTimeout(500);
  const picture = (await page.screenshot({ clip: box })).toString("base64");
  await hide.evaluate((style) => (style as HTMLStyleElement).remove());
  return at.evaluate(async (element, data) => {
    const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
    const light = (r: number, g: number, b: number) => {
      const [x, y, z] = [r, g, b].map((one) => ((one /= 255) <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    pen.fillStyle = getComputedStyle(element).color; pen.fillRect(0, 0, 1, 1);
    const [r, g, b] = pen.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
    const ink = light(r, g, b);
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    canvas.width = image.width; canvas.height = image.height; pen.drawImage(image, 0, 0);
    const all = pen.getImageData(0, 0, canvas.width, canvas.height).data;
    let worst = 21, darkest = 1, brightest = 0;
    for (let i = 0; i < all.length; i += 4) { const back = light(all[i]!, all[i + 1]!, all[i + 2]!); darkest = Math.min(darkest, back); brightest = Math.max(brightest, back); worst = Math.min(worst, (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05)); }
    return { worst: Math.round(worst * 10) / 10, varied: brightest - darkest > 0.005 };
  }, picture);
}
const read = (behind: string) => Promise.all(([["day", day], ["night", night]] as const).map(async ([when, page]) => {
  await home(page);
  const greeting = await contrast(page, "[data-company-home] p"); await shot(page, `${behind}-new-${when}`);
  await page.goto(`${APP}/${environment}/${chat.id}`);
  const answer = await contrast(page, ".chat-markdown"), title = await contrast(page, "[data-chat-header] h2, [data-chat-header] [data-thread-title]");
  await shot(page, `${behind}-chat-${when}`);
  check(`by ${when}, words on a ${behind} can be read`, [greeting, answer, title].every(({ worst, varied }) => worst >= 4.5 && (varied || behind !== "photo")), { greeting, answer, title });
}));
await read("photo");

// ---- What is no photo, and taking it away ----
check("a file that is no picture is refused", (await put(ana, Buffer.from("<svg onload=alert(1)>"))).status === 400);
check("and so is one that is too large", (await put(ana, Buffer.alloc(4 << 20))).status === 413 && (await saved()) === photo);
await day.goto(`${APP}/settings/appearance`);
await choice("Llanos").click();
await until(async () => (await saved()) === "llanos", 20, 0.5);
check("a photo that is no longer used is deleted", photos() === 0 && (await open(ana, photo)).status === 404);
await read("scene");
await put(ana, squares); await ana.api("me", "PATCH", { mode: "advanced" });
await night.goto(APP); await night.locator('html[data-mode="advanced"] .company-background[data-new="true"] img').waitFor();
const top = await contrast(night, "[data-chat-header] h2"); await shot(night, "advanced");
check("the advanced view has it too, also below the title", top.worst >= 4.5 && top.varied, top);
await ana.api("me", "PATCH", { mode: "simple", background: "" });
check("no page broke", wrong.length === 0, wrong);
await browser.close(); process.exit();
