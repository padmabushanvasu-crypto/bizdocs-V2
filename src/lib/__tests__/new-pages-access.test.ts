import { describe, it, expect } from "vitest";
import { getRoleAccess, type AppRole } from "@/lib/role-access";

// The new read-only pages are for admin and finance only. They are in no role
// map on purpose, so every other role is refused by the route guard.

const OTHER_ROLES: AppRole[] = ["purchase_team", "inward_team", "qc_team", "storekeeper", "assembly_team"];

describe("access to the new pages", () => {
  for (const page of ["controls", "trace"]) {
    it(`${page}: admin and finance can view`, () => {
      expect(getRoleAccess("admin", page).canView).toBe(true);
      expect(getRoleAccess("finance", page).canView).toBe(true);
    });
    it(`${page}: no other role can view`, () => {
      for (const role of OTHER_ROLES) expect(getRoleAccess(role, page).canView, role).toBe(false);
    });
  }
});
