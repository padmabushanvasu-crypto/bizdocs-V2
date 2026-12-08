// Per-browser feature switches. Frontend only: no database column, no network
// call. A switch is OFF unless this browser has turned it on, so a new screen
// element ships inert (CLAUDE.md §3.5) and operators see nothing until told.
//
//   newux     the whole new layout: breadcrumbs, the new Reorder Alerts layout,
//             the document panel, the DC stock panel, the work queue home.
//             Turning it on also turns on everything under itemflow.
//   itemflow  only the Process Flow column and the single-item flow page.
//
// Turn a switch on or off from the address bar on any signed-in page: add
// ?newux=on or ?newux=off (or ?itemflow=…) to the URL.
// Rollback is "switch it off" — no deploy needed.

export type FeatureFlag = "itemflow" | "newux";

export const FEATURE_FLAGS: FeatureFlag[] = ["itemflow", "newux"];

const STORAGE_PREFIX = "bizdocs_flag_";

function stored(flag: FeatureFlag): boolean {
  try {
    return localStorage.getItem(STORAGE_PREFIX + flag) === "on";
  } catch {
    // Storage blocked (private mode, policy): treat as off.
    return false;
  }
}

export function isFlagOn(flag: FeatureFlag): boolean {
  if (flag === "itemflow") return stored("itemflow") || stored("newux");
  return stored(flag);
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

/** Applies every known switch found in the URL. Safe to call on each navigation. */
export function applyFlagsFromUrl(search: string): void {
  for (const flag of FEATURE_FLAGS) applyFlagFromUrl(flag, search);
}
