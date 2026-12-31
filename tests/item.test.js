// Draws every made-up state with stand-ins for Herdr's builders, so a mistake in the drawing code shows without Herdr. It also
// follows the words that end up in the bar and the card.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

// A builder takes any call, keeps its text children, and runs the functions that style it.
const stub = "data:text/javascript," + encodeURIComponent(`
function el() {
  const words = [], self = new Proxy({ words }, { get: (o, key) => key === "words" ? words : key === "then" ? undefined : (...args) => {
    if (key === "when") { if (args[0]) args[1](self); }
    else if (key === "on_mouse_move") (globalThis.moves ??= []).push(args[0]);
    else if (key === "child" || key === "content") take(args[0]);
    else if (key === "children") (args[0] ?? []).forEach(take);
    return self;
  } });
  const take = (c) => { if (typeof c === "string") words.push(c); else if (c?.words) words.push(...c.words); else assertNever(c); };
  const assertNever = (c) => { throw new Error("not a child: " + String(c)); };
  return self;
}
export const div = el, svg = el, h_flex = el, v_flex = el, Popup = { new: (_id, trigger) => trigger };
const made = () => { globalThis.paths = (globalThis.paths ?? 0) + 1; return path; };
const path = new Proxy({}, { get: (o, key) => key === "build" ? () => ({}) : (...args) => { if (key === "add_polygon") for (const p of args[0]) for (const v of p) if (/NaN|undefined|Infinity/.test(v)) throw new Error("bad point " + v); return path; } });
export const PathBuilder = { stroke: made, fill: made }, Background = { solid: () => ({ opacity: () => ({}) }) };
export const theme = () => new Proxy({}, { get: (o, k) => String(k) }), settings = () => ({ dark: true, zoom: 1 });
export const exec = () => new Promise(() => {}), window = () => ({ visible: true }), checking = () => true;`);
registerHooks({ resolve: (name, context, next) => (["gpui-kit", "gpui-base", "herdr"].includes(name) ? { url: stub, shortCircuit: true } : next(name, context)) });
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const paint = new Proxy({}, { get: () => () => ({ absolute: () => ({ inset_0: () => ({ words: [] }) }) }) });
globalThis.window = { paint_path: () => paint.x(), viewport_size: () => ({ width: 1400, height: 900 }), mouse_position: () => ({ x: 0, y: 0 }) };

const temp = mkdtempSync(join(tmpdir(), "herdr-system-stats-test-"));
after(() => rmSync(temp, { recursive: true, force: true }));
writeFileSync(join(temp, "package.json"), '{ "type": "module" }');
for (const f of ["states.js", "now.js"]) cpSync(join(import.meta.dirname, "../scripts", f), join(temp, f));
for (const f of ["lib.js", "draw.js", "glass.js", "pointer.js", "probe.js"]) cpSync(join(import.meta.dirname, "../mods/system-stats", f), join(temp, f));
const { now } = await import(pathToFileURL(join(temp, "now.js")));
writeFileSync(join(temp, "item.js"), readFileSync(join(import.meta.dirname, "../mods/system-stats/item.js"), "utf8").replaceAll("Date.now()", `${now}`));
const { SystemStats } = await import(pathToFileURL(join(temp, "item.js")));
const { states } = await import(pathToFileURL(join(temp, "states.js")));
const cx = { notify() {}, spawn() {}, timer: { every: () => ({ cancel() {} }), after() {} } };
const drawn = (name) => {
  const u = Object.assign(new SystemStats(cx), states[name]());
  u.prepare();
  const card = !u.open ? null : u[u.graphOf ? "past" : "card"](new Proxy({}, { get: (o, k) => String(k) }));
  return { bar: u.item().words.join("|"), card: card?.words.join("|") ?? "" };
};

test("every state draws, with no empty point in a graph", () => {
  for (const name of Object.keys(states)) assert.doesNotThrow(() => drawn(name), name);
});

test("what can't be told is a dash, never zero", () => {
  for (const name of ["unknown", "stale", "nothing"]) {
    const { bar } = drawn(name);
    assert.match(bar, /–/, name);
    assert.doesNotMatch(bar, /(^|\|)0(%|B|K)?(\||$)/, name);
  }
});

test("power and sensors show what the computer has", () => {
  assert.match(drawn("card").card, /Power and sensors.*1590 · 1700 rpm.*140 W adapter/);
  assert.doesNotMatch(drawn("cardDesktop").card, /Battery|Fan/);
  assert.match(drawn("cardDesktop").card, /need macmon/);
  assert.match(drawn("cardBattery").card, /On battery/);
});

