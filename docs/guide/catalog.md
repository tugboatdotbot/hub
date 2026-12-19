# Applets and widgets

[Try the preview](README.md) · [Feed fields](feeds.md) · [Example assistant reply](../../src/core/garden.json)

## What runs in a home

The [library](../../src/core/library.ts) keeps one SQLite record per home under `catalog.v1`. Each linked screen uses that brain. Progress resets at local midnight. A tap carries the item ID, date and revision. A second screen with an older revision must read the new state. A catalog edit carries a separate version so ticking a task never invalidates an open settings form.

The catalog at `/catalog` is a settings page. The brain checks the local screen token or linked device, origin, adult role and applicable PIN. A child can use a household checklist. An authorized settings screen manages the catalog. Kitchen screens can install the private previews described below. Built-in applets can be disabled and re-enabled. User additions can also be removed.

`POST /api/library` receives `{action, params}`. Actions include `list`, `starter`, `chatGptSetup`, `draft`, `brief`, `import`, `preview`, `install`, `configure`, `enable`, `remove`, `update`, `rollback`, `export`, `autoShare`, `submit`, `review`, `withdraw`, `send` and `refresh`. The shell receives enabled views and uses `library.tap` for progress. Preview frames render examples and have no way to change the installed list through the recipe.

## Spoken ideas and shared widgets

