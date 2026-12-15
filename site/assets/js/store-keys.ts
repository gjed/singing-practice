/**
 * Every `singing-practice.*` localStorage key, and nothing else, so that any page can import them for free. What a key holds is
 * described in storage.ts. `plan` is the single choice of plan that versions before the planned instances kept: it is only read,
 * to be moved into `planned` (plan-choice.ts `migratePlan`), and never written.
 */
export const KEYS = {
  language: "singing-practice.language",
  mode: "singing-practice.mode",
  palette: "singing-practice.palette",
  range: "singing-practice.range",
  noteLabels: "singing-practice.noteLabels",
  myExercises: "singing-practice.myExercises",
  favourites: "singing-practice.favourites",
  checkins: "singing-practice.checkins",
  routines: "singing-practice.routines",
  plan: "singing-practice.plan",
  planned: "singing-practice.planned",
  myPlans: "singing-practice.myPlans",
  pitchCheck: "singing-practice.pitchCheck",
  accountNudge: "singing-practice.accountNudge",
} as const;
