import { formatNote } from "@singing-practice/engine";
import { loadCheckins } from "./checkin";
import type { Rating } from "./checkin";
import { t } from "./i18n";
import { isMyPlanId, loadMyPlans } from "./my-plans";
import { loadPlanned } from "./plan-choice";
import { PERIODS, axisOf, minutesOf, offsetOf, playedKind, summarise } from "./progress";
import type { Move, Period, Summary } from "./progress";
import { loadRoutines } from "./routines";
import { STAGE_KEYS, songSummaries } from "./study";
import { listTakes } from "./take";
import { formatDuration, listTracks, trackLabel } from "./track";

/*
 * The Progress page (progress/): the check-ins on the device, read once when the page opens through `loadCheckins` (which moves
 * an older localStorage history first), turned into figures by progress.ts and drawn here. The period switch is three buttons
 * that carry aria-pressed, so it works from the keyboard and with a screen reader. The chart is drawn from plain elements and
 * is hidden from assistive technology except for its text alternative: the label of the chart, which says how the top and the
 * bottom moved, and a table of the weeks beside it. What was played is named from the titles the page carries; a deleted routine,
 * an exercise or a plan the library no longer has gets a plain fallback. The Recordings card sums up each song of the Studio that has takes
 * (study.ts: its takes, the time recorded and the stage of the newest take) and lists the latest takes (take.ts, read without their audio),
 * each a link that opens the Studio on that take with its stage in words, and stays hidden when there are none or the browser refuses
 * IndexedDB. Nothing here evaluates text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`progress page markup is missing ${selector}`);
  return element;
}

const RATING_KEYS: Readonly<Record<Rating, string>> = { easy: "checkinEasy", comfortable: "checkinComfortable", "a-bit-hard": "checkinABitHard", "too-hard": "checkinTooHard" };
const KIND_KEYS = { exercise: "progressKindExercise", routine: "progressKindRoutine", mine: "progressKindMine", plan: "progressKindPlan", favourites: "progressKindFavourites" } as const;
const NONE = "–";
/** How many of the latest takes the Recordings card lists. */
const RECORDINGS_SHOWN = 4;
/** The width in pixels a week label needs: `30 Nov` at 13px, with room either side. */
const LABEL_WIDTH = 56;

