// This computer's CPU, memory, storage, network and disk activity as an item for a bar. Its card has the history of each as a
// graph, the programs that use the most, and the settings: what the bar shows, in which order, how, and how often it reads.
//
// A bar of your own can hold it: `this.stats = new SystemStats(cx, "mods/<your mod>/system-stats")` in init, and
// `this.stats.item()` in render.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popup } from "gpui-base";
import { checking, exec, settings, theme, window } from "herdr";
import { Graph, Meter } from "./draw.js";
import * as L from "./lib.js";
import { pointerGone, pointerMoved, within } from "./pointer.js";
import { script } from "./probe.js";

const KEY = "system-stats.settings", WIDTH = 340, STORAGE_EVERY = 30000, PROCESSES_EVERY = 5000, SENSORS_EVERY = 5000, SENSORS_OLD = 20000, BAR_POINTS = 30, CARD_POINTS = 90;
// The lowest the top of a graph of rates goes, so that a quiet machine draws a low line and not noise.
const FLOOR = { bytes: 100 * 1024, ops: 100 };
const STYLE_NAMES = { number: "Number", bar: "Bar", graph: "Graph", stacked: "Stacked" };

export class SystemStats {
  constructor(cx, dir = "mods/system-stats") {
    this.dir = dir;
    this.set = L.settingsOf(localStorage.getItem(KEY));
    this.history = [];
    this.last = null; // the reading before, to tell rates from counters
    this.kept = { storage: null, storedAt: 0, cores: null, byCpu: [], byMemory: [], listedAt: 0, sensors: null, sensedAt: 0 };
    this.failed = 0;
    this.other = false; // neither macOS nor Linux
    this.open = false; // the card shows
    this.pinned = false; // a click (or the palette) keeps it until the next one
    this.editing = false; // the card shows the settings
    this.room = null; // how wide the bar lets the item be
    this.boxes = {};
    this.startedAt = 0;
    this.cardFailedAt = 0;
    cx.timer.every(250, (cx) => this.tick(cx));
  }

  // One probe of each kind at a time, and none while the window is hidden.
  tick(cx) {
    if (this.other || checking() || window()?.visible === false) return;
    this.tickCard(cx);
    if (this.busy || Date.now() - this.startedAt < this.set.every * 1000 - 100) return;
    this.busy = true;
    this.startedAt = Date.now();
    cx.spawn(async (cx) => {
      try { await this.read(); } finally { this.busy = false; }
      cx.notify();
    });
  }

  // What only the card shows is read on its own: listing programs and asking the sensors can take seconds on a busy computer,
  // and the speeds would read as a gap.
  tickCard(cx) {
    const now = Date.now(), k = this.kept, want = [];
    if (this.busyCard || !this.open || this.editing || now - this.cardFailedAt < PROCESSES_EVERY) return;
    if (now - k.listedAt >= PROCESSES_EVERY) want.push("processes");
    if (this.set.sensors && now - k.sensedAt >= SENSORS_EVERY) want.push("sensors");
    if (!want.length) return;
    this.busyCard = true;
    cx.spawn(async (cx) => {
      try { await this.readCard(want); } finally { this.busyCard = false; }
      cx.notify();
    });
  }

  async readCard(want) {
    let reading;
    try { reading = L.parse((await exec("sh", ["-c", script(want)], { timeout: 15000 })).stdout); } catch { reading = null; }
    const k = this.kept, at = Date.now();
    if (!reading?.os) { this.cardFailedAt = at; return; }
    if (want.includes("processes")) { k.byCpu = reading.byCpu; k.byMemory = reading.byMemory; k.listedAt = at; }
    if (want.includes("sensors")) { k.sensors = reading.sensors; k.sensedAt = at; }
  }

  async read() {
    const now = Date.now(), k = this.kept;
    const want = ["cpu", "memory", "network"];
    if (now - k.storedAt >= STORAGE_EVERY) want.push("storage");
    if (this.open || L.shownOf(this.set).includes("disk")) want.push("disk");
    if (L.shownOf(this.set).includes("battery")) want.push("battery");
    let reading;
    try {
      const r = await exec("sh", ["-c", script(want)], { timeout: 15000 });
      reading = L.parse(r.stdout);
      if (r.code !== 0 && !reading.os) throw new Error(r.stderr);
    } catch { this.failed++; return; }
    if (!reading.os) { this.other = true; return; }
    this.failed = 0;
    const at = Date.now();
    if (want.includes("storage") && reading.storage) { k.storage = reading.storage; k.storedAt = at; }
    reading.storage = k.storage;
    k.cores = reading.cores ?? k.cores;
    this.history = L.keep(this.history, L.sampleOf(this.last, reading, at, this.set.every));
    this.last = { at, reading };
  }

