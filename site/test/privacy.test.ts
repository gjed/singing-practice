import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const root = join(site, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

const strings = (lang: string): Record<string, string> =>
  Object.fromEntries([...read(`site/i18n/${lang}.toml`).matchAll(/^\[(\w+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]));

const LANGUAGES = ["en", "it"] as const;
const layout = read("site/layouts/privacy.html");

/** Every key the layout reads, with the numbered ones (`printf "privacyHolds%d"` over a `seq`) written out. */
function keysUsed(): string[] {
  const keys = new Set([...layout.matchAll(/i18n "(\w+)"/g)].map((match) => match[1] as string));
  for (const match of layout.matchAll(/range seq (\d+) (\d+)[^]*?printf "(\w+)%d"/g)) {
    for (let n = Number(match[1]); n <= Number(match[2]); n++) keys.add(`${match[3]}${n}`);
  }
  return [...keys].filter((key) => key.startsWith("privacy") || key === "settingsTitle");
}

describe("the privacy page", () => {
  it("is a page of the site, in the settings tab, with the layout that reads its text", () => {
    const page = read("site/content/privacy.md");
    expect(page).toMatch(/^layout: privacy$/m);
    expect(page).toMatch(/^nav: settings$/m);
    expect(page).toMatch(/^titleKey: privacyTitle$/m);
    expect(page).toMatch(/^\s+render: always$/m);
  });

  it.each(LANGUAGES)("has all its text in %s, with the same placeholders as English", (lang) => {
    const own = strings(lang);
    const english = strings("en");
    const keys = keysUsed();
    expect(keys.length).toBeGreaterThan(25);
    for (const key of keys) {
      expect(own[key], `${lang} ${key}`).toBeTruthy();
      const names = (text: string) => [...text.matchAll(/\{\{\s*\.(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
      expect(names(own[key] as string), key).toEqual(names(english[key] as string));
    }
  });

  it.each(LANGUAGES)("says in %s what is kept, for how long and where, and links the way to delete it and to reach the maintainer", (lang) => {
    const text = Object.entries(strings(lang))
      .filter(([key]) => key.startsWith("privacy"))
      .map(([, value]) => value)
      .join("\n");
    for (const fact of ["35", "14", "eu-central-1", "GitHub Pages", "Cognito", "DynamoDB", "SES", "gjed"]) expect(text, fact).toContain(fact);
    expect(layout).toContain('href="https://github.com/gjed/singing-practice/issues"');
    expect(layout).toContain('"settings/" | relLangURL');
  });
});

describe("what the privacy page says is true of the repository", () => {
  it("keeps the table's point-in-time backups for 35 days", () => {
    const table = read("infra/dynamodb.tf");
    expect(table).toMatch(/point_in_time_recovery\s*{\s*enabled\s*=\s*true/);
    expect(table).toContain("last 35 days");
  });

  it("refuses a deleted account's writes for an hour and a quarter and lets the table expire the marker", () => {
    const limits = read("api/src/limits.ts");
    expect(limits).toMatch(/ACCESS_TOKEN_MS = 60 \* 60 \* 1000/);
    expect(limits).toMatch(/DELETED_MARKER_MS = ACCESS_TOKEN_MS \+ 15 \* 60 \* 1000/);
    expect(read("infra/cognito.tf")).toMatch(/access_token_validity\s*=\s*1\b/);
    expect(read("infra/dynamodb.tf")).toMatch(/ttl\s*{\s*attribute_name\s*=\s*"expiresAt"\s*enabled\s*=\s*true/);
  });

  it("keeps the API's logs for 14 days by default, and logs no IP address, token or user id", () => {
    expect(read("infra/variables.tf")).toMatch(/variable "api_log_retention_days"[^]*?default\s*=\s*14/);
    const gateway = read("infra/apigateway.tf");
    const format = gateway.slice(gateway.indexOf("format = jsonencode"));
    for (const field of ["sourceIp", "identity", "authorizer.claims", "queryString", "Authorization"]) expect(format.slice(0, format.indexOf("})")), field).not.toContain(field);
  });

  it("runs in eu-central-1", () => {
    expect(read("infra/locals.tf")).toMatch(/region\s*=\s*"eu-central-1"/);
  });

  it("has the karaoke copy download one model of the size the page names from the site's own origin, keep it, and decode and process the song in the tab without sending it", () => {
    const bytes = Number(/Size and checksum of the served file:\*\* ([\d,]+) bytes/.exec(read("site/static/models/vocal-removal/ATTRIBUTION.md"))?.[1]?.replace(/,/g, ""));
    for (const lang of LANGUAGES) expect(strings(lang)["privacyDevice"], lang).toContain(`${Math.round(bytes / 1e6)} MB`);
    const worker = read("site/assets/js/vocal-worker.ts");
    for (const line of worker.split("\n").filter((text) => /^const (MODEL_URL|RUNTIME_URL) =/.test(text))) expect(line).toMatch(/new URL\(.*import\.meta\.url\)\.href;$/);
    expect(worker).toContain('const CACHE = "web-demix2-models";');
    expect(worker.match(/\bfetch\(/g)).toEqual(["fetch("]);
    expect(worker).toContain("fetch(MODEL_URL)");
    const removal = read("site/assets/js/vocal-removal.ts");
    expect(removal).toContain("decodeAudioData(");
    expect(removal).not.toMatch(/\b(fetch|sendBeacon)\(|new (XMLHttpRequest|WebSocket|EventSource)\b/);
  });

  it("has no analytics, advertising, tracking or cookies in the pages and scripts", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.(html|ts|js)$/.test(entry.name)) files.push(path);
      }
    };
    walk("site/layouts");
    walk("site/assets/js");
    const bad = /\b(gtag|google-analytics|googletagmanager|plausible|umami|fathom|matomo|sentry|document\.cookie|hotjar|mixpanel|segment\.com)\b/i;
    for (const file of files) expect(read(file), file).not.toMatch(bad);
  });
});

describe("the links to the privacy page", () => {
  const link = /"privacy\/" \| relLangURL/;

  it("is in the footer of every page, in the Account section above the sign-in button, and in Settings", () => {
    expect(read("site/layouts/_partials/footer.html")).toMatch(link);
    const settings = read("site/layouts/settings.html");
    const out = settings.slice(settings.indexOf("data-account-out"), settings.indexOf("data-account-in"));
    expect(out).toMatch(link);
    expect(out.indexOf("accountPrivacy")).toBeLessThan(out.indexOf("data-account-sign-in"));
    expect(out.indexOf("accountSmallPrint")).toBeLessThan(out.indexOf("data-account-sign-in"));
    expect(out).toContain('aria-describedby="{{ $described }}"');
    expect(out).toContain('"pref-account-hint pref-account-benefits pref-account-small pref-account-small-more pref-account-privacy"');
    expect(out).toContain('"pref-account-hint pref-account-hint-more pref-account-privacy"');
    expect(settings.slice(settings.indexOf('aria-labelledby="pref-privacy"'))).toMatch(link);
  });

  it("says in both languages where the privacy page is, in one sentence with the link, kept visible next to the small print of the card, which is one sentence and one behind a toggle, and is not a condition of signing in", () => {
    for (const lang of LANGUAGES) {
      const text = strings(lang)["accountPrivacy"] as string;
      expect(text.match(/[.!?](\s|$)/g)?.length).toBe(1);
      expect(text).toContain("{{ .Link }}");
      for (const key of ["accountSmallPrint", "accountSmallPrintMore"]) expect((strings(lang)[key] as string).match(/[.!?](\s|$)/g)?.length, `${lang} ${key}`).toBe(1);
      for (const key of ["accountPrivacy", "accountSmallPrint"]) expect(strings(lang)[key]).not.toMatch(/accept|accett/i);
    }
  });

  it("goes with the footer on every layout that has one: the base layout includes it", () => {
    expect(read("site/layouts/baseof.html")).toContain('partial "footer.html"');
  });
});