test("trouble is said, and a narrow bar leaves readings out", () => {
  assert.match(drawn("failing").bar, /!/);
  assert.match(drawn("cardOff").card, /isn't answering/);
  assert.ok(drawn("narrow").bar.length < drawn("bar").bar.length);
  assert.match(drawn("settings").card, /In the bar, left to right/);
});

test("the card's own readings don't hold up the others", async () => {
  const u = Object.assign(new SystemStats(cx), { open: true });
  let ran = 0;
  u.readCard = async () => { ran++; };
  u.tickCard({ spawn: (f) => f({ notify() {} }) });
  u.tickCard({ spawn: (f) => f({ notify() {} }) });
  assert.equal(ran, 1);
});

test("the popover off a graph says what was read over its range and under the pointer", () => {
  assert.match(drawn("historyCpu").card, /^CPU\|\|10 min\|1 hour\|24 hours\|100%\|.*60 min ago\|now\|.*Average\|Peak\|Busy\|\d+%\|\d+%/);
  assert.match(drawn("historyDisk").card, /ago\|.*Then\|Peak\|Read\|/);
  assert.match(drawn("historyNone").card, /Used\|–\|–\|Nothing recorded yet\./);
});

test("resting on a graph opens its popover, and leaving closes it but not a pinned card", () => {
  const ticks = [], timer = { every: (_ms, run) => { const own = { run, cancel() { own.run = null; } }; ticks.push(own); return own; } };
  timer.after = (_ms, run) => run(live);
  const live = { notify() {}, spawn() {}, timer }, u = new SystemStats(live), tick = (n) => { for (let i = 0; i < n; i++) ticks.at(-1).run?.(live); };
  const box = { x: 0, y: 0, width: 20, height: 20 }, away = { x: 500, y: 500, width: 20, height: 20 };
  u.over("item", { position: { x: 0, y: 0 }, bounds: box }, live);
  u.row = { id: "cpu", box };
  tick(4);
  assert.equal(u.open, true);
  assert.equal(u.graphOf, "cpu");
  // Crossing elsewhere on the way keeps what is shown.
  u.row = { id: "memory", box: away };
  tick(4);
  assert.equal(u.graphOf, "cpu");
  u.boxes = { item: away };
  tick(8);
  assert.deepEqual([u.open, u.graphOf], [false, null]);
  u.pin(true, live);
  u.over("item", { position: { x: 0, y: 0 }, bounds: box }, live);
  u.row = { id: "disk", box };
  tick(4);
  assert.equal(u.graphOf, "disk");
  u.boxes = { item: away };
  tick(8);
  assert.deepEqual([u.open, u.graphOf], [true, null]);
});

test("a render builds no paths: Herdr would cut it off", () => {
  const t = new Proxy({}, { get: (o, k) => String(k) });
  for (const name of ["card", "graphs", "historyNetwork"]) {
    const u = Object.assign(new SystemStats(cx), states[name]());
    globalThis.paths = 0;
    u.prepare();
    assert.ok(globalThis.paths > 0, name);
    globalThis.paths = 0;
    u.item();
    if (u.open) u[u.graphOf ? "past" : "card"](t);
    assert.equal(globalThis.paths, 0, name);
  }
});

test("a graph in the bar opens no history of its own, one in the card does", () => {
  const u = Object.assign(new SystemStats(cx), states.graphs()), t = new Proxy({}, { get: (o, k) => String(k) });
  u.over = () => {};
  const rest = (draw) => { globalThis.moves = []; draw(); for (const move of globalThis.moves) move({ position: { x: 0, y: 0 }, bounds: {} }, cx); return u.row?.id ?? null; };
  u.prepare();
  assert.equal(rest(() => u.item()), null);
  assert.equal(rest(() => u.section(t, "cpu")), "cpu");
});

test("the card draws without the power and sensors section, with the battery in the bar or not", () => {
  for (const hidden of [[], ["battery"]]) {
    const u = Object.assign(new SystemStats(cx), states.card()), t = new Proxy({}, { get: (o, k) => String(k) });
    u.set = { ...u.set, sensors: false, hidden };
    u.prepare();
    const words = u.card(t).words.join("|");
    assert.doesNotMatch(words, /Power and sensors/);
    assert.equal(/Battery/.test(words), !hidden.length);
  }
});
