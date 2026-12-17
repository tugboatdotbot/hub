# Direct releases through GitHub

Use this route for the Windows x64 Setup EXE and the Android APK. A household needs one download per device. The [setup page](../../docs/install.html) hides download buttons until packages have been published and verified. The [household guide](../../docs/guide/README.md#updates-from-github) explains updates.

## Check a preview without publisher keys

From a clean Windows clone with [the build prerequisites](../../CONTRIBUTING.md#hub-packaging), run this in PowerShell 7.

```powershell
./platforms/check-installers.ps1 -Preview -Still
```

Open the printed `checks.md` for a summary or `checks.json` for automation. The report records the version, commit, SHA-256 hashes, checks and omissions. A passing run collects the test ZIP, unsigned Setup and development APK under `build/review/<run>/preview`. Keep the preview key on the build PC for in-place development upgrades. A fresh checkout without an existing key makes a different identity. Never use the preview files for public distribution.

- For a previous **extracted** portable ZIP, add `-PriorBundle 'C:\path\to\Tugboat Hub'`. The check starts an isolated home, links a screen, upgrades, rolls back and reopens it. Without that option the same version is tested twice.
- Add `-ModelFile 'C:\path\to\ggml-small.bin'` for the generated Windows speech walkthrough. Add `-BaseEnglishFile 'C:\path\to\ggml-base.en.bin'` to repeat it on Fast English and check offline switching and repair. The portable log compares generated phrases with transcripts and reports time from the last sound to the command response. Speaker playback adds time. Supply `-SigningDirectory` only for an existing development key. Omit `-Still` for the animated Windows build after preparing the artwork.
- Add `-Emulator emulator-5554` with the actual serial of a fresh, English Android 16 `HubLocal*` emulator to include the [Android update rehearsal](#android-update-rehearsal). This test changes settings on that emulator. It leaves the public download feed alone.
- If Windows blocks unsigned Setup or its launcher, keep protections on. Use `-PortableOnly` to exercise the ZIP and APK. The report explicitly excludes Setup. The [Store package checks](../../CONTRIBUTING.md#check-both-installers-on-windows) remain separate.

After source checks pass on a push to main, the [Checks workflow](https://github.com/tugboatdotbot/hub/actions/workflows/checks.yml) runs the same command on a fresh Windows runner. It publishes a summary only. The runner has no publisher credentials. Anyone with read access to a public repository could download uploaded workflow artifacts. Run the command locally for reusable private test copies.

## Before the first release

1. Review the [packaging prerequisites](../../CONTRIBUTING.md#hub-packaging). Use PowerShell 7 at the repository root. Set `$keys` to the existing private directory outside the checkout and cloud sync folders. The [public identity](identity.json) pins the Android certificate fingerprint, permanent ID `bot.tugboat.hub` and update verification key. Never commit private keys or rerun the one-time [key generator](keys.ps1) for an upgrade.
2. Keep two offline copies of the encrypted Android keystore and update key. Save the passphrase separately in a password manager. Test signing from a restored copy. Local previews have a different app ID. Back up a tablet home before moving to the release app and pair linked screens again.
3. For Windows, connect the trusted code-signing certificate with access to its private key in Current User → Personal. Put the Windows SDK x64 SignTool on PATH. Keep company or individual publisher verification separate from the offline keys. Windows can block unsigned files. Leave those protections on.
4. Before opening downloads, review [Android developer verification](https://developer.android.com/developer-verification) for the intended markets. Before the first Play upload, follow the [Google Play checklist](../android/README.md#before-the-first-upload).
5. For the website choose GitHub Actions as the Pages source under repository Settings → Pages. Restrict the Pages environment to reviewed changes on main. Enable workflow notifications. Keep signing keys off GitHub. No store account is used.

## Build and test locally

Bump `src/version.json` and add the matching changelog entry. Use a fresh version for each release. A preview number runs from 1 through 98. Run the [full checks](../../CONTRIBUTING.md#check-your-work). Commit the reviewed changes and start from that clean commit.

```powershell
./platforms/github/build.ps1 -Keys $keys -SigningThumbprint $thumbprint
```

Use `-Platform android` without a thumbprint to release Android independently. Use `-Platform windows` for Windows alone. For a still Windows background add `-Still`. Set `$work` to the printed build directory. Preserve this directory for renewal. Only named installers and checksums under `packages` go into the GitHub release.

```powershell
node platforms/github/release.mjs verify $work
```

### Android update rehearsal

For an offline Android rehearsal, start an empty, disposable `HubLocal*` emulator. Run `./platforms/android/test/check-direct.ps1 -Emulator $serial`. It builds a lower-version fixture and a current APK with a disposable key. A separate instrumentation app supplies the signed notice and download inside its test process. Follow the prompts within eight minutes. Confirm Android opens its own installer, then check the new version under **About & updates**.

For a hands-off test, add `-Exercise` on an English Android 16 emulator. Leave it unlocked. The script enables update checks, allows the test app to open the Android installer and cancels the first prompt. It compares the installed APK with the original after cancellation and with the verified update after retry. It reopens Hub, confirms the saved setting and turns checks off. Discard the test emulator afterward.

This exercises the installer with a simulated earlier version. Also update an actual earlier preview signed with the same development key. Create a standalone home, save a shopping item, update without clearing storage, reopen Shopping and check the item. Repeat the release test on a clean device with the final signing identity before publication.

Test a fresh install, opt-in checks, cancellation, upgrade, restart and recovery on clean devices. Include a running linked screen, Wi-Fi reconnection and a standalone tablet with a saved shopping item. Check the Windows publisher, the previous-version switch, a locked shortcut, install on full exit and manual installation. Use a real signed candidate for this final gate.

## Release in two steps

1. With publication approval, push the reviewed source and matching `v<version>` tag. From that same clean commit run `node platforms/github/release.mjs draft $work --confirm-draft`. This uploads files to a GitHub **draft**. Check its assets, tag and notes. The draft uses the first entry in `CHANGELOG.md`, which must match the build version. Publish the draft only when approved. A published prerelease is public. The source ZIP is for developers.
2. From current main run `node platforms/github/release.mjs promote $work`. This downloads each selected public file and verifies its signed size, hash, version and URL. Check the resulting changes in `platforms/github/live/`. Review and commit those files together. With approval push that commit to main. The raw files become the update feed. The Pages workflow independently verifies downloads and deploys only the generated page and artwork. Link the verified page from the main README and release notes once live.

Use another version for a later platform release. Never replace an installer under a published tag. A stable release also updates preview devices unless their track is already newer. A Git push with unrelated code does not issue updates.

## Keep updates working

Signed notices expire after 30 days. The scheduled workflow checks all active channels daily and fails with a reminder in the last ten days. Reissue each affected version with `./platforms/github/renew.ps1 -Work $work -Keys $keys`. It signs fresh notices for unchanged files and repeats public verification. Review and deliver the live-file commit as above. No installer rebuild or new tag is needed.

If checks expire or fail, devices retain their current version. Publish a higher fixed version to recover from a bad release. A Windows user can select the previously installed version through Setup. Never ask Android users to uninstall as a routine repair. Back up first and keep the original application installed.
