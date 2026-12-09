import { gallery } from "./gallery-client";
import { startPublishing } from "./gallery-publish";

/* The Library page's part of the community gallery (layouts/library.html loads it only in a build that has the gallery): publishing from Made by me. */
if (typeof document !== "undefined") startPublishing(gallery());
