// What the item decides: how the probe's answer is read, how counters become rates, what a person chose, and how numbers are
// written. It imports nothing, so Node can test it.

export const READINGS = ["cpu", "memory", "storage", "network", "disk", "battery"];
export const NAMES = { cpu: "CPU", memory: "Memory", storage: "Storage", network: "Network", disk: "Disk activity", battery: "Battery" };
export const STYLES = { cpu: ["number", "bar", "graph"], memory: ["number", "bar", "graph"], storage: ["number", "bar"],
  network: ["stacked", "number", "graph"], disk: ["stacked", "number", "graph"], battery: ["bar", "number"] };
export const EVERY = [1, 2, 5, 10];
const DEFAULTS = { order: READINGS, hidden: ["battery"], style: { cpu: "graph", memory: "bar", storage: "number", network: "stacked", disk: "stacked", battery: "bar" },
  unit: "bytes", storage: "free", every: 2, sensors: true, range: "1h" };
const KEPT = 180; // samples in the history

// Anything stored that no longer fits (an older version, a hand edit) falls back to the default, piece by piece.
export function settingsOf(text) {
  let s = {};
  try { s = JSON.parse(text ?? "{}") ?? {}; } catch { /* the defaults */ }
  const list = (v) => (Array.isArray(v) ? v.filter((id, i) => READINGS.includes(id) && v.indexOf(id) === i) : []);
  const order = [...list(s.order), ...READINGS.filter((id) => !list(s.order).includes(id))];
  const style = Object.fromEntries(READINGS.map((id) => [id, STYLES[id].includes(s.style?.[id]) ? s.style[id] : DEFAULTS.style[id]]));
  // A reading that is new to these settings stays as it comes: the battery starts out of the bar.
  const hidden = [...list(s.hidden), ...DEFAULTS.hidden.filter((id) => !list(s.order).includes(id) && !list(s.hidden).includes(id))];
  return { order, hidden, style, unit: s.unit === "ops" ? "ops" : "bytes", storage: s.storage === "used" ? "used" : "free",
    every: EVERY.includes(s.every) ? s.every : DEFAULTS.every, sensors: s.sensors !== false, range: rangeOf(s.range).id };
}

export const shownOf = (s) => s.order.filter((id) => !s.hidden.includes(id));
export const toggle = (s, id) => ({ ...s, hidden: s.hidden.includes(id) ? s.hidden.filter((h) => h !== id) : [...s.hidden, id] });
export function move(s, id, by) {
  const order = [...s.order], from = order.indexOf(id), to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return s;
  [order[from], order[to]] = [order[to], order[from]];
  return { ...s, order };
}
export const nextStyle = (s, id) => ({ ...s, style: { ...s.style, [id]: STYLES[id][(STYLES[id].indexOf(s.style[id]) + 1) % STYLES[id].length] } });

