# Google Play release checklist

**Next up** · Test the tablet experience. Personal Play Console registration can wait. The [GitHub download route](../github/README.md) is independent.

## Test Hub at home without a Play account

Test [hands-free conversation](../../docs/guide/README.md#hands-free-conversation) across a restart and a same-key app update. On a disposable HubLocal emulator started with `-no-audio`, open a test tablet home with listening off. Run `test/check-hands-free.ps1 -Emulator emulator-PORT -Apk PATH_TO_PREVIEW` with the matching APK. The check grants microphone permission in the emulator, reinstalls the app in place and verifies Stop, background pause and both follow-up choices.

- In airplane mode, [try the offline demo](../../docs/guide/README.md#show-an-offline-demo). Change a light, reset the sample and check the original state. Restart Hub before exiting. Check that it stays in the demo, then exit and verify the saved home. For the automated version run the same emulator check with `-OfflineDemo` in airplane mode with Wi-Fi off.
- On a test device, [start a home on the tablet](../../docs/guide/README.md#start-on-the-tablet-alone). Ask someone to add basil to Shopping, find it again and start a two-minute timer. See where they need help.
- Choose **New checklist**, then tap **Speak** to [edit the preview by voice](../../docs/guide/README.md#make-a-widget-by-voice). Reopen Hub and check the list. [Back up and restore](../../docs/guide/README.md#back-up-or-restore-a-tablet) on an empty test device.
- On a separate test screen, [link to a computer](../../docs/guide/README.md#link-an-android-screen). Check that an update preserves pairing and the shopping list.

Record the version, device model, steps and any surprises. Use sample data. These trials do not count toward Google's closed test.

## When the owner is ready

1. Choose a Google account with recovery set up. Review [what becomes public](https://support.google.com/googleplay/android-developer/answer/13628312?hl=en), including the owner's legal name, country and developer email. If you monetize on Play, Google shows the full address.
2. Open [Play Console signup](https://play.google.com/console/signup), choose **Personal**, review the terms and [one-time US$25 fee](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en). The owner completes payment and identity checks directly with Google.
3. Verify contact details and [a physical Android device](https://support.google.com/googleplay/android-developer/answer/14316361?hl=en) in the Play Console app. Use a non-rooted device running Android 10 or newer.
4. [Invite maintainers](https://support.google.com/googleplay/android-developer/answer/9844686?hl=en) with only the access they need. Keep logins separate. A verified personal account can [convert to an organization later](https://support.google.com/googleplay/android-developer/answer/16260648?hl=en).

## Before the first upload

- Create the Hub app entry. Use `bot.tugboat.hub` for distribution. Keep `org.tugboathub.preview` for development.
- **Get owner approval before enrolling in [Play App Signing](https://developer.android.com/studio/publish/app-signing).** To support updates across GitHub and Play, supply the existing app signing key through Google's secure import flow. Compare the Play app signing certificate with the [pinned fingerprint](../github/identity.json). Stop on a mismatch. Keep an encrypted backup off the build computer and store its password separately.
- Use a separate upload key for the [Android App Bundle](../../CONTRIBUTING.md#distribution-settings). Keep the GitHub installer and update feed out of the Play build. Coordinate increasing version codes across both channels.
- Prepare the listing, screenshots, support contact, content rating, app access instructions and [privacy policy and Data safety answers](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en). Check both home modes. Include [foreground service declarations](https://support.google.com/googleplay/android-developer/answer/13392821?hl=en) and a demo of microphone use where required.

## Closed testing and release

1. Test a fresh install and an upgrade through Play. Verify saved data, microphone consent, pairing and recovery. Check cross-channel upgrades before promising them.
2. For a new personal account, run a [Play closed test](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en). Invite more than 12 people so a dropout is less likely to delay the trial. When you apply, at least 12 testers must still be opted in and have stayed in the test for the preceding 14 consecutive days. Internal testing does not qualify.
3. Ask testers to repeat the household tasks after an update. Record usage, feedback, fixes and unresolved issues. Apply for production access when the Console shows eligibility. Review the results and get release approval separately before publishing.
