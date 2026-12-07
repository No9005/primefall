// Where the archive is. The archive (sources the game does not load: hangar strips, Notstrom Intro sheets, audio sources) is not in this repo;
// it lives in the repo No9005/game-file-archive under `primefall/archive/` (docs/agents/archive.md). Documents, skills and code still write its
// paths as `archive/...`; that means a path inside the folder returned here.
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const REPO = path.resolve(import.meta.dirname, "../../..");

/**
 * The archive folder: `PRIMEFALL_ARCHIVE`, else the sibling checkout `../game-file-archive/primefall/archive`.
 * @internal Exported for its test.
 */
export const ARCHIVE_ROOT = path.resolve(process.env.PRIMEFALL_ARCHIVE ?? path.join(REPO, "../game-file-archive/primefall/archive"));

/** @internal Exported for its test. */
export const archiveAvailable = () => existsSync(ARCHIVE_ROOT);

/** A path inside the archive, e.g. `archivePath("hangar/strips")`. Stops with the way to get the archive when it is not there. */
export function archivePath(...parts) {
  if (!archiveAvailable()) {
    throw new Error(`The archive is not at ${ARCHIVE_ROOT}. Clone No9005/game-file-archive next to this repo, or set PRIMEFALL_ARCHIVE to its folder primefall/archive (docs/agents/archive.md).`);
  }
  return path.join(ARCHIVE_ROOT, ...parts);
}
