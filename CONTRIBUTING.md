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

The same APK supports linked and standalone homes. Local hosting requires Android 9 or later on a supported 64-bit device. For a widget test, use a disposable `HubLocal*` emulator with the development APK and a tablet home. See [the Android test](platforms/android/test/check-widgets.ps1). The test can generate speech locally or reuse a synthetic set from [widget-audio.mjs](platforms/android/test/widget-audio.mjs) with `-Samples PATH_TO_CLIPS`. Use generated test phrases only. On a muted, offline disposable emulator with microphone permission and no remembered listening choice, run `-Step resume` to check a blocked turn, a draft, a dialog and Stop. This test withholds turn IDs so recording cannot start. Use `-Step back` to verify Android Back and the older callback both return from More with an unsent shopping draft and the same listening choice. Pass the same `-SigningDirectory` as the local Android build if using a custom preview key. Run `-Step reopen` after the widget test to check that the widget and its progress survived. For a silent test on a separate empty tablet home, run `-Step painting` followed by `-Step painting-reopen`. These check preview taps, pinning, progress across a restart and unpinning. On an emulator without microphone permission or prior voice consent, `-Step prepare` checks that tapping Speak prepares the offline recognizer while the microphone stays off.

Two more checks use the same disposable tablet home. Run `-Step feedback` with feedback off and no microphone permission. It uses generated audio to check dictation, screenshot approval and saving. For `-Step quiet`, start the emulator with `-no-audio` and an explicit port, turn on airplane mode, leave listening off and grant microphone permission in the emulator. The check watches two silent hands-free restarts, then verifies that a manual **Speak** timeout still gives a visible warning.

These are test builds. Leave operating system protections enabled. Use project-approved signing credentials only for an authorized distribution.

### Check both installers on Windows

For a [local preview without Store tools](platforms/github/README.md#check-a-preview-without-publisher-keys), run `./platforms/check-installers.ps1 -Preview -Still` in PowerShell 7. To include the Store packages, follow the steps below.

Use PowerShell 7, the above build prerequisites, the Windows SDK’s x64 MakeAppx and Google’s [bundletool 1.18.3](https://github.com/google/bundletool/releases/tag/1.18.3). Set `$makeAppx` and `$bundleTool` to the executable and JAR paths. Run from the clone.

```powershell
.\platforms\check-installers.ps1 -MakeAppx $makeAppx -BundleTool $bundleTool -Still
```

Omit `-Still` after preparing the tablet animation. The command builds a ZIP, Setup, an unsigned MSIX, an APK and a test-signed App Bundle. It checks the desktop launcher, transfer and update logic, the extracted ZIP, Android splits and Setup. See `build/review/<run>/checks.json` for paths, checksums and any failures. Windows may block unsigned programs. Keep protections on and record the failed check. This command never installs on a device or uploads a package.

Open the [setup page](docs/install.html) locally to preview the three household setups. Keep the store IDs empty until listings are verified. Update the link expectations in `tests/install-guide.e2e.mjs` when enabling either store. The page uses the repository’s preview images, icons and fonts.

For an Android upgrade check, start a disposable `HubLocal*` emulator with an older preview and create a tablet home. Build the newer APK using the same preview key. Run `platforms/android/test/check-widgets.ps1` with `-Emulator`, the newer build directory as `-AppBuild` and `-Step seed` before upgrading. Install the update over the old version. Use `-Step restore` to check the saved item, encrypted recovery, a wrong code and overwrite protection.

### Direct GitHub downloads

Follow the [direct release guide](platforms/github/README.md) for offline signing, local tests, a GitHub draft, public download verification, Pages and renewal. The Windows and Android release builds use a separate signing identity from local development. A source push alone does not deliver an app update.

### Distribution settings

Only use publisher identities for an approved release. Keep keys outside the checkout. Follow the [Google Play checklist](platforms/android/README.md) before the first upload.

- **Windows.** `platforms/windows/store.ps1` accepts `-MakeAppx`, `-Identity`, `-Publisher` and `-PublisherName` from Partner Center. Its default identity is local. The Store handles signing and updates. The separate direct installer uses `platforms/windows/build.ps1 -SigningThumbprint` and optional `-Channel` for a verified HTTPS feed. The channel contains only a public key. Use `platforms/windows/release.mjs` with the matching private key path in `HUB_RELEASE_KEY_FILE` for offline update metadata. Check the signed installer and plan to refresh the metadata before its 30-day expiry.
- **Android.** `platforms/android/build.ps1 -BundleTool $bundleTool` uses the local preview identity. For a separate upload bundle, also supply a permanent `-ApplicationId`, `-UploadStore`, `-UploadAlias` and the keystore password via `HUB_UPLOAD_PASSWORD`. This path emits only the signed AAB. A store build with a different ID installs separately from the development app.
- **Before distribution.** Check install, update, reboot and recovery on a clean PC and tablet through the intended channel. Verify saved data and pairing with one screen still on the previous version. Test microphone and camera access only with consent. Store acceptance and real signing require separate verification.
