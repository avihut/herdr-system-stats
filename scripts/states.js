// Made-up readings for scripts/check.js, by name of the state: what the item would have after a few minutes. No real program,
// disk or interface is in them.
import { keep, settingsOf, READINGS } from "./lib.js";
import { now } from "./now.js";

const wave = (i, k) => Math.abs(Math.sin(i / (6 + k)) * 0.7 + Math.sin(i / (2.3 + k)) * 0.3);
const GB = 1e9, gi = 2 ** 30;

// `gap` leaves out a stretch of the samples; `missing` readings are unknown throughout.
function made({ set = {}, samples = 90, gap = null, peak = 1, pressure = 1, free = 1200 * GB, missing = [], late = 0, ...more }) {
  const s = settingsOf(JSON.stringify(set));
  let history = [];
  for (let i = 0; i < samples; i++) {
    if (gap && i >= gap[0] && i < gap[1]) continue;
    const at = now - late - (samples - 1 - i) * s.every * 1000;
    history = keep(history, {
      at,
      cpu: missing.includes("cpu") ? null : { busy: Math.min(100, 100 * wave(i, 1) * peak), user: 60 * wave(i, 1) * peak, system: 30 * wave(i, 1) * peak },
      memory: missing.includes("memory") ? null : { used: (18 + 4 * wave(i, 3)) * gi * (pressure > 1 ? 1.45 : 1), total: 32 * gi, pressure },
      storage: missing.includes("storage") ? null : { free, size: 2000 * GB },
      net: missing.includes("network") ? null : { rx: 6e6 * wave(i, 2) ** 3 * peak, tx: 8e5 * wave(i, 5) ** 2 * peak },
      io: missing.includes("disk") ? null : { read: 9e7 * wave(i, 4) ** 4 * peak, write: 4e7 * wave(i, 6) ** 3 * peak, reads: 1800 * wave(i, 4) ** 4 * peak, writes: 900 * wave(i, 6) ** 3 * peak },
    });
  }
  const list = (...names) => names.map(([name, cpu, memory]) => ({ name, cpu, memory }));
  return {
    set: s, history, room: null, open: false,
    last: { at: now, reading: { load: peak > 1.2 ? 412.5 : 3.1, swap: pressure > 1 ? 11 * gi : 0 } },
    kept: { storage: null, storedAt: 0, cores: 10,
      byCpu: list(["compiler", 96, 1.6 * gi], ["A browser with a very long name that doesn't fit in one line of the card", 36, 0.4 * gi], ["editor", 17, 0.1 * gi]),
      byMemory: list(["virtual machine", 4, 8.2 * gi], ["compiler", 96, 1.6 * gi], ["editor", 17, 0.6 * gi]), listedAt: now },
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
  nothing: made({ samples: 0 }),
  unknown: made({ missing: ["cpu", "memory", "network", "disk", "storage"] }),
  stale: made({ late: 60000 }),
  hidden: made({ set: { hidden: [...READINGS] } }),
  failing: made({ failed: 3, late: 60000 }),
  other: made({ other: true, samples: 0 }),
  // With the card, one to a picture: a frame has only so much time.
  card: made({ open: true, shown: true }),
  cardWorst: made({ open: true, shown: true, peak: 160, pressure: 4, free: 5 * GB, gap: [30, 50], set: { unit: "ops", storage: "used" } }),
  cardStart: made({ open: true, shown: true, samples: 1, missing: ["network", "disk"] }),
  cardOff: made({ open: true, shown: true, failed: 3, late: 60000 }),
  settings: made({ open: true, shown: true, editing: true, set: { order: ["network", "disk", "cpu", "memory", "storage"], hidden: ["storage"] } }),
};
