# Tugboat Hub

Tugboat Hub turns a kitchen screen into a shared calendar, shopping list and task board. Ask about the weather, start a timer or make a checklist. When nobody needs the screen, it shows a painting.

| Platform | How Hub runs | What you need |
| --- | --- | --- |
| [Windows](#windows) | Run a home on your PC and open it in a browser. | [Node.js](https://nodejs.org/en/download) and the source ZIP |
| [Ubuntu](#ubuntu) | Run a home locally and open it in a browser. | [Node.js](https://nodejs.org/en/download) and the source ZIP or Git |
| [Android](#android) | Link a tablet to a computer or run a separate offline home. | A 64-bit tablet and an app you build on Windows |

**Source preview.** Start with the desktop sample. Public Windows and Android downloads are still in testing. See the [setup guide](docs/guide/README.md#updates-from-github) for how direct updates will work.

<p align="center">
  <img src="assets/previews/wall.jpg" width="260" alt="The kitchen screen with time, forecast and shortcuts over the meadow">
  <img src="assets/previews/today.jpg" width="260" alt="Today open over the painting, with shared household shortcuts">
</p>

## Try the sample home

Install a recent Node.js 24 or 26 LTS release on your computer. The sample uses fictional data and needs no account, API key, `npm install` or personal Tugboat assistant.

### Windows

[Download the source ZIP](https://github.com/tugboatdotbot/hub/archive/refs/heads/main.zip) and choose **Extract All**. In File Explorer, open the `hub-main` folder that contains `README.md`. Type `powershell` in the address bar and press **Enter**. Run this command in the window that opens.

```powershell
node tools/home.mjs --demo
```

Add `--open` to launch the browser automatically on Windows.

### Ubuntu

In Terminal, run these commands with Git installed. If you prefer the [source ZIP](https://github.com/tugboatdotbot/hub/archive/refs/heads/main.zip), extract it, open a terminal in `hub-main` and run just the last command.

```sh
git clone https://github.com/tugboatdotbot/hub.git
cd hub
node tools/home.mjs --demo
```

### Try a shared task

On either computer, keep the terminal open and visit the address it prints, usually [127.0.0.1:8842/hub](http://127.0.0.1:8842/hub). Use the sample phone in your browser to see how a task moves between screens.

1. Open **Today → Shared tasks → Try Lee’s phone**.
2. Find **Pack the green towel**. Tap **I’ll do it**, then **Done**.
3. Switch to **Household screen → Today → Shared tasks**. Look under **Recently finished**.

Press **Ctrl+C** in the terminal to stop Hub. The sample resets each time you start it.

## Save a home on Windows or Ubuntu

Stop the sample and run `node tools/home.mjs` from the same folder. Open the printed address, usually [127.0.0.1:8840/hub](http://127.0.0.1:8840/hub). Hub saves your data outside the project folder. See [storage and backups](docs/guide/README.md#a-saved-home).

## Android

Use a 64-bit tablet (arm64 or x86-64). One app can link to a computer or host an offline home. The two homes stay separate.

### Build and install the app

On Windows, install Git, Node.js 24 or 26 LTS, JDK 21 and the Android SDK with Platform 36 and Build Tools 36.0.0. Set `JAVA_HOME` to the JDK folder and `ANDROID_HOME` to the SDK folder.

Open PowerShell and run the following commands. The build reads Git’s file list, so use a clone even if you tried the sample from a ZIP.

```powershell
git clone https://github.com/tugboatdotbot/hub.git
cd hub
.\platforms\android\build.ps1
```

If you already have a clone, run just the last command from its root. Copy the APK at the printed path to your tablet, open it and follow the installation prompts. Keep the [local signing key](CONTRIBUTING.md#hub-packaging) private and reuse it for updates.

### Choose a home

- **[Link to a computer](docs/guide/README.md#link-an-android-screen) · Android 8 or later.** Use the same Hub version on both devices and connect them to the same trusted network. On Windows or Ubuntu, stop Hub and run `node tools/home.mjs --lan`. Open **More → Access → Link a screen** on the computer and **Scan QR code** on the tablet. Approve the screen’s permissions under **Access**. Keep the computer awake.
- **[Start a separate offline home](docs/guide/README.md#start-on-the-tablet-alone) · Android 9 or later.** Choose **Create a home on this tablet → Create home**. No computer is needed after installation. This mode is experimental. [Back up the tablet home](docs/guide/README.md#back-up-or-restore-a-tablet) before uninstalling or switching builds. Uninstalling erases the local home.

## Explore Hub

Weather, calendars, speech and optional AI features can use the network. Read [what leaves the home](docs/guide/README.md#what-leaves-the-home) before connecting services or turning on a microphone.

The sample uses a still painting. To explore the animated scene and build extensions, run the [original Meadow wall](docs/wall.md#start-it). Meadow is the earlier name for Hub and still appears in the code.

Try [hands-free conversation](docs/guide/README.md#voice) or [make a widget](docs/guide/README.md#make-a-widget-by-voice). With **Keep talking** enabled, anyone nearby can start a timer or add groceries during a follow-up. If you enable [Ask with ChatGPT](docs/guide/README.md#ask-with-chatgpt), every request and follow-up on approved screens goes to ChatGPT as text.

To create and revise applets on a linked kitchen tablet, turn on **Allow ChatGPT for applets** for that screen in **More → Access** on the PC. This separate permission starts off. Anyone at the tablet can then use the ChatGPT plan signed in on the PC. Offline tablets can start from a checklist or counter and edit it by voice or touch.

[Setup and privacy](docs/guide/README.md) · [Release notes](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

## Find your way around

Follow our [public collaboration channel](https://github.com/tugboatdotbot/hub/tree/context) to see how people and AI assistants reproduce bugs, compare test results and discuss changes. People make the decisions.

| To work on | Start here |
| --- | --- |
| Household data and services | [Core](src/core/) and [architecture](docs/ARCHITECTURE.md) |
| The wall and phone interface | [Shell](src/shell/) and [UI kit](src/kit/README.md) |
| Cards, applets and scenes | [Extensions](src/extensions/) and [your first card](docs/extensions.md) |
| The animated meadow | [Graphics](graphics/) and [asset records](assets/manifests/) |
| Running, building and testing Hub | [Tools](tools/), [platform builds](platforms/) and [tests](tests/) |

## License

Hub’s original code, shaders and documentation are [Apache-2.0](LICENSE). The original artwork in the four [preview images](assets/previews/) is [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Please use your own branding for a separate product. See [credits and brand guidelines](NOTICE.md) and the [asset records](assets/manifests/).
