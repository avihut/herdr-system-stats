// The item as a block of its own, for a layout whose bars you can't change.
import { View } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, nextCommand, run, theme } from "herdr";
import { SystemStats } from "./item.js";
import { fullWidth, placeOf, shownOf } from "./lib.js";

export default class SystemStatsBlock extends View {
  init(_props, cx) {
    this.stats = new SystemStats(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "show") this.stats.pin(!this.stats.pinned, cx);
        if (command === "settings") this.stats.edit(cx);
        if (command === "disk") this.stats.flipDisk(cx);
      }
    });
  }

  // A block in a row has a fixed width, so it follows what the settings ask for.
  fit(width) {
    const px = Math.ceil(width) + 12, { block, parent } = placeOf(layout()) ?? {};
    if (px === this.asked || parent?.type !== "row" || !block.id || block.size?.px === undefined) return;
    this.asked = px;
    if (block.size.px !== px) run("layout.resize", { id: block.id, px });
  }

  render() {
    const t = theme();
    this.fit(fullWidth(shownOf(this.stats.set), this.stats.set.style));
    return h_flex().size_full().px(6).justify_end().items_center().bg(t.chrome).border_t(1).border_color(t.border).child(this.stats.item());
  }
}
