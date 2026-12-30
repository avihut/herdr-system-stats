// Loads the mod in Herdr's checker, then draws every state there. The checker alone sees only the first frame.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, cpSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { stage } from "./stage.js";

const once = (folder) => new Promise((done) => execFile("herdr-app", ["check", folder], (error, stdout, stderr) => done(error ? (stderr || stdout || error.message).trim() : null)));
// Herdr's limits are in clock time, so on a busy computer a sound frame can run out of it. That alone is worth another try.
const check = async (folder, what) => {
  for (let tries = 1; ; tries++) {
    const said = await once(folder);
    if (said === null) return console.log(`${what}: ok${tries > 1 ? ` (try ${tries})` : ""}`);
    if (tries < 3 && /interrupted|did not connect/.test(said)) continue;
    console.error(`${what}: ${said}`);
    process.exitCode = 1;
    return;
  }
};
const temp = mkdtempSync(join(tmpdir(), "herdr-system-stats-"));
try {
  writeFileSync(join(temp, "package.json"), '{ "type": "module" }');
  for (const f of ["states.js", "now.js"]) cpSync(join(import.meta.dirname, f), join(temp, f));
  cpSync(resolve(import.meta.dirname, "../mods/system-stats/lib.js"), join(temp, "lib.js"));
  const { states } = await import(pathToFileURL(join(temp, "states.js"))), names = Object.keys(states), runs = [[resolve(import.meta.dirname, "../mods/system-stats"), "system-stats"]];
  // Herdr stops a frame that takes long, so a frame has only a few of them, and a single card.
  const groups = names.filter((n) => states[n].shown).map((n) => [n]), rest = names.filter((n) => !states[n].shown);
  while (rest.length) groups.push(rest.splice(0, 6));
  for (const theme of ["dark", "light"]) for (const [i, some] of groups.entries()) {
    // On light only the colors differ, which two of the cards and the bars show.
    if (theme === "light" && states[some[0]].shown && !["card", "settings", "historyNetwork"].includes(some[0])) continue;
    const to = join(temp, `${theme}-${i}`);
    stage(to, some, { light: theme === "light" });
    runs.push([to, `${theme}: ${some.join(", ")}`]);
  }
  // Two at a time: more hold each other up.
  await Promise.all([1, 2].map(async () => { while (runs.length) await check(...runs.shift()); }));
} finally { rmSync(temp, { recursive: true, force: true }); }
