// Per-browser feature switches. Frontend only: no database column, no network
// call. A switch is OFF unless this browser has turned it on, so a new screen
// element ships inert (CLAUDE.md §3.5) and operators see nothing until told.
//
// Turn a switch on or off from the address bar, on a page that calls
// applyFlagFromUrl: add ?itemflow=on or ?itemflow=off to the URL.
// Rollback is "switch it off" — no deploy needed.

export type FeatureFlag = "itemflow";

const STORAGE_PREFIX = "bizdocs_flag_";

export function isFlagOn(flag: FeatureFlag): boolean {
  try {
    return localStorage.getItem(STORAGE_PREFIX + flag) === "on";
  } catch {
    // Storage blocked (private mode, policy): treat as off.
    return false;
  }
}

/**
 * Reads ?<flag>=on|off from a location.search string and stores it for this
 * browser. Any other value, or no parameter, changes nothing.
 * Returns the flag's state after applying.
 */
export function applyFlagFromUrl(flag: FeatureFlag, search: string): boolean {
  try {
    const value = new URLSearchParams(search).get(flag);
    if (value === "on") localStorage.setItem(STORAGE_PREFIX + flag, "on");
    else if (value === "off") localStorage.removeItem(STORAGE_PREFIX + flag);
  } catch {
    // Storage blocked: fall through to the read, which reports off.
  }
  return isFlagOn(flag);
}
