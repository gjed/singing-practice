import type { Event } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { showProgress } from "../assets/js/pattern-view";

const notes = (count: number) => {
  const events = Array.from({ length: count }, (_, index) => ({ kind: "note", time: index }) as unknown as Event);
  const items = new Map(events.map((event) => [event, { dataset: {} as Record<string, string> }]));
  return { events, items, states: () => [...items.values()].map((item) => item.dataset["state"]) };
};

describe("showProgress", () => {
  it("marks the notes before the sounding one as sung and the ones after it as to come", () => {
    const { events, items, states } = notes(4);
    showProgress(items as unknown as Parameters<typeof showProgress>[0], events[2]);
    expect(states()).toEqual(["done", "done", "current", "todo"]);
  });

  it("leaves every note to come while nothing in the repetition sounds, as during the cue", () => {
    const { events, items, states } = notes(3);
    showProgress(items as unknown as Parameters<typeof showProgress>[0], undefined);
    expect(states()).toEqual(["todo", "todo", "todo"]);
    showProgress(items as unknown as Parameters<typeof showProgress>[0], { kind: "chord" } as unknown as Event);
    expect(states()).toEqual(["todo", "todo", "todo"]);
    showProgress(items as unknown as Parameters<typeof showProgress>[0], events[0]);
    expect(states()).toEqual(["current", "todo", "todo"]);
  });
});