interface Titles {
  exercises: Record<string, string>;
  routines: Record<string, string>;
  plans: Record<string, string>;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

/** A time as the page writes it: `14 min`, `2 h 22 min`. */
function timeText(seconds: number): string {
  const minutes = minutesOf(seconds);
  return minutes < 60 ? t("progressMinutes", { n: minutes }) : t("progressHoursMinutes", { h: Math.floor(minutes / 60), m: minutes % 60 });
}

const sessionsText = (n: number): string => t(n === 1 ? "progressSessionsOne" : "progressSessionsMany", { n });

function start(page: HTMLElement): void {
  const titles = JSON.parse(must<HTMLElement>(page, "[data-titles]").textContent ?? "{}") as Titles;
  const summaryLine = must<HTMLElement>(page, "[data-summary]");
  const periods = must<HTMLElement>(page, "[data-periods]");
  const empty = must<HTMLElement>(page, "[data-empty]");
  const body = must<HTMLElement>(page, "[data-body]");
  const chart = must<HTMLElement>(page, "[data-chart]");
  const axisView = must<HTMLElement>(page, "[data-axis]");
  const weeksView = must<HTMLElement>(page, "[data-weeks]");
  const movementLine = must<HTMLElement>(page, "[data-movement]");
  const table = must<HTMLDetailsElement>(page, "[data-table]");
  const tableRows = must<HTMLElement>(page, "[data-table-rows]");
  const recentList = must<HTMLElement>(page, "[data-recent]");
  const recentNone = must<HTMLElement>(page, "[data-recent-none]");
  const perSession = must<HTMLElement>(page, "[data-per-session]");
  const total = must<HTMLElement>(page, "[data-total]");
  const untimed = must<HTMLElement>(page, "[data-untimed]");
  const recordings = must<HTMLElement>(page, "[data-recordings]");
  const takeList = must<HTMLElement>(page, "[data-takes]");
  const songList = must<HTMLElement>(page, "[data-songs]");
  const songsHeading = must<HTMLElement>(page, "[data-songs-heading]");
  const buttons = [...periods.querySelectorAll<HTMLButtonElement>("[data-period]")];

  const lang = document.documentElement.lang || undefined;
  const dayMonth = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" });
  const dayLong = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" });

  /** What a record's `played` is called: the library's title, the singer's own title, or a plain fallback. */
  function titleOf(played: string): string {
    switch (playedKind(played)) {
      case "favourites":
        return t("tab-favourites");
      case "mine": {
        const id = played.slice("mine/".length);
        return loadRoutines().find((routine) => routine.id === id)?.title ?? t("progressDeletedRoutine");
      }
      case "plan": {
        // `plan/<instance id>`: the title of the plan the instance was made from, the library's or one the singer wrote. An instance that was stopped is gone from the list, and so is
        // the plan it came from, unless its id is the plan's (the one migrated from the single plan of older versions); a plan of the singer's that was deleted is no longer named either.
        const id = played.slice("plan/".length);
        const plan = loadPlanned().find((one) => one.id === id)?.plan ?? id;
        return titles.plans[plan] ?? loadMyPlans().find((mine) => mine.id === plan)?.title ?? t(isMyPlanId(plan) ? "planGoneTitle" : "progressDeletedPlan");
      }
      case "routine":
        return titles.routines[played] ?? played;
      case "exercise":
        return titles.exercises[played] ?? played;
    }
  }

  /** The sentence on how the top and the bottom of the band moved. */
  function movementText(summary: Summary): string {
    if (summary.movement) {
      const side = (move: Move, prefix: "progressTop" | "progressBottom"): string =>
        move.from === move.to
          ? t(`${prefix}Same`, { note: formatNote(move.to) })
          : t(`${prefix}${move.to > move.from ? "Up" : "Down"}`, { from: formatNote(move.from), to: formatNote(move.to) });
      return `${side(summary.movement.top, "progressTop")} ${side(summary.movement.bottom, "progressBottom")}`;
    }
    const only = summary.weeks.find((week) => week.lowest !== undefined);
    if (only?.lowest !== undefined && only.highest !== undefined) return t("progressOneWeek", { low: formatNote(only.lowest), high: formatNote(only.highest) });
    return t("progressNoRange");
  }

  function drawChart(summary: Summary, period: Period, movement: string): void {
    const axis = axisOf(summary.weeks);
    chart.hidden = table.hidden = axis === undefined;
    axisView.replaceChildren();
    weeksView.replaceChildren();
    tableRows.replaceChildren();
    if (!axis) return;

    const count = summary.weeks.length;
    chart.setAttribute("aria-label", `${period === "all" ? t("progressChartLabelAll") : t("progressChartLabelWeeks", { weeks: count })} ${movement}`);
    for (const tick of axis.ticks) {
      const label = element("span", "progress-tick", formatNote(tick));
      label.style.top = `${offsetOf(axis, tick)}%`;
      axisView.append(label);
    }

    weeksView.style.gridTemplateColumns = `repeat(${count}, minmax(0, 1fr))`;
    weeksView.style.setProperty("--week-gap", count > 24 ? "2px" : count > 12 ? "8px" : "14px");
    // A label needs room: when the weeks are narrow, every other week or every few weeks is named, counted back from this one so this week keeps its label.
    const every = Math.ceil(count / Math.max(1, Math.floor(weeksView.clientWidth / LABEL_WIDTH)));
    summary.weeks.forEach((week, index) => {
      const column = element("div", "progress-week");
      const track = element("div", "progress-track");
      if (week.lowest !== undefined && week.highest !== undefined) {
        const band = element("span", "progress-band");
        band.toggleAttribute("data-current", index === count - 1);
        band.style.top = `${offsetOf(axis, week.highest)}%`;
        band.style.bottom = `${100 - offsetOf(axis, week.lowest)}%`;
        track.append(band);
      }
      const named = (count - 1 - index) % every === 0;
      column.append(track, element("span", "progress-week-label", named ? dayMonth.format(week.start) : ""));
      weeksView.append(column);

      const row = element("tr");
      const heading = element("th", undefined, dayMonth.format(week.start));
      heading.scope = "row";
      row.append(heading);
      if (week.lowest !== undefined && week.highest !== undefined) {
        row.append(element("td", undefined, formatNote(week.lowest)), element("td", undefined, formatNote(week.highest)));
      } else {
        const cell = element("td", undefined, t(week.sessions === 0 ? "progressNoSessionsWeek" : "progressNoComfortable"));
        cell.colSpan = 2;
        row.append(cell);
      }
      tableRows.append(row);
    });
  }

  function drawRecent(summary: Summary): void {
    recentNone.hidden = summary.recent.length > 0;
    recentList.replaceChildren(
      ...summary.recent.map((session) => {
        const item = element("li", "progress-session");
        const meta = [dayLong.format(session.at), t(KIND_KEYS[playedKind(session.played)])];
        if (session.seconds !== undefined) meta.push(timeText(session.seconds));
        item.append(
          element("b", "progress-session-title", titleOf(session.played)),
          element("span", "progress-session-rating", t(RATING_KEYS[session.rating])),
          element("span", "progress-session-meta", meta.join(" · ")),
          element("span", "progress-session-top", session.top === undefined ? "" : t("progressTop", { note: formatNote(session.top) })),
        );
        return item;
      }),
    );
  }

  function draw(records: Awaited<ReturnType<typeof loadCheckins>>, period: Period): void {
    const summary = summarise(records, period, new Date());
    const weeks = summary.weeks.length;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset["period"] === period));

