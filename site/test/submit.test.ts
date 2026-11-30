import { describe, expect, it } from "vitest";
import { MAX_URL, issueLink, libraryId } from "../assets/js/submit";

const open = (link: ReturnType<typeof issueLink>): URL => {
  if (!link.ok) throw new Error("link too long");
  return new URL(link.url);
};

describe("libraryId", () => {
  it("reads a library exercise id from ?from", () => {
    expect(libraryId("?from=range/major-arpeggio")).toBe("range/major-arpeggio");
    expect(libraryId("?from=range%2Fmajor-arpeggio")).toBe("range/major-arpeggio");
  });

  it("ignores a missing or malformed value", () => {
    for (const search of ["", "?x=1", "?from=", "?from=range", "?from=../etc/passwd", "?from=Range/Major", "?from=a/b/c", "?from=a/b%0Ac"]) {
      expect(libraryId(search)).toBeUndefined();
    }
  });
});

describe("issueLink", () => {
  const text = "{title: Così è già}\n{defaults: start=C3 end=C4}\n[I] 1 3 5 | 1:2 r:2 ?&=+/ #\n";

  it("opens the new-exercise form when there is no library exercise", () => {
    const url = open(issueLink(text, undefined, "Major Arpeggio"));
    expect(url.origin + url.pathname).toBe("https://github.com/gjed/singing-practice/issues/new");
    expect(url.searchParams.get("template")).toBe("02-new-exercise.yml");
    expect(url.searchParams.get("title")).toBe("feat(exercises): add major arpeggio");
    expect(url.searchParams.has("exercise")).toBe(false);
    expect(url.searchParams.get("vex")).toBe(text);
  });

  it("opens the fix form, with the exercise id, for a library exercise", () => {
    const url = open(issueLink(text, "range/major-arpeggio", "Major arpeggio"));
    expect(url.searchParams.get("template")).toBe("01-exercise-fix.yml");
    expect(url.searchParams.get("title")).toBe("fix(exercises): range/major-arpeggio");
    expect(url.searchParams.get("exercise")).toBe("range/major-arpeggio");
    expect(url.searchParams.get("vex")).toBe(text);
  });

  it("keeps the text intact through the encoding, including line endings", () => {
    const crlf = "{title: 日本語 ♯♭}\r\n1 3 5\r\n";
    expect(open(issueLink(crlf, undefined, "t")).searchParams.get("vex")).toBe(crlf);
  });

  it("carries no more than the template, title, exercise and vex", () => {
    const url = open(issueLink(text, "a/b", "t"));
    expect([...url.searchParams.keys()]).toEqual(["template", "title", "exercise", "vex"]);
  });

  it("refuses a link longer than the limit and says how long it would be", () => {
    const link = issueLink("1 3 5 ".repeat(2000), undefined, "t");
    expect(link.ok).toBe(false);
    if (!link.ok) expect(link.length).toBeGreaterThan(MAX_URL);
  });

  it("allows a link right at the limit", () => {
    const base = issueLink("", undefined, "t");
    if (!base.ok) throw new Error("unexpected");
    const room = MAX_URL - base.url.length;
    expect(issueLink("a".repeat(room), undefined, "t").ok).toBe(true);
    expect(issueLink("a".repeat(room + 1), undefined, "t").ok).toBe(false);
  });
});
