# Hub roadmap

**Now** · Try a shared day, shopping list, timer and household tasks in the [sample home](../README.md#try-the-sample-home). The [changelog](../CHANGELOG.md) describes the current preview.

The [offline tablet trial](guide/README.md#start-on-the-tablet-alone) uses a separate home. You can [back it up and restore it](guide/README.md#back-up-or-restore-a-tablet) on an empty tablet.

## Kitchen trial

Work through these in order on a disposable home. Keep the painting clear, ask before listening and leave personal assistant access separate.

1. **First use.** Open Shopping or Timer without configuring a home. Check the guide on the PC, a standalone tablet and a newly linked screen before and after permission changes.
2. **Conversation.** Switch from time to a timer to groceries in one exchange. Start each follow-up within six seconds of the reply. Check that corrections, silence and “Thanks” leave no unintended additions.
3. **Widgets.** Find creation from Today even with no widgets. Preview a checklist or counter, edit it, confirm explicitly and check progress after reopening. [Pin a favorite](guide/README.md#keep-a-widget-on-the-painting), then [schedule a checklist](../tests/hub-schedule.e2e.mjs) offline. Check the silent card, hide it and verify the favorite returns. On a linked tablet, test [AI creation and revision](../tests/tablet-creator.e2e.mjs) with the separate applet permission on and off. Rename one item, remove another and change the time together. Try an ambiguous name, correct it and undo the change. Cancel during sign-in, revoke access during a revision and check that nothing installs.
4. **Kitchen use.** Keep a shopping draft open as a timer finishes. Read and dismiss the alert in portrait and landscape. Disconnect and reconnect a linked screen and verify the draft, timer controls and permissions.
5. **Voice speed.** Compare [Fast English and Standard](guide/README.md#voice) on the same PC. Try both with the kitchen fan on and another person speaking. Record missed words, wrong actions and the time from the last word to the first audible reply. Repeat after a quiet period and while the PC is busy. The [muted Windows check](../tests/voice-latency.mjs) measures the local path with generated speech. Time the ChatGPT path separately in the kitchen.

The [paired kitchen test](../tests/hub-kitchen.e2e.mjs) covers rotation, reconnection and revoked access with a draft. The [Ask check](../tests/hub-ask.e2e.mjs) uses a simulated provider for known commands, follow-ups, cancellation and confirmation. For the next [ChatGPT kitchen trial](guide/README.md#ask-with-chatgpt), restart the PC home, check approved screens, switch forecast days and try 15 versus 50 minutes. Time the whole reply and check that a failed request leaves the home unchanged.

Use the [feedback plan](feedback.md) to turn missed requests and bug reports into reproducible checks during the kitchen trial.

## More questions for testing

- Can someone on a clean computer get from a download to the sample without help?
- Can two people tell which screen has permission to change a task?
- Does voice input make it clear when the microphone is active and where speech goes?
- Can a household export, restore and verify its data before switching computers?

The [GitHub release workflow](../platforms/github/README.md) has a pinned Android certificate fingerprint and update verification key. Before opening downloads for each platform, run the [package checks](../CONTRIBUTING.md#hub-packaging), verify off-computer key recovery and test a clean install and a live update. Windows also needs installer signing.

**Stores** · Start the [Android household trial](../platforms/android/README.md) now. Personal Play registration can wait. For Windows, [Store MSIX distribution](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/choose-distribution-path) includes signing and updates. Defer [publisher registration](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account?tabs=individual) until the publisher is decided. An individual account cannot switch to a company account in place.
