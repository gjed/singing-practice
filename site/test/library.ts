import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { exerciseId } from "../../cli/lint.js";

/** The repository root. */
export const repo = join(import.meta.dirname, "../..");

/** The `.vex` text of every exercise under `root` (the repository's by default), by the id the lint gives it: what the pages carry as the library. */
export function exercisesOf(root: string = repo): Record<string, string> {
  const found: Record<string, string> = {};
  for (const category of readdirSync(join(root, "exercises"), { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    for (const file of readdirSync(join(root, "exercises", category.name))) {
      const id = exerciseId(`${category.name}/${file}`);
      if (id !== undefined) found[id] = readFileSync(join(root, "exercises", category.name, file), "utf8");
    }
  }
  return found;
}
