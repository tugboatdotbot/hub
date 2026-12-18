# Hub feedback plan

The first goal is to reproduce a missed request from one kitchen screen without recording its conversations. The second is to let someone report a visual problem while it is still on screen. Both belong in **More → Feedback**. A separate developer mode is unnecessary.

## What belongs in the log

| Trigger | What the owner can review | What happens in Hub |
| --- | --- | --- |
| Ask cannot make sense of a submitted request | Words, screen, input mode, time, Hub version and a reason | Keep the normal reply and editing controls. Distinguish a clarification, rejection, failed validation and an appointment that could not be drafted. |
| Someone taps **That’s wrong** | The request behind that result, marked by the user | Mark the original failure once or add the selected success. Never retry, undo or teach the model automatically. |
| Someone chooses **Report a bug** | A short description and, optionally, the image they approved | Start with an editable report. Dictation only fills the form. Preview the picture, remove it or cancel. Save only on explicit submission. |

A confirmation is not a misunderstanding. Keep permission denials, PINs, cancellation, idle listening, ignored speech, diagnostic clips and empty audio out. A provider outage is different from a bad interpretation. Never infer what someone meant from the transcript alone.

## Privacy and boundaries

- The owner turns feedback on for a saved home. Show the choice on participating screens. An authorized kitchen screen can contribute but cannot read the log. Enforce access again on the host, including its adult lock. Keep sample homes out.
- Keep a bounded SQLite file beside the home. Expire records and attached images after seven days. Allow individual deletion and clearing. Turning feedback off erases it. Keep it out of household exports, backups, applets, model context and external services.
- Record only a submitted turn. Hold successful requests briefly in memory so a button can refer to the right turn. Never save audio, model output, history, calendar contents or a household snapshot automatically. A storage problem must leave Ask working.
- Start capture only from an explicit report action. Limit automatic capture to a safe Hub view. Use the app window on Android and a verified Hub tab where the browser allows it. Otherwise offer a manually chosen picture or text alone. The user reviews the image because even the wall can show private details.
- Use local speech recognition for dictation. Do not route it through Ask. Keep typing available if the microphone, speech pack or computer is unavailable. Never silently send a queued report after reconnecting.

## Delivery checks

| Owner | Gate before the local kitchen trial |
| --- | --- |
| Ask and storage | Exercise local commands and a simulated interpreter. A failed appointment and a request for clarification have different reasons. A valid appointment draft saves nothing. Repeated taps, expired IDs, revoked grants and late replies cannot create extra rows. |
| Menus and reports | Check a narrow tablet and a desktop. Protect open drafts, PINs and existing access. A linked screen cannot list or retrieve another report. Cancel discards the unsaved image. A failed save keeps the form editable. |
| Voice and Android | Test synthetic dictation of an action such as “Set a timer for five minutes.” No timer starts. Verify screenshot bounds, Back, explicit Stop and resumption of the prior listening choice. |
| Integration | Run the combined suite, package checks and an isolated upgrade. Verify retention, deletion and exclusion from backup. Check the installed version, settings and pairing on both devices. Distinguish simulation from physical checks. |

## Follow through

During the first three days, the coordinator reviews the local queue with the owner daily, before entries expire. Start with wrong actions and privacy issues, then group repeated misses by stage. For each chosen issue record an owner, a fictional reproduction, a failing check and the version to retest. Keep private words and pictures out of Git and tickets.

A fix is complete when the original failure is reproducible with fictional data, the check passes on the corrected package and the affected screen is verified. Close it in the project record, then remove the report. At the end of the week decide whether repeated problems justify a new capability. Defer central collection, automatic uploads and model training.
