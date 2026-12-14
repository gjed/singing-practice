import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * The files the release puts into the site for the vocal remover (`make vocal-assets`, site/vocal-assets.sha256) agree with the
 * rest of the repository: the runtime in node_modules is the one that was pinned, and the worker, the attribution and the
 * Makefile name the same model.
 */
const SITE = join(import.meta.dirname, "..");
const ROOT = join(SITE, "..");

const sums = new Map(
  readFileSync(join(SITE, "vocal-assets.sha256"), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      const [hash = "", path = ""] = line.split(/\s+/);
      return [path, hash] as const;
    }),
);
const MODEL = "site/static/models/vocal-removal/UVR-MDX-NET-Inst_HQ_3.onnx";
const RUNTIME = "site/static/vendor/onnxruntime-web/";

describe("site/vocal-assets.sha256", () => {
  it("lists the model and the runtime's files, each with a SHA-256", () => {
    expect(sums.has(MODEL)).toBe(true);
    expect([...sums.keys()].filter((path) => path.startsWith(RUNTIME)).length).toBeGreaterThan(0);
    for (const hash of sums.values()) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lists the runtime files as the installed onnxruntime-web has them, so a new version fails here and not at the release", () => {
    for (const [path, hash] of sums) {
      if (!path.startsWith(RUNTIME)) continue;
      const file = readFileSync(join(ROOT, "node_modules/onnxruntime-web/dist", path.slice(RUNTIME.length)));
      expect(createHash("sha256").update(file).digest("hex"), path).toBe(hash);
    }
  });

  it("belongs to the pinned onnxruntime-web, which the library the bundle carries asks the runtime of by version", () => {
    const pinned = (JSON.parse(readFileSync(join(SITE, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies["onnxruntime-web"];
    const installed = (JSON.parse(readFileSync(join(ROOT, "node_modules/onnxruntime-web/package.json"), "utf8")) as { version: string }).version;
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(installed).toBe(pinned);
  });
});

describe("the model", () => {
  const model = sums.get(MODEL) ?? "";

  it("is the one the worker asks for, by name and by the start of its SHA-256 (which keys the cache)", () => {
    const worker = readFileSync(join(SITE, "assets/js/vocal-worker.ts"), "utf8");
    expect(worker).toContain(`const MODEL = "UVR-MDX-NET-Inst_HQ_3";`);
    expect(worker).toContain(`const MODEL_VERSION = "${model.slice(0, 8)}";`);
    expect(MODEL).toContain("/UVR-MDX-NET-Inst_HQ_3.onnx");
  });

  it("is the one the attribution gives, with the revision the Makefile fetches", () => {
    const attribution = readFileSync(join(SITE, "static/models/vocal-removal/ATTRIBUTION.md"), "utf8");
    const revision = /^VOCAL_MODEL_REV \?= ([0-9a-f]{40})$/m.exec(readFileSync(join(ROOT, "Makefile"), "utf8"))?.[1];
    expect(attribution).toContain(model);
    expect(revision).toBeDefined();
    expect(attribution).toContain(revision ?? "");
  });
});
