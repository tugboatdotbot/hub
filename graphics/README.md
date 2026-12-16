# Meadow graphics

The [wall build](../docs/wall.md#start-it) uses this folder, [shared terrain](src/land.ts) and [Poly Haven assets](../assets/manifests/polyhaven-meadow-art.md).

Use `npm ci --ignore-scripts` in this directory. From the repository root run `node tools/prepare.mjs` to download the art and build `build/meadow`. Use `--force` to rebuild it. For local iteration, run `npm run dev` in this directory and open `/meadow2.html` at the printed address.

The desktop Hub sample uses a [still](../assets/previews/painting.jpg). Its quick start does not require these packages.