    const summaryText =
      summary.sessions === 0 && period !== "all"
        ? t("progressNoSessionsWeeks", { weeks })
        : t(period === "all" ? "progressSummaryAll" : "progressSummaryWeeks", { sessions: sessionsText(summary.sessions), weeks });
    // The same text again would be announced again by a screen reader.
    if (summaryLine.textContent !== summaryText) summaryLine.textContent = summaryText;

    const movement = movementText(summary);
    movementLine.textContent = movement;
    drawChart(summary, period, movement);
    drawRecent(summary);

    perSession.textContent = summary.timed === 0 ? NONE : timeText(summary.seconds / summary.timed);
    total.textContent = summary.timed === 0 ? NONE : timeText(summary.seconds);
    untimed.hidden = summary.sessions === 0 || summary.timed === summary.sessions;
  }

  async function drawRecordings(): Promise<void> {
    try {
      const [takes, tracks] = await Promise.all([listTakes(), listTracks()]);
      const titles = new Map(tracks.map((track) => [track.id, trackLabel(track)]));
      const latest = takes.sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || b.id - a.id).slice(0, RECORDINGS_SHOWN);
      recordings.hidden = latest.length === 0;
      const songs = songSummaries(tracks, takes);
      songsHeading.hidden = songList.hidden = songs.length === 0;
      songList.replaceChildren(
        ...songs.map((song) => {
          const item = element("li", "progress-song");
          item.append(
            element("b", "progress-take-name", trackLabel(song)),
            element("span", "progress-take-meta", `${t(song.takes === 1 ? "studioTakeCountOne" : "studioTakeCountMany", { n: song.takes })} · ${t("studioRecordedTime", { time: formatDuration(song.seconds) })} · ${t("progressSongLatest", { stage: t(STAGE_KEYS[song.latest]) })}`),
          );
          return item;
        }),
      );
      takeList.replaceChildren(
        ...latest.map((take) => {
          const item = element("li");
          const link = element("a", "progress-take");
          link.href = `${recordings.dataset["studio"] ?? ""}?take=${take.id}`;
          link.append(
            element("b", "progress-take-name", take.name),
            element("span", "progress-take-meta", `${titles.get(take.track) ?? t("progressTakeNoTrack")} · ${dayLong.format(new Date(take.recordedAt))} · ${t(STAGE_KEYS[take.stage])}`),
            element("span", "progress-take-length", formatDuration(take.duration)),
          );
          item.append(link);
          return item;
        }),
      );
    } catch {
      recordings.hidden = true;
    }
  }

  void drawRecordings();
  void loadCheckins().then((records) => {
    if (records.length === 0) {
      empty.hidden = false;
      return;
    }
    let period: Period = "8w";
    periods.hidden = false;
    body.hidden = false;
    draw(records, period);
    // The room for the week labels changes with the width of the window.
    window.addEventListener("resize", () => draw(records, period));
    for (const button of buttons) {
      button.addEventListener("click", () => {
        const chosen = PERIODS.find((candidate) => candidate === button.dataset["period"]);
        if (chosen === undefined || chosen === period) return;
        period = chosen;
        draw(records, period);
      });
    }
  });
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-progress]");
if (page) start(page);
