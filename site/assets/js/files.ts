/** A file name for a title: lower case, ASCII, words joined by `-`; `fallback` (`exercise`) when nothing is left. `Siren, 5ths!` is `siren-5ths`. */
export const slugOf = (title: string, fallback = "exercise"): string =>
  title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "") || fallback;

/** Hands `text` to the browser as a download called `name`. */
export function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url));
}
