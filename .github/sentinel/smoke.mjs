// Opens the live app in a real browser after every production deployment.
// Signed out by default: proves the right version is served, the program starts, sign-in is available, the
// backend answers, and the main workflow addresses are guarded. With SMOKE_EMAIL / SMOKE_PASSWORD set it also
// opens the main screens. It never writes: every request that would change data is blocked in the browser.
// This log is public: only statuses are printed, never page text, addresses with ids, or data.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(process.env.PW_DIR ? `${process.env.PW_DIR}/x.js` : import.meta.url);
const { chromium } = require("playwright-core");

const APP = (process.env.APP_URL || "https://bizdocs-v2.vercel.app").replace(/\/$/, "");
const WANT = process.env.EXPECT_SHA || "";
const env = Object.fromEntries([...readFileSync(".env", "utf8").matchAll(/^(\w+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]));
const API = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY;
const SCREENS = ["/grn", "/stock-register", "/delivery-challans", "/purchase-orders", "/job-works", "/items"];
let failed = 0;
const check = (name, ok, why = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${!ok && why ? ` (${why})` : ""}`);
  if (!ok) { failed++; console.log(`::error::${name}${why ? `: ${why}` : ""}`); }
};
const get = async (u, headers = {}) => {
  try { return await fetch(u, { headers, signal: AbortSignal.timeout(20000) }); } catch (e) { return { status: 0, text: async () => "" }; }
};

// 1. the right version
let served = "";
for (let i = 0; i < 30; i++) {
  served = /name="bizdocs-commit" content="([0-9a-f]{40})"/.exec(await (await get(APP)).text())?.[1] ?? "";
  if (!WANT || served === WANT) break;
  await new Promise((r) => setTimeout(r, 10000));
}
if (WANT) check("the live address serves the deployed commit", served === WANT, served ? `serves ${served.slice(0, 7)}` : "no version stamp");
else console.log(`info live version ${served.slice(0, 7) || "has no stamp yet"}`);

// 2. sign-in service and data service
check("sign-in service is up", (await get(`${API}/auth/v1/health`, { apikey: KEY })).status === 200);
const rest = await get(`${API}/rest/v1/companies?select=id&limit=1`, { apikey: KEY });
check("data service answers", rest.status > 0 && rest.status < 500, `HTTP ${rest.status}`);

// 3. the program in a browser
const browser = await chromium.launch({ channel: "chrome" });
const open = async () => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const bad = { errors: 0, server: 0, files: 0, blocked: 0 };
  page.on("pageerror", () => bad.errors++);
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin === API && r.status() >= 400) bad.server++;
    if (u.origin === new URL(APP).origin && /\.(js|css)$/.test(u.pathname) && (r.status() >= 400 || /html/.test(r.headers()["content-type"] ?? ""))) bad.files++;
  });
  await ctx.route("**/*", (route) => {
    const r = route.request(), u = new URL(r.url());
    if (/sentry\.io$/.test(u.hostname)) return route.abort();
    const write = u.origin === API && !["GET", "HEAD", "OPTIONS"].includes(r.method())
      && !u.pathname.startsWith("/auth/v1/token") && !/^\/rest\/v1\/rpc\/(get|list|search|fetch|rpc_stock_position)/.test(u.pathname);
    if (write) { bad.blocked++; return route.abort(); }
    return route.continue();
  });
  return { page, bad };
};
try {
  const { page, bad } = await open();
  await page.goto(`${APP}/`, { waitUntil: "domcontentloaded" });
  const form = await page.locator("#si-password").waitFor({ timeout: 30000 }).then(() => true, () => false);
  check("sign-in screen appears", form && (await page.locator("#si-email").isVisible()));
  for (const s of SCREENS) {
    await page.goto(APP + s, { waitUntil: "domcontentloaded" });
    const ok = await page.waitForURL("**/login", { timeout: 20000 }).then(() => true, () => false);
    check(`${s} asks a signed-out visitor to sign in`, ok);
  }
  check("no program errors", bad.errors === 0, `${bad.errors}`);
  check("all program files load", bad.files === 0, `${bad.files}`);

  if (process.env.SMOKE_EMAIL && process.env.SMOKE_PASSWORD) {
    const s = await open();
    await s.page.goto(`${APP}/login`);
    await s.page.locator("#si-email").fill(process.env.SMOKE_EMAIL);
    await s.page.locator("#si-password").fill(process.env.SMOKE_PASSWORD);
    await s.page.locator('button[type="submit"]').click();
    const inside = await s.page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).then(() => true, () => false);
    check("signing in works", inside);
    for (const path of inside ? SCREENS : []) {
      s.bad.errors = s.bad.server = 0;
      await s.page.goto(APP + path, { waitUntil: "domcontentloaded" });
      await s.page.waitForLoadState("networkidle", { timeout: 30000 }).catch(() => {});
      const crashed = await s.page.getByText("Something went wrong").count();
      const empty = (await s.page.locator("#root").innerText()).trim().length < 50;
      check(`${path} opens signed in`, !crashed && !empty && !s.bad.errors && !s.bad.server,
        `crashed ${crashed}, errors ${s.bad.errors}, refused requests ${s.bad.server}`);
    }
  } else console.log("info signed-in screens not tested: no test account is set");
} finally {
  await browser.close();
}
console.log(failed ? `SMOKE: ${failed} failed` : "SMOKE: ok");
process.exit(failed ? 1 : 0);
