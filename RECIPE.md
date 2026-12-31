# System stats

An item in the bottom bar with this computer's CPU, memory, storage, network speed and disk activity, and a card with their history, like iStat Menus.

## What you see

1. **The item**, 20px high in a 28px bar, 11.8px type. Each reading has a fixed width, so numbers that change don't move their neighbors.
   - CPU, memory and storage: a 12px icon, then a number, an upright 6 by 14px meter, or a 32 by 14px graph.
   - Battery, off to start with: a 44 by 15px battery outline with its nub, the percentage inside and, before it, a bolt while charging or a plug on external power. The fill is the foreground at 0.28; red at 20% and below off the charger, yellow in Low Power Mode. Or the mark and the number.
   - Network and disk activity: two 9px lines, up over down (arrows) and read over write (R, W), or both side by side, or a graph mirrored around its middle.
2. **The card**, 340px wide, over the item with its right edge on the item's. It and the popovers are panes of tinted glass like macOS's menu bar panels: `popover` with 13% of `foreground` in it (3% on light), 97% dense, 16px corners, a deep shadow, a faint sheen on the upper half and an edge that is lit along the top and the bottom. `glass.js` has it. What lies on it is `foreground` thinned out, and on dark the colors go a quarter of the way to it, since the glass is lighter than `popover`. What scrolls lies inside the pane, so the light stays in place. For each reading, in the bar's order: an icon, a name and the current value in semibold, then its graph, then a 10.5px line in `muted`. Under CPU and memory the three programs that use the most. Then power and sensors, behind a rule: the battery as the same indicator 18px tall and as wide as the card, its state, time and power mode under it, then a row each for temperature, fans, power use and power input, the name in `muted` and the value at the right, with a 10.5px line under some. At the bottom what time the graphs cover, and Settings.
3. **The history popover**, 300px wide, at the card's left with its bottom level with the graph it is about, or above the card where the window is too narrow for both. The name and, under the pointer, how long ago; a switch for 10 minutes, 1 hour and 24 hours; the scale's top; a 270 by 96px graph on `hover`, its peaks shaded behind the average, mirrored for network and disk; the range's two ends; then a row for each line with its average and peak, or what was read at the pointer.
4. **Settings**, in the card: a row for each reading with a box to show it, its looks and arrows to move it, then disk activity as throughput or operations, storage as free or used, how often to read, and whether the card has power and sensors.

## How it behaves

- Resting on the item for 0.12 s opens the card, and leaving both for 0.28 s closes it. A click keeps it open until the next one or a click elsewhere.
- A right-click on a reading in the bar steps through its looks.
- Resting on a graph in the card opens its history. A graph in the bar only opens the card, like the rest of the item. Leaving everything closes it, and a pinned card stays. Crossing another graph on the way to the popover doesn't take it over.
- The history is three rings of buckets (120 of 5 s, 120 of 30 s, 144 of 10 min), each with the count, sum and highest of every reading, stored every 30 s. A bucket nothing was read in is a gap.
- A reading that can't be had is a dash. After a silence longer than about three readings the graphs break, and no speed is worked out across it.
- When the bar is too narrow, readings leave from the right end of the order.
- After three failed readings the item is a `!`.
- Power and sensors are read every 5 seconds while the card is open, never for the bar, and like the program lists by a script of their own: a slow one must not hold up the speeds. Older than 20 seconds, they read "Reading…".
- On Windows the card says it reads macOS and Linux only.

## Built from

- `mods/system-stats/item.js` is the item, card and settings, a plain class any mod can hold. `lib.js` decides the words, rates and settings and imports nothing, so Node can test it. `probe.js` is the shell script. `draw.js` paints the graphs. `pointer.js` knows when the pointer has left. `main.js` makes the item a block of its own.
- From `herdr`: `exec`, `checking`, `layout`, `nextCommand`, `run`, `settings`, `theme`, `window`. From `gpui-base`: `Popup`. From `gpui-kit`: `PathBuilder` and `window.paint_path`. `localStorage` for the settings and the longer history.

## Watch out

- `PowerTelemetryData` in `ioreg -r -c AppleSmartBattery` has the power in and the system's load in milliwatts; `macmon` has both, and temperatures and fans. macOS gives fan speeds to no shell command of its own.
- Counters only grow: a speed is the difference of two readings over the time between them. Skip a device that wasn't in the last one, or whose counter went back.
- `iostat -n 0 -c 2 -w 1` gives the processor's share of the last second on macOS, so a macOS reading takes a second.
- `ioreg` shows a disk's counters on its driver, which needs `-l` with `-r -c IOBlockStorageDevice`. Disk images are under devices whose interconnect is a "Virtual Interface".
- `netstat -ibn` has an address column only for some interfaces, so take the byte counts from the end of the line.
- Every redraw of a mod redraws the whole window, so it notifies once per reading and no more.
- **Herdr cuts a render off after about 50 ms of clock time**, in the running app too, and shows "This view could not be rendered" in place of the whole view: for a bar of your own, the whole bar. Timers and async steps may take far longer. Path building is slow (a few hundred points take about 10 ms), so build a graph's paths from a timer when its readings change and only place them in `render`. On a busy computer a sound frame can still run out of time in the checker, and `scripts/check.js` tries those again.
- A mod can't import from another mod's folder, and an icon's path starts at Herdr's home: a bar that embeds it says where its copy is.
