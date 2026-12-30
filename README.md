# System stats for Herdr

![The item in the bar with its card and the history of the network beside it](preview.png)

This computer's CPU, memory, storage, network speed and disk activity in [Herdr](https://herdr.dev)'s bottom bar, updated every couple of seconds.

- **Point at it** for a card: a graph of each reading over the last few minutes, the programs using the most CPU and memory, the peak network and disk speeds, and how full the disk is. A click keeps the card open, and so does **System stats** in the command palette.
- **Point at a graph** for more of its past: a popover beside the card with the last 10 minutes, hour or 24 hours, the average as a line with the peaks shaded behind it, and what was read at the place under the pointer. It works for the CPU, memory, network and disk activity graphs in the card; the graphs in the bar only open the card. The history is a few hundred numbers kept on this computer, so it survives a restart of Herdr.
- **Power and sensors, in the card:** battery charge, health and cycles, CPU and GPU temperature, fan speeds, the watts the computer is using, and the watts coming in from its adapter. On a Mac, temperatures and fans need [macmon](https://github.com/vladkens/macmon) (`brew install macmon`). A computer without a battery or fans shows no row for them. **Settings** can switch this section off.
- **Choose what the bar shows.** In the card, **Settings**: which readings are in the bar, in which order, and how each is drawn. CPU and memory can be a number, a bar or a graph; storage a number or a bar; network and disk activity two stacked lines, side by side, or a graph. Right-click a reading in the bar to step through its looks.
- **Battery in the bar** is off to start with. Switch it on under Settings and it is drawn like the Mac's own, with the percentage inside (or as a mark and a number): a bolt while charging, a plug on external power, charged or not, neither on battery. It turns red at 20% and below off the charger and yellow in Low Power Mode. The card says the state in words, with the time left or until full and the power mode.
- **Disk activity** as throughput or as operations a second, and **storage** as free or used.
- **How often it reads:** every 1, 2, 5 or 10 seconds. It reads nothing while the window is hidden, and it reads the disk counters only when disk activity is on screen. The longer history has a gap for those times.
- **Honest about gaps.** A reading that can't be had is a dash, and a stretch with no reading is a break in the graph, never a zero.
- **In a narrow window** the last readings leave the bar first.

macOS and Linux (the Linux side is untested on real hardware). It asks for no permissions and needs no `sudo`, and nothing leaves the computer.

## What it costs

It runs one short shell script per reading (`iostat`, `sysctl`, `vm_stat`, `netstat` and `df` on macOS, `/proc` on Linux; `pmset`, `ioreg` and `macmon` for power and sensors). On macOS, disk activity needs `ioreg`, which is the most expensive part. Listing programs happens only while the card is open.

On a busy 10-core MacBook Pro (M1 Max) a reading for the bar took about 80 ms of CPU, 50 of them for disk activity, which at every 2 seconds is about 4% of one core. The battery in the bar adds about 25 ms a reading. While the card is open, listing programs (about 70 ms) and the power and sensors (about 200 ms) are added every 5 seconds, read separately so they never hold up the speeds. A longer interval, or leaving disk activity out of the bar, brings it down.

## Install

```sh
git clone https://github.com/avihut/herdr-system-stats && cd herdr-system-stats
to=~/.config/herdr-app/mods/system-stats
mkdir -p $to && cp mods/system-stats/mod.json $to/ && cp -R mods/system-stats/. $to/
```

`mod.json` goes first on purpose: without it Herdr would dock the mod into your layout.

Then give it a place in your layout. Herdr's own layouts can't be changed, so duplicate yours first (**Duplicate layout** in the command palette). Then, with [Node](https://nodejs.org):

```sh
node scripts/place.js <layout>
```

It goes at the right end of the status bar; a layout without one gets a 28px bar at the bottom. The layout as it was is kept beside it. To remove it, take the block out of the layout and delete the `mods/system-stats` folder.

### In a bar of your own

A mod that draws your bar can hold the item among its own. `mise run embed <mod>` copies the files into a `system-stats` folder inside it, then:

```js
import { SystemStats } from "./system-stats/item.js";
// in init(_props, cx)
this.stats = new SystemStats(cx, "mods/<your mod>/system-stats");
// in render(), among the bar's items
.child(this.stats.item())
```

For the palette entries and the settings command, handle them in your mod's `nextCommand()` loop with `this.stats.pin(…)`, `this.stats.edit(cx)` and `this.stats.flipDisk(cx)`, and add them to its `mod.json`.

## Notes on the numbers

- Network counts the Wi-Fi and wired interfaces. A VPN's traffic passes through them too, so it isn't counted twice.
- Disk activity counts real disks. Reading a disk image is reading its file, so images are left out.
- Memory is what Activity Monitor calls used (apps, wired and compressed), and the color follows macOS's own memory pressure.
- Speeds count 1000 to a step, as macOS does.

## Development

```sh
mise run test    # what the mod decides
mise run check   # load it in Herdr and draw every state with made-up data
```

MIT.
