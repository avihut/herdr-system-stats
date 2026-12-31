// Made-up readings for scripts/check.js, by name of the state: what the item would have after a few minutes. No real program,
// disk or interface is in them.
import { longOf, rangeOf, settingsOf, READINGS } from "./lib.js";
import { now } from "./now.js";

const wave = (i, k) => Math.abs(Math.sin(i / (6 + k)) * 0.7 + Math.sin(i / (2.3 + k)) * 0.3);
const GB = 1e9, gi = 2 ** 30;

// `gap` leaves out a stretch of the samples; `missing` readings are unknown throughout.
// A laptop on its adapter with everything read.
const LAPTOP = { macmon: true, battery: { percent: 82, state: "charging", left: "0:41" }, cycles: 88, health: 90, cpuTemp: 61, gpuTemp: 49,
  fans: [{ rpm: 1590, max: 5350 }, { rpm: 1700, max: 5780 }], load: 34, input: 72, adapter: 140, parts: { cpu: 18, gpu: 1.2, ram: 2.6 }, plugged: true };

// One range of the longer history. `holes` are stretches nothing was read in, and `filled` is how much of the range has been
// lived through.
function longer(id, { holes = [], filled = 1, peak = 1 } = {}) {
  const { bucket, count } = rangeOf(id), width = 1000 * bucket, newest = Math.floor(now / width) * width, list = [];
  for (let i = Math.round(count * (1 - filled)); i < count; i++) {
    if (holes.some(([a, b]) => i >= a && i < b)) continue;
    const cell = (mean, spike) => [10, 10 * mean, mean * (1 + spike * wave(i, 7))];
    list.push([newest - (count - 1 - i) * width, cell(Math.min(60, 60 * wave(i, 1) * peak), 0.6), cell(56 + 14 * wave(i, 3), 0.1),
      cell(6e6 * wave(i, 2) ** 3 * peak, 2), cell(8e5 * wave(i, 5) ** 2 * peak, 2), cell(9e7 * wave(i, 4) ** 4 * peak, 3), cell(4e7 * wave(i, 6) ** 3 * peak, 3),
      cell(1800 * wave(i, 4) ** 4 * peak, 3), cell(900 * wave(i, 6) ** 3 * peak, 3)]);
  }
  return { ...longOf(null), [id]: list };
}

// A state is built only when it is drawn: Herdr stops a script that runs long, and building all of them does on a busy computer.
const made = (options) => Object.assign(() => build(options), { shown: Boolean(options.shown) });

function build({ past = null, sensors = LAPTOP, set = {}, samples = 90, gap = null, peak = 1, pressure = 1, free = 1200 * GB, missing = [], late = 0, ...more }) {
  const s = settingsOf(JSON.stringify(set));
  const history = [];
  for (let i = 0; i < samples; i++) {
    if (gap && i >= gap[0] && i < gap[1]) continue;
    const at = now - late - (samples - 1 - i) * s.every * 1000;
    history.push({
      at,
      cpu: missing.includes("cpu") ? null : { busy: Math.min(100, 100 * wave(i, 1) * peak), user: Math.min(70, 60 * wave(i, 1) * peak), system: Math.min(30, 30 * wave(i, 1) * peak) },
      memory: missing.includes("memory") ? null : { used: (18 + 4 * wave(i, 3)) * gi * (pressure > 1 ? 1.45 : 1), total: 32 * gi, pressure },
      storage: missing.includes("storage") ? null : { free, size: 2000 * GB },
      battery: missing.includes("battery") ? null : sensors.battery && { ...sensors.battery, plugged: sensors.plugged },
      net: missing.includes("network") ? null : { rx: 6e6 * wave(i, 2) ** 3 * peak, tx: 8e5 * wave(i, 5) ** 2 * peak },
      io: missing.includes("disk") ? null : { read: 9e7 * wave(i, 4) ** 4 * peak, write: 4e7 * wave(i, 6) ** 3 * peak, reads: 1800 * wave(i, 4) ** 4 * peak, writes: 900 * wave(i, 6) ** 3 * peak },
    });
  }
  const list = (...names) => names.map(([name, cpu, memory]) => ({ name, cpu, memory }));
  return {
    set: s, history, long: past ? longer(s.range, past) : longOf(null), room: null, open: false,
    last: { at: now, reading: { load: peak > 1.2 ? 412.5 : 3.1, swap: pressure > 1 ? 11 * gi : 0 } },
    kept: { storage: null, storedAt: 0, cores: 10,
      byCpu: list(["compiler", 96, 1.6 * gi], ["A browser with a very long name that doesn't fit in one line of the card", 36, 0.4 * gi], ["editor", 17, 0.1 * gi]),
      byMemory: list(["virtual machine", 4, 8.2 * gi], ["compiler", 96, 1.6 * gi], ["editor", 17, 0.6 * gi]), listedAt: now, sensors, sensedAt: now },
    ...more,
  };
}

