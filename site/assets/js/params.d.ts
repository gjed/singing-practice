/** What Hugo's js.Build puts in `@params` for language-init.ts (layouts/_partials/language-init.html). */
declare module "@params" {
  /** The URL of the same page in each language the site ships. */
  export const pages: Record<string, string>;
  /** The URL of the library page in each language; empty except on a home page, the only one that sends an old link to it. */
  export const libraries: Record<string, string>;
  /** The language of this page and the site's default language. */
  export const page: string;
  export const fallback: string;
  /** Whether this is the home page. */
  export const home: boolean;
}