// The probe prints a word and its values on each line.
export function parse(text) {
  const out = { os: null, cpu: null, ticks: null, load: null, cores: null, memory: null, swap: null, storage: null, net: {}, io: {}, byCpu: [], byMemory: [], sensors: null, battery: null };
  let ac = null, mode = null;
  const programs = [];
  // Power and sensors, only there when they were asked for. What a computer doesn't have stays null.
  const sensors = () => (out.sensors ??= { macmon: true, battery: null, cycles: null, health: null, cpuTemp: null, gpuTemp: null, fans: [], load: null, input: null, adapter: null, parts: null, plugged: null });
  const n = (v) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  const all = (a, count) => (a.length === count && a.every((v) => v !== null) ? a : null);
  for (const line of text.split("\n")) {
    const [word, ...v] = line.trim().split(/\s+/), num = v.map(n);
    if (word === "os") out.os = v[0] === "mac" || v[0] === "linux" ? v[0] : null;
    else if (word === "cores") out.cores = num[0] ?? null;
    else if (word === "load") out.load = num[0] ?? null;
    else if (word === "cpu" && all(num.slice(0, 3), 3)) out.cpu = { user: num[0], system: num[1], busy: Math.max(0, Math.min(100, 100 - num[2])) };
    else if (word === "ticks" && all(num.slice(0, 4), 4)) out.ticks = { user: num[0], system: num[1], idle: num[2], total: num[3] };
    else if (word === "memory" && all(num.slice(0, 2), 2) && num[1] > 0) out.memory = { used: num[0], total: num[1], pressure: num[2] ?? 1 };
    else if (word === "swap" && num[0] !== null) out.swap = num[0];
    else if (word === "storage" && all(num.slice(0, 2), 2) && num[1] > 0) out.storage = { free: num[0], size: num[1] };
    else if (word === "net" && all(num.slice(1, 3), 2)) out.net[v[0]] = [num[1], num[2]];
    else if (word === "io" && all(num.slice(1, 5), 4)) out.io[v[0]] = num.slice(1, 5);
    else if (word === "ac") ac = v[0] === "1";
    else if (word === "mode") mode = ["auto", "low", "high"][num[0]] ?? null;
    else if (word === "battery" && num[0] !== null) out.battery = { percent: num[0], state: (v[1] ?? "").replace(/_/g, " "), left: v[2] && v[2] !== "-" && v[2] !== "0:00" ? v[2] : null };
    else if (word === "cycles" && num[0] !== null) sensors().cycles = num[0];
    else if (word === "mw_in" && num[0] > 0) sensors().input = num[0] / 1000;
    else if (word === "mw_load" && num[0] > 0) sensors().load = num[0] / 1000;
    else if (word === "adapter" && num[0] > 0) sensors().adapter = num[0];
    else if (word === "temp_cpu" && num[0] > 0) sensors().cpuTemp = num[0];
    else if (word === "fan" && num[0] !== null) sensors().fans.push({ rpm: num[0], max: num[1] });
    else if (word === "nomacmon") sensors().macmon = false;
    else if (word === "macmon") fromMacmon(sensors(), line.trim().slice(7));
    else if (word === "proc" && num[0] !== null && num[1] !== null) programs.push({ cpu: num[0], memory: num[1] * 1024, name: v.slice(2).join(" ") });
  }
  if (out.battery) Object.assign(out.battery, { plugged: ac, mode });
  if (out.sensors) { out.sensors.battery = out.battery; out.sensors.plugged ??= ac; }
  out.byCpu = [...programs].sort((a, b) => b.cpu - a.cpu).slice(0, 3);
  out.byMemory = [...programs].sort((a, b) => b.memory - a.memory).slice(0, 3);
  return out;
}

// macmon's one line of JSON. Its own figures for the power win over the battery's.
function fromMacmon(s, text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : null);
  s.cpuTemp = n(m.temp?.cpu_temp_avg) ?? s.cpuTemp;
  s.gpuTemp = n(m.temp?.gpu_temp_avg);
  if (Array.isArray(m.fans)) s.fans = m.fans.filter((f) => Number.isFinite(f.rpm)).map((f) => ({ rpm: f.rpm, max: n(f.max_rpm) }));
  s.load = n(m.sys_power) ?? s.load;
  s.input = n(m.dc_in_power) ?? s.input;
  s.adapter = n(m.adapter_watts) ?? s.adapter;
  s.cycles = m.battery_cycles ?? s.cycles;
  if (n(m.battery_capacity_mah) && n(m.battery_design_capacity_mah)) s.health = Math.min(100, 100 * m.battery_capacity_mah / m.battery_design_capacity_mah);
  if (typeof m.battery_plugged === "boolean") s.plugged = m.battery_plugged;
  s.parts = { cpu: m.cpu_power, gpu: m.gpu_power, ram: m.ram_power };
}

