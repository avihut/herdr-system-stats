// Makes a copy of the mod that draws given states with made-up data, instead of reading the computer. The card is drawn under
// its item, since an open one would cover the others.
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { now } from "./now.js";

export function stage(to, names, { light = false, dir = null } = {}) {
  const mod = join(import.meta.dirname, "../mods/system-stats");
  mkdirSync(to, { recursive: true });
  for (const f of readdirSync(mod)) if (f !== "item.js" && f !== "main.js") cpSync(join(mod, f), join(to, f), { recursive: true });
  for (const f of ["states.js", "now.js"]) cpSync(join(import.meta.dirname, f), join(to, f));
  writeFileSync(join(to, "item.js"), readFileSync(join(mod, "item.js"), "utf8").replace('from "herdr"', 'from "./host.js"').replaceAll("Date.now()", `${now}`));
  writeFileSync(join(to, "host.js"), `import { theme as real, settings as real2 } from "herdr";
const LIGHT = { chrome: "#f4f4f5", popover: "#ffffff", border: "#dcdce0", dim: "#8b8b94", muted: "#62626b", foreground: "#1c1c21", hover: "#e6e6ea", input: "#d5d5db", accent: "#3b6fd4", accent_foreground: "#ffffff", blocked: "#c93a3a", working: "#a86a00", ansi1: "#c93a3a", ansi2: "#2b8a3e", ansi4: "#2f6fd6", ansi5: "#9c36b5", ansi6: "#0b7285" };
export const theme = () => (${light} ? LIGHT : real());
export const exec = () => new Promise(() => {}), window = () => null, checking = () => true, settings = () => ({ dark: ${!light}, zoom: real2().zoom });`);
  writeFileSync(join(to, "main.js"), `import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { SystemStats } from "./item.js";
import { theme } from "./host.js";
import { states } from "./states.js";
export default class States extends View {
  init(_props, cx) { this.all = ${JSON.stringify(names)}.map((name) => Object.assign(new SystemStats(cx, ${JSON.stringify(dir ?? "")} || "mods/system-stats"), states[name](), { name })); this.all.forEach((u) => u.prepare()); }
  render() {
    const t = theme();
    return h_flex().size_full().bg(t.chrome).items_start().flex_wrap().gap(14).p(14).children(this.all.map((u) => {
      const open = u.open, card = !open ? null : u.graphOf ? u.past(t) : u.card(t);
      u.open = false;
      const item = u.item();
      u.open = open;
      return v_flex().id(u.name).gap(6).items_end().w(open ? 340 : 420).when(Boolean(card), (el) => el.child(card)).child(item);
    }));
  }
}`);
}
