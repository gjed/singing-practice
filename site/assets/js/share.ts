import { formatNote } from "@singing-practice/engine";
import type { Settings, SettingsLayer } from "@singing-practice/engine";
import { urlLayer } from "./layers";
import { decodeVex } from "./share-link";

export { MAX_BYTES, VERSION, ShareError, decodeVex, encodeVex, shareLink } from "./share-link";
export type { ShareErrorCode } from "./share-link";

/*
 * Share links. The wire format (encoding, decoding, the link itself) is in share-link.ts; this file adds what needs the
 * engine: the settings a link carries. A link carries `.vex` text and settings, and nothing else: no raw Strudel and no
 * theme. What comes out of one is only ever text for `parse` and plain values for the settings panel, which the engine
 * validates. Nothing here evaluates anything.
 */

/** What a link holds: the text, and the settings that came with it. */
export interface Shared {
  text: string;
  layer: SettingsLayer;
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

/** What the hash of a page address holds, or `undefined` when it holds no `x`. Throws a `ShareError` for an `x` that cannot be read. */
export async function readShare(hash: string): Promise<Shared | undefined> {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const payload = params.get("x");
  if (payload === null) return undefined;
  const text = await decodeVex(payload);
  const { x: _payload, ...layer } = urlLayer(hash.replace(/^#/, ""));
  return { text, layer };
}
