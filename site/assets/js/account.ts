import { AuthError, getSession, isConfigured, onChange, signIn, signOut } from "./auth";
import type { Session } from "./auth";
import { t } from "./i18n";

/*
 * The Account section of the settings page (layouts/settings.html), present only when the build has the sign-in values. Signed out it
 * has a button to sign in; signed in it shows the address of the account and a button to sign out. The address is read from the id
 * token for display only (auth.ts). A change of the session, here or in another tab, is shown as it happens.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`account markup is missing ${selector}`);
  return element;
}

const problem = (error: unknown): string => {
  if (error instanceof AuthError) {
    if (error.reason === "storage") return t("accountErrorStorage");
    if (error.reason === "unsupported") return t("accountErrorUnsupported");
  }
  return t("accountErrorGeneral");
};

function start(section: HTMLElement): void {
  const out = must<HTMLElement>(section, "[data-account-out]");
  const signedIn = must<HTMLElement>(section, "[data-account-in]");
  const who = must<HTMLElement>(section, "[data-account-who]");
  const signInButton = must<HTMLButtonElement>(section, "[data-account-sign-in]");
  const signOutButton = must<HTMLButtonElement>(section, "[data-account-sign-out]");
  const status = must<HTMLElement>(section, "[data-account-status]");

  const show = (session: Session): void => {
    const focused = document.activeElement;
    out.hidden = session.signedIn;
    signedIn.hidden = !session.signedIn;
    who.textContent = session.signedIn ? (session.email ? t("accountSignedInAs", { email: session.email }) : t("accountSignedIn")) : "";
    // A button that was in focus and is now hidden would drop the focus to the page: it goes to the one that took its place.
    if (focused && section.contains(focused) && focused.closest("[hidden]")) (session.signedIn ? signOutButton : signInButton).focus();
  };

  show(getSession());
  let wasSignedIn = getSession().signedIn;
  onChange((session) => {
    show(session);
    // Signed out by something other than this page's own button (a refused refresh, another tab): say so, since nothing else would.
    if (wasSignedIn && !session.signedIn && status.textContent === "") status.textContent = t("accountSignedOut");
    wasSignedIn = session.signedIn;
  });

  signInButton.addEventListener("click", async () => {
    status.textContent = t("accountOpening");
    signInButton.disabled = true;
    try {
      await signIn();
    } catch (error) {
      status.textContent = problem(error);
      signInButton.disabled = false;
    }
  });

  signOutButton.addEventListener("click", () => {
    status.textContent = t("accountSigningOut");
    signOutButton.disabled = true;
    signOut();
  });

  // The browser's back button from the sign-in page restores this page as it was, with the button disabled.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    signInButton.disabled = false;
    signOutButton.disabled = false;
    status.textContent = "";
    show(getSession());
  });
}

const section = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-account-section]");
if (section && isConfigured()) start(section);
