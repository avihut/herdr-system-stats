// The graphs. Points are [across 0..1, value] in runs, one run for each stretch without a gap, and are painted in percentages of
// the box. A stroke's width is in window pixels, so it is multiplied by the zoom.
import { Background, div, PathBuilder } from "gpui-kit";

const layer = (path, ink) => window.paint_path(path, ink).absolute().inset_0();

// `lines`: one { runs, ink }, or two to be mirrored: the first grows up from the middle, the second down.
export function Graph(lines, { max, zoom, width, height, ground, rule }) {
  const mirrored = lines.length > 1, base = mirrored ? 50 : 100, tall = mirrored ? 50 : 100;
  const box = div().relative().w(width).h(height).flex_none().rounded(3).overflow_hidden().when(Boolean(ground), (el) => el.bg(ground));
  if (mirrored && rule) box.child(layer(PathBuilder.stroke(zoom).move_to("0%", "50%").line_to("100%", "50%").build(), rule));
  lines.forEach(({ runs, ink }, i) => {
    const down = mirrored && i === 1;
    for (const run of runs) {
      // A lone reading is a short stroke, so it can be seen.
      const points = (run.length > 1 ? run : [[Math.max(0, run[0][0] - 0.012), run[0][1]], run[0]])
        .map(([x, v]) => [`${100 * x}%`, `${base + (down ? 1 : -1) * tall * Math.min(1, Math.max(0, v / max))}%`]);
      const area = [...points, [points.at(-1)[0], `${base}%`], [points[0][0], `${base}%`]];
      box.child(layer(PathBuilder.fill().add_polygon(area, true).build(), Background.solid(ink).opacity(0.25)));
      box.child(layer(PathBuilder.stroke(zoom).add_polygon(points, false).build(), ink));
    }
  });
  return box;
}

// An upright meter, filled from the bottom. No reading leaves it empty.
export function Meter(part, ink, track, width = 6, height = 14) {
  const fill = part === null ? 0 : Math.max(part > 0 ? 1 : 0, Math.round(height * Math.min(1, part)));
  return div().relative().w(width).h(height).flex_none().rounded(2).bg(track).overflow_hidden()
    .child(div().absolute().left(0).right(0).bottom(0).h(fill).bg(ink));
}
