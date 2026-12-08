// Per-browser feature switches. Frontend only: no database column, no network
// call.
//
//   newux     the new layout: flow-order menu, breadcrumbs, the work queue
//             home, the new Reorder Alerts layout, the document panel, the DC
//             stock panel. ON for everyone (since the go-live PR); a browser
//             can turn it off with ?newux=off and back on with ?newux=on.
//             The new layout includes everything under itemflow.
//   itemflow  only the Process Flow column and the single-item flow page.
//             Off unless turned on, or unless newux is on.
//
// Rollback for one browser: ?newux=off. Rollback for everyone: revert the
// go-live PR (one line: ON_BY_DEFAULT) — the old layout is still all there.

export type FeatureFlag = "itemflow" | "newux";

export const FEATURE_FLAGS: FeatureFlag[] = ["itemflow", "newux"];

/** Switches that are on unless a browser has turned them off. */
export const ON_BY_DEFAULT: FeatureFlag[] = ["newux"];

const STORAGE_PREFIX = "bizdocs_flag_";

function storedValue(flag: FeatureFlag): "on" | "off" | null {
  try {
    const v = localStorage.getItem(STORAGE_PREFIX + flag);
    return v === "on" || v === "off" ? v : null;
  } catch {
    // Storage blocked (private mode, policy): use the default.
    return null;
  }
}

function own(flag: FeatureFlag): boolean {
  const v = storedValue(flag);
  if (v === "on") return true;
  if (v === "off") return false;
  return ON_BY_DEFAULT.includes(flag);
}

export function isFlagOn(flag: FeatureFlag): boolean {
  if (flag === "itemflow") return own("itemflow") || own("newux");
  return own(flag);
}

/**
 * Reads ?<flag>=on|off from a location.search string and stores it for this
 * browser. Any other value, or no parameter, changes nothing.
 * Returns the flag's state after applying.
 */
export function applyFlagFromUrl(flag: FeatureFlag, search: string): boolean {
  try {
    const value = new URLSearchParams(search).get(flag);
    if (value === "on" || value === "off") localStorage.setItem(STORAGE_PREFIX + flag, value);
  } catch {
    // Storage blocked: fall through to the read, which reports the default.
  }
  return isFlagOn(flag);
}

/** Applies every known switch found in the URL. Safe to call on each navigation. */
export function applyFlagsFromUrl(search: string): void {
  for (const flag of FEATURE_FLAGS) applyFlagFromUrl(flag, search);
}
