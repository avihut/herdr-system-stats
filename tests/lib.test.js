import assert from "node:assert/strict";
import { test } from "node:test";
import * as L from "../mods/system-stats/lib.js";
import { script, PARTS } from "../mods/system-stats/probe.js";

const PRINTED = `os mac
cpu 42 21 37
load 3.5
cores 10
memory 28192292864 34359738368 2
swap 1048576
storage 2927152656384 7998520197120
net en0 1000 500
net en1 0 0
io 0x1 2000 4000 20 40
proc  12.5 2048 Google Chrome Helper
proc   1.0 9000 claude
proc  50.0   10 usaged
proc   0.0    5 idle`;

test("the probe's lines become a reading", () => {
  const r = L.parse(PRINTED);
  assert.equal(r.os, "mac");
  assert.deepEqual(r.cpu, { user: 42, system: 21, busy: 63 });
  assert.equal(r.cores, 10);
  assert.deepEqual(r.memory, { used: 28192292864, total: 34359738368, pressure: 2 });
  assert.deepEqual(r.net, { en0: [1000, 500], en1: [0, 0] });
  assert.deepEqual(r.io, { "0x1": [2000, 4000, 20, 40] });
  assert.deepEqual(r.byCpu.map((p) => p.name), ["usaged", "Google Chrome Helper", "claude"]);
  assert.deepEqual(r.byMemory[0], { cpu: 1, memory: 9000 * 1024, name: "claude" });
});

test("a line that didn't come through leaves its reading unknown, never zero", () => {
  const r = L.parse("os linux\ncpu 1 2\nmemory x 5\nstorage 10 0\nnet en0 5\nload\n");
  assert.equal(r.cpu, null);
  assert.equal(r.memory, null);
  assert.equal(r.storage, null);
  assert.deepEqual(r.net, {});
  assert.equal(r.load, null);
  assert.equal(L.parse("os other").os, null);
});

const at = (net, io = {}, more = {}) => ({ ...L.parse("os mac"), net, io, ...more });

test("counters become rates a second, over the devices both readings have", () => {
  const before = { at: 1000, reading: at({ en0: [1000, 100], gone: [5, 5] }, { d: [0, 0, 0, 0] }) };
  const s = L.sampleOf(before, at({ en0: [3000, 500], new: [1e12, 1e12] }, { d: [4096, 2048, 8, 4] }), 3000, 2);
  assert.deepEqual(s.net, { rx: 1000, tx: 200 });
  assert.deepEqual(s.io, { read: 2048, write: 1024, reads: 4, writes: 2 });
});

test("no rate without a reading to compare with, after a long silence, or when a counter starts over", () => {
  const before = { at: 1000, reading: at({ en0: [1000, 100] }) };
  assert.equal(L.sampleOf(null, at({ en0: [1, 1] }), 1000, 2).net, null);
  assert.equal(L.sampleOf(before, at({ en0: [2000, 200] }), 60000, 2).net, null);
  assert.equal(L.sampleOf(before, at({ en0: [10, 5] }), 3000, 2).net, null);
  assert.equal(L.sampleOf(before, at({ en0: [2000, 200] }), 3000, 2).io, null);
});

test("Linux's processor ticks are told apart from one reading to the next", () => {
  const before = { at: 0, reading: L.parse("os linux\nticks 100 100 800 1000") };
  const s = L.sampleOf(before, L.parse("os linux\nticks 150 130 920 1200"), 2000, 2);
  assert.deepEqual(s.cpu, { busy: 40, user: 25, system: 15 });
  assert.equal(L.sampleOf(null, before.reading, 0, 2).cpu, null);
});

test("a graph breaks where a reading is missing or late", () => {
  const h = [0, 2, 4, 6, 30, 32].map((s) => ({ at: s * 1000, v: s === 4 ? null : s }));
  const got = L.runs(h, (s) => s.v, 32000, 32, 2).map((run) => run.map(([, v]) => v));
  assert.deepEqual(got, [[0, 2], [6], [30, 32]]);
  assert.equal(L.runs(h, (s) => s.v, 32000, 10, 2).flat().length, 2);
});