Follow the [widget walkthrough](README.md#make-a-widget-by-voice). The [widget builder](../../src/core/widget-builder.ts) offers **New checklist** and **New counter** as local templates. A spoken or typed description never chooses a template. Each screen can keep one draft for 15 minutes. Every edit replaces its confirmation token. A configured PIN authorizes one installation. The home saves the widget and grants access to the creating screen together. Template buttons need no AI and send nothing to a community catalog. If [Ask with ChatGPT](README.md#ask-with-chatgpt) is on, it still processes spoken and typed Ask turns, including edits.

On a linked kitchen screen with separate applet permission, **Create with AI** checks sign-in on the home PC before typing. An applet request in Ask opens a preview directly. The tablet can create checklists, counters and briefings, including timed reminders on selected weekdays.

- In the preview, type a change in **What would you change?** and tap **Revise with ChatGPT**. This sends one revision request. You can also use Ask or say a change.
- **Edit details** lets you change the title and items. For a checklist or counter, use **Schedule a reminder** to add or remove a time and days. You can adjust an existing timed briefing too. **Undo change** restores the previous preview, including the schedule. Neither uses ChatGPT.
- The PC validates each edit against the current preview on that screen. **Install widget** saves the reviewed version. Cancelling or changing access stops delivery of a pending revision. A request already sent may still count toward plan limits.

Linked kitchen screens without applet permission can choose **Send idea to PC** for review in **More → Applet ideas**. The inbox holds four ideas per screen and twelve in total. Ideas expire after an hour or a restart. Stopping kitchen access clears that screen’s suggestions.

The [widget service](../../src/core/hub-widgets.ts) checks permission for each screen and widget. Installation, sharing with a screen and publishing a reusable recipe are separate choices. Editing, disabling or reinstalling a widget requires a new sharing decision. Shareable recipes may use weather, daylight and space. Calendar, lighting and indoor readings stay on the home computer.

[Public data widgets](feeds.md#public-data-widgets) use the same screen permissions. On a saved online PC, `publicSearch` takes a prompt and returns verified choices. `publicInstall` accepts only a short-lived choice token and a display name. Each refresh reads the selected source without AI. A public reading cannot be exported as a recipe.

### What appears on the painting

[Pin a favorite](README.md#keep-a-widget-on-the-painting) from **Today → Widgets**. A screen can pin only an eligible widget it can already see. The home supplies a different display key for each screen and installed version. The browser stores only the favorite key and the keys and dates of hidden reminders. Demos and screens without browser storage keep these choices in memory. A disconnected screen hides its card until the home confirms access again.

The [display rules](../../src/shell/hub-widget-display.js) put timed reminders first in start-time order, then active conditions, then the favorite. **Hide** lasts until the condition ends or the day changes. The [home](../../src/core/library-runtime.ts) checks the schedule and readings. Rain needs at least a 50% chance. Sunset runs from 45 minutes before to 15 minutes after sunset. A geomagnetic storm needs Kp 5 or higher between 6 pm and 6 am.

A timed reminder lasts up to one hour or until local midnight. When clocks go back, Hub uses the first occurrence of the scheduled time. When clocks skip forward an hour, a reminder set for 2:15 am in the skipped hour starts at 3:15 am.

## Revise a draft

On the home PC, choose **Today → Widgets → Create with AI**. In the sample home, choose **More templates** instead. Create widgets on the sample PC. The sample phone cannot create them.

- **Create with AI** checks the local Codex sign-in. If it’s ready, try “Every Tuesday and Thursday at 4:15 pm remind us to pack a green towel, goggles and a bottle for swimming. Show weather and sunset.” Select **Create with ChatGPT** to send it.
- **Start from a template** opens a checklist, daily reminder, counter, plant routine, morning briefing or window check. Edit the example by hand. A template uses only the button you picked. It leaves any separate idea in this tab.

Review the preview before installing. If the service fails, your text and previous draft stay in the tab. **Try again** repeats that request. If Hub cannot build what you described, **Edit idea** returns you to the original words. Hub never substitutes a template.

- To compare another idea, use **Edit request** or **Back to creator**. **Keep draft** cancels a replacement. **Resume draft** returns to your work in that tab. Keep the tab open until you install.
- With an [AI connection](#optional-ai-on-the-home-computer), try “Change goggles to blue goggles, remove the bottle, add a snack and move it to 4:30.” The provider receives the new words and instructions for editing. Hub applies the validated response locally. It leaves the rest of your preview, readings and original idea out of that request.
- Without a connector, open **Revise in an AI chat**, copy the instructions into a separate chat and paste the JSON reply back into Hub. Select **Preview imported change**. Review what you share with that chat.
- **Undo revision** restores the previous preview. **Install** saves the result in your home. On the PC, **Find in Widgets** opens that exact copy, even when two have the same name.

Both editors can add, rename and remove checklist items, change the reminder time or days, and add supported readings. Use the full item name or words unique to it. If both “Green towel” and “Red towel” are on the list, “Remove the towel” leaves the whole preview unchanged. Edit the request to say “Remove the green towel” and submit again, or choose **Clear change** to keep the current preview.

## Reusable recipe

The [validator and vocabulary](../../src/core/blueprint.ts) define `meadow.recipe/1`. An export includes only `format`, `id`, `recipe` and `checksum`. An imported assistant draft is a separate input, checked by [the creator](../../src/core/studio.ts). Review it before installing.

| Field | Meaning |
|---|---|
| `kind` | Applet, card, slide, automation, scene preset or collection. A collection groups one tool and its readings. |
| `topic` | One standard subject, such as `garden`. Determines the generic title and starting labels. |
| `tool` | `check` for one to ten tasks, `count` for a shared tally, `brief` for a summary or `windows` for a conditions comparison. |
| `feeds` | Up to four distinct IDs from the [registry](../../src/core/feed-spec.ts). The only calendar value is the number of events today. |
| `when` | `manual`, `daily`, `rain`, `sunset`, `storm` or `lights-on`. Conditions require a fresh reading. A timed reminder is eligible for one hour or until midnight. Quiet hours and the wall's chooser still apply. |
| `scene` | Existing meadow or aurora art. Aurora requires space weather. |
| `steps` | Optional ordered standard task codes. The local task labels are never used to infer these codes. |
| `version` and `revisedSteps` | Versions 1–99. A later release may change default step codes. It cannot add a source, change a trigger or introduce code under the original ID. |

Hub constructs the package from recognized fields. It rejects unknown fields and never runs imported code. The checksum detects changes. It does not identify an author. Titles, private task labels, times, weekdays, progress, input text and source values stay outside the package. A shared topic and rule can still reveal an interest or routine.

The [interpreter](../../src/core/library-runtime.ts) checks each draft with sample and missing data. It uses the same rules on the wall. Setup belongs to each installation. An update preserves custom lists and matches completed tasks by label. One previous setup is available for rollback.

## Optional AI on the home computer

**On the PC running your saved home**, open **Today → Widgets → Create with AI**. Each time you open the creator, Hub checks the local [Codex sign-in](https://developers.openai.com/codex/auth/). Opening and typing make no model request. If setup needs attention, follow the message before writing an idea. Sign in to the Codex CLI with ChatGPT on this PC and select **Check again**. An API key cannot enable this option.

**Create with ChatGPT** sends your idea and Hub’s recipe instructions and format. **Revise with ChatGPT** sends only your new words and the edit instructions and format. Each request uses the ChatGPT plan signed in to Codex on this PC. Leave private details out. Hub checks sign-in each time, runs Codex in a separate read-only session and validates the JSON reply. Review the result before choosing **Install**.

**Turn off ChatGPT** pauses applet creation with ChatGPT on this PC, including other tabs. Choose **Use ChatGPT** to resume. The pause ends when the home stops. After a restart, opening the creator checks sign-in again. This setting stays out of backups and transfers. Linked screens, the sample home and offline homes do not offer setup. Installed applets work without AI.

The creator uses the same PIN and host checks as the catalog. Only an eligible PC can call `chatGptSetup`. Opening the editor sends `{open:true}` to check readiness unless paused. An empty parameter object only checks sign-in, `{enabled:true}` checks and enables, and `{enabled:false}` turns off without a check. A draft or revision still requires `via: "chatgpt"` on the host. The separate developer trial `node tools/trial.mjs --catalog --chatgpt` also checks sign-in when you open the creator. Restart that trial without the flag to use templates only.

To connect other services, set the following in the host process environment and run `node tools/trial.mjs --catalog --services`. This also enables normal weather and any explicitly configured readers. Keep secrets out of files distributed to screens.

| Variable | Use |
|---|---|
| `MEADOW_AI_MODEL` | Model ID available to your account. Clear all four AI settings to use templates only. |
| `MEADOW_AI_KEY` | Provider key, required for a remote endpoint. Calls may incur charges. |
| `MEADOW_AI_BASE` | Defaults to `https://api.openai.com/v1`. Choose a compatible HTTPS endpoint, or a loopback server such as `http://127.0.0.1:11434/v1`. |
| `MEADOW_AI_FORMAT` | Default is strict [structured output](https://developers.openai.com/api/docs/guides/structured-outputs/). Use `json` for a compatible JSON-only model, including a suitable [local server](https://docs.ollama.com/api/openai-compatibility). |

Hub flags incomplete settings before inviting the user to type. A configured service is contacted only when the user submits a request. The brain sends the typed request, general instructions, model ID and schema to `/chat/completions` with `store: false`. No stored household data or feed snapshots are appended. Input text itself can be personal. The provider's own data terms still apply. No automatic model calls occur on the wall. If unavailable, choose **Start from a template**. The protocol test uses a local stand-in.

## Separate review service

For a private pilot, use two host processes. Give the reviewer a separate writable SQLite file with `MEADOW_REVIEW_DB` and a randomly generated private `MEADOW_SUBMISSION_KEY` of at least 24 characters. Start `node tools/catalog-service.mjs serve`. It listens on loopback port 8787 unless `MEADOW_REVIEW_PORT` overrides it.

On the submitting brain set `MEADOW_CATALOG_URL=http://127.0.0.1:8787` and the same submission key. A reader can omit the key. Use `--catalog --services` for the trial. Configure a different trusted HTTPS address only for an intentional deployment. Never use the model key as the submission key.

1. Turn on **Sharing** once for that destination. Only new, eligible, unlisted creations enter the automatic queue. Installing a known listing never counts. Manual submissions need explicit sending.
2. If the service is unreachable, installation finishes locally. Automatic jobs retry at startup and every five minutes while consent remains active. Switching the destination requires fresh consent. Turning sharing off stops further automatic retries. Withdraw an unsent item under **Sharing**. Sent items cannot be recalled there.
3. On the review host, run the following commands as needed. Replace `ID` with the ticket from `pending`. Only the local operator can approve or decline a submission.

```sh
node tools/catalog-service.mjs pending
node tools/catalog-service.mjs show ID
node tools/catalog-service.mjs approve ID
node tools/catalog-service.mjs reject ID
```

4. **Refresh community catalog** on the other home to see approved recipes. **Check decisions** updates the creator's queue. To propose a checklist revision, run `node tools/catalog-service.mjs revise ID soil pick weeds tools` against an approved checklist. The resulting ticket goes through review again.

`GET /v1/catalog` returns approved packages only. Submission and status calls require the pilot key. This pilot has no public endpoint, accounts, payments or untrusted code distribution. Before opening it publicly, decide who moderates, how creators authenticate, what license applies and how to handle reports and removals.

Run `node tests/all.mjs --only catalog --only community --only library --only blueprint --only feeds --only trial` from the checkout. The [two-home test](../../tests/community.e2e.mjs) uses two real brains, the reviewer CLI and disposable databases.
