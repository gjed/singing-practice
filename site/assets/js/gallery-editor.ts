import { gallery } from "./gallery-client";
import { startPublishing } from "./gallery-publish";

/* The Exercise editor's part of the community gallery (layouts/editor.html loads it only in a build that has the gallery): the answer to the Publish item of its Share menu. */
if (typeof document !== "undefined") startPublishing(gallery());