  change(set, cx) {
    this.set = set;
    localStorage.setItem(KEY, JSON.stringify(set));
    cx.notify();
  }

  flipDisk(cx) { this.change({ ...this.set, unit: this.set.unit === "ops" ? "bytes" : "ops" }, cx); }

  pin(on, cx) {
    this.watch?.cancel();
    this.watch = null;
    this.pinned = this.open = on;
    this.editing = false;
    this.boxes.card = null;
    if (on) this.kept.listedAt = 0;
    cx.notify();
  }

  edit(cx) {
    this.pin(true, cx);
    this.editing = true;
    cx.notify();
  }

  // The pointer is on the item or on the card. Resting there opens the card, and leaving both for a moment closes it: time
  // enough to cross the gap between them. A pinned card stays.
  over(part, e, cx) {
    pointerMoved(e.position);
    this.boxes[part] = e.bounds;
    if (this.watch || this.pinned) return;
    let on = 0, away = 0;
    this.watch = cx.timer.every(100, (cx) => {
      if (!pointerGone([this.boxes.item, this.open && this.boxes.card])) {
        away = 0;
        if (++on >= 2 && !this.open) { this.open = true; this.kept.listedAt = 0; cx.notify(); }
      } else if (++away >= (this.open ? 3 : 1)) this.pin(false, cx);
    });
  }

  // The newest sample, or nothing when it is too old to be called current.
  current() {
    const s = this.history.at(-1);
    return s && (Date.now() - s.at) / 1000 <= L.gapOf(this.set.every) + 2 ? s : null;
  }

  zoom() { return settings().zoom ?? 1; }

  icon(name, size, ink) { return svg(`${this.dir}/${name}.svg`).w(size).h(size).flex_none().text_color(ink); }

  ink(t, id, s) {
    const n = s ? L.level[id](s) : 0;
    return n > 1 ? t.blocked : n ? t.working : { cpu: t.ansi4, memory: t.ansi5, storage: t.ansi6, network: t.ansi2, disk: t.ansi6, battery: t.ansi2 }[id];
  }

  // The two lines of a network or disk reading: what each is called, its value now and in the history, and its color.
  pair(t, id) {
    if (id === "network") return [
      { mark: "up", name: "Upload", get: (s) => s.net?.tx, ink: t.ansi1 },
      { mark: "down", name: "Download", get: (s) => s.net?.rx, ink: t.ansi2 }];
    const ops = this.set.unit === "ops";
    return [
      { mark: "R", name: "Read", get: (s) => (ops ? s.io?.reads : s.io?.read), ink: t.ansi6 },
      { mark: "W", name: "Write", get: (s) => (ops ? s.io?.writes : s.io?.write), ink: t.ansi5 }];
  }

  format(id, v, short) { return id === "disk" && this.set.unit === "ops" ? L.ops(v, short) : L.rate(v, short); }

  floor(id) { return id === "disk" && this.set.unit === "ops" ? FLOOR.ops : FLOOR.bytes; }

  // A graph of one reading's history, `points` readings wide.
  graph(t, id, width, height, points, ground) {
    const span = points * this.set.every, now = Date.now(), runs = (get) => L.runs(this.history, get, now, span, this.set.every);
    const options = { zoom: this.zoom(), width, height, ground, rule: t.border };
    if (id === "cpu") return Graph([{ runs: runs((s) => s.cpu?.busy), ink: this.ink(t, id, this.current()) }], { ...options, max: 100 });
    if (id === "memory") return Graph([{ runs: runs((s) => (s.memory ? 100 * L.usedPart(s.memory) : null)), ink: this.ink(t, id, this.current()) }], { ...options, max: 100 });
    const lines = this.pair(t, id).map((l) => ({ runs: runs(l.get), ink: l.ink }));
    return Graph(lines, { ...options, max: L.scaleOf(this.floor(id), ...lines.map((l) => l.runs)) });
  }

