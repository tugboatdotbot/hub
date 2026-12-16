# Hub roadmap

**Now** · Try a shared day, shopping list, timer and household tasks in the [sample home](../README.md#try-the-sample-home). The [changelog](../CHANGELOG.md) describes the current preview.

The [offline tablet trial](guide/README.md#start-on-the-tablet-alone) uses a separate home. You can [back it up and restore it](guide/README.md#back-up-or-restore-a-tablet) on an empty tablet.

**Next** · Priorities for testing

- Can someone on a clean computer get from a download to the sample without help?
- Can two people tell which screen has permission to change a task?
- Does voice input make it clear when the microphone is active and where speech goes?
- Can a household export, restore and verify its data before switching computers?

The [GitHub release workflow](../platforms/github/README.md) has a pinned Android certificate fingerprint and update verification key. Before opening downloads for each platform, run the [package checks](../CONTRIBUTING.md#hub-packaging), verify off-computer key recovery and test a clean install and a live update. Windows also needs installer signing.

**Stores** · Start the [Android household trial](../platforms/android/README.md) now. Personal Play registration can wait. For Windows, [Store MSIX distribution](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/choose-distribution-path) includes signing and updates. Defer [publisher registration](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account?tabs=individual) until the publisher is decided. An individual account cannot switch to a company account in place.
