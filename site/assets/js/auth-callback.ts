import { completeSignIn, isConfigured } from "./auth";
import type { CallbackResult } from "./auth";
import { t } from "./i18n";

/*
 * The callback page (content/auth-callback.md, at auth/callback/ in each language): where Cognito sends the browser after
 * sign-in. It exchanges the code (auth.ts), stores the session and sends the visitor back to the page they started from. When
 * Cognito reports an error, or the state is not the one this tab sent, it says so in the page's language, with a link back, and
 * stops: nothing here retries or redirects to sign-in again, so it cannot loop.
 */

type Failure = Exclude<CallbackResult, { ok: true }>;

const message = (failure: Failure): string => {
  switch (failure.reason) {
    case "denied":
      return t("authCallbackDenied");
    case "refused":
      return t("authCallbackRefused", { code: failure.code ?? "unknown" });
    case "state":
      return t("authCallbackState");
    case "exchange":
      return t("authCallbackExchange");
    case "network":
      return t("authCallbackNetwork");
    case "storage":
      return t("authCallbackStorage");
    default:
      return t("authCallbackUnconfigured");
  }
};

async function start(section: HTMLElement): Promise<void> {
  const status = section.querySelector<HTMLElement>("[data-auth-status]");
  const back = section.querySelector<HTMLAnchorElement>("[data-auth-back]");
  if (!status || !back) return;

  const search = location.search;
  // The code and the state are one-time values: out of the address bar, and so out of the history and a reload, before anything else.
  try {
    history.replaceState(null, "", location.pathname);
  } catch {
    // Left as it is.
  }

  const result: CallbackResult = isConfigured() ? await completeSignIn(search) : { ok: false, reason: "unconfigured" };
  if (result.ok) {
    status.textContent = t("authCallbackDone");
    location.replace(result.returnTo);
    return;
  }
  status.textContent = message(result);
  if (result.returnTo) {
    back.href = result.returnTo;
    back.textContent = t("authCallbackBack");
  }
  back.hidden = false;
  back.focus();
}

const section = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-auth-callback]");
if (section) void start(section);
