// This computer's CPU, memory, storage, network and disk activity as an item for a bar. Its card has the history of each as a
// graph, the programs that use the most, and the settings: what the bar shows, in which order, how, and how often it reads.
// Resting on a graph opens a popover beside the card with a longer history of it.
//
// A bar of your own can hold it: `this.stats = new SystemStats(cx, "mods/<your mod>/system-stats")` in init, and
// `this.stats.item()` in render.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popup } from "gpui-base";
import { checking, exec, settings, theme, window } from "herdr";
import { Graph, Meter, shapesOf } from "./draw.js";
import { glassOf, paneOf } from "./glass.js";
import * as L from "./lib.js";
import { pointerGone, pointerMoved, within } from "./pointer.js";
import { script } from "./probe.js";

const KEY = "system-stats.settings", LONG_KEY = "system-stats.history", SAVE_EVERY = 30000, HISTORY_WIDTH = 300, HISTORY_HEIGHT = 270, WIDTH = 340, STORAGE_EVERY = 30000, PROCESSES_EVERY = 5000, SENSORS_EVERY = 5000, SENSORS_OLD = 20000, BAR_POINTS = 30, CARD_POINTS = 90;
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
    this.long = L.longOf(localStorage.getItem(LONG_KEY));
    this.savedAt = 0;
    this.drawn = new Map(); // the shapes of the graphs on screen, built ahead of the render
    this.graphOf = null; // the reading whose longer history shows
    this.at = null; // where the pointer is across that graph, 0 to 1
    this.row = null; // the graph the pointer was last on
    this.lift = 0; // how far above the card's bottom that graph ends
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
      this.prepare();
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
    const sample = L.sampleOf(this.last, reading, at, this.set.every);
    this.history = L.keep(this.history, sample);
    this.long = L.record(this.long, sample);
    this.last = { at, reading };
    if (at - this.savedAt >= SAVE_EVERY) { localStorage.setItem(LONG_KEY, JSON.stringify(this.long)); this.savedAt = at; }
  }

  change(set, cx) {
    this.set = set;
    localStorage.setItem(KEY, JSON.stringify(set));
    this.refresh(cx);
  }

  flipDisk(cx) { this.change({ ...this.set, unit: this.set.unit === "ops" ? "bytes" : "ops" }, cx); }

  pin(on, cx) {
    this.watch?.cancel();
    this.watch = null;
    this.pinned = this.open = on;
    this.editing = false;
    this.boxes.card = this.row = null;
    if (on) this.kept.listedAt = 0;
    this.show(null, cx);
  }

  // The longer history of a reading beside the card, or none.
  show(id, cx) {
    this.graphOf = id;
    this.at = this.boxes.history = null;
    const card = this.boxes.card, row = id && this.row?.box;
    this.lift = card && row ? Math.max(0, (card.y + card.height - row.y - row.height) / this.zoom()) : 0;
    this.refresh(cx);
  }

  edit(cx) {
    this.pin(true, cx);
    this.editing = true;
    cx.notify();
  }

  // The pointer is on the item, the card or the history beside it. Resting on the item opens the card, resting on a graph
  // opens its history, and leaving them all for a moment closes them: time enough to cross the gaps. A graph crossed on the way
  // to the history doesn't take it over. A pinned card stays, without a history.
  over(part, e, cx) {
    pointerMoved(e.position);
    this.boxes[part] = e.bounds;
    if (this.watch) return;
    let on = 0, away = 0, rest = 0, aim = null;
    this.watch = cx.timer.every(40, (cx) => {
      const { item, card, history } = this.boxes;
      if (!pointerGone([item, this.open && card, this.graphOf && history])) {
        away = 0;
        if (++on >= 3 && !this.open) { this.open = true; this.kept.listedAt = 0; this.refresh(cx); }
        const id = this.open && !this.editing && this.row && !pointerGone([this.row.box]) ? this.row.id : null;
        rest = id !== null && id === aim ? rest + 1 : 0;
        aim = id;
        if (rest >= (this.graphOf ? 2 : 1) && id !== this.graphOf) this.show(id, cx);
      } else if (++away >= (this.open ? 7 : 2)) {
        if (!this.pinned) return this.pin(false, cx);
        this.watch.cancel();
        this.watch = null;
        if (this.graphOf) this.show(null, cx);
      }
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
    const [a, b] = this.fields(id);
    return id === "network" ? [{ mark: "up", name: "Upload", get: a, ink: t.ansi1 }, { mark: "down", name: "Download", get: b, ink: t.ansi2 }]
      : [{ mark: "R", name: "Read", get: a, ink: t.ansi6 }, { mark: "W", name: "Write", get: b, ink: t.ansi5 }];
  }

  format(id, v, short) { return id === "disk" && this.set.unit === "ops" ? L.ops(v, short) : L.rate(v, short); }

  floor(id) { return id === "disk" && this.set.unit === "ops" ? FLOOR.ops : FLOOR.bytes; }

  // Herdr gives a render only a few hundredths of a second, in the bar and the card together, and throws the whole view away
  // when it takes longer. So the graphs' shapes are built here, from a timer, and a render only puts them in place.
  prepare() {
    const drawn = new Map(), now = Date.now(), zoom = this.zoom(), every = this.set.every;
    const build = (id, points) => {
      const span = points * every, runs = (get) => L.runs(this.history, get, now, span, every);
      if (id === "cpu") return shapesOf([{ runs: runs((s) => s.cpu?.busy) }], 100, zoom);
      if (id === "memory") return shapesOf([{ runs: runs((s) => (s.memory ? 100 * L.usedPart(s.memory) : null)) }], 100, zoom);
      const lines = this.fields(id).map((get) => ({ runs: runs(get) }));
      return shapesOf(lines, L.scaleOf(this.floor(id), ...lines.map((l) => l.runs)), zoom);
    };
    for (const id of L.shownOf(this.set)) if (this.set.style[id] === "graph") drawn.set(`${id}/${BAR_POINTS}`, build(id, BAR_POINTS));
    if (this.open && !this.editing) for (const id of ["cpu", "memory", "network", "disk"]) drawn.set(`${id}/${CARD_POINTS}`, build(id, CARD_POINTS));
    if (this.graphOf) {
      const { lines, max } = this.series(this.graphOf);
      drawn.set("past", shapesOf(lines.map((l) => ({ runs: l.average, peaks: l.peak })), max, zoom));
    }
    this.drawn = drawn;
  }

  // After a change to what is on screen. The shapes follow at once, from a timer, which Herdr doesn't cut short.
  refresh(cx) {
    cx.notify();
    cx.timer.after(0, (cx) => { this.prepare(); cx.notify(); });
  }

  // The values of a network or disk reading's two lines, up or read first.
  fields(id) {
    const ops = this.set.unit === "ops";
    return id === "network" ? [(s) => s.net?.tx, (s) => s.net?.rx] : [(s) => (ops ? s.io?.reads : s.io?.read), (s) => (ops ? s.io?.writes : s.io?.write)];
  }

  // What a graph's longer history holds over the chosen range: each line's runs, average and peak, and the top of the graph.
  series(id) {
    const range = L.rangeOf(this.set.range), now = Date.now(), percent = id === "cpu" || id === "memory";
    const metrics = percent ? [id] : id === "network" ? ["tx", "rx"] : this.set.unit === "ops" ? ["reads", "writes"] : ["read", "write"];
    const lines = metrics.map((metric) => ({ metric, ...L.seriesOf(this.long, range, metric, now, this.set.every) }));
    return { range, lines, max: percent ? 100 : L.scaleOf(this.floor(id), ...lines.map((l) => l.peak)) };
  }

  // A graph of one reading's history, `points` readings wide.
  graph(t, id, width, height, points, ground) {
    const percent = id === "cpu" || id === "memory";
    return Graph(this.drawn.get(`${id}/${points}`), percent ? [this.ink(t, id, this.current())] : this.pair(t, id).map((l) => l.ink), { width, height, ground, rule: t.border });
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
      .child(Popup.new("system-stats-popup", item).anchor("bottom_right").when(this.open, (el) => el.content(this.cards(t))));
  }

  // The card, with a graph's history at its left, level with the graph. A window too narrow for both has it above.
  cards(t) {
    if (!this.graphOf || this.editing) return this.card(t);
    const size = globalThis.window.viewport_size?.(), zoom = this.zoom();
    if (size && size.width / zoom < WIDTH + HISTORY_WIDTH + 30) return v_flex().items_end().child(this.past(t)).child(this.card(t, HISTORY_HEIGHT + 7));
    const lift = size ? Math.max(0, Math.min(this.lift, size.height / zoom - 50 - HISTORY_HEIGHT)) : this.lift;
    return h_flex().items_end().child(this.past(t).mr(6).mb(7 + lift)).child(this.card(t));
  }

  // What scrolls lies in the pane, so that the light on the pane stays where it is.
  card(theme, taken = 0) {
    const t = glassOf(theme, !settings().dark), height = globalThis.window.viewport_size?.().height, max = height ? height / this.zoom() - 50 - taken : 900;
    return paneOf(v_flex(), div, t).id("system-stats-pane").w(WIDTH).max_h(max).flex_none().mb(7).text_size(12)
      .on_mouse_move((e, cx) => this.over("card", e, cx))
      .on_mouse_down_out((e, cx) => { if (![this.boxes.item, this.graphOf && this.boxes.history].some((b) => within(b, e.position))) this.pin(false, cx); })
      .child(this.inside(t, v_flex().id("system-stats-card").min_h(0).overflow_y_scroll().px(14).py(13).gap(12)));
  }

  inside(t, card) {
    if (this.editing) return card.children(this.form(t));
    if (this.other) return card.child(div().text_color(t.muted).child("Reads macOS and Linux only."));
    if (!this.history.length) return card.child(div().text_color(t.muted).child(this.failed ? "This computer isn't answering." : "Reading…")).child(this.footer(t));
    return card.when(this.failed >= 3, (el) => el.child(div().text_size(11).text_color(t.blocked).child("This computer isn't answering. The graphs stop where it did.")))
      .children(this.set.order.filter((id) => id !== "battery").map((id) => this.section(t, id)))
      .when(this.set.sensors, (el) => el.child(this.sensors(t)))
      .when(!this.set.sensors && L.shownOf(this.set).includes("battery"), (el) => el.child(this.batteryRow(t, { battery: this.current()?.battery ?? null }, L.powerWords(this.current()?.battery ?? null).join(" · "))))
      .child(this.footer(t));
  }

  section(t, id) {
    const s = this.current(), on = this.graphOf === id, head = (value) => h_flex().gap(7).items_center()
      .child(this.icon(id, 13, on ? t.accent : t.muted)).child(div().flex_1().min_w(0).when(on, (el) => el.text_color(t.accent)).child(L.NAMES[id])).child(value);
    const small = (words) => div().w_full().text_size(10.5).text_color(t.muted).child(words);
    const big = (words, ink = t.foreground) => div().flex_none().font_semibold().text_color(ink).child(words);
    const box = v_flex().id(`system-stats-${id}`).gap(5).flex_none(), inner = WIDTH - 30;
    // Resting on a section with a graph opens its longer history. The graphs in the bar don't.
    if (id !== "storage") box.on_mouse_move((e) => { this.row = { id, box: e.bounds }; });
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

  // A graph's longer history: its average, with the peaks shaded behind, over the last minutes, hour or day. Pointing at it
  // tells what was read then.
  past(theme) {
    const t = glassOf(theme, !settings().dark), id = this.graphOf, { range, lines: read, max } = this.series(id), now = Date.now(), span = range.count * range.bucket;
    const percent = id === "cpu" || id === "memory", inner = HISTORY_WIDTH - 30;
    const names = percent ? [{ name: id === "cpu" ? "Busy" : "Used", ink: this.ink(t, id, this.current()) }] : this.pair(t, id);
    const lines = read.map((l, i) => ({ ...l, name: names[i].name, ink: names[i].ink }));
    const value = (v) => (v === null || v === undefined ? "–" : percent ? L.percent(v) : this.format(id, v));
    const at = this.at === null ? null : lines.map((l) => L.bucketAt(this.long, range, l.metric, this.at, now));
    const when = at ? L.ago((1 - this.at) * span) : "", small = () => div().text_size(10.5).text_color(t.muted);
    const column = (words) => div().flex_none().w(74).text_right().child(words);
    const row = (first, a, b) => h_flex().gap(6).items_center().child(h_flex().flex_1().min_w(0).gap(5).items_center().children(first)).child(column(a)).child(column(b));
    const graph = Graph(this.drawn.get("past"), lines.map((l) => l.ink), { width: inner, height: 96, ground: t.hover, rule: t.border });
    if (at) graph.child(div().absolute().top(0).bottom(0).left(`${100 * this.at}%`).w(1).bg(t.foreground));
    const point = (x, cx) => { if (x !== this.at) { this.at = x; cx.notify(); } };
    return paneOf(v_flex(), div, t).id("system-stats-history").w(HISTORY_WIDTH).flex_none().px(14).py(13).gap(8).text_size(12)
      .on_mouse_move((e, cx) => this.over("history", e, cx))
      .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).font_semibold().child(L.NAMES[id])).child(small().text_color(at ? t.foreground : t.muted).child(when)))
      .child(h_flex().child(this.choice(t, "range", L.RANGES.map((r) => [r.id, r.name]), range.id, (v, cx) => this.change({ ...this.set, range: v }, cx))))
      .child(v_flex().gap(2)
        .child(small().text_size(10).child(value(max)))
        .child(div().id("system-stats-history-plot").w(inner)
          .on_mouse_move((e, cx) => point(Math.max(0, Math.min(1, Math.round(inner * (e.position.x - e.bounds.x) / e.bounds.width) / inner)), cx))
          .on_hover((over, cx) => { if (!over) point(null, cx); })
          .child(graph))
        .child(h_flex().text_size(10).text_color(t.muted).child(div().flex_1().child(L.ago(span))).child(div().flex_none().child("now"))))
      .child(v_flex().gap(3).text_size(11)
        .child(row([], at ? "Then" : "Average", "Peak").text_size(10).text_color(t.dim))
        .children(lines.map((l, i) => row([div().size(6).rounded(3).flex_none().bg(l.ink), div().text_color(t.muted).child(l.name)],
          value(at ? at[i]?.mean : l.mean), value(at ? at[i]?.max : l.max)))))
      .child(small().text_size(10).child(lines.some((l) => l.average.length) ? "Gaps are times nothing was read." : "Nothing recorded yet."));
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
      .child(div().flex_1().child(`Last ${span < 120 ? `${span} s` : `${Math.round(span / 60)} min`}. Point at a graph for more.`))
      .child(h_flex().id("system-stats-edit").gap(5).px(8).py(2).rounded(10).items_center().cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.edit(cx)).child(this.icon("settings", 12, t.muted)).child("Settings"));
  }

  // A row of choices, one of them on.
  choice(t, key, options, value, pick) {
    return h_flex().flex_none().p(2).gap(2).rounded(12).bg(t.hover).text_size(10.5).children(options.map(([v, words]) => {
      const on = v === value;
      return div().id(`system-stats-${key}-${v}`).px(8).py(1).rounded(10).cursor_pointer().text_color(on ? t.foreground : t.muted)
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
        .child(div().id("system-stats-done").px(10).py(2).rounded(10).cursor_pointer().bg(t.hover).text_color(t.foreground).hover((s) => s.bg(t.input))
          .on_click((_e, cx) => { this.editing = false; this.kept.listedAt = 0; this.refresh(cx); }).child("Done")),
    ];
  }
}
