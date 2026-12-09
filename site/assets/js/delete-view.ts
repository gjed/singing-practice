import type { DeleteAccount, Outcome, Progress } from "./delete-account";

/*
 * The Account section's "Delete my account": a button, an inline confirmation step and one status line (layouts/settings.html), over
 * the flow of delete-account.ts. Written over a few parts of the page that a test can stand in for, so the focus and the clicks are
 * tested without a browser. The line is the section's one `role="status"`: progress and the result are read out where they are, and the
 * focus goes to it only when the deletion is over.
 *
 * Focus: the confirmation step opens with the focus on Cancel (the safe one), Cancel returns it to the button that opened the step, and
 * the end of a successful deletion puts it on the status line, since every button of the signed-in part is gone by then. The buttons are
 * `aria-disabled` while a run goes and not `disabled`: a disabled button that has the focus drops it to the page.
 */

type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** The part of an element this view touches. */
export type Part = Pick<HTMLElement, "hidden" | "textContent" | "focus" | "setAttribute" | "getAttribute" | "addEventListener">;

export interface Parts {
  /** The "Delete my account" button, and the one that opened the step. */
  open: Part;
  step: Part;
  backup: Part;
  cancel: Part;
  confirm: Part;
  /** The section's status line: `role="status"`, focusable with `tabindex="-1"`. */
  status: Part;
}

/** What the view takes from the page besides the elements. */
export interface View {
  deletion: Pick<DeleteAccount, "run">;
  t: Translate;
  /** Downloads a backup of this device; resolves with the file name. */
  backup: () => Promise<string>;
}

/** What the status line says while a run goes: where it is and, for the data, how many items have gone. */
export function progressText(progress: Progress, t: Translate): string {
  switch (progress.step) {
    case "account":
      return t("deleteProgressAccount");
    case "check":
      return t("deleteProgressCheck");
    case "signingOut":
      return t("accountSigningOut");
    default:
      return progress.deleted > 0 ? t("deleteProgressData", { count: progress.deleted }) : t("deleteProgressStart");
  }
}

/** What the status line says when a run is over: that it worked, or where it stopped, whether the data is gone and what to do. Only short codes of an answer are ever in it. */
export function outcomeText(outcome: Outcome, t: Translate): string {
  if (outcome.ok) return outcome.checked ? t("deleteDone") : `${t("deleteDone")} ${t("deleteCheckFailed")}`;
  const parts = [outcome.stage === "data" ? t("deleteFailData") : t("deleteFailAccount")];
  switch (outcome.reason) {
    case "unreachable":
      parts.push(t("deleteReasonUnreachable"));
      break;
    case "busy":
      parts.push(t("deleteReasonBusy"));
      break;
    case "refused":
      parts.push(t("deleteReasonRefused"));
      break;
    case "signedOut":
      break;
    default:
      parts.push(t("deleteReasonOther"));
  }
  if (outcome.code !== undefined) parts.push(t("deleteCode", { code: outcome.code }));
  parts.push(outcome.reason === "signedOut" ? t("deleteSignedOutAgain") : t("deleteTryAgain"));
  return parts.join(" ");
}

/** Wires the parts. Returns what a test (and the page, when the session ends elsewhere) needs: closing the step. */
export function startDeleteView(parts: Parts, view: View) {
  const { open, step, backup, cancel, confirm, status } = parts;
  const { deletion, t } = view;
  let running = false;
  let retry = false;

  const disabled = (part: Part): boolean => part.getAttribute("aria-disabled") === "true";
  const setBusy = (busy: boolean): void => {
    running = busy;
    for (const part of [open, backup, cancel, confirm]) part.setAttribute("aria-disabled", String(busy));
  };

  const close = (): void => {
    step.hidden = true;
    open.setAttribute("aria-expanded", "false");
  };

  open.addEventListener("click", () => {
    if (disabled(open)) return;
    step.hidden = false;
    open.setAttribute("aria-expanded", "true");
    status.textContent = "";
    cancel.focus();
  });

  cancel.addEventListener("click", () => {
    if (disabled(cancel)) return;
    close();
    status.textContent = "";
    open.focus();
  });

  backup.addEventListener("click", async () => {
    if (disabled(backup)) return;
    try {
      status.textContent = t("backupDone", { name: await view.backup() });
    } catch {
      status.textContent = t("backupUnreadable");
    }
  });

  confirm.addEventListener("click", async () => {
    if (running || disabled(confirm)) return;
    setBusy(true);
    status.textContent = t("deleteProgressStart");
    const outcome = await deletion.run();
    setBusy(false);
    status.textContent = outcomeText(outcome, t);
    if (outcome.ok) {
      close();
      status.focus();
      return;
    }
    // The step stays open with the same button, which now says it runs again: a failure is not a reason to ask the question a second time.
    retry = true;
    confirm.textContent = t("deleteRetry");
  });

  return { close, retrying: (): boolean => retry };
}
