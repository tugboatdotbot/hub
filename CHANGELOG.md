# Tugboat Hub release notes

Try the [sample home](README.md#try-the-sample-home) or see the [roadmap](docs/ROADMAP.md).

<!-- hub-history -->
## v0.2.0-preview.56 · Demo from More

- Choose **More → Enter demo** in your saved PC home. The [demo](docs/guide/README.md#show-a-demo-from-your-pc) runs in the same tab with the installed build. It uses sample data and keeps other screens in your saved home.
- Try a shared task on Lee’s sample phone. **More → Exit demo** clears the example and returns to your home. Finish drafts and stop listening before switching.

## v0.2.0-preview.55 · Find public data

- On a saved online PC, use [Find public data](docs/guide/README.md#find-public-data) to preview tide predictions or a recent measurement from a supported city catalog.
- Choose a station, check the source and install a widget. Pin the reading on the painting or share it with a linked screen under **More → Access**.
- The PC checks installed sources every 15 minutes without asking AI again. Expired readings disappear. Turn a widget off or remove it in **Applets → Installed** to stop its checks.

## v0.2.0-preview.54 · Reminders and speech pauses

- Favorites and due reminders stay visible while the PC waits for “Hey Tugboat”. Active requests and alerts still take priority.
- **Unpin** is easier to read in both themes. Narrow screens keep weekday names together. Checklist controls use the item name with a separate checked state.
- A daily reminder lasts up to one elapsed hour even when clocks change. A repeated time starts it once. A skipped time moves it forward by the clock change.
- On the PC and linked tablets, Hub can start transcribing a continuation while you finish speaking. Hub still waits for the full request before acting. Stop discards pending speech.

## v0.2.0-preview.53 · One widget on the painting

- In **Today → Widgets**, choose **Pin on this screen**. Tap the card to open the widget. A due reminder takes its place temporarily. **Hide** skips that reminder on this screen.
- Try a checklist or counter in the preview. Installation starts with fresh progress and opens the new widget. Choose **Edit details → Schedule a reminder** to show it silently at a time you choose, even offline.
- Hub keeps expired widget previews available to copy. Android checks for a kept bug report before reloading.
- Quiet hands-free listening no longer flashes a message at each silent pause. **Speak** still tells you when Hub hears nothing.

## v0.2.0-preview.52 · Local feedback and bug reports

- On the device running a saved home, choose **More → Feedback → Turn on feedback**. Hub saves missed requests as text. Tap **That’s wrong** to flag an answer without repeating or undoing an action.
- Use **More → Report a bug** to type or dictate a description. You can include a screenshot. Review it before choosing **Save locally**.
- Only the home PC or standalone tablet can read and erase the log. Linked kitchen screens can contribute. Feedback starts off, keeps up to 100 entries for seven days and stays out of backups. See the [feedback guide](docs/guide/README.md#feedback-and-bug-reports).

## v0.2.0-preview.51 · Find settings and return to your work

- Open **More** for Hub settings and **Tablet Menu** for Android controls. Use Back to return to your draft. On the PC, Home settings groups calendars, people, appearance and access.
- During an update, Hub explains when a dialog, a draft or hands-free listening is keeping the screen from refreshing.
- Ask can turn polite requests such as “Can you add an appointment at 11 a.m. on Sunday for swimming?” into an editable calendar draft. Check the time and calendar before saving. If Hub needs more detail, it tells you what to check.

## v0.2.0-preview.50 · Revise an applet before installing

- Rename, add and remove checklist items in one change. On a linked tablet, use **What would you change? → Revise with ChatGPT** to send the change directly. Check the result, adjust the schedule or choose **Undo change**. Installation still needs your approval.
- With a preview open, Ask sends just the current instruction for interpretation. The PC returns the result as soon as it is ready. Cancelling a linked Ask request also tells the PC to stop working on it.
- Hub can prepare an enabled local reply voice while it transcribes speech. It trims quiet padding from spoken replies. If you pause after “Hey Tugboat” on the PC, Hub can start transcribing again when you continue. Only the final recording can lead to an action.

## v0.2.0-preview.49 · Resume hands-free after editing

- On Android, saved hands-free listening can resume when you finish editing or close setup. Wait for **Listening for Hey Tugboat** and start with the name again. **Stop** still turns off automatic listening.
- A late voice result cannot fill a read-only field or become an applet request after you change screens, even if you reopen the same editor.

## v0.2.0-preview.48 · Create applets on a linked tablet

- Give a kitchen screen its own **Allow ChatGPT for applets** permission under **More → Access** on the PC. It starts off. Anyone using that screen can use the PC owner’s ChatGPT plan for previews and revisions.
- On an approved tablet, describe an applet by voice or open **Today → Widgets → Create with AI**. Review it, request changes, then say “Install this widget” or tap **Install widget**. [See the steps](docs/guide/README.md#make-a-widget-by-voice).
- You can stop applet creation while leaving ChatGPT for Ask on. Manual templates still work without AI.

## v0.2.0-preview.47 · Choose a template or describe an applet

- On a saved PC home, **Today → Widgets → Create with AI** shows whether AI is available before you start. If setup or generation fails, Hub keeps your words so you can try again.
- On a linked kitchen screen, review your idea before sending it to the home PC. Open **More → Applet ideas** there to continue. Hub no longer guesses a template from a description.
- For offline use, choose **New checklist** or **New counter** under **Today → Widgets**. You can still edit the preview by voice. [See the steps](docs/guide/README.md#make-a-widget-by-voice).

## v0.2.0-preview.46 · Add several groceries at once

- With **ChatGPT for Ask** on, try “Add brown rice and pears to my shopping list.” With **Keep talking** on, follow up with “And add a dozen eggs and green beans too.”
- Hub checks up to eight items together. A failed save leaves the whole list unchanged. On screens with list access, **Undo addition** reverses the group.
- Spoken replies are shorter. The local voice now pronounces more grocery names and common words such as “details.”

## v0.2.0-preview.45 · Ask remembers your choice

- When you turn on **ChatGPT for Ask**, every Ask request and follow-up goes to ChatGPT as text, including familiar commands. Hub keeps the PC choice and approved kitchen screens across restarts.
- Try “What’s the weather tomorrow?”, “What about Thursday?” and “Will I need a raincoat that day?” Start each follow-up within six seconds with **Keep talking** on.
- Hub checks permissions and handles the action. Spoken 15 and 50 minute timers need confirmation. If ChatGPT is unavailable, nothing runs. See [what gets sent](docs/guide/README.md#ask-with-chatgpt).

## v0.2.0-preview.44 · Help with unfamiliar requests

- On a saved home PC, choose **More → Voice → Understanding requests with ChatGPT**. Ask checks local commands first. Turn on help for trusted kitchen screens separately under **Access**. Review a proposed change before it runs.
- In **Today → Widgets → Create from an idea**, Hub checks the PC’s Codex sign-in when you open the creator. Send an idea with **Create with ChatGPT** or choose one of six local templates.
- “Count down five minutes for me” starts a local timer. Spoken shopping corrections no longer save as item names. Removing access clears the previous list answer on a linked screen.

## v0.2.0-preview.43 · Optional ChatGPT setup

- On the computer running your saved home, open **Today → Widgets → Create from an idea** and choose **Use ChatGPT**. Hub checks the local Codex sign-in. Your idea stays on the PC until you choose **Create with ChatGPT**.
- Turn the connection off in the editor. It also turns off when the home stops. Samples, offline homes and linked screens keep using local templates.

## v0.2.0-preview.42 · Applet drafts and local voice choices

- On the home computer, open **Today → Widgets → Create from an idea**. Try a template without losing your words, resume an edited draft or undo the latest revision before installing.
- With an optional AI connection, ask for changes to a draft. Hub sends the new instruction and the format for the reply. You can also paste a change from a separate chat.
- Choose **Automatic** in PC voice setup to prefer a verified Fast English pack and fall back to Standard. **More → Voice** shows what is running. Existing choices stay in place.
- Hub now distinguishes “What do we have on the shopping list?” from calendar and weather questions that start the same way.

## v0.2.0-preview.41 · Everyday questions

- Ask “How does the weather look tomorrow?” or put the day in the middle of the question.
- If Hub cannot interpret a request, **Edit** lets you correct it in place. **Go** remains available for a request Hub can confirm.
- Say “Let me know when five minutes are up” for a countdown or “We’re out of oat milk. Put it on the list” to restock one item.

## v0.2.0-preview.40 · Installation and voice checks

- Choose Fast English on a home PC to try a smaller local speech model. Switch back to Standard at any time. Linked tablets use the PC’s choice.
- On Windows, recognition and spoken replies can run at normal priority even when the home runs in the background.
- Maintainers can build Windows and Android test packages with one command and review the checks and file hashes together. Public downloads still require separate approval.

## v0.2.0-preview.39 · Voice pauses and response time

- Pause briefly in a sentence. Hub starts local recognition early and waits for 1.4 seconds of quiet before acting.
- Check **More → Voice → Voice speed & recommendations** for timing and local setup advice. With both PC voice packs installed, opening Set up home checks a generated example without using the microphone.
- Review similar-sounding groceries and double-check 15 or 50 minute timers on standalone Android. Typed requests still work as before.

## v0.2.0-preview.38 · Tomorrow in the offline demo

- Ask “What’s the weather tomorrow?” The offline demo now includes a full day of example weather for tomorrow.

## v0.2.0-preview.37 · Offline Android demo

- Choose **Menu → Offline demo** or **Try offline demo** at setup. Try voice, simulated lights and a fictional household without connecting to a PC. Reset the examples or exit to your own home.

## v0.2.0-preview.36 · Away from home

- An already linked Android screen can use **Menu → Away from home** to verify the same PC over Tailscale. Home Wi-Fi pairing stays in place.

## v0.2.0-preview.35 · Android hands-free listening

- Choose **Resume when Hub opens** to remember hands-free listening and **Keep talking** on this tablet. Returning to this home starts with “Hey Tugboat” again. Tap **Stop** or say “Hey Tugboat, stop listening” to turn off automatic listening.

## v0.2.0-preview.34 · Local replies on Windows

- Heart and Michael now use Microsoft’s signed ONNX Runtime on Windows x64. Run voice setup once to update an older pack. Linked Android screens with kitchen controls can use the same voices over home Wi-Fi.
- The PC keeps speech local and can use an installed device voice when the optional pack is unavailable.

## v0.2.0-preview.33 · Kitchen trial

- **Getting started.** Try Shopping, Timer or Ask from the setup guide. Each screen shows the actions available to it.
- **Voice.** Ask “How much time is left on it?” after starting a timer. Say “Thanks” to return to the wake word or “Hey Tugboat, stop listening” to end foreground listening. The PC checks the optional voice pack before offering it and can use an installed local English voice.
- **Widgets.** Choose Today → Widgets to create a checklist or counter. Edit by touch or voice, return to unfinished edits and review before installing.
- **Shopping.** Start a timer without losing a grocery draft. Undo an accidental pickup for 15 seconds. Running timers ask for a second tap before cancellation.

## v0.2.0-preview.32 · Direct update preview

- **Windows.** In a signed direct build you can let Hub check and download at startup and daily. A separate option installs the verified update when you fully exit. Closing to the tray keeps your home running.
- **Android.** In a direct APK, use Menu → About & updates to check GitHub or enable daily checks while Hub is open. You choose when to download and confirm the installation in Android.

## v0.2.0-preview.31 · Local installation preview

- **Windows.** Closing the launcher keeps a saved home running. Open Hub from Start to manage it. Back up or restore with a file picker. Direct builds with a signed update channel can check daily with your permission.
- **Tablet backups.** Save an encrypted copy with Menu → Back up tablet home. Restore on another tablet before creating a home. Keep your file and recovery code separately.

## v0.2.0-preview.30 · Source preview

- **Today.** Check the day, set a timer or open the shopping list from the household screen.
- **Shared tasks.** Pick up a task on a phone and see it marked as done on the wall.
- **Voice.** Turn on Keep talking to ask follow-up questions. For six seconds after a reply, anyone nearby can start a simple timer or add a single grocery item without saying “Hey Tugboat” again.
- **Android.** Link to a running computer or create an offline test home on a tablet. The two homes stay separate.
- **Widgets.** Make and edit a checklist by voice. Check the preview and say “Install this widget” to keep it. Choose which other screens can use it.

<!-- /hub-history -->
