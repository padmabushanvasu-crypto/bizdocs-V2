// The verdict on a sentinel/** branch, decided on GitHub and not on Sentinel's server.
// main's ruleset requires this check, so a fix that makes anything worse cannot be merged.
// Rules: only src/, test/, tests/ and e2e/ may change, nothing deleted or renamed; no new test failures, no
// fewer passing tests, no new type errors compared with main; the production build works.
// sentinel/undo-* branches must instead be exactly the version that was live before main's last merge.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const [out, branch, head, main] = process.argv.slice(2);
const problems = [];

if (branch.startsWith("sentinel/undo-")) {
  const tree = (r) => git("rev-parse", `${r}^{tree}`);
  if (git("rev-parse", `${head}^1`) !== git("rev-parse", main)) problems.push("the undo is not on top of the current main");
  if (tree(head) !== tree(`${main}^1`)) problems.push("the undo is not exactly the earlier version");
} else {
  const read = (n) => (existsSync(`${out}/${n}`) ? readFileSync(`${out}/${n}`, "utf8").replace(/\x1b\[[0-9;]*m/g, "") : "");
  const rc = (n) => (read(`${n}.rc`).trim() === "" ? null : Number(read(`${n}.rc`)));
  const base = git("merge-base", head, main);
  for (const line of git("diff", "--raw", "-M", base, head).split("\n").filter(Boolean)) {
    const [meta, ...paths] = line.split("\t");
    const [, mode, , , status] = meta.split(" ");
    if (!/^[AM]/.test(status)) problems.push(`deletes or renames ${paths[0]}`);
    if (mode === "120000") problems.push(`adds a link ${paths[0]}`);
    for (const p of paths) if (!/^(src|tests?|e2e)\//.test(p)) problems.push(`changes ${p}, outside the allowed folders`);
  }
  const tests = (p) => {
    const m = read(`${p}tests.txt`).split("\n").filter((l) => /^\s*Tests\s/.test(l)).pop() ?? "";
    return { rc: rc(`${p}tests`), pass: Number(/(\d+) passed/.exec(m)?.[1] ?? 0), fail: Number(/(\d+) failed/.exec(m)?.[1] ?? 0) };
  };
  const now = tests(""), was = tests("base_");
  if (now.rc === null || was.rc === null || !now.pass) problems.push("the tests did not run");
  if (now.rc !== 0 && was.rc === 0) problems.push(`tests fail (${now.fail})`);
  if (now.fail > was.fail) problems.push(`more tests fail than on main (${now.fail} against ${was.fail})`);
  if (now.pass < was.pass) problems.push(`fewer tests pass than on main (${now.pass} against ${was.pass})`);
  const types = (p) => {
    const m = new Map();
    for (const l of read(`${p}types.txt`).split("\n")) {
      const x = /^([^\s(][^(]*)\(\d+,\d+\): error (TS\d+): (.*)$/.exec(l);
      if (x) m.set(x.slice(1).join("|"), (m.get(x.slice(1).join("|")) ?? 0) + 1);
    }
    return m;
  };
  const nt = types(""), bt = types("base_");
  if (rc("types") === null || (rc("types") !== 0 && nt.size === 0)) problems.push("the type check did not run");
  for (const [k, n] of nt) if (n > (bt.get(k) ?? 0)) problems.push(`new type error: ${k.slice(0, 160)}`);
  if (rc("build") !== 0) problems.push("the production build fails");
  console.log(`tests ${now.pass} passed, ${now.fail} failed (main ${was.pass}, ${was.fail}); type errors ${[...nt.values()].reduce((a, b) => a + b, 0)} (main ${[...bt.values()].reduce((a, b) => a + b, 0)}); build ${rc("build") === 0 ? "ok" : "failed"}`);
}
for (const p of problems) console.log(`::error::${p}`);
console.log(problems.length ? "VERDICT: refused" : "VERDICT: ok");
process.exit(problems.length ? 1 : 0);
