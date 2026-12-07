import type { GlideEvent, NoteEvent } from "@singing-practice/engine";

/*
 * The pattern view in words, with no DOM: how the repetition on the screen is sung and the shape of its melody, as the name of a
 * library tile says it ("Legato, rising then falling", `layouts/_partials/tile-label.html`). The tile reads the first repetition
 * from the contour of the exercise (engine/src/contour.ts); this reads the repetition the view shows, so a flipped pattern or a
 * parameter that changes the notes is described as it is drawn. The two use the same rules and the same strings (`artic-*`, `shape-*`).
 *
 * How it is sung: a pattern of glides only is a glide; otherwise legato when the technique is legato, a lip trill or a siren,
 * staccato when any note is short and detached, and separate notes when none of that holds. A pattern with notes that also has a
 * glide says so (`legato-glide`). The shape is read from the pitches in the order they are sung, a repeated pitch counted once:
 * one pitch is level, one direction is rising or falling, one turn is rising then falling (or the other way), more turns weave.
 */

export type Articulation = "glide" | "legato" | "staccato" | "separate" | "legato-glide" | "staccato-glide" | "separate-glide";
export type Shape = "level" | "rising" | "falling" | "rising-falling" | "falling-rising" | "weaving";

export interface Contour {
  articulation: Articulation;
  shape: Shape;
}

const LEGATO_TECHNIQUES = ["legato", "lip trill", "siren"];
/** A staccato note is one of at most this many beats. */
const STACCATO_MAX = 0.5;

/** The pitches sung, in order, a repeated one counted once. A glide sings its two ends. */
function pitchesOf(sung: readonly (NoteEvent | GlideEvent)[]): number[] {
  const pitches: number[] = [];
  for (const event of sung) {
    for (const pitch of event.kind === "glide" ? event.midi : [event.midi]) {
      if (pitches.length === 0 || pitches[pitches.length - 1] !== pitch) pitches.push(pitch);
    }
  }
  return pitches;
}

/**
 * The contour of `sung`, the notes and glides of one repetition in the order they are sung, as written: from `expand` with
 * `written: true`, so that a note the staccato parameter shortens still has the length the tile judges it by. `technique` is the
 * exercise's technique facet and `articulation` the value of its `articulation` parameter, if it has one.
 */
export function contourOf(sung: readonly (NoteEvent | GlideEvent)[], technique: readonly string[], articulation?: string): Contour {
  const notes = sung.filter((event): event is NoteEvent => event.kind === "note");
  const hasGlide = notes.length < sung.length;
  const detached = technique.includes("staccato") || articulation === "staccato";
  let how: "glide" | "legato" | "staccato" | "separate" = "separate";
  if (notes.length === 0 && hasGlide) how = "glide";
  else if (technique.some((name) => LEGATO_TECHNIQUES.includes(name))) how = "legato";
  else if (detached && notes.some((note) => note.duration <= STACCATO_MAX)) how = "staccato";

  const pitches = pitchesOf(sung);
  let first = 0;
  let last = 0;
  let turns = 0;
  for (let at = 1; at < pitches.length; at++) {
    const direction = (pitches[at] as number) > (pitches[at - 1] as number) ? 1 : -1;
    if (first === 0) first = direction;
    else if (direction !== last) turns++;
    last = direction;
  }
  const shape: Shape = turns === 0 ? (first === 1 ? "rising" : first === -1 ? "falling" : "level") : turns === 1 ? (first === 1 ? "rising-falling" : "falling-rising") : "weaving";

  return { articulation: hasGlide && how !== "glide" ? (`${how}-glide` as Articulation) : how, shape };
}

/** The words for a contour, such as `Legato, rising then falling`, from the page's strings. */
export const contourText = (contour: Contour, say: (key: string) => string): string => `${say(`artic-${contour.articulation}`)}, ${say(`shape-${contour.shape}`)}`;
