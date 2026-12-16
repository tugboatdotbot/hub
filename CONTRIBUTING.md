# Contributing to Tugboat Hub

Start with the [sample home](README.md#try-the-sample-home). Use fictional events, names and addresses.
Read the [project terms](NOTICE.md) and [Apache license](LICENSE) before contributing. Submit only work you have the right to share under the applicable terms. For third-party material, include its source and license. Agree on terms before adding an image to the artwork list. Report security issues [privately](SECURITY.md).

For a bug, include the Hub version, operating system, browser, steps, expected result and actual result.
Keep a change small enough to review in one pass. Outside contributors can send a focused pull request.
Maintainers can commit tested changes directly to `main`. Integrate independent changes one at a time.
Keep changes for Lists or Chores separate from changes to `src/core/`. The test suite checks this boundary in Git history.

To build a card, applet or scene, follow the [extension guide](docs/extensions.md). For the overall design, see [how Hub works](docs/ARCHITECTURE.md).

## Check your work

Use a full Git clone and a recent Node.js 24 or 26 LTS release. The automated checks run on Node.js 24.21. The [Windows build](#hub-packaging) checks the exact runtime it bundles. Run these commands from the repository root.

```sh
node docs/site/serve.mjs --check
npm ci --ignore-scripts --prefix graphics
node tools/prepare.mjs
node tests/all.mjs
```

The [wall build](docs/wall.md#start-it) downloads art. Screen checks use Edge on Windows. On Linux or macOS, run `npx playwright install chromium` from `graphics` after installing the dependencies.
Set `MEADOW_CHECK_OUTPUT` to an empty directory outside the repository to keep screenshots separate.
The CI workflow uses `MEADOW_NO_PAINTING=1` to skip the live painting. Run that check locally for graphics changes.
Record sources, permissions and required notices for any new art, sound, code or data in `assets/manifests/`.

Run `node docs/site/serve.mjs` to [browse the guides locally](docs/site/README.md).

## Hub packaging

The [standalone trial](docs/wall.md#standalone-trial) copies a restricted list of files into a new directory.
Run the sample from that directory before sharing a build. Keep personal data and signing keys outside the tree.

| Local build | From the project root |
| --- | --- |
| Windows x64 portable ZIP | Use the official Node.js 24.21.0 x64 executable and run `.\platforms\windows\build.ps1 -PortableOnly -Still`. The script checks the runtime, its license and the speech engine. |
| Test an extracted ZIP | Run `node platforms/windows/check-portable.mjs "PATH_TO_EXTRACTED_HUB"` with the folder containing `runtime`. |
| Android app | Set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to SDK 36 with build tools 36.0.0. Run `.\platforms\android\build.ps1`. It verifies the Node.js 24.24.0 downloads for arm64 and x86-64, bundles English speech and generates a local test key under `build/android`. Keep the key and its secret private. |
| Tablet animation | After building the wall, run `node tools/prepare-tablet.mjs` and add `--tablet` to the standalone packaging command. |

The same APK supports linked and standalone homes. Local hosting requires Android 9 or later on a supported 64-bit device. For a widget test, use a disposable `HubLocal*` emulator with the development APK and a tablet home. See [the Android test](platforms/android/test/check-widgets.ps1).

These are test builds. Leave operating system protections enabled. Use project-approved signing credentials only for an authorized distribution.
