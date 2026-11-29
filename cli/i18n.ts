import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Finding } from "./lint.js";

/** Where the UI strings live, relative to the repository root: one `<lang>.toml` per language. */
export const I18N_DIR = "site/i18n";

interface Entry {
  key: string;
  /** Line of the `[key]` header, and the last line of the entry's block. */
  line: number;
  end: number;
  /** The text of `other` and its line, once seen. */
  other?: { text: string; line: number };
}

interface Table {
  file: string;
  entries: Map<string, Entry>;
}

type Add = (file: string, line: number, column: number, message: string) => void;

const HEADER = /^\[([A-Za-z0-9_.-]+)\]\s*$/;
const STRING = /^([A-Za-z]+)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/;

const unescape = (text: string): string => text.replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));

/**
 * Reads a Hugo i18n file. Only the shape the site uses is accepted: `[key]` headers, each followed by
 * `other = "text"` on one line, with comments and blank lines between. Anything else is reported at its line,
 * so the check never guesses what a line meant.
 */
function readTable(root: string, name: string, add: Add): Table {
  const file = `${I18N_DIR}/${name}`;
  const table: Table = { file, entries: new Map() };
  let current: Entry | undefined;
  readFileSync(path.join(root, file), "utf8")
    .split(/\r?\n/)
    .forEach((text, index) => {
      const line = index + 1;
      if (text.trim() === "") return;
      if (text.startsWith("#")) return;
      const header = HEADER.exec(text);
      if (header) {
        const key = header[1] as string;
        if (table.entries.has(key)) add(file, line, 1, `duplicate key "${key}"`);
        current = { key, line, end: line };
        table.entries.set(key, current);
        return;
      }
      const pair = STRING.exec(text);
      if (!pair || !current) {
        add(file, line, 1, 'expected a [key] header or a one-line `other = "text"` under one');
        return;
      }
      current.end = line;
      if (pair[1] === "other") {
        current.other = { text: unescape(pair[2] as string), line };
        if (current.other.text.trim() === "") add(file, line, 1, `"${current.key}" is empty`);
      }
    });
  for (const entry of table.entries.values()) {
    if (entry.other === undefined) add(file, entry.line, 1, `"${entry.key}" has no \`other\` text`);
  }
  return table;
}

/** The placeholders a string fills in: `{n}` for the scripts, `{{ .Piano }}` for the page templates. */
const placeholders = (text: string): string[] =>
  [...(text.match(/\{\{[^}]*\}\}|\{\w+\}/g) ?? [])].map((p) => p.replace(/\s+/g, " ")).sort();

/**
 * Checks `site/i18n/*.toml`: every key is in every file, the files and `site/data/languages.yaml` name the same
 * languages, and a string keeps the placeholders of its English text. A missing key is reported in the file that
 * lacks it, at the line where it would go. Nothing is checked when the directory does not exist.
 */
export function lintI18n(root: string, languages: string[]): Finding[] {
  const dir = path.join(root, I18N_DIR);
  if (!existsSync(dir)) return [];
  const findings: Finding[] = [];
  const add: Add = (file, line, column, message) => findings.push({ file, line, column, severity: "error", message });

  const names = readdirSync(dir).filter((name) => name.endsWith(".toml")).sort();
  const tables = names.map((name) => readTable(root, name, add));
  const codes = names.map((name) => name.slice(0, -".toml".length));
  for (const language of languages) {
    if (!codes.includes(language)) add("site/data/languages.yaml", 1, 1, `language "${language}" has no ${I18N_DIR}/${language}.toml`);
  }
  for (const [index, code] of codes.entries()) {
    if (!languages.includes(code)) add(tables[index]?.file ?? "", 1, 1, `language "${code}" is not listed in site/data/languages.yaml`);
  }

  // The union of the keys, in the order of the first file that has each, English first.
  const ordered = [...tables].sort((a, b) => Number(b.file.endsWith("/en.toml")) - Number(a.file.endsWith("/en.toml")));
  const keys: string[] = [];
  for (const table of ordered) for (const key of table.entries.keys()) if (!keys.includes(key)) keys.push(key);
  const reference = (key: string): { table: Table; entry: Entry } | undefined => {
    for (const table of ordered) {
      const entry = table.entries.get(key);
      if (entry) return { table, entry };
    }
    return undefined;
  };

  for (const table of tables) {
    keys.forEach((key, index) => {
      const own = table.entries.get(key);
      const ref = reference(key);
      if (!ref) return;
      if (!own) {
        const before = keys.slice(0, index).reverse().find((k) => table.entries.has(k));
        const line = before === undefined ? 1 : (table.entries.get(before)?.end ?? 0) + 1;
        add(table.file, line, 1, `missing key "${key}" (see ${ref.table.file}:${ref.entry.line})`);
      } else if (own.other && ref.entry.other && ref.table !== table) {
        const want = placeholders(ref.entry.other.text).join(" ");
        if (placeholders(own.other.text).join(" ") !== want) {
          add(table.file, own.other.line, 1, `"${key}" must keep the placeholders of ${ref.table.file}: ${want === "" ? "none" : want}`);
        }
      }
    });
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
}