const style = (kind) => Object.fromEntries(READINGS.map((id) => [id, kind]));

export const states = {
  // The bar alone, in each look.
  bar: made({}),
  numbers: made({ set: { style: style("number") } }),
  graphs: made({ set: { style: { ...style("graph"), storage: "bar" } } }),
  meters: made({ set: { style: { cpu: "bar", memory: "bar", storage: "bar", network: "stacked", disk: "stacked" }, unit: "ops" } }),
  worst: made({ set: { style: { cpu: "number", memory: "number", storage: "number", network: "number", disk: "number" } }, peak: 160, pressure: 4, free: 5 * GB }),
  narrow: made({ room: 190 }),
  // The battery switched on in the bar, full and nearly empty, as a bar and as a number.
  battery: made({ set: { order: ["cpu", "memory", "storage", "network", "disk", "battery"], hidden: [] } }),
  batteryLow: made({ set: { order: ["cpu", "battery"], hidden: ["memory", "storage", "network", "disk"] }, sensors: { ...LAPTOP, battery: { percent: 4, state: "discharging", left: "0:09" }, plugged: false } }),
  // Every other thing the indicator can say: charging, on external power and not charging, charged, Low Power Mode, and
  // draining though plugged in.
  ...Object.fromEntries(Object.entries({ batteryCharging: ["charging", 62, true], batteryHeld: ["AC attached", 80, true], batteryFull: ["charged", 100, true], batterySaver: ["discharging", 55, false, "low"], batteryDraining: ["discharging", 17, true] })
    .map(([name, [state, percent, plugged, mode]]) => [name, made({ set: { order: ["battery"], hidden: ["cpu", "memory", "storage", "network", "disk"] }, sensors: { ...LAPTOP, battery: { percent, state, left: state === "charging" ? "0:41" : null, mode: mode ?? null }, plugged } })])),
  batteryNumber: made({ set: { order: ["battery"], hidden: ["cpu", "memory", "storage", "network", "disk"], style: { battery: "number" } } }),
  nothing: made({ samples: 0 }),
  unknown: made({ missing: ["cpu", "memory", "network", "disk", "storage", "battery"], set: { order: ["cpu", "memory", "storage", "network", "disk", "battery"], hidden: [] } }),
  stale: made({ late: 60000 }),
  hidden: made({ set: { hidden: [...READINGS] } }),
  failing: made({ failed: 3, late: 60000 }),
  other: made({ other: true, samples: 0 }),
  // With the card, one to a picture: a frame has only so much time.
  card: made({ open: true, shown: true }),
  cardWorst: made({ open: true, shown: true, peak: 160, pressure: 4, free: 5 * GB, gap: [30, 50], set: { unit: "ops", storage: "used" } }),
  cardStart: made({ open: true, shown: true, samples: 1, missing: ["network", "disk"] }),
  // A desktop without macmon, and a laptop on a low battery.
  cardDesktop: made({ open: true, shown: true, sensors: { ...LAPTOP, macmon: false, battery: null, cycles: null, health: null, cpuTemp: null, gpuTemp: null, fans: [], load: null, input: null, adapter: null, parts: null, plugged: null } }),
  cardBattery: made({ open: true, shown: true, sensors: { ...LAPTOP, battery: { percent: 4, state: "discharging", left: "0:09" }, cpuTemp: 99, fans: [{ rpm: 5350, max: 5350 }], input: null, adapter: null, plugged: false, load: 88 } }),
  // With "Power and sensors" off and the battery in the bar, which then has its row in the card.
  cardNoSensors: made({ open: true, shown: true, set: { sensors: false, hidden: [] } }),
  cardOff: made({ open: true, shown: true, failed: 3, late: 60000 }),
  // The popover off a graph: an hour, ten minutes with a gap, a day that is partly read, and a reading with nothing kept yet.
  historyCpu: made({ open: true, shown: true, samples: 1, graphOf: "cpu", past: {} }),
  historyNetwork: made({ open: true, shown: true, samples: 1, graphOf: "network", set: { range: "10m" }, past: { holes: [[30, 55]] } }),
  historyDisk: made({ open: true, shown: true, samples: 1, graphOf: "disk", at: 0.7, set: { range: "24h", unit: "ops" }, past: { filled: 0.6, holes: [[90, 104], [120, 126]], peak: 40 } }),
  historyNone: made({ open: true, shown: true, samples: 0, graphOf: "memory" }),
  settings: made({ open: true, shown: true, editing: true, set: { order: ["network", "disk", "cpu", "memory", "storage"], hidden: ["storage"] } }),
};
