import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// delivery_challans has return_due_date (there is no return_before_date) and
// dc_line_items has nature_of_process (there is no nature_of_job_work). A
// select that names a column the table does not have fails the whole query,
// and these two pages then showed no DCs at all. They now read the real
// columns under the names the page code already uses.

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf-8");
const dcSelect = (source: string) => {
  const start = source.indexOf(".from('delivery_challans')");
  return source.slice(start, source.indexOf("`)", start));
};

describe("DC selects name columns that exist", () => {
  it("WIP Register reads the due date from return_due_date and loads item_id for each line", () => {
    const select = dcSelect(read("src/pages/WipRegister.tsx"));
    expect(select).toContain("return_before_date:return_due_date");
    expect(select).not.toMatch(/[\s,]return_before_date\s*,/);
    expect(select).toMatch(/dc_line_items \(\s*id,\s*item_id,/);
  });

  it("Party Detail reads the due date and the process from the real columns", () => {
    const select = dcSelect(read("src/pages/PartyDetail.tsx"));
    expect(select).toContain("return_before_date:return_due_date");
    expect(select).toContain("nature_of_job_work:nature_of_process");
    expect(select).not.toMatch(/[\s,]return_before_date\s*,/);
    expect(select).not.toMatch(/[\s,]nature_of_job_work\s*\)/);
  });
});