test("a graph of rates has a floor, so a quiet line stays low", () => {
  assert.equal(L.scaleOf(1000, [[[0, 3]]], []), 1000);
  assert.equal(L.scaleOf(1000, [[[0, 3]]], [[[1, 5000]]]), 5000);
});

test("rates and operations are written short, a dash when unknown", () => {
  assert.equal(L.rate(0), "0 B/s");
  assert.equal(L.rate(999, true), "999B");
  assert.equal(L.rate(1024, true), "1.0K");
  assert.equal(L.rate(5.5e6), "5.5 MB/s");
  assert.equal(L.rate(null), "–");
  assert.equal(L.ops(764), "764 IO/s");
  assert.equal(L.ops(1600, true), "1.6k");
  assert.equal(L.percent(null), "–");
});

test("stored settings that don't fit fall back one by one", () => {
  const s = L.settingsOf(JSON.stringify({ order: ["disk", "nonsense", "disk", "cpu"], hidden: ["memory", "x"], style: { cpu: "bar", storage: "graph" }, unit: "ops", every: 3 }));
  assert.deepEqual(s.order, ["disk", "cpu", "memory", "storage", "network", "battery"]);
  assert.deepEqual(s.hidden, ["memory", "battery"]);
  assert.equal(s.style.cpu, "bar");
  assert.equal(s.style.storage, "number");
  assert.equal(s.unit, "ops");
  assert.equal(s.every, 2);
  assert.deepEqual(L.settingsOf("{oops"), L.settingsOf(null));
});

test("readings can be hidden, moved and restyled", () => {
  let s = L.settingsOf(null);
  s = L.toggle(s, "memory");
  assert.deepEqual(L.shownOf(s), ["cpu", "storage", "network", "disk"]);
  assert.ok(L.shownOf(L.toggle(s, "battery")).includes("battery"));
  s = L.move(s, "cpu", -1);
  assert.equal(s.order[0], "cpu");
  s = L.move(s, "disk", -1);
  assert.deepEqual(s.order, ["cpu", "memory", "storage", "disk", "network", "battery"]);
  assert.equal(L.nextStyle(s, "storage").style.storage, "bar");
  assert.equal(L.nextStyle(L.nextStyle(s, "storage"), "storage").style.storage, "number");
});

test("a narrow bar drops the last readings first and keeps one", () => {
  const s = L.settingsOf(null), all = L.shownOf(s);
  assert.deepEqual(L.fit(all, s.style, L.fullWidth(all, s.style)), all);
  assert.deepEqual(L.fit(all, s.style, L.fullWidth(all, s.style) - 1), all.slice(0, -1));
  assert.deepEqual(L.fit(all, s.style, 1), ["cpu"]);
  assert.equal(L.fullWidth([], s.style), 46);
});

test("the probe reads only what it is asked for", () => {
  assert.doesNotMatch(script(["cpu"]), /ioreg|netstat|ps -A/);
  assert.match(script(["disk"]), /ioreg/);
  for (const part of PARTS) assert.ok(script([part]).length > 100);
});

test("power and sensors are read from the battery and from macmon", () => {
  const r = L.parse(`os mac
battery 82 discharging 3:12
cycles 88
mw_in 0
mw_load 21000
macmon {"sys_power":23.5,"dc_in_power":0,"temp":{"cpu_temp_avg":61.2,"gpu_temp_avg":0},"fans":[{"rpm":0,"max_rpm":5300}],"battery_capacity_mah":7829,"battery_design_capacity_mah":8694,"battery_plugged":false,"cpu_power":9}`);
  assert.deepEqual(r.sensors.battery, { percent: 82, state: "discharging", left: "3:12", plugged: null, mode: null });
  assert.equal(L.parse("os mac\nac 0\nbattery 4 discharging -").battery.plugged, false);
  assert.equal(r.sensors.load, 23.5);
  assert.equal(r.sensors.input, null);
  assert.equal(r.sensors.gpuTemp, null);
  assert.deepEqual(r.sensors.fans, [{ rpm: 0, max: 5300 }]);
  assert.equal(Math.round(r.sensors.health), 90);
  assert.equal(L.parse("os mac\ncpu 1 2 3").sensors, null);
  assert.equal(L.parse("os mac\nnomacmon").sensors.macmon, false);
  assert.equal(L.parse("os mac\nmacmon {broken").sensors.load, null);
  assert.equal(L.watts(null), "–");
});

