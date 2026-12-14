import { describe, expect, it } from "vitest";
import { STAGE_KEYS, songSummaries, stageTotals, study, timeline } from "../assets/js/study";
import type { StudyTake } from "../assets/js/study";
import { STAGES } from "../assets/js/take";

const take = (id: number, day: number, stage: StudyTake["stage"], duration: number, over: Partial<StudyTake> = {}): StudyTake => ({
  id,
  name: `Take ${id}`,
  recordedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`,
  duration,
  stage,
  ...over,
});

describe("timeline", () => {
  it("puts the takes oldest first, and the lower key first for the same instant", () => {
    const takes = [take(3, 9, "learning", 10), take(1, 7, "learning", 10), take(5, 8, "learning", 10), take(4, 8, "learning", 10)];
    expect(timeline(takes).map((entry) => entry.id)).toEqual([1, 4, 5, 3]);
  });

  it("does not change the list it is given", () => {
    const takes = [take(2, 9, "learning", 10), take(1, 7, "learning", 10)];
    timeline(takes);
    expect(takes.map((entry) => entry.id)).toEqual([2, 1]);
  });
});

describe("study", () => {
  it("is empty for a song with no takes: every stage is there with nothing in it", () => {
    const empty = study([]);
    expect(empty).toEqual({
      timeline: [],
      stages: STAGES.map((stage) => ({ stage, takes: 0, seconds: 0 })),
      takes: 0,
      seconds: 0,
    });
    expect(empty).not.toHaveProperty("latest");
  });

  it("counts one stage, with the time as the sum of the lengths of its takes", () => {
    const result = study([take(1, 7, "learning", 62.5), take(2, 8, "learning", 30)]);
    expect(result.stages).toEqual([
      { stage: "learning", takes: 2, seconds: 92.5 },
      { stage: "getting-there", takes: 0, seconds: 0 },
      { stage: "memorised", takes: 0, seconds: 0 },
    ]);
    expect(result).toMatchObject({ takes: 2, seconds: 92.5, latest: "learning" });
  });

  it("counts every stage, in the order of the stages whatever the order of the takes", () => {
    const result = study([take(3, 10, "memorised", 70), take(1, 7, "learning", 60), take(2, 8, "getting-there", 65), take(4, 11, "getting-there", 5)]);
    expect(result.stages.map((total) => total.stage)).toEqual([...STAGES]);
    expect(result.stages.map((total) => [total.takes, total.seconds])).toEqual([
      [1, 60],
      [2, 70],
      [1, 70],
    ]);
    expect(result.takes).toBe(4);
    expect(result.seconds).toBe(200);
  });

  it("lists the takes by date and stage, oldest first, and takes the latest stage from the newest take", () => {
    const result = study([take(3, 10, "memorised", 70), take(1, 7, "learning", 60), take(2, 8, "getting-there", 65)]);
    expect(result.timeline.map((entry) => [entry.id, entry.stage])).toEqual([
      [1, "learning"],
      [2, "getting-there"],
      [3, "memorised"],
    ]);
    expect(result.latest).toBe("memorised");
    // The newest take is not the one with the furthest stage: a singer can go back.
    expect(study([take(1, 7, "memorised", 60), take(2, 8, "learning", 65)]).latest).toBe("learning");
  });

  it("moves a take on the timeline and between the counts when its stage changes", () => {
    const before = [take(1, 7, "learning", 60), take(2, 8, "learning", 40)];
    const after = before.map((entry) => (entry.id === 1 ? { ...entry, stage: "memorised" as const } : entry));
    expect(study(before).stages.map((total) => total.takes)).toEqual([2, 0, 0]);
    const result = study(after);
    expect(result.stages.map((total) => [total.takes, total.seconds])).toEqual([
      [1, 40],
      [0, 0],
      [1, 60],
    ]);
    expect(result.timeline.map((entry) => entry.stage)).toEqual(["memorised", "learning"]);
  });

  it("drops a deleted take from the timeline, the counts and the time", () => {
    const takes = [take(1, 7, "learning", 60), take(2, 8, "getting-there", 40), take(3, 9, "getting-there", 25)];
    const result = study(takes.filter((entry) => entry.id !== 2));
    expect(result.timeline.map((entry) => entry.id)).toEqual([1, 3]);
    expect(result.stages.map((total) => [total.takes, total.seconds])).toEqual([
      [1, 60],
      [1, 25],
      [0, 0],
    ]);
    expect(result).toMatchObject({ takes: 2, seconds: 85 });
    expect(study(takes.filter((entry) => entry.id === 1)).latest).toBe("learning");
  });

  it("keeps the section label on the takes of the timeline", () => {
    expect(study([take(1, 7, "learning", 60, { section: "Chorus" })]).timeline[0]?.section).toBe("Chorus");
  });
});

describe("stageTotals", () => {
  it("counts what it is given, a take at a time", () => {
    expect(stageTotals([{ stage: "memorised", duration: 12 }])).toEqual([
      { stage: "learning", takes: 0, seconds: 0 },
      { stage: "getting-there", takes: 0, seconds: 0 },
      { stage: "memorised", takes: 1, seconds: 12 },
    ]);
  });
});

describe("songSummaries", () => {
  const songs = [
    { id: 1, title: "Autumn Leaves" },
    { id: 2, title: "Summertime" },
    { id: 3, title: "No takes" },
  ];

  it("sums up each song that has takes, the one with the newest take first, with the stage of its newest take", () => {
    const takes = [
      { ...take(1, 7, "learning", 60), track: 1 },
      { ...take(2, 9, "getting-there", 40), track: 1 },
      { ...take(3, 10, "memorised", 20), track: 2 },
    ];
    expect(songSummaries(songs, takes)).toEqual([
      { track: 2, title: "Summertime", takes: 1, seconds: 20, latest: "memorised" },
      { track: 1, title: "Autumn Leaves", takes: 2, seconds: 100, latest: "getting-there" },
    ]);
  });

  it("carries the artist of a song that has one, and no artist key for one that has not", () => {
    const named = [{ id: 1, title: "Autumn Leaves", artist: "Bill Evans" }, { id: 2, title: "Summertime" }];
    const takes = [
      { ...take(1, 7, "learning", 60), track: 1 },
      { ...take(2, 9, "learning", 40), track: 2 },
    ];
    const [second, first] = songSummaries(named, takes);
    expect(first).toMatchObject({ track: 1, title: "Autumn Leaves", artist: "Bill Evans" });
    expect(second).not.toHaveProperty("artist");
  });

  it("leaves out a track with no takes and a take whose track is gone", () => {
    expect(songSummaries(songs, [{ ...take(1, 7, "learning", 60), track: 99 }])).toEqual([]);
    expect(songSummaries(songs, [])).toEqual([]);
  });

  it("follows a deleted take", () => {
    const takes = [
      { ...take(1, 7, "learning", 60), track: 1 },
      { ...take(2, 9, "memorised", 40), track: 1 },
    ];
    expect(songSummaries(songs, takes.slice(0, 1))).toEqual([{ track: 1, title: "Autumn Leaves", takes: 1, seconds: 60, latest: "learning" }]);
  });
});

describe("STAGE_KEYS", () => {
  it("names a string for every stage", () => {
    expect(Object.keys(STAGE_KEYS)).toEqual([...STAGES]);
  });
});
