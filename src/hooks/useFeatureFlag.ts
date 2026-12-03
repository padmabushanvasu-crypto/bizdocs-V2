import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { applyFlagsFromUrl, isFlagOn, type FeatureFlag } from "@/lib/feature-flags";

/**
 * Whether a per-browser switch is on. Re-read on every navigation, after
 * applying any ?flag=on|off in the address, so the switch works from any page.
 */
export function useFeatureFlag(flag: FeatureFlag): boolean {
  const { search, key } = useLocation();
  return useMemo(() => {
    applyFlagsFromUrl(search);
    return isFlagOn(flag);
    // `key` changes on every navigation, so a switch set on another page is picked up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flag, search, key]);
}
