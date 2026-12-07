// Takes the documentation screenshots from a seeded instance.
//   node capture.mjs <base-url> <ja|en> <out-dir>
// CHROMIUM_PATH points Playwright at an already installed Chromium.

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright";

import { ADMIN_EMAIL, ADMIN_PASSWORD, USER_PASSWORD, data, pm } from "./data.mjs";

const [base, locale, outRoot] = process.argv.slice(2);
if (!outRoot) throw new Error("usage: node capture.mjs <base-url> <ja|en> <out-dir>");
const out = path.join(outRoot, locale);
await mkdir(out, { recursive: true });

const here = path.dirname(fileURLToPath(import.meta.url));
const messages = JSON.parse(await readFile(path.join(here, `../../web/messages/${locale}.json`), "utf8"));
// Tab labels without their "{count}" placeholder, e.g. "パッケージ (".
const label = (text) => text.split("{")[0].trim();

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  colorScheme: "light",
  locale,
});
let page = await context.newPage();

async function settle() {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
}

async function shot(name, { fullPage = false, target } = {}) {
  await settle();
  const file = path.join(out, `${name}.png`);
  if (target) await target.screenshot({ path: file });
  else await page.screenshot({ path: file, fullPage });
  console.log(`  ${locale}/${name}.png`);
}

async function open(route) {
  await page.goto(`${base}/${locale}${route}`);
  await settle();
}

async function tab(text, name, options) {
  await page.getByRole("tab").filter({ hasText: label(text) }).first().click();
  await shot(name, options);
}

/** A section inside a project tab (セキュリティ → 脆弱性, 営業・収支 → 見積・請求). */
async function sub(tabText, text, name, options) {
  await page.getByRole("tab").filter({ hasText: label(tabText) }).first().click();
  await page.getByRole("tab").filter({ hasText: label(text) }).last().click();
  await shot(name, options);
}

/** A section of the project's Settings tab (members, repositories, webhooks, CI). */
async function section(text, name, options) {
  await page.getByRole("tab").filter({ hasText: label(messages.project.tabs.settings) }).first().click();
  await page.getByRole("navigation", { name: messages.project.tabs.settings }).getByRole("button", { name: text }).click();
  await shot(name, options);
}

async function login(email, password) {
  await open("/login/");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.getByRole("button", { name: /ログイン|Log in|Sign in/i }).click();
  await page.waitForFunction(() => localStorage.getItem("vectana.access"));
}

async function get(apiPath) {
  return page.evaluate(async (p) => {
    const res = await fetch(`/api${p}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("vectana.access")}` },
    });
    return res.json();
  }, apiPath);
}

// The docs must look like the app on a reader's machine. Chromium on Linux
// draws Japanese with whatever CJK font is installed (IPA, WenQuanYi...), so
// the screenshots must come from macOS, where the font stack resolves to the
// system font and Hiragino Sans. Asks Chromium which fonts it actually used.
async function checkFonts() {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "h1" });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  const used = fonts.map((f) => f.familyName);
  console.log(`  fonts (${locale}): ${used.join(", ")}`);
  const want = locale === "ja" ? /Hiragino|ヒラギノ/ : /SF|System Font|Helvetica/;
  if (!used.some((name) => want.test(name)) && !process.env.ALLOW_OTHER_FONTS) {
    throw new Error(
      `the page renders with ${used.join(", ")}, not the macOS system fonts readers see. ` +
        "Take the screenshots on macOS (or set ALLOW_OTHER_FONTS=1 for a throwaway run).",
    );
  }
  await cdp.detach();
}

// Login: the empty form, then sign in through it.
await open("/login/");
await shot("login");
await login(ADMIN_EMAIL, ADMIN_PASSWORD);

await open("/");
await checkFonts();
await shot("dashboard");

await open("/org/");
await shot("org-dashboard", { fullPage: true });

await open("/projects/");
await shot("projects");

const projects = await get("/projects");
const idOf = (key) => {
  const name = data[locale].projects.find((p) => p.key === key)?.name ?? pm[locale].deals.find((p) => p.key === key).name;
  return projects.find((p) => p.name === name).id;
};
const tabs = messages.project.tabs;

// Pin two projects to the sidebar, as a user would from the project's ⋯ menu.
await page.evaluate((ids) => localStorage.setItem("vectana.pinnedProjects", JSON.stringify(ids)), [idOf("portal"), idOf("api")]);
await open("/");
await shot("dashboard");
await page.keyboard.press("Control+k");
await page.getByRole("dialog").waitFor();
await shot("command-palette");
await page.keyboard.press("Escape");

await open(`/projects/detail/?id=${idOf("portal")}`);
await shot("project-overview", { fullPage: true });
await tab(tabs.tasks, "project-gantt");
const security = messages.project.security;
const business = messages.project.business;
await sub(tabs.security, security.tasks, "project-security");
await sub(tabs.business, business.estimates, "project-estimates", { fullPage: true });
await sub(tabs.business, business.actuals, "project-actuals", { fullPage: true });
await sub(tabs.security, security.vulns, "project-vulns");
await sub(tabs.security, security.eol, "project-eol");
await sub(tabs.security, security.packages, "project-packages");
const sections = messages.project.settingsNav;
await section(sections.members, "project-members");
await section(sections.repos, "project-repos");
await section(sections.webhooks, "project-webhooks");
await section(sections.tokens, "project-tokens");

await open(`/projects/detail/?id=${idOf("mobile")}`);
await tab(tabs.tasks, "project-board", { fullPage: true });

await open(`/projects/detail/?id=${idOf("api")}`);
await tab(tabs.tasks, "project-maintenance");

await open(`/projects/detail/?id=${idOf("production")}`);
await shot("deal-overview");
// Moving a deal to 受注 opens a dialog to pick the accepted estimate.
await page.getByRole("button", { name: messages.stage.go.replace("{stage}", messages.labels.projectStatus.won) }).click();
await page.getByRole("dialog").waitFor();
await shot("stage-win");
await page.keyboard.press("Escape");
await sub(tabs.business, business.activity, "project-activity");

await open("/customers/");
await shot("customers");

await open("/billing/");
await shot("billing");

await open("/vulnerabilities/");
await shot("vulnerabilities");

await open("/eol/");
await shot("eol");

await open("/settings/");
await shot("settings", { fullPage: true });
await shot("personal-tokens", {
  target: page.locator("[data-slot=card]").filter({ hasText: messages.personalTokens.title.split("（")[0].split(" (")[0] }).first(),
});

await open("/admin/");
const admin = messages.admin.tabs;
await shot("admin-companies");
await tab(admin.departments, "admin-departments");
await tab(admin.users, "admin-users");
await tab(admin.invitations, "admin-invitations");
await tab(admin.system, "admin-system");

// The consent page a claude.ai connector opens (remote MCP).
const client = await page.evaluate(async () => {
  const res = await fetch("/api/oauth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }),
  });
  return res.json();
});
const query = new URLSearchParams({
  response_type: "code",
  client_id: client.client_id,
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  code_challenge_method: "S256",
  state: "docs",
});
await page.goto(`${base}/oauth/authorize?${query}`);
await shot("oauth-consent");

// Timesheet as a team lead with hours entered.
await context.clearCookies();
await page.evaluate(() => localStorage.clear());
await login(Object.keys(pm[locale].roles)[1], USER_PASSWORD);
await open("/timesheet/");
await shot("timesheet");

await browser.close();