  mark(t, mark, ink) {
    return mark === "up" || mark === "down" ? this.icon(mark, 8, ink) : div().flex_none().w(10).text_color(ink).child(mark);
  }

  // The battery as the Mac draws it, with the percentage inside: a bolt while charging, a plug on external power, red when
  // it's short and yellow in Low Power Mode. The fill is faint enough for the number to read over it in both themes.
  charge(t, battery, width, height, text) {
    const p = L.powerOf(battery), part = battery ? Math.max(0, Math.min(100, battery.percent)) : 0;
    const fill = { low: t.blocked, saver: t.working, plain: t.foreground }[p.tone];
    const body = div().relative().h(height).rounded(4).border(1).border_color(t.dim).overflow_hidden()
      .child(div().absolute().left(0).top(0).bottom(0).w(`${part}%`).bg(fill).opacity(p.tone === "plain" ? 0.28 : 0.6))
      .child(h_flex().absolute().inset(0).items_center().justify_center().gap(1)
        .when(Boolean(p.mark), (el) => el.child(this.icon(p.mark, text, t.foreground)))
        .child(div().flex_none().text_size(text).font_semibold().text_color(t.foreground).child(battery ? `${Math.round(battery.percent)}%` : "–")));
    return h_flex().items_center().gap(1).when(Boolean(width), (el) => el.flex_none()).when(!width, (el) => el.flex_1())
      .child(width ? body.w(width).flex_none() : body.flex_1())
      .child(div().flex_none().w(2).h(height / 2.5).rounded(1).bg(t.dim));
  }

  // One reading in the bar, at its fixed width.
  cell(t, id) {
    const style = this.set.style[id], s = this.current(), ink = this.ink(t, id, s);
    const box = h_flex().id(`system-stats-bar-${id}`).w(L.widthOf(id, style)).h(20).flex_none().gap(4).items_center().overflow_hidden()
      .on_mouse_down("right", (_e, cx) => this.change(L.nextStyle(this.set, id), cx));
    const value = (words) => div().flex_none().font_medium().text_color(t.foreground).child(words);
    if (id === "network" || id === "disk") {
      const pair = this.pair(t, id), side = (l) => h_flex().gap(3).items_center().flex_none()
        .child(this.mark(t, l.mark, l.ink)).child(div().text_color(t.foreground).child(this.format(id, s ? l.get(s) : null, true)));
      if (style === "stacked") return box.child(v_flex().flex_none().text_size(9).line_height("10px").children(pair.map(side)));
      if (style === "number") return box.gap(7).font_medium().children(pair.map((l) => side(l).w(41)));
      return box.child(this.icon(id, 12, t.muted)).child(this.graph(t, id, 32, 14, BAR_POINTS, t.hover));
    }
    if (id === "battery") {
      const b = s?.battery ?? null;
      if (style === "bar") return box.child(this.charge(t, b, 44, 15, 9.5));
      return box.child(this.icon(L.powerOf(b).mark ?? "battery", 12, b && L.level.battery(s) ? ink : t.muted)).child(div().flex_none().font_medium().text_color(t.foreground).child(L.percent(b?.percent ?? null)));
    }
    box.child(this.icon(id, 12, s && L.level[id](s) ? ink : t.muted));
    const part = !s ? null : id === "cpu" ? (s.cpu ? s.cpu.busy / 100 : null) : id === "memory" ? L.usedPart(s.memory) : L.storedPart(s.storage);
    if (style === "bar") return box.child(Meter(part, ink, t.input));
    if (style === "graph") return box.child(this.graph(t, id, 32, 14, BAR_POINTS, t.hover));
    if (id === "storage") return box.child(value(s?.storage ? L.gigabytes(this.set.storage === "used" ? s.storage.size - s.storage.free : s.storage.free) : "–"));
    return box.child(value(L.percent(part === null ? null : 100 * part)));
  }