test("the battery indicator tells the Mac's states apart", () => {
  const of = (state, percent, plugged, mode = null) => L.powerOf({ state, percent, plugged, mode });
  assert.deepEqual([of("charging", 40, true).mark, of("AC attached", 80, true).mark, of("charged", 100, true).mark, of("discharging", 60, false).mark], ["bolt", "plug", "plug", null]);
  assert.equal(of("AC attached", 80, true).words, "On external power, not charging");
  assert.equal(of("discharging", 17, true).kind, "draining");
  assert.equal(of("discharging", 20, false).tone, "low");
  assert.equal(of("charging", 4, true).tone, "plain");
  assert.equal(of("discharging", 55, false, "low").tone, "saver");
  assert.deepEqual(L.powerWords({ state: "charging", percent: 40, plugged: true, mode: "high", left: "0:41" }), ["Charging", "0:41 until full", "High Power Mode"]);
  assert.equal(L.powerOf(null).kind, "none");
  assert.equal(L.parse("os mac\nmode 2\nac 1\nbattery 100 charged -").battery.mode, "high");
});

test("the longer history keeps an average and a peak for each stretch, and only as far back as its range", () => {
  const sample = (at, busy) => ({ at, cpu: busy === null ? null : { busy }, memory: null, net: null, io: null });
  let long = L.longOf(null);
  for (const [at, busy] of [[1000, 10], [3000, 30], [6000, 50], [8000, null], [60000, 70]]) long = L.record(long, sample(at, busy));
  assert.deepEqual(long["10m"].map((b) => [b[0], b[1]]), [[0, [2, 40, 30]], [5000, [1, 50, 50]], [60000, [1, 70, 70]]]);
  assert.deepEqual(long["1h"].map((b) => [b[0], b[1]]), [[0, [3, 90, 50]], [60000, [1, 70, 70]]]);
  const range = L.rangeOf("10m"), s = L.seriesOf(long, range, "cpu", 60000, 2);
  assert.deepEqual([s.average.map((run) => run.map(([, v]) => v)), s.peak.map((run) => run.map(([, v]) => v)), s.mean, s.max], [[[20, 50], [70]], [[30, 50], [70]], 40, 70]);
  assert.deepEqual(L.bucketAt(long, range, "cpu", 1 - 58000 / 600000, 60000), { mean: 20, max: 30 });
  assert.equal(L.bucketAt(long, range, "cpu", 0.95, 60000), null);
  assert.equal(L.bucketAt(long, range, "rx", 1 - 58000 / 600000, 60000), null);
  // Ten minutes later the first stretches are out of the short range, and a clock set back drops what is now ahead of it.
  assert.deepEqual(L.record(long, sample(603000, 1))["10m"].map((b) => b[0]), [5000, 60000, 600000]);
  assert.deepEqual(L.record(long, sample(2000, 1))["10m"].map((b) => b[0]), [0]);
  assert.deepEqual(L.longOf(JSON.stringify(long)), long);
  assert.deepEqual(L.longOf('{"10m":[[1,2]],"1h":"no"}'), L.longOf("not json"));
  assert.deepEqual([0, 45, 180, 3600, 5 * 3600 + 1200].map(L.ago), ["now", "45 s ago", "3 min ago", "60 min ago", "5 h 20 min ago"]);
  assert.equal(L.settingsOf('{"range":"24h"}').range, "24h");
  assert.equal(L.settingsOf('{"range":"1y"}').range, "1h");
});
