import { describe, expect, it } from "vitest";
import type { Table } from "@singing-practice/api/table";
import { FakeTable } from "../../api/test/fake-table.js";
import { run } from "../vex.js";

const ID = "Zr3mK0p2VbQw9xYhL4tNcA";
const OTHER = "Qq3mK0p2VbQw9xYhL4tNcB";
const NOW = Date.UTC(2026, 11, 9, 8, 0, 0);

function entry(id: string, publishedAt: string, extra: Record<string, unknown> = {}) {
  return { pk: `GAL#${id}`, sk: "ENTRY", id, ownerSub: "owner", displayName: "Alice", title: "T", text: "x", publishedAt, status: "visible", listPK: "GALLERY", listSK: `${publishedAt}#${id}`, ...extra };
}

async function setup() {
  const table = new FakeTable();
  await table.put(entry(ID, "2026-12-07T12:00:00.000Z"));
  await table.put(entry(OTHER, "2026-12-07T13:00:00.000Z"));
  const opened: string[] = [];
  async function vex(argv: string[], env: Record<string, string | undefined> = {}, open?: (name: string) => Promise<Table>) {
    let stdout = "";
    let stderr = "";
    const code = await run(argv, {
      root: "/nowhere",
      cwd: "/nowhere",
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
      env,
      now: () => NOW,
      openTable: open ?? (async (name) => (opened.push(name), table)),
    });
    return { code, stdout, stderr };
  }
  return { table, vex, opened };
}

const row = (table: FakeTable, id: string) => table.rows.get(`GAL#${id}\u0000ENTRY`)!;

describe("vex admin hide", () => {
  it("hides an entry and says so, taking it out of the public index", async () => {
    const { table, vex } = await setup();
    const result = await vex(["admin", "hide", ID, "--table", "t"]);
    expect(result).toEqual({ code: 0, stdout: `hidden ${ID}\n`, stderr: "" });
    expect(row(table, ID)).toMatchObject({ status: "hidden" });
    expect(row(table, ID)).not.toHaveProperty("listPK");
    expect(row(table, ID)).not.toHaveProperty("listSK");
    expect(row(table, OTHER)).toMatchObject({ status: "visible", listPK: "GALLERY" });
  });

  it("is idempotent: a repeat says already hidden, exits 0 and changes nothing", async () => {
    const { table, vex } = await setup();
    await vex(["admin", "hide", ID, "--table", "t"]);
    const before = table.dump();
    const again = await vex(["admin", "hide", ID, "--table", "t"]);
    expect(again).toEqual({ code: 0, stdout: `already hidden ${ID}\n`, stderr: "" });
    expect(table.dump()).toEqual(before);
  });

  it("exits 1 for an entry that is not there, and for an id that cannot be one", async () => {
    const { table, vex } = await setup();
    const before = table.dump();
    const unknown = await vex(["admin", "hide", "D".repeat(22), "--table", "t"]);
    expect(unknown).toEqual({ code: 1, stdout: "", stderr: `no such entry ${"D".repeat(22)}\n` });
    const malformed = await vex(["admin", "hide", "x", "--table", "t"]);
    expect(malformed).toEqual({ code: 1, stdout: "", stderr: "no such entry x\n" });
    expect(table.dump()).toEqual(before);
  });
});

describe("vex admin restore", () => {
  it("restores a hidden entry at its place in the publish order, with the count cleared", async () => {
    const { table, vex } = await setup();
    row(table, ID).reports = 3;
    await vex(["admin", "hide", ID, "--table", "t"]);
    const result = await vex(["admin", "restore", ID, "--table", "t"]);
    expect(result).toEqual({ code: 0, stdout: `restored ${ID}\n`, stderr: "" });
    expect(row(table, ID)).toMatchObject({
      status: "visible",
      listPK: "GALLERY",
      listSK: `2026-12-07T12:00:00.000Z#${ID}`,
      reports: 0,
      restoredAt: new Date(NOW).toISOString(),
    });
    const listed = await table.queryGallery({ limit: 10 });
    expect(listed.items.map((item) => item.id)).toEqual([OTHER, ID]);
  });

  it("is idempotent, and says already visible for an entry that was not hidden", async () => {
    const { table, vex } = await setup();
    const before = table.dump();
    expect(await vex(["admin", "restore", ID, "--table", "t"])).toEqual({ code: 0, stdout: `already visible ${ID}\n`, stderr: "" });
    expect(table.dump()).toEqual(before);
    await vex(["admin", "hide", ID, "--table", "t"]);
    await vex(["admin", "restore", ID, "--table", "t"]);
    expect((await vex(["admin", "restore", ID, "--table", "t"])).stdout).toBe(`already visible ${ID}\n`);
  });

  it("exits 1 for an entry that is not there", async () => {
    const { vex } = await setup();
    expect(await vex(["admin", "restore", "D".repeat(22), "--table", "t"])).toEqual({ code: 1, stdout: "", stderr: `no such entry ${"D".repeat(22)}\n` });
  });
});