  // The item: as wide as its readings, and narrower, with the last ones left out, where the bar hasn't that much.
  item() {
    const t = theme(), shown = L.shownOf(this.set), trouble = this.other || this.failed >= 3;
    const ids = trouble ? [] : this.room === null ? shown : L.fit(shown, this.set.style, this.room);
    const full = trouble ? 54 : L.fullWidth(shown, this.set.style);
    const item = h_flex().id("system-stats").h(20).px(8).gap(L.GAP).rounded(5).items_center().flex_none().text_size(11.8).text_color(t.muted).cursor_pointer()
      .when(this.open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_mouse_move((e, cx) => this.over("item", e, cx))
      .on_click((_e, cx) => this.pin(!this.pinned, cx))
      .children(trouble ? [h_flex().gap(5).child(this.icon("disk", 12, t.muted)).child(div().text_color(t.blocked).child("!"))]
        : ids.length ? ids.map((id) => this.cell(t, id)) : [this.icon("disk", 12, t.muted)]);
    return h_flex().id("system-stats-room").w(full).min_w(0).flex_shrink(1).h(20).justify_end().overflow_hidden()
      .on_size_change((size, cx) => { const room = size.width / this.zoom(); if (room !== this.room) { this.room = room; cx.notify(); } })
      .child(Popup.new("system-stats-popup", item).anchor("bottom_right").when(this.open, (el) => el.content(this.card(t))));
  }

  card(t) {
    const height = globalThis.window.viewport_size?.().height, max = height ? height / this.zoom() - 50 : 900;
    const card = v_flex().id("system-stats-card").w(WIDTH).max_h(max).overflow_y_scroll().flex_none().mb(7).px(14).py(12).gap(12).rounded(8).border(1)
      .border_color(t.border).bg(t.popover).shadow_lg().text_size(12).text_color(t.foreground)
      .on_mouse_move((e, cx) => this.over("card", e, cx))
      .on_mouse_down_out((e, cx) => { if (!within(this.boxes.item, e.position)) this.pin(false, cx); });
    if (this.editing) return card.children(this.form(t));
    if (this.other) return card.child(div().text_color(t.muted).child("Reads macOS and Linux only."));
    if (!this.history.length) return card.child(div().text_color(t.muted).child(this.failed ? "This computer isn't answering." : "Reading…")).child(this.footer(t));
    return card.when(this.failed >= 3, (el) => el.child(div().text_size(11).text_color(t.blocked).child("This computer isn't answering. The graphs stop where it did.")))
      .children(this.set.order.filter((id) => id !== "battery").map((id) => this.section(t, id)))
      .when(this.set.sensors, (el) => el.child(this.sensors(t)))
      .when(!this.set.sensors && shown.includes("battery"), (el) => el.child(this.batteryRow(t, { battery: this.current()?.battery ?? null }, L.powerWords(this.current()?.battery ?? null).join(" · "))))
      .child(this.footer(t));
  }

  section(t, id) {
    const s = this.current(), head = (value) => h_flex().gap(7).items_center()
      .child(this.icon(id, 13, t.muted)).child(div().flex_1().min_w(0).child(L.NAMES[id])).child(value);
    const small = (words) => div().w_full().text_size(10.5).text_color(t.muted).child(words);
    const big = (words, ink = t.foreground) => div().flex_none().font_semibold().text_color(ink).child(words);
    const box = v_flex().id(`system-stats-${id}`).gap(5).flex_none(), inner = WIDTH - 30;
    const programs = (list, value) => v_flex().gap(1).text_size(11).children(list.map((p) => h_flex().gap(8)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(p.name)).child(div().flex_none().child(value(p)))));
    if (id === "cpu") {
      const c = s?.cpu;
      return box.child(head(big(L.percent(c?.busy), s && L.level.cpu(s) ? t.working : t.foreground))).child(this.graph(t, id, inner, 34, CARD_POINTS, t.hover))
        .child(small(c ? `User ${L.percent(c.user)} · system ${L.percent(c.system)}${this.last?.reading.load === null ? "" : ` · load ${this.last.reading.load}`}${this.kept.cores ? ` on ${this.kept.cores} cores` : ""}` : "–"))
        .when(this.kept.byCpu.length > 0, (el) => el.child(programs(this.kept.byCpu, (p) => L.percent(p.cpu))));
    }
    if (id === "memory") {
      const m = s?.memory, pressure = m && ["normal", "normal", "high", "high", "critical"][Math.min(4, m.pressure)];
      return box.child(head(big(L.percent(m ? 100 * L.usedPart(m) : null), m && L.level.memory(s) ? this.ink(t, id, s) : t.foreground))).child(this.graph(t, id, inner, 34, CARD_POINTS, t.hover))
        .child(small(m ? `${L.gib(m.used)} of ${L.gib(m.total)} · pressure ${pressure}${this.last?.reading.swap ? ` · swap ${L.gib(this.last.reading.swap)}` : ""}` : "–"))
        .when(this.kept.byMemory.length > 0, (el) => el.child(programs(this.kept.byMemory, (p) => L.gib(p.memory))));
    }
    if (id === "storage") {
      const d = s?.storage, part = L.storedPart(d), ink = this.ink(t, id, s);
      return box.child(head(big(d ? `${L.gigabytes(d.free)} free` : "–", s && L.level.storage(s) ? ink : t.foreground)))
        .child(div().w_full().h(5).rounded(3).bg(t.input).overflow_hidden().when(part !== null, (el) => el.child(div().h(5).rounded(3).w(`${100 * part}%`).bg(ink))))
        .child(small(d ? `${L.gigabytes(d.size - d.free)} of ${L.gigabytes(d.size)} used` : "–"));
    }
    const pair = this.pair(t, id);
    const now = h_flex().gap(12).flex_none().font_semibold().children(pair.map((l) => h_flex().gap(4).items_center()
      .child(this.mark(t, l.mark, l.ink)).child(this.format(id, s ? l.get(s) : null))));
    const span = CARD_POINTS * this.set.every, peak = (l) => Math.max(0, ...L.runs(this.history, l.get, Date.now(), span, this.set.every).flat().map(([, v]) => v));
    const other = s?.io && (this.set.unit === "ops" ? `${L.rate(s.io.read)} read, ${L.rate(s.io.write)} written` : `${L.ops(s.io.reads)} read, ${L.ops(s.io.writes)} written`);
    return box.child(head(now)).child(this.graph(t, id, inner, 44, CARD_POINTS, t.hover))
      .child(small(`Peak ${pair.map((l) => `${this.format(id, peak(l))} ${l.name.toLowerCase()}`).join(" · ")}`))
      .when(id === "disk" && Boolean(other), (el) => el.child(small(other)));
  }