// What the counters grew by since the last reading, a second. A device that wasn't there before, or whose counter went back (it
// was reset), isn't counted, so nothing shows as a burst.
function grown(before, now, seconds) {
  let total = null;
  for (const [name, counts] of Object.entries(now)) {
    const old = before[name];
    if (!old || counts.some((c, i) => c < old[i])) continue;
    total = counts.map((c, i) => (total?.[i] ?? 0) + (c - old[i]) / seconds);
  }
  return total;
}

// A sample from a reading and the one before it: { at, cpu, memory, storage, net, io }, each null when it can't be told. After a
// long silence (a hidden window, a failed probe) the rates are unknown, not an average drawn as if it were now.
export function sampleOf(prev, reading, at, every) {
  const seconds = prev ? (at - prev.at) / 1000 : 0, fresh = prev && seconds > 0.2 && seconds <= gapOf(every);
  const ticks = fresh && reading.ticks && prev.reading.ticks;
  let cpu = reading.cpu;
  if (!cpu && ticks) {
    const d = (k) => reading.ticks[k] - prev.reading.ticks[k], total = d("total");
    if (total > 0 && d("idle") >= 0) cpu = { busy: 100 - 100 * d("idle") / total, user: 100 * d("user") / total, system: 100 * d("system") / total };
  }
  const net = fresh ? grown(prev.reading.net, reading.net, seconds) : null, io = fresh ? grown(prev.reading.io, reading.io, seconds) : null;
  return { at, cpu, memory: reading.memory, storage: reading.storage, battery: reading.battery,
    net: net && { rx: net[0], tx: net[1] }, io: io && { read: io[0], write: io[1], reads: io[2], writes: io[3] } };
}

export const gapOf = (every) => 2.5 * every + 3; // seconds

export const keep = (history, sample) => [...history, sample].slice(-KEPT);

// The runs of samples that have the value, newest window first cut to `span` seconds: a missing value or a long silence ends a
// run, so a gap is drawn as a gap. Each point is [across 0..1, value].
export function runs(history, value, now, span, every) {
  const out = [];
  let run = null, last = null;
  for (const s of history) {
    const x = 1 - (now - s.at) / 1000 / span, v = value(s);
    if (x < 0 || x > 1) continue;
    if (v === null || v === undefined || (last !== null && (s.at - last) / 1000 > gapOf(every))) run = null;
    if (v === null || v === undefined) { last = null; continue; }
    if (!run) out.push(run = []);
    run.push([x, v]);
    last = s.at;
  }
  return out;
}

// The top of a graph of rates: the highest it shows, but never so low that noise fills it.
export const scaleOf = (floor, ...lines) => Math.max(floor, ...lines.flatMap((runs) => runs.flatMap((r) => r.map(([, v]) => v))));

const step = (v, units, base) => {
  let i = 0;
  while (v >= base - 0.5 && i < units.length - 1) { v /= base; i++; }
  return [v >= 9.95 || i === 0 ? String(Math.round(v)) : v.toFixed(1), units[i]];
};

// Bytes a second, 1000 to a step as macOS counts them: "0 B/s", "12 KB/s", "3.4 MB/s". In the bar it's shorter: "12K".
export function rate(v, short = false) {
  if (v === null || v === undefined) return "–";
  const [n, u] = step(v, ["B", "KB", "MB", "GB"], 1000);
  return short ? `${n}${u === "B" ? "B" : u[0]}` : `${n} ${u}/s`;
}

export function ops(v, short = false) {
  if (v === null || v === undefined) return "–";
  const [n, u] = step(v, ["", "k", "M"], 1000);
  return short ? `${n}${u}` : `${n}${u} IO/s`;
}

export const gigabytes = (b) => (b >= 999.5e9 ? `${(b / 1e12).toFixed(1)} TB` : `${Math.round(b / 1e9)} GB`);
export const gib = (b) => (b / 2 ** 30 >= 9.95 ? `${Math.round(b / 2 ** 30)} GB` : `${(b / 2 ** 30).toFixed(1)} GB`);
export const watts = (w) => (w === null || w === undefined ? "–" : `${w >= 9.95 ? Math.round(w) : w.toFixed(1)} W`);
export const percent = (v) => (v === null || v === undefined ? "–" : `${Math.round(v)}%`);