describe("the table name", () => {
  it("comes from --table, or from SINGING_PRACTICE_TABLE, and --table wins", async () => {
    const { vex, opened } = await setup();
    await vex(["admin", "hide", ID, "--table", "from-flag"], { SINGING_PRACTICE_TABLE: "from-env" });
    await vex(["admin", "hide", ID], { SINGING_PRACTICE_TABLE: "from-env" });
    await vex(["admin", "hide", "--table", "flag-first", ID]);
    expect(opened).toEqual(["from-flag", "from-env", "flag-first"]);
  });

  it("is required: exits 1 and says what to set, without opening anything", async () => {
    const { table, vex, opened } = await setup();
    const before = table.dump();
    const result = await vex(["admin", "hide", ID], {});
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("--table");
    expect(result.stderr).toContain("SINGING_PRACTICE_TABLE");
    expect(result.stderr).toContain("tofu -chdir=infra output -raw table_name");
    expect((await vex(["admin", "hide", ID], { SINGING_PRACTICE_TABLE: "" })).code).toBe(1);
    expect(opened).toEqual([]);
    expect(table.dump()).toEqual(before);
  });
});

describe("what AWS says", () => {
  const failing = (name: string, message: string) => async () => {
    throw Object.assign(new Error(message), { name });
  };
  const withError = async (name: string, message: string) => {
    const { vex } = await setup();
    return vex(["admin", "hide", ID, "--table", "t"], {}, async () => ({ hideEntry: failing(name, message) }) as unknown as Table);
  };

  it("names missing credentials and what to set", async () => {
    const result = await withError("CredentialsProviderError", "Could not load credentials from any providers");
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("AWS_PROFILE");
    expect(result.stderr).not.toContain("providers");
  });

  it("fails the same way when opening the table is what fails", async () => {
    const { vex } = await setup();
    const result = await vex(["admin", "hide", ID, "--table", "t"], {}, failing("CredentialsProviderError", "Could not load credentials from any providers"));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("AWS_PROFILE");
  });

  it("names a missing region", async () => {
    const result = await withError("Error", "Region is missing");
    expect(result).toMatchObject({ code: 1 });
    expect(result.stderr).toContain("AWS_REGION");
  });

  it("names an expired or refused login, and a table that is not there", async () => {
    const expired = await withError("ExpiredTokenException", "The security token included in the request is expired");
    expect(expired.code).toBe(1);
    expect(expired.stderr).toContain("sign in again");
    const gone = await withError("ResourceNotFoundException", "Requested resource not found");
    expect(gone.code).toBe(1);
    expect(gone.stderr).toContain("no table t");
  });

  it("passes any other failure on with its name", async () => {
    const result = await withError("ProvisionedThroughputExceededException", "slow down");
    expect(result).toEqual({ code: 1, stdout: "", stderr: "ProvisionedThroughputExceededException: slow down\n" });
  });
});

describe("usage", () => {
  it.each([
    [["admin"]],
    [["admin", "hide"]],
    [["admin", "delete", ID]],
    [["admin", "hide", ID, "extra"]],
    [["admin", "hide", "--table"]],
    [["admin", "hide", "--force"]],
  ])("is refused with the usage and exit 2: %j", async (argv) => {
    const { vex, opened } = await setup();
    const result = await vex(argv, { SINGING_PRACTICE_TABLE: "t" });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("vex admin hide|restore <entry id> [--table name]");
    expect(opened).toEqual([]);
  });

  it("is in the usage of vex, with the way to find the table name", async () => {
    const { vex } = await setup();
    const { stderr } = await vex(["nothing"]);
    expect(stderr).toContain("vex admin hide|restore");
    expect(stderr).toContain("SINGING_PRACTICE_TABLE");
    expect(stderr).toContain("tofu -chdir=infra output -raw table_name");
  });
});
