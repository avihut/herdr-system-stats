// The graphs. Points are [across 0..1, value] in runs, one run for each stretch without a gap, and are painted in percentages of
// the box. A stroke's width is in window pixels, so it is multiplied by the zoom.
import { Background, div, PathBuilder } from "gpui-kit";

const layer = (path, ink) => window.paint_path(path, ink).absolute().inset_0();

// The shapes of a graph. `lines` is one { runs }, or two to be mirrored: the first grows up from the middle, the second down.
// A line's `peaks` are runs shaded faintly behind it. Building them is nearly all a graph costs, too much for a render, so a
// caller builds them when its readings change. In percentages they fit any size.
export function shapesOf(lines, max, zoom) {
  const mirrored = lines.length > 1, base = mirrored ? 50 : 100, tall = mirrored ? 50 : 100, shapes = [];
  lines.forEach(({ runs, peaks = [] }, line) => {
    const down = mirrored && line === 1;
    // A lone reading is a short stroke, so it can be seen.
    const placed = (run) => (run.length > 1 ? run : [[Math.max(0, run[0][0] - 0.012), run[0][1]], run[0]])
      .map(([x, v]) => [`${100 * x}%`, `${base + (down ? 1 : -1) * tall * Math.min(1, Math.max(0, v / max))}%`]);
    const shade = (points, opacity) => shapes.push({ line, opacity,
      path: PathBuilder.fill().add_polygon([...points, [points.at(-1)[0], `${base}%`], [points[0][0], `${base}%`]], true).build() });
    for (const run of peaks) shade(placed(run), 0.18);
    for (const run of runs) {
      const points = placed(run);
      shade(points, 0.25);
      shapes.push({ line, opacity: 1, path: PathBuilder.stroke(zoom).add_polygon(points, false).build() });
    }
  });
  return { middle: mirrored ? PathBuilder.stroke(zoom).move_to("0%", "50%").line_to("100%", "50%").build() : null, shapes };
}

// `inks` has a color for each line. Before the shapes are there, the graph is its ground.
export function Graph({ middle, shapes } = { middle: null, shapes: [] }, inks, { width, height, ground, rule }) {
  const box = div().relative().w(width).h(height).flex_none().rounded(3).overflow_hidden().when(Boolean(ground), (el) => el.bg(ground));
  if (middle && rule) box.child(layer(middle, rule));
  for (const { line, opacity, path } of shapes) box.child(layer(path, opacity < 1 ? Background.solid(inks[line]).opacity(opacity) : inks[line]));
  return box;
}

// An upright meter, filled from the bottom. No reading leaves it empty.
export function Meter(part, ink, track, width = 6, height = 14) {
  const fill = part === null ? 0 : Math.max(part > 0 ? 1 : 0, Math.round(height * Math.min(1, part)));
  return div().relative().w(width).h(height).flex_none().rounded(2).bg(track).overflow_hidden()
    .child(div().absolute().left(0).right(0).bottom(0).h(fill).bg(ink));
}
