// How the installers are made. They are signed when the accounts are in the environment, see docs/develop/desktop.md.
import type { Configuration } from "electron-builder";
import fs from "node:fs";
import path from "node:path";

// A secret that is not set comes empty, and electron-builder takes that for one.
for (const name of Object.keys(process.env)) if (/^(CSC|APPLE|AZURE|MALOKA)_/.test(name) && !process.env[name]) delete process.env[name];
const { MALOKA_URL: url, MALOKA_UPDATES: updates, CSC_LINK, CSC_NAME, AZURE_SIGNING_ACCOUNT, AZURE_SIGNING_ENDPOINT, AZURE_SIGNING_PROFILE, AZURE_SIGNING_PUBLISHER } = process.env;
const root = path.join(import.meta.dirname, "../..");
for (const address of [url, updates]) {
  // Whoever is between could put another page or another program in its place.
  if (address && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(address)) throw new Error(`${address} has to start with https://`);
}
// Only with a certificate that is given or named: one that happens to be in the keychain of who builds may be another company's.
const macSigned = Boolean(CSC_LINK || CSC_NAME);
// Without them electron-builder only warns, and macOS refuses the app.
if (macSigned && !(process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER)) throw new Error("A signed Mac app also needs the key for notarizing");

/** An app for one company knows its address. Without one it asks. */
const ofCompany = path.join(import.meta.dirname, ".run/maloka.json");
fs.mkdirSync(path.dirname(ofCompany), { recursive: true });
if (url) fs.writeFileSync(ofCompany, JSON.stringify({ url: new URL(url).origin }));

const config: Configuration = {
  appId: "dev.maloka.app",
  productName: "Maloka",
  artifactName: "Maloka-${arch}.${ext}",
  directories: { output: "dist", buildResources: "icons" },
  files: ["main.ts", "preload.cjs", "address.html", "icons/icon.png", ".run/ssh.cjs"],
  extraResources: [
    // Without its web, a quarter of the installer: the window shows the company's.
    { from: ".run/${os}-${arch}/t3", to: "t3", filter: ["**/*", "!client/assets"] },
    // Named by itself: electron-builder leaves out the node_modules of a folder.
    { from: ".run/${os}-${arch}/t3/node_modules", to: "t3/node_modules" },
    { from: ".run/${os}-${arch}/opencode/bin", to: "bin" },
    { from: path.join(root, "LICENSE"), to: "licenses/LICENSE" },
    { from: path.join(root, "THIRD_PARTY.md"), to: "licenses/THIRD_PARTY.md" },
    { from: path.join(root, "apps/web/public/T3CODE-LICENSE.txt"), to: "licenses/T3CODE-LICENSE.txt" },
    ...(url ? [{ from: ofCompany, to: "maloka.json" }] : []),
  ],
  electronLanguages: ["en", "en-US"],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
    // On a Mac without a real signature, every new version would ask for the keychain's password.
    enableCookieEncryption: macSigned || process.platform === "win32",
    resetAdHocDarwinSignature: !macSigned,
  },
  npmRebuild: false,
  publish: updates ? { provider: "generic", url: updates } : null,
  afterPack: ({ electronPlatformName, appOutDir }) => {
    if (electronPlatformName === "linux") onlyOwnerWrites(appOutDir);
  },
  mac: {
    target: ["dmg", ...(updates ? (["zip"] as const) : [])],
    icon: "icons/mac.png",
    category: "public.app-category.productivity",
    identity: macSigned ? undefined : "-",
    hardenedRuntime: macSigned,
    entitlements: "entitlements.plist",
    entitlementsInherit: "entitlements.plist",
    notarize: macSigned,
    extendInfo: Object.fromEntries(
      [["Microphone", "use the microphone"], ["Camera", "use the camera"], ["AppleEvents", "control other apps"], ["LocalNetwork", "reach devices on your network"]].map(
        ([what, does]) => [`NS${what}UsageDescription`, `Programs that your assistant runs may ${does}.`],
      ),
    ),
  },
  dmg: { title: "Maloka", contents: [{ x: 140, y: 180 }, { x: 400, y: 180, type: "link", path: "/Applications" }] },
  win: {
    target: "nsis",
    icon: "icons/icon.png",
    signExts: [".node", ".dll"],
    ...(AZURE_SIGNING_ACCOUNT && {
      azureSignOptions: { endpoint: AZURE_SIGNING_ENDPOINT!, codeSigningAccountName: AZURE_SIGNING_ACCOUNT, certificateProfileName: AZURE_SIGNING_PROFILE!, publisherName: AZURE_SIGNING_PUBLISHER! },
    }),
  },
  linux: { target: ["AppImage", "deb"], icon: "icons/icon.png", category: "Office", executableName: "maloka", maintainer: "Maloka", synopsis: "Your company's assistant" },
  // Debian 13 and Ubuntu 24.04 renamed some.
  deb: { depends: ["libasound2t64 | libasound2", "libatspi2.0-0t64 | libatspi2.0-0", "libgbm1", "libgtk-3-0t64 | libgtk-3-0", "libnotify4", "libnss3", "libsecret-1-0", "libuuid1", "libxss1", "libxtst6", "xdg-utils"] },
  // For systems without the old FUSE.
  toolsets: { appimage: "1.0.3" },
};
export default config;

/** Electron's files for Linux come writable for everyone. */
function onlyOwnerWrites(at: string) {
  const { mode } = fs.lstatSync(at);
  if (fs.lstatSync(at).isSymbolicLink()) return;
  if (mode & 0o022) fs.chmodSync(at, mode & 0o7755);
  if (fs.statSync(at).isDirectory()) for (const name of fs.readdirSync(at)) onlyOwnerWrites(path.join(at, name));
}