// 0 fine, 1 getting tight, 2 a problem.
export const level = {
  cpu: (s) => (s.cpu && s.cpu.busy >= 90 ? 1 : 0),
  memory: (s) => (s.memory?.pressure >= 4 ? 2 : s.memory?.pressure >= 2 ? 1 : 0),
  storage: (s) => (!s.storage ? 0 : s.storage.free < 20e9 ? 2 : s.storage.free < 50e9 ? 1 : 0),
  network: () => 0,
  disk: () => 0,
  battery: (s) => ({ low: 2, saver: 1, plain: 0 })[powerOf(s.battery).tone],
};

// The states the Mac's own battery indicator tells apart: what to call it, the mark to draw on it, and its colour.
export function powerOf(b) {
  if (!b) return { kind: "none", words: null, mark: null, tone: "plain" };
  const state = (b.state ?? "").toLowerCase(), plugged = b.plugged ?? state !== "discharging";
  const kind = !plugged ? "battery" : state === "discharging" ? "draining" : state === "charging" || state === "finishing charge" ? "charging" : state === "charged" || state === "full" ? "full" : "held";
  const words = { battery: "On battery", draining: "Draining while plugged in", charging: state === "finishing charge" ? "Finishing charge" : "Charging", full: "Charged, on external power", held: "On external power, not charging" }[kind];
  const short = (kind === "battery" || kind === "draining") && b.percent <= 20;
  return { kind, words, mark: kind === "battery" ? null : kind === "charging" ? "bolt" : "plug", tone: short ? "low" : b.mode === "low" ? "saver" : "plain" };
}

// The indicator in words: its state, the time it has, and the power mode when it isn't the automatic one.
export function powerWords(b) {
  const p = powerOf(b);
  if (p.kind === "none") return [];
  const time = !b.left ? null : p.kind === "charging" ? `${b.left} until full` : p.kind === "battery" || p.kind === "draining" ? `${b.left} left` : null;
  return [p.words, time, b.mode === "low" ? "Low Power Mode" : b.mode === "high" ? "High Power Mode" : null].filter(Boolean);
}

export const usedPart = (m) => (m ? m.used / m.total : null);
export const storedPart = (s) => (s ? 1 - s.free / s.size : null);

// Fixed widths, so numbers that change don't move what is beside them. An icon takes 16 of each.
const WIDTHS = { number: { cpu: 48, memory: 48, storage: 58, network: 89, disk: 89, battery: 48 }, bar: { cpu: 22, memory: 22, storage: 22, battery: 50 },
  graph: { cpu: 48, memory: 48, network: 48, disk: 48 }, stacked: { network: 40, disk: 40 } };
export const widthOf = (id, style) => WIDTHS[style][id];
export const GAP = 12, PAD = 16;

// The readings that fit in `room`, from the front of the order: the last ones go first. There is always one.
export function fit(ids, styles, room) {
  const out = [];
  let used = PAD;
  for (const id of ids) {
    used += widthOf(id, styles[id]) + (out.length ? GAP : 0);
    if (out.length && used > room) break;
    out.push(id);
  }
  return out;
}
export const fullWidth = (ids, styles) => (ids.length ? PAD + ids.reduce((w, id) => w + widthOf(id, styles[id]), 0) + GAP * (ids.length - 1) : 46);

// Where a layout has the item's own block: it, and what holds it.
export function placeOf(node, parent = null) {
  if (node?.content?.mod === "system-stats") return { block: node, parent };
  for (const child of node?.children ?? []) {
    const found = placeOf(child, node);
    if (found) return found;
  }
  return null;
}

// The longer history, for the popover off a graph: each range is `count` buckets of `bucket` seconds. A bucket is
// [its start, then for each of METRICS null or [readings, their sum, the highest]].
export const RANGES = [{ id: "10m", name: "10 min", bucket: 5, count: 120 }, { id: "1h", name: "1 hour", bucket: 30, count: 120 },
  { id: "24h", name: "24 hours", bucket: 600, count: 144 }];
