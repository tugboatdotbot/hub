# Tugboat Hub

Tugboat Hub turns a kitchen screen into a shared calendar, shopping list and task board. Ask about the weather, start a timer or make a checklist. When nobody needs the screen, it shows a painting.

<p align="center">
  <img src="assets/previews/wall.jpg" width="300" alt="The kitchen screen with time, forecast and shortcuts over the meadow">
  <img src="assets/previews/today.jpg" width="300" alt="Today open over the painting, with shared household shortcuts">
</p>

**Source preview.** Try the sample in a desktop browser. The Android app is available to build from source. There are no signed installers yet.

## Try the sample home

We recommend a recent [Node.js](https://nodejs.org/) 24 or 26 LTS release. [Download the source ZIP](https://github.com/tugboatdotbot/hub/archive/refs/heads/main.zip) and extract it, or clone the repository.

```sh
git clone https://github.com/tugboatdotbot/hub.git
cd hub
```

From the folder containing this README, start the sample.

```sh
node tools/home.mjs --demo
```

Open the address printed in the terminal, usually [127.0.0.1:8842/hub](http://127.0.0.1:8842/hub). The sample uses fictional data. You can try it without an account, an API key, an npm install or the personal Tugboat assistant.

1. Open **Today → Shared tasks → Try Lee’s phone**.
2. Find **Pack the green towel**. Tap **I’ll do it**, then **Done**.
3. Switch to **Household screen → Today → Shared tasks**. Look under **Recently finished**.

Try **Shopping** or **Today → Timer**. Press **Ctrl+C** in the terminal to stop. Restarting the sample gives you a fresh home.

## Use your own screen

Stop the sample and run `node tools/home.mjs` to keep a home on this computer. Its database stays outside the checkout. Weather, calendars, speech and optional AI features can use the network. Read [what leaves the home](docs/guide/README.md#what-leaves-the-home) before connecting services or turning on a microphone.

The [Android app](CONTRIBUTING.md#hub-packaging) can [link to a running computer](docs/guide/README.md#link-an-android-screen) or [start a separate offline home on the tablet](docs/guide/README.md#start-on-the-tablet-alone). The tablet-only option is experimental and has no in-app backup yet.

The sample uses a still painting. To explore the animated scene and build extensions, run the [original Meadow wall](docs/wall.md#start-it). Meadow is the earlier name for Hub and still appears in the code.

Try [hands-free conversation](docs/guide/README.md#voice) or [make a widget](docs/guide/README.md#make-a-widget-by-voice). With **Keep talking** enabled, anyone nearby can start a timer or add a grocery item during a follow-up.

[Setup and privacy](docs/guide/README.md) · [Release notes](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

## Find your way around

| To work on | Start here |
| --- | --- |
| Household data and services | [Core](src/core/) and [architecture](docs/ARCHITECTURE.md) |
| The wall and phone interface | [Shell](src/shell/) and [UI kit](src/kit/README.md) |
| Cards, applets and scenes | [Extensions](src/extensions/) and [your first card](docs/extensions.md) |
| The animated meadow | [Graphics](graphics/) and [asset records](assets/manifests/) |
| Running, building and testing Hub | [Tools](tools/), [platform builds](platforms/) and [tests](tests/) |

## License

Hub’s original code, shaders and documentation are [Apache-2.0](LICENSE). The original artwork in the four [preview images](assets/previews/) is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Please use your own branding for a separate product. See [credits and brand guidelines](NOTICE.md) and the [asset records](assets/manifests/).
