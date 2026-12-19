# Using Tugboat Hub

[Try the sample](../../README.md#try-the-sample-home) before adding your own information. You can operate the home with a keyboard or touch screen.

## Show a demo from your PC

In a saved PC home, choose **More → Enter demo**. Finish any unsent draft and stop listening first. Look for **Demo · Sample home** on the painting. Your tablet and any other home tabs stay in the saved home.

1. Open **Today → Shared tasks**. Choose **Try Lee’s phone** to open a sample phone in another tab. Claim “Pack the green towel” and mark it done. Switch back to the wall and look under **Recently finished**.
2. Try **Today → Widgets → New checklist**, or use **Speak** if local voice is installed. The demo uses fictional calendars and weather. It has no access to your ChatGPT plan, feedback or public data searches.
3. On the demo wall, choose **More → Exit demo** to clear the sample and return to your saved home. End screen sharing before leaving if you want to keep your home private.

The sample uses the running PC version and port. Reloading starts fresh. Closing the demo, stopping the PC host or leaving the demo wall disconnected for 30 minutes clears the session. After a host update, choose **Start a fresh demo**. The tablet has its own [offline demo](#show-an-offline-demo).

## Run from source

Use a recent Node.js 24 or 26 LTS release. Run the command from the project folder and open the address it prints. Keep the terminal open while using Hub.

| Goal | Command | Usual address on the host |
| --- | --- | --- |
| Temporary example | `node tools/home.mjs --demo` | [Sample](http://127.0.0.1:8842/hub) |
| Save a home on this computer | `node tools/home.mjs` | [Home](http://127.0.0.1:8840/hub) |
| Allow linked screens | `node tools/home.mjs --lan` | [Home](http://127.0.0.1:8840/hub) |
| Choose a mode or manage backups | `node tools/home.mjs --choose` | Follow the prompts |

Stop with **Ctrl+C** before switching modes. If a port is busy, set `HUB_HOME_PORT` to the first of four free consecutive ports. Windows users can append `--open` to open the browser.

## Menus and settings

Open **More** at the top right of Hub or choose **Today → More & settings**. In a browser, use the button inside the painting. The browser’s own three dots control the browser. On Android, **Tablet Menu** holds device controls such as listening, sleep and timer alerts. Older tablets open the same Hub panel from **Menu → More & settings**.

- **Home settings** on the computer groups people, town, calendars, quiet hours, collection days, appearance and access. Use **Save** for household and appearance changes. Calendars and PIN changes have their own confirmation steps.
- **Appearance** goes straight to the painting, colors and type. Check the day and night preview before saving. **Moving painting** under **This screen** applies to just that display when motion is available.
- **Voice** shows the available reply voices and speech options. On the home computer, choose **Access** to review what other screens can do.
- Use the back arrow or **Escape** to return to the activity you left. **×** returns to the painting. When a link opens in a separate tab to keep a draft, switch back to the original tab to finish it.

## Feedback and bug reports

Feedback starts off. On the PC or standalone tablet that runs your saved home, choose **More → Feedback → Turn on feedback**. Tell everyone who uses the home. Linked kitchen screens can contribute and see whether feedback is on. Only the device running the home can review or erase entries. The grown-up PIN applies if set.

- When Hub can’t understand a submitted request, it saves the words and a short reason. Tap **That’s wrong** beside an answer to flag the request. This won’t undo the action or teach Hub a correction.
- For other problems choose **More → Report a bug**. Type a description or use **Dictate** if local speech is available. Dictation fills the form without running a command. Check the words before saving.
- To include a picture, start from the painting or **Today**, choose **Capture screen** and approve the Hub view. In a supported browser choose this Hub tab. You can also **Attach image** in a browser. Check for private details and use **Remove image** if needed.
- Choose **Save locally** to submit. **Keep draft** keeps unfinished work on this screen until you leave the session. To erase a draft, choose **Discard report → Discard**.

Hub keeps up to 100 entries for seven days. The log includes no audio. A linked tablet uses the home PC for dictation and storage. A standalone tablet does both locally. Reports stay out of backups and never go to the developers or an AI service. [Ask with ChatGPT](#ask-with-chatgpt) has its own settings.

Under **More → Feedback**, choose **Delete** for one entry, **Clear all** to erase the log and keep saving, or **Turn off & erase** to stop and remove the log.

## A saved home

Choose **More → Set up home → Privacy** to set a PIN. It protects setup and approvals. Anyone passing the wall can still see what is on screen.

The home is stored in `Tugboat Hub/Home/household.sqlite3` under `%LOCALAPPDATA%` on Windows, or `XDG_DATA_HOME` with `~/.local/share` as the fallback. The database can contain calendar links, names and notes. Deleting the checkout leaves it in place.

Stop the home before making a transfer. Run `node tools/home.mjs --choose` and use option **5** to export, store the code separately, and import with **6** before starting a new home. Keep the old copy until you verify your data. If Windows finds an earlier Meadow home, stop the old launcher before using option **9**. An imported wall can retain ports 8480 and 8481.

## Windows desktop preview

These instructions apply to a [local test build](../../CONTRIBUTING.md#hub-packaging). There is no public Windows installer yet. If Windows blocks a build, leave protections enabled and stop.

1. In Setup, choose **Install and open**. **Start my home on this PC when I sign in** is optional. Optional [voice setup](#voice) downloads about 400 MB for Fast English or 740 MB for Standard, including reply voices.
2. Choose **Try a temporary sample home** or **Create a home on this PC**. To link a tablet, check **Allow encrypted Android screens on home Wi-Fi** first.
3. Closing the launcher leaves a saved home running. Reopen **Tugboat Hub** from Start or the system tray. To end it, choose **Stop and choose another home**, or **Stop Hub and exit** in the tray. A sample ends when closed. The PC must stay awake and signed in.
4. Choose **Back up my home**. Pick a new file and keep the recovery code separately. Hub can briefly pause and restart your home. To move, stop the original home. On a fresh PC choose **Restore a PC backup** before creating a home. Check your data and reconnect screens as needed.

The portable ZIP uses the terminal menu. Closing that terminal can stop Hub. Store packages use Windows for updates. Back up before changing installation methods.

## Updates from GitHub

These controls appear in signed direct builds. The PC and Android app update separately. A tablet running its own home checks directly without a PC. Both keep working if a check fails. A source checkout or portable ZIP needs a manual update.

- **Windows.** Choose **Check updates**, or enable downloads at startup and daily. Hub verifies the update before offering **Install update**. Save drafts first. Screens disconnect while the home is stopped. Reopen the saved home after Setup.
- **Install on exit.** This extra Windows option applies a ready update the next time you fully exit. Closing a running home to the tray leaves it online. When ready, choose **Stop Hub and exit** in the tray, then open the updated app from Start. A PC that stays running needs an occasional planned exit.
- **Android.** Open **Menu → About & updates**. Tap **Check now** or enable daily checks while the app is open. A dot on Menu signals an available update. Tap **Update**, allow Hub to open the installer if Android asks, and return to Hub. Choose **Download** and confirm in Android. Keep Hub open while downloading. You can turn off the installation permission afterward.
- **If an update fails**, keep the current app and retry later. Use the original download source. Back up before switching builds. Never uninstall a tablet home to force an update.

## Around the screen

Tap the painting for **Today**. Check **Calendar** for the day, start a **Timer**, or open **Shared tasks** to claim a job. **Shopping** and the full Lists applet share groceries. Close a panel with **×** or tap the uncovered painting. From **Shopping**, choose **Set a timer**. Starting it brings you back to your list with your draft intact. Tap **Cancel timer → Confirm cancel** within five seconds to stop a running timer, or **Got it** when it finishes. An accidental checkmark has an **Undo pickup** button for 15 seconds. Later, reopen **Picked up** and uncheck the item.

Treat timers and alerts as experimental, especially if a screen can sleep.

### Keep a widget on the painting

Open **Today → Widgets** and choose **Pin on this screen** beside a checklist, counter or briefing. Close the panel with **×**. Tap the card on the painting to go straight to that widget. Choose **Unpin** to remove the shortcut. The widget and its progress stay in **Today**.

- Each screen has one favorite. Pinning another replaces it on this screen only. Pick a title everyone nearby can see. The painting shows progress or a public reading. Open the widget to see the details.
- The card stays visible while Hub waits for “Hey Tugboat”. Requests and alerts take priority.
- **Due now** takes the spot first. Timed reminders last up to an hour and end at midnight or when the checklist is complete. Weather, space and sunset reminders appear while their conditions hold.
- **Hide** skips this reminder on this screen. It leaves the checklist unchanged. The next reminder or your favorite takes its place. A hidden favorite returns when its reminder ends.

If you don’t see **Pin**, check that the widget uses only [supported data](catalog.md#spoken-ideas-and-shared-widgets) and is shared with this screen. After the owner edits or replaces it, you may need to share and pin it again.

### Find public data

On a saved online home, open **More → Applets → Create an applet** on the PC. Check that AI is ready. Type one public place and measurement, then choose **Find public data**. Try “Next low tide in Boston”, “Chicago beach wind speed” or “Winnipeg river levels”.

1. Check the source, station, unit and time. If several match, choose the one you want. A preview lasts up to ten minutes.
2. Edit the name and choose **Install widget → Find in Widgets → Pin on this screen**. Open the card to see the full reading and publisher.
3. To share with a tablet, choose **More → Access → Show widget** for that screen on the PC. On the tablet, use **Today → Widgets** to pin it.

Only put public information in the question. The selected AI provider receives your text. The PC looks up public readings without giving the catalog your chat history or saved home location. Each search uses the provider’s plan. Installed readings refresh about every 15 minutes without AI while the home is online. Disable or remove one in **Applets → Installed** to stop its checks.

The [source list and limits](feeds.md#public-data-widgets) explain coverage. Live readings can be delayed. Check the publisher before relying on a measurement. Offline demos and independent tablets have no public search.

## Link an Android screen

Build the [Android app](../../CONTRIBUTING.md#hub-packaging) from the same source version as the home computer. The app links to a running home on a trusted home network. Keep the computer awake. Do not expose the service to the internet. This source preview has no signed app download.

1. Start the saved home with `--lan`. Open **More → Access → Link a screen** on the host.
2. Scan the invitation in the app. For manual pairing, compare the home IDs before entering the six digits. The one-use invitation lasts 90 seconds.
3. Check **Connected · Encrypted** on Android. Match the screen ID on the host. Under **More → Access**, choose **Allow kitchen controls** for timers, grocery additions and installing widgets from local templates. This permission applies to anyone using that screen. Approve calendar access and list viewing separately.
4. Use **More → Access → Disconnect screen** to revoke access.

## Use a linked tablet away from home

Pair on home Wi-Fi first. For optional remote access, install [Tailscale](https://tailscale.com/download) on the home PC and the tablet. Connect both to the same private network. Leave the PC awake with its saved home running.

On Android open **Menu → Away from home**. Enter the PC’s Tailscale IPv4 address (starts with `100.`) and tap **Test and save**. Hub checks the paired home before saving. It uses that route now and can reconnect through it when home Wi-Fi is unavailable. Allow a few seconds when changing networks. Check the result of a pending command before repeating it. **Turn off** removes the alternate address from Hub.

This screen still controls your real household. Keep Tailscale connected while away. You don't need USB, Android debugging or router port forwarding. The PC's firewall and Tailscale access rules must allow this tablet to reach the linked-screen port. Keep other access restricted.

## Show an offline demo

On a supported Android tablet, choose **Tablet Menu → Offline demo → Start demo**. From the first setup screen choose **Try offline demo**. Look for **Offline demo** below the date. This is a fictional household. No PC, account, Wi-Fi or Tailscale connection is needed.

- Open **Today** to see the example forecast, calendar, shopping, tasks and picnic checklist. The demo starts with a still meadow. To animate it, choose **More & settings → Moving painting**.
- Open **Today → Widgets**. Beside **Picnic checklist**, choose **Pin on this screen**. Close with **×**, tap the new card and check an item. **New checklist** and **New counter** also work offline. A demo reset clears the pin and progress.
- Tap **Speak** and say “Turn on the porch light” or “Add apples to the shopping list.” The two lights are simulated. English speech runs on the tablet.
- For hands-free use, choose **Menu → Listen for Hey Tugboat** in the demo. Turn on **Keep talking** to continue without repeating the name. Keep Hub visible while using demo timers.
- Choose **Tablet Menu → Reset demo** to start over. Restarting Hub also starts a fresh demo. **Tablet Menu → Exit demo** discards changes and returns to setup or your saved home, including its listening preferences.

Demo mode keeps your pairing and home data separate. Anyone holding the tablet can exit it. Stay with the tablet when showing it to others.

## Start on the tablet alone

1. [Build the Android app](../../CONTRIBUTING.md#hub-packaging) for a supported 64-bit tablet. Install it and choose **Create a home on this tablet → Create home**. Hub and English speech run locally. No computer, account or pairing code is required.
2. Check for **On this tablet · Offline** under **Menu → More & settings**. Tap **Speak**, allow microphone access and ask “What time is it?” Try [making a widget](#make-a-widget-by-voice).
3. Reopen Hub to return to your home. Use the same signing key for updates. **Clearing app data or uninstalling Hub deletes the tablet home.** Keep a backup off the tablet. This experimental mode has no linked displays, live weather or background listening.

**Menu → Link a different home** keeps the tablet home saved separately. Choose **Open tablet home** on the setup screen to go back. The two homes never merge. Developers can also [run Hub in Termux](../wall.md#standalone-trial).

## Back up or restore a tablet

On a standalone tablet choose **Menu → Back up tablet home → Choose location**. Pick a new file. Wait for **Backup verified** and save the recovery code separately. Hub encrypts the file before handing it to Android. Choosing a cloud drive sends that encrypted file to the drive. Keep a copy off the tablet. This preview supports tablet backup files up to 512 MB.

On an empty tablet choose **Restore a tablet backup** before creating a home. Select your file and enter its recovery code. Check lists and widgets before retiring the original device. A backup contains saved household data. Device permissions, voice settings and unsent drafts stay on the original device. Tablet and PC backups are separate. A linked tablet uses the PC’s home, so back up on the PC.

Choose **Menu → About & updates** to see your installed version and update source. See [direct updates](#updates-from-github) for a GitHub APK. Google Play installs use Play for updates. For local builds install the newer APK over the old one with the same application ID and signing key. If Android rejects the update, keep the old app installed. A different build may need a separate app and a backup to move your home. A linked screen can pair again. A tablet running a version before preview 31 needs a compatible upgrade to use in-app backup.

## Voice

On a Windows x64 home PC, stop the home and choose **Set up or repair voice**. For short English commands, try **Automatic**. At startup it prefers a verified Fast English pack. If only Standard is usable, Hub runs that. If neither works, recognition stays off until you repair it. This choice uses installed files and makes no cloud requests for speech.

Restart the home after switching. **More → Voice** shows which device and model are active and whether a restart is needed. Repair keeps your choice. An older home with no saved choice uses Standard.

- **Fast English** uses Whisper Base English (148 MB). **Standard** uses Whisper Small (488 MB). Pick either to keep using that model. Both run on the PC and can serve a linked tablet. A standalone tablet uses its own offline recognizer.
- In the portable menu choose **A** for Automatic, **B** for Fast English, **S** for Standard or **4** to repair. Add spoken replies with **8** on Windows x64.
- From source, run `node tools/voice.mjs install --model auto`. To choose a specific model, use `--model base.en` or `--model small`. Check with `node tools/voice.mjs status`. A custom `HUB_WHISPER_MODEL` overrides the selection. Set `HUB_VOICE=local` to require local recognition.

With both PC voice packs installed, open **More → Set up home** for an automatic speed check. Hub makes a sample phrase locally and listens to that file twice. The microphone stays off and no timer starts. Use **More → Voice → Voice speed & recommendations** to repeat it.

The same panel shows up to 20 recent voice results in this tab. It estimates time from the last sound to Hub’s answer and to playback start when available. Speaker delay is extra. Recognition can start during a pause, so the stage times overlap. Reload or choose **Clear timings** to reset. The timing panel keeps no audio or words.

For a kitchen check on Android, use **Menu → Check voice → Practice with microphone**. Try saying “Set a timer for fifteen minutes” and “Set a timer for fifty minutes” with the fan off and on. Practice runs no commands. If numbers are unreliable, use a linked home PC or type them. A standalone tablet asks you to review both of these durations. If the reply itself is slow, try the tablet voice.

Tap **Speak** and ask “How does the weather look tomorrow?” Hub checks the forecast for your home. “Let me know when five minutes are up” starts a timer. “We’re out of oat milk. Put it on the list” adds one item. On linked screens, starting timers and adding groceries require kitchen access or the corresponding household permissions.

If Hub needs a correction, **Edit** selects the transcript. Change the words and choose **Go**, or use **Speak** to replace an untouched transcript. If Hub understood a request that needs confirmation, review it before choosing **Go**. Closing an untouched transcript discards it. A typed or edited draft stays in Ask.

For natural English replies, choose **Heart** or **Michael** under **More → Voice**, enable **Read voice replies aloud**, then select **Hear voice**. A linked Android screen needs kitchen controls to play the PC voices. Replies are generated on the home PC.

Upgrading an older PC voice pack? Stop the home and use **Set up or repair voice** in the Windows launcher or option **8** in the portable menu. Hub reuses verified model files and downloads about 116 MB for the new runtime. A fresh reply pack needs about 248 MB. Reopen your home after setup.

If Windows cannot load the optional voice pack, Hub can use an English voice installed on the device. Open **More → Voice** to check the selection or turn off spoken replies. If no local voice is available, replies stay on screen.

### Hands-free conversation

Tell everyone nearby before listening. On the computer, open **More → Hey Tugboat**. On Android, choose **Menu → Listen for Hey Tugboat**. Say the name and request together. Try “Hey Tugboat, will it rain tomorrow?”

On Android, check **Resume when Hub opens** to save your hands-free and **Keep talking** choices for this home. Tap **Listen**. After an update or restart, open Hub on the unlocked tablet. If a dialog or an edited request pauses listening, finish or close it. Wait for **Listening for Hey Tugboat** and say the name again. Leaving Hub pauses the microphone. **Stop** also turns off automatic listening. Start the separate screen-off trial manually. Each request needs the wake phrase and follows this screen’s ChatGPT setting. Only simple timers and shopping additions can run with the screen off. For other requests, wake the tablet and ask again.

By default, say the name for each request. For follow-ups, select **Keep talking** before starting. When **No name needed** appears, start the next request within six seconds. You can finish the sentence after that. Each supported reply opens another window.

**Anyone nearby can start a simple timer or add groceries immediately.** Local commands accept one grocery at a time. With ChatGPT for Ask on, one request can include up to eight. During a follow-up, neither action needs the wake phrase. Uncertain items and named timers need review. Say “Thanks” or let the window expire to require the name again. Hub is still listening for the name. To end foreground listening, say “Hey Tugboat, stop listening” or, during a follow-up, “Stop listening.” Check that the listening indicator disappears. You can always tap **Stop** on Android or **Stop listening** on the computer. Older tablets may require the button. The PC browser asks each session.

Try “Set a timer for two minutes,” then “How much time is left on it?” Switch topics with “Add tea to my shopping list,” then “Could you also add green beans?” Saying just an item or a duration does not make a change.

### Ask with ChatGPT

On a saved PC home with internet access, sign in to Codex with your ChatGPT plan. Choose **More → Voice → Understanding requests with ChatGPT → Use ChatGPT for Ask**. To include a linked tablet, open **More → Access** on the PC, allow kitchen controls and choose **Allow ChatGPT for Ask** for that screen. New homes start with this off. The PC remembers these choices when Hub restarts or updates.

With **Keep talking** on, say “Hey Tugboat, what’s the weather tomorrow?” After the reply, try “What about Thursday?” and then “Will I need a raincoat that day?” Start each follow-up within six seconds. Say “Thanks” to finish. A new wake phrase starts a fresh conversation.

Every Ask request goes to ChatGPT, even a simple timer. Hub checks the proposed action and uses the home’s data to answer. A clear, simple timer or shopping request can run immediately. Spoken 15 and 50 minute timers sound alike and need confirmation. Spoken requests to show private views need a tap. Typed requests can open an authorized view directly.

If ChatGPT is unavailable, nothing runs. Try again or turn it off to use local commands. **Cancel** dismisses the pending answer. A linked tablet also asks the PC to stop work on that request. Requests already sent can count toward plan limits.

Try “Add brown rice and pears to my shopping list,” then “And add a dozen eggs and green beans too.” Hub checks the whole request before saving. If any item is unclear, check all the words and try again. Repeating a name does not duplicate it. On screens with list access, **Undo addition** reverses the group while leaving existing items alone. If someone has changed one of those rows, check the list instead.

**Turn off ChatGPT for Ask** ends access for all screens and clears their approvals. **Stop ChatGPT for Ask** in Access removes one screen. A standalone tablet, sample, offline home or unapproved screen uses local commands.

### Make a widget by voice

**On a linked tablet with ChatGPT:** The PC owner first enables [Ask with ChatGPT](#ask-with-chatgpt) for that screen. In **More → Access** on the PC, choose **Allow ChatGPT for applets**. This separate permission is saved for that home and screen. Anyone using it can spend the owner’s plan allowance on previews and revisions.

1. Say “Hey Tugboat, make a checklist for watering the herbs on Tuesdays at 6 pm and show the weather.” Or open **Today → Widgets → Create with AI**, type the idea and tap **Create preview**.
2. Say “Add checking the soil and move it to 7 pm.” Tap **Speak** for each turn or use **Keep talking**. To type a change, use **What would you change? → Revise with ChatGPT**. That sends a single revision request.
3. Check the items and schedule. **Undo change** restores the previous preview. **Edit details** lets you correct the wording or an existing reminder by hand.
4. Say “Install this widget” or tap **Install widget**. Enter the PIN on the tablet if asked. The widget appears on the tablet and home PC. **Discard** cancels the preview.

**Stop ChatGPT for applets** leaves Ask enabled. Stopping Ask or kitchen access also removes that screen’s applet permission. If the tablet lacks approval, you can still review an idea and choose **Send idea to PC**.

**Without AI**, start with **Today → Widgets → New checklist** or **New counter**. These buttons open fixed examples. On a linked tablet, the home PC must first allow kitchen controls under **More → Access**.

1. Choose **New checklist**. The example starts with keys and wallet.
2. Tap **Speak** and say “Call it Summer Trip.” Tap **Speak** again and say “Add sunscreen.” You can also use **Edit details** and **Update preview**.
   For a silent reminder, choose **Edit details → Schedule a reminder**, pick the time and days, then **Update preview**. It shows on the painting for up to an hour. If the time picker feels cramped on Android, rotate to portrait or tap the keyboard icon.
3. Review the items. Say “Install this widget” or tap **Install widget**. Enter any PIN on the screen. Never speak it. Say “Discard this widget” to cancel.
4. Find it under **Today → Widgets**. Progress resets at midnight. The PC and creating screen share a linked widget. [How sharing works](catalog.md#spoken-ideas-and-shared-widgets)

Try a checkmark or a count in the preview. The installed widget starts fresh. To come back, choose **Resume widget preview**. Previews expire after 15 minutes or a host restart. Copy edits before discarding an expired preview. **Reload with drafts** cannot transfer widget edits or a bug report.

Standalone tablets have templates only. On the PC, open **More → Applet ideas** for any ideas a linked screen sent for review. [How to create and revise an applet](catalog.md#revise-a-draft)

### Kitchen check

On a test home with weather, ask about tomorrow’s forecast with **Keep talking** off and then on. After the reply, ask “What about Thursday?” without the name. Only the second session should answer. Say “Thanks” and check that the next request needs the name again. On either tablet setup, try the checklist above and check the items after reopening Hub. End listening and confirm the microphone indicator turns off.

## What leaves the home

- **Updates.** A manual check or an enabled automatic check contacts GitHub over HTTPS. GitHub receives the network request, including your IP address and requested platform and channel. Hub sends no household content. Downloads also contact GitHub’s file servers.
- **Weather.** Town search runs locally. Forecasts send coordinates to the US weather service. Aurora requests space weather without a location. Start the saved home with `--offline` to skip those downloads. That flag also disables direct ChatGPT creation and interpretation. Other services have their own settings.
- **Calendar.** Enabled calendars are fetched from their providers. Treat subscription URLs like passwords.
- **Voice.** On a standalone tablet, English speech stays on the device. For a linked home with local recognition, the home computer processes speech in memory. While hands-free listening is on, the PC browser sends every phrase it hears to the local recognizer before checking the name. The foreground session lasts 15 minutes and lets an active exchange finish. A linked Android screen checks for the wake phrase on the device, then sends a matched request to the home computer. A false match can send speech. With Keep talking on, follow-up speech also goes to the home computer. Online browser or Android dictation can use an external service. Check the prompt before speaking.
- **[Ask with ChatGPT](#ask-with-chatgpt).** On approved screens, Hub sends the text of every Ask request from **Go**, **Speak**, the wake phrase or a follow-up. Ordinary requests can include up to five previous turns from this conversation. With a widget preview open, Hub sends just the current instruction for interpretation. Applet requests and preview edits stay out of later conversation history. Anyone nearby can be heard during the six-second window. Keep private details out of requests. Hub sends no audio or saved household records for interpretation. Hub keeps recent context in memory for up to two minutes of inactivity and clears it on restart.
- **Creating applets.** This has its own [ChatGPT controls](catalog.md#optional-ai-on-the-home-computer). On a saved online PC home, opening **Create with AI** checks the local Codex sign-in unless paused. **Create with ChatGPT** sends the idea. **Revise with ChatGPT** sends the new instruction. Both use plan limits. An approved linked tablet also sends the current idea or change for generation. Starting from Ask can use one request for interpretation and another for generation. **Turn off ChatGPT** pauses the creator until you resume or restart the home. **Start from a template** offers six manual choices. A separate AI chat receives what you paste into it. Automatic sharing starts off. See [catalog review](catalog.md) and [external feeds](feeds.md).
- **Personal Tugboat.** A separate assistant can send selected tasks with an owner-specific key. Keep it private. See [how the handoff works](../ARCHITECTURE.md#household-task-handoff).
