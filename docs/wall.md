# The original Meadow wall

For the current Hub sample and saved home, start with the [Hub guide](guide/README.md). The original wall has a separate launcher and data folder.

## Start it

For the development wall, use a recent Node.js 24 or 26 LTS release with npm. Run these commands from the repository root.

```sh
npm ci --ignore-scripts --prefix graphics
node tools/prepare.mjs
node src/core/run.ts
```

The first graphics build downloads about 240 MB of [art](../assets/manifests/polyhaven-meadow-art.md). Open [the local wall](http://127.0.0.1:8480/). Stop the process with **Ctrl+C**. On Windows, `tools\start-wall.cmd` prepares the scene and opens Edge.

The original launcher uses ports 8480 and 8481. Keep it stopped if you have already imported its household into Hub. The [dedicated Linux wall](../platforms/linux/README.md) is experimental.

## Add something to the wall

Start with a single card or the applet template. Follow the [extension guide](extensions.md#what-you-can-make) and the [kit examples](../src/kit/README.md). Use a separate temporary database for tests.

## Standalone trial

From a full Git checkout, `node tools/pack-trial.mjs DESTINATION --standalone` creates a new folder for an experimental tablet home. Use a new destination. The Termux launcher requires Node.js 24.21 or newer with SQLite. Follow the generated `Read me.txt`. Android can suspend the process. Back up data before removing Termux.

For a local desktop trial with the sample included, use `node tools/pack-trial.mjs DESTINATION --catalog`. In that directory run `node tools/home.mjs --demo`. Both trials require Node. Neither is a signed installer.
