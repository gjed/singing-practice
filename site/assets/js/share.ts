import { formatNote } from "@singing-practice/engine";
import type { Settings, SettingsLayer } from "@singing-practice/engine";
import { urlLayer } from "./layers";

/*
 * Share links. An exercise is shared as `<editor URL>#x=<payload>`, with the settings of the preview as more
 * parameters after it: `#x=1.<payload>&tempo=90&start=A2`. The text rides in the hash, so it never reaches a
 * server log.
 *
 * The payload is `1.` and then the `.vex` text as UTF-8, compressed with the platform's deflate-raw and written
 * as base64url without padding. The number before the dot is the format's version: a different encoding gets a
 * new number, and a link of a version this code does not know is refused instead of misread.
 *
 * A link carries `.vex` text and settings, and nothing else: no raw Strudel and no theme. What comes out of one is
 * only ever text for `parse` and plain values for the settings panel, which the engine validates. Nothing here
 * evaluates anything.
 */

/** The most `.vex` text, in UTF-8 bytes, a link is allowed to hold, to send and to unpack. The longest exercise of the library is under 2 KB. */
export const MAX_BYTES = 32 * 1024;

/** The version a link written today carries. */
export const VERSION = "1";

export type ShareErrorCode = "version" | "format" | "corrupt" | "too-large";

export class ShareError extends Error {
  readonly code: ShareErrorCode;
  constructor(code: ShareErrorCode) {
    super(code);
    this.code = code;
  }
}

/** What a link holds: the text, and the settings that came with it. */
export interface Shared {
  text: string;
  layer: SettingsLayer;
}

const utf8 = new TextEncoder();

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new ShareError("format");
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** The text as a payload: a version, a dot and the compressed bytes. Throws `too-large` for text over `MAX_BYTES`. */
export async function encodeVex(text: string): Promise<string> {
  const bytes = utf8.encode(text);
  if (bytes.length > MAX_BYTES) throw new ShareError("too-large");
  const packed = new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw")));
  return `${VERSION}.${base64url(new Uint8Array(await packed.arrayBuffer()))}`;
}

/**
 * The text of a payload. Throws a `ShareError`: `version` for a payload of a version this code does not know,
 * `format` for one that is not base64url, `corrupt` for bytes that do not unpack to UTF-8, `too-large` when the
 * text would pass `MAX_BYTES`. The unpacking stops as soon as it passes the limit, so a small payload cannot
 * grow into a large allocation.
 */
export async function decodeVex(payload: string): Promise<string> {
  const dot = payload.indexOf(".");
  if (dot < 0) throw new ShareError("format");
  if (payload.slice(0, dot) !== VERSION) throw new ShareError("version");
  const packed = fromBase64url(payload.slice(dot + 1));
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new ShareError("too-large");
      }
      chunks.push(value);
    }
  } catch (error) {
    throw error instanceof ShareError ? error : new ShareError("corrupt");
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ShareError("corrupt");
  }
}

/**
 * The layer a link carries. When the singer set a range (a `start`, an `end` or a `voice`) it carries both ends of the
 * range that is played, so the other end does not come from the receiver's My range. When no range was set it carries none,
 * and the receiver's My range applies.
 */
export function withRange(layer: SettingsLayer, played: Pick<Settings, "start" | "end"> | undefined): SettingsLayer {
  if (!played || !(["start", "end", "voice"] as const).some((key) => Object.hasOwn(layer, key))) return layer;
  const { voice: _voice, ...rest } = layer;
  return { ...rest, start: formatNote(played.start), end: formatNote(played.end) };
}

/** The link to `base` (the editor's address, without a hash) for `text` and the settings in `layer`. */
export async function shareLink(base: string, text: string, layer: SettingsLayer = {}): Promise<string> {
  const params = new URLSearchParams({ x: await encodeVex(text) });
  for (const [key, value] of Object.entries(layer)) if (key !== "x") params.set(key, value);
  return `${base}#${params.toString()}`;
}

/** What the hash of a page address holds, or `undefined` when it holds no `x`. Throws a `ShareError` for an `x` that cannot be read. */
export async function readShare(hash: string): Promise<Shared | undefined> {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const payload = params.get("x");
  if (payload === null) return undefined;
  const text = await decodeVex(payload);
  const { x: _payload, ...layer } = urlLayer(hash.replace(/^#/, ""));
  return { text, layer };
}
