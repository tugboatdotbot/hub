# Aurora

Northern lights over a still lake and a line of spruce. See [the shader credits](../../../../assets/manifests/aurora.md).
Here it runs in the browser with WebGPU, through Meadow's studio host (`src/shell/studio-host.js`).

- `shaders/_live.wgsl` and `shaders/aurora.wgsl` come from the Ambient OS demo. Keep the original notes and mark any edits.
- What moves it: NOAA's space weather (the `space.weather` signal). Kp (0–9) sets how high, bright and red the
  curtains reach, the solar wind sets how fast they ripple, and a southward magnetic field (negative Bz) brightens them.
- A finger pulls the curtains. A tap opens Meadow's choices.
- On its own: open `/ext/scenes/aurora/aurora.html` on the wall's computer. Add `?kp=7&windKms=650&bz=-10` for a storm.
- Without WebGPU it says so, and the wall shows the meadow instead.