  // Power, temperatures and fans: for the card only. A row for what this computer has, a dash for what couldn't be read.
  sensors(t) {
    const s = this.kept.sensors, fresh = s && Date.now() - this.kept.sensedAt <= SENSORS_OLD;
    const row = (name, value, more) => v_flex().gap(1).flex_none()
      .child(h_flex().gap(8).child(div().flex_1().min_w(0).text_color(t.muted).child(name)).child(div().flex_none().child(value)))
      .when(Boolean(more), (el) => el.child(div().w_full().text_size(10.5).text_color(t.muted).child(more)));
    const box = v_flex().id("system-stats-sensors").gap(5).flex_none().pt(10).border_t(1).border_color(t.border)
      .child(h_flex().gap(7).items_center().child(this.icon("power", 13, t.muted)).child("Power and sensors"));
    if (!fresh) return box.child(div().text_size(11).text_color(t.muted).child("Reading…"));
    const b = s.battery, join = (list) => list.filter(Boolean).join(" · ");
    if (b) box.child(this.batteryRow(t, s, join([...L.powerWords(b), s.health !== null && `health ${L.percent(s.health)}`, s.cycles !== null && `${s.cycles} cycles`])));
    const degrees = (v) => `${Math.round(v)} °C`;
    if (s.cpuTemp !== null || s.gpuTemp !== null) box.child(row("Temperature", join([s.cpuTemp !== null && `CPU ${degrees(s.cpuTemp)}`, s.gpuTemp !== null && `GPU ${degrees(s.gpuTemp)}`])));
    if (s.fans.length) box.child(row(s.fans.length > 1 ? "Fans" : "Fan", `${s.fans.map((f) => Math.round(f.rpm)).join(" · ")} rpm`, s.fans.every((f) => f.max) ? `Up to ${s.fans.map((f) => Math.round(f.max)).join(" · ")} rpm` : null));
    const parts = s.parts && join([["CPU", s.parts.cpu], ["GPU", s.parts.gpu], ["memory", s.parts.ram]].map(([n, w]) => Number.isFinite(w) && `${n} ${L.watts(w)}`));
    box.child(row("Power use", L.watts(s.load), parts));
    const onBattery = b && (s.plugged === false || (s.plugged === null && b.state === "discharging"));
    box.child(row("Power input", onBattery ? "On battery" : L.watts(s.input), !onBattery && s.adapter !== null ? `From a ${Math.round(s.adapter)} W adapter` : null));
    if (!s.macmon) box.child(div().w_full().text_size(10.5).text_color(t.muted).child("Temperatures and fans need macmon: brew install macmon"));
    return box;
  }