export const rangeOf = (id) => RANGES.find((r) => r.id === id) ?? RANGES.find((r) => r.id === DEFAULTS.range);
export const METRICS = ["cpu", "memory", "rx", "tx", "read", "write", "reads", "writes"];

const measured = (s) => [s.cpu?.busy, s.memory ? 100 * usedPart(s.memory) : null, s.net?.rx, s.net?.tx, s.io?.read, s.io?.write, s.io?.reads, s.io?.writes];
const tenth = (v) => Math.round(10 * v) / 10;

export function record(long, sample) {
  const values = measured(sample);
  return Object.fromEntries(RANGES.map(({ id, bucket, count }) => {
    const width = 1000 * bucket, start = Math.floor(sample.at / width) * width;
    // Buckets from before the window, or from after now (the clock was set back), go.
    const list = (long[id] ?? []).filter((b) => b[0] > start - count * width && b[0] <= start);
    const at = list.at(-1)?.[0] === start ? list.pop() : [start, ...METRICS.map(() => null)];
    list.push([start, ...values.map((v, i) => {
      const had = at[i + 1];
      if (v === null || v === undefined) return had;
      return had ? [had[0] + 1, tenth(had[1] + v), Math.max(had[2], tenth(v))] : [1, tenth(v), tenth(v)];
    })]);
    return [id, list];
  }));
}

// What was stored, without whatever doesn't fit.
export function longOf(text) {
  let s = {};
  try { s = JSON.parse(text ?? "{}") ?? {}; } catch { /* nothing kept */ }
  const cell = (c) => c === null || (Array.isArray(c) && c.length === 3 && c.every(Number.isFinite) && c[0] > 0);
  const bucket = (b) => Array.isArray(b) && b.length === METRICS.length + 1 && Number.isFinite(b[0]) && b.slice(1).every(cell);
  return Object.fromEntries(RANGES.map(({ id }) => [id, Array.isArray(s[id]) ? s[id].filter(bucket) : []]));
}

// One metric over a range that ends now: the average and the peak of each bucket as runs for a graph, and both over the whole.
export function seriesOf(long, range, metric, now, every) {
  const width = 1000 * range.bucket, span = range.count * width, i = METRICS.indexOf(metric) + 1;
  const average = [], peak = [];
  let last = null, sum = 0, readings = 0, max = null;
  for (const b of long[range.id] ?? []) {
    if (b[0] + width <= now - span || b[0] > now) continue;
    const cell = b[i];
    if (!cell) { last = null; continue; }
    if (last === null || b[0] - last > Math.max(width, 1000 * gapOf(every))) { average.push([]); peak.push([]); }
    const x = Math.max(0, Math.min(1, 1 - (now - b[0] - width / 2) / span));
    average.at(-1).push([x, cell[1] / cell[0]]);
    peak.at(-1).push([x, cell[2]]);
    last = b[0];
    sum += cell[1];
    readings += cell[0];
    max = Math.max(max ?? 0, cell[2]);
  }
  return { average, peak, mean: readings ? sum / readings : null, max };
}

// What one metric was at a place across the graph, 0 to 1: the bucket there, or nothing where nothing was read.
export function bucketAt(long, range, metric, x, now) {
  const width = 1000 * range.bucket, time = now - (1 - x) * range.count * width;
  const cell = (long[range.id] ?? []).find((b) => b[0] <= time && time < b[0] + width)?.[METRICS.indexOf(metric) + 1];
  return cell ? { mean: cell[1] / cell[0], max: cell[2] } : null;
}

export function ago(seconds) {
  const s = Math.round(seconds), m = Math.round(s / 60);
  if (s < 5) return "now";
  if (s < 90) return `${s} s ago`;
  if (m < 90) return `${m} min ago`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""} ago`;
}
