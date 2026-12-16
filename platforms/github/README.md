# Direct releases through GitHub

Use this route for the Windows x64 Setup EXE and the Android APK. A household needs one download per device. The [setup page](../../docs/install.html) hides download buttons until packages have been published and verified. The [household guide](../../docs/guide/README.md#updates-from-github) explains updates.

## Before the first release

1. Review the [packaging prerequisites](../../CONTRIBUTING.md#hub-packaging). Use PowerShell 7 at the repository root. Set `$keys` to a new private directory outside the checkout and all cloud sync folders. Keep the passphrase in a password manager. Run `./platforms/github/keys.ps1 -Directory $keys` once on a trusted offline machine. It creates an encrypted Android keystore and a separate encrypted P-256 update key. Keep two offline backups. Test that a backup can sign a build.
2. Review and commit **only** the generated `identity.json` to `platforms/github/`. It contains the public verification key, Android certificate fingerprint and permanent ID `bot.tugboat.hub`. Never commit the key directory. Never regenerate it for an upgrade. An existing local preview has a separate ID. Back up a tablet home before moving. A linked screen needs to be paired with the new app.
3. For Windows, connect the trusted code-signing certificate with access to its private key in Current User → Personal. Put the Windows SDK x64 SignTool on PATH. Keep company or individual publisher verification separate from the offline keys. Windows can block unsigned files. Leave those protections on.
4. Before opening downloads, review [Android developer verification](https://developer.android.com/developer-verification) for the intended markets. If adding Play later, plan [signing continuity](https://developer.android.com/studio/publish/app-signing) before the first upload.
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

For an offline Android rehearsal, start an empty, disposable `HubLocal*` emulator. Run `./platforms/android/test/check-direct.ps1 -Emulator $serial`. It builds a lower-version fixture and a current APK with a disposable key. A separate instrumentation app supplies the signed notice and download inside its test process. Follow the prompts within eight minutes. Confirm Android opens its own installer, then check the new version under **About & updates**. Discard the test emulator afterward.

Test a fresh install, opt-in checks, cancellation, upgrade, restart and recovery on clean devices. Include a running linked screen, Wi-Fi reconnection and a standalone tablet with a saved shopping item. Check the Windows publisher, the previous-version switch, a locked shortcut, install on full exit and manual installation. Use a real signed candidate for this final gate.

## Release in two steps

1. With publication approval, push the reviewed source and matching `v<version>` tag. From that same clean commit run `node platforms/github/release.mjs draft $work --confirm-draft`. This uploads files to a GitHub **draft**. Check its assets, tag and notes. Publish the draft only when approved. A published prerelease is public. The source ZIP is for developers.
2. From current main run `node platforms/github/release.mjs promote $work`. This downloads each selected public file and verifies its signed size, hash, version and URL. Check the resulting changes in `platforms/github/live/`. Review and commit those files together. With approval push that commit to main. The raw files become the update feed. The Pages workflow independently verifies downloads and deploys only the generated page and artwork. Link the verified page from the main README and release notes once live.

Use another version for a later platform release. Never replace an installer under a published tag. A stable release also updates preview devices unless their track is already newer. A Git push with unrelated code does not issue updates.

## Keep updates working

Signed notices expire after 30 days. The scheduled workflow checks all active channels daily and fails with a reminder in the last ten days. Reissue each affected version with `./platforms/github/renew.ps1 -Work $work -Keys $keys`. It signs fresh notices for unchanged files and repeats public verification. Review and deliver the live-file commit as above. No installer rebuild or new tag is needed.

If checks expire or fail, devices retain their current version. Publish a higher fixed version to recover from a bad release. A Windows user can select the previously installed version through Setup. Never ask Android users to uninstall as a routine repair. Back up first and keep the original application installed.