  batteryRow(t, s, more) {
    return v_flex().gap(3).flex_none()
      .child(h_flex().gap(8).items_center().child(div().flex_none().w(86).text_color(t.muted).child("Battery"))
        .child(this.charge(t, s.battery, null, 18, 11)))
      .when(Boolean(more), (el) => el.child(div().w_full().text_size(10.5).text_color(t.muted).child(more)));
  }

  footer(t) {
    const span = CARD_POINTS * this.set.every;
    return h_flex().flex_none().items_center().text_size(10.5).text_color(t.muted)
      .child(div().flex_1().child(`Graphs: last ${span < 120 ? `${span} s` : `${Math.round(span / 60)} min`}`))
      .child(h_flex().id("system-stats-edit").gap(5).px(7).py(2).rounded(4).items_center().cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.edit(cx)).child(this.icon("settings", 12, t.muted)).child("Settings"));
  }

  // A row of choices, one of them on.
  choice(t, key, options, value, pick) {
    return h_flex().flex_none().p(2).gap(2).rounded(6).bg(t.hover).text_size(10.5).children(options.map(([v, words]) => {
      const on = v === value;
      return div().id(`system-stats-${key}-${v}`).px(7).py(1).rounded(4).cursor_pointer().text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.input)).when(!on, (el) => el.hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => pick(v, cx)).child(words);
    }));
  }

  form(t) {
    const set = this.set;
    const arrow = (id, by, name) => div().id(`system-stats-${name}-${id}`).p(2).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(by < 0 ? "Move left in the bar" : "Move right in the bar").on_click((_e, cx) => this.change(L.move(this.set, id, by), cx))
      .child(this.icon(name, 12, (by < 0 ? set.order[0] : set.order.at(-1)) === id ? t.dim : t.muted));
    const reading = (id) => {
      const on = !set.hidden.includes(id);
      return h_flex().id(`system-stats-row-${id}`).gap(6).items_center()
        .child(h_flex().id(`system-stats-on-${id}`).flex_1().min_w(0).gap(7).items_center().cursor_pointer()
          .on_click((_e, cx) => this.change(L.toggle(this.set, id), cx))
          .child(h_flex().size(14).flex_none().rounded(3).border(1).border_color(on ? t.accent : t.input).items_center().justify_center()
            .when(on, (el) => el.bg(t.accent).child(this.icon("check", 11, t.accent_foreground))))
          .child(div().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(L.NAMES[id])))
        .child(this.choice(t, `style-${id}`, L.STYLES[id].map((v) => [v, STYLE_NAMES[v]]), set.style[id],
          (v, cx) => this.change({ ...this.set, style: { ...this.set.style, [id]: v } }, cx)))
        .child(h_flex().flex_none().child(arrow(id, -1, "earlier")).child(arrow(id, 1, "later")));
    };
    const option = (name, key, options) => h_flex().gap(8).items_center()
      .child(div().flex_1().min_w(0).child(name)).child(this.choice(t, key, options, set[key], (v, cx) => this.change({ ...this.set, [key]: v }, cx)));
    return [
      v_flex().gap(7).flex_none().child(div().text_color(t.muted).child("In the bar, left to right")).children(set.order.map(reading)),
      v_flex().gap(7).flex_none().pt(10).border_t(1).border_color(t.border)
        .child(option("Disk activity", "unit", [["bytes", "Throughput"], ["ops", "Operations"]]))
        .child(option("Storage", "storage", [["free", "Free"], ["used", "Used"]]))
        .child(option("Read every", "every", L.EVERY.map((v) => [v, `${v} s`])))
        .child(option("Power and sensors", "sensors", [[true, "In the card"], [false, "Off"]])),
      h_flex().flex_none().items_center().text_size(10.5).text_color(t.muted)
        .child(div().flex_1().child("A narrow window leaves out the last ones."))
        .child(div().id("system-stats-done").px(9).py(2).rounded(4).cursor_pointer().bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.input))
          .on_click((_e, cx) => { this.editing = false; this.kept.listedAt = 0; cx.notify(); }).child("Done")),
    ];
  }
}
