import { AuthError, signIn, signUp } from "./auth";
import { t as pageT } from "./i18n";

/*
 * The "Sign in" and "Create an account" buttons of one place on a page: the Account section of Settings, the account entry of the shell and
 * the prompts of Made by me and the gallery. Each of them says what it is doing, is off while the browser goes to managed login, and
 * says why when it could not go. They all end in `signIn` or `signUp` of auth.ts, which keep the same pending sign-in and callback.
 */

export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** What the visitor is told when the sign-in or the sign-up could not start. */
export const signInProblem = (error: unknown, t: Translate): string => {
  if (error instanceof AuthError) {
    if (error.reason === "storage") return t("accountErrorStorage");
    if (error.reason === "unsupported") return t("accountErrorUnsupported");
  }
  return t("accountErrorGeneral");
};

/** The part of a button this module uses, so a test can hand over its own. */
export interface Control {
  disabled: boolean;
  addEventListener(type: "click", listener: () => void): void;
}

export interface Flow {
  signIn(): Promise<void>;
  signUp(): Promise<void>;
}

/**
 * Wires the buttons, and returns what puts them back as they were: for the browser's back button, which restores the page from the
 * sign-in page as it was left, with the buttons off. `say` is where the one line of what is happening goes.
 */
export function bindSignInButtons(
  buttons: { signIn: readonly Control[]; signUp: readonly Control[] },
  say: (text: string) => void,
  t: Translate = pageT,
  flow: Flow = { signIn: () => signIn(), signUp: () => signUp() },
): () => void {
  const all = [...buttons.signIn, ...buttons.signUp];
  const setDisabled = (disabled: boolean): void => {
    for (const button of all) button.disabled = disabled;
  };
  const go = (opening: string, start: () => Promise<void>) => async (): Promise<void> => {
    say(t(opening));
    setDisabled(true);
    try {
      await start();
    } catch (error) {
      say(signInProblem(error, t));
      setDisabled(false);
    }
  };
  for (const button of buttons.signIn) button.addEventListener("click", go("accountOpening", flow.signIn));
  for (const button of buttons.signUp) button.addEventListener("click", go("accountOpeningSignUp", flow.signUp));
  return () => setDisabled(false);
}
