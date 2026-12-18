# Inside Tugboat Hub

Each home has one host. Linked screens use the computer’s home. A tablet can also run a separate offline home. The sample creates a throwaway household. Many filenames and internal interfaces still use Hub’s earlier name, Meadow.

| Part | Responsibility |
| --- | --- |
| [Home launcher](../tools/home.mjs) | Choose a profile, acquire the saved home, select ports and start the server. |
| [Core](../src/core/main.ts) | Serve the interface, manage SQLite data, check permissions and handle requests. |
| [Shell](../src/shell/) | Show the painting, panels and device controls. |
| [Kit](../src/kit/README.md) | Supply shared controls, colors and type. |
| [Extensions](../src/extensions/) | Define cards, applets, slides and scenes. See [how to add one](extensions.md#what-you-can-make). |
| [Shared code](../src/shared/) | Helpers used on the server and in the browser. |
| [Catalog](guide/catalog.md) | Validate, preview and install recipes for new applets. |
| [Wall graphics](../graphics/README.md) | Build the animated scene separately from the still used for the sample. |

## Android homes

The [Android app](../platforms/android/) displays a linked home over a pinned TLS connection or starts a local [tablet engine](../tools/tablet-engine.mjs) in a private child process. The WebView and voice controls work in both modes. Each home keeps its own database. Switching between them does not move data.

## Conversation and widgets

In local mode, [the screen](../src/shell/hub-context.js) keeps the topic and time period during a short exchange. The topic clears when the conversation ends. Typed requests and taps on Speak have separate, two-minute context. The [household service](../src/core/hub.ts) checks each request against the screen’s current permissions. The wake phrase does not identify a person.

In local mode the older `followUp` action answers read-only questions. With Keep talking enabled, `conversation` also allows a simple timer or a single grocery addition. The [widget builder](../src/core/widget-builder.ts) lets a kitchen screen or standalone tablet preview, edit and confirm a template. Linked screens can also create and revise previews on the PC with a separate per-screen ChatGPT grant. The [tablet creator](../src/shell/hub-creator.js) starts one generation per request. A status read can wait up to three seconds and returns as soon as the result is available. Only the initiating screen can collect it once. The PC checks access and the previous preview again before returning a new confirmation token. A PIN, when configured, authorizes that installation only. See [widget permissions](guide/catalog.md#spoken-ideas-and-shared-widgets).

### Optional interpretation

[Ask](../src/core/ask.ts) and the applet creator share one [Codex adapter](../src/core/codex-draft.ts) and have separate permissions. A saved online PC stores the Ask choice and the separately approved screen IDs for Ask and applet creation in `<database>.ask.json`, bound to the home by a random identifier. Portable backups omit that file. Restarting rotates session keys and discards history and pending approvals.

When enabled, every Ask turn goes to the model before any command matching. Listening controls stay on the device. The service supplies up to five previous turns from the same conversation, scoped to the screen and permission, with a two-minute idle timeout. For an open applet preview, the [intent contract](../src/core/ask-intent.ts) instead sends only the current instruction and accepts a single edit, install, discard, clarify or decline label. The screen still requires explicit installation. Applet creation and preview changes do not enter later Ask history. The dedicated revision form sends one request directly to the builder. It cannot install anything.

The adapter checks the current sign-in for each request. It waits for one completed message and a successful end-of-turn event before validating the proposal. Process cleanup can finish afterward. Invalid replies and outages stop the request. Linked screens identify a cancelled request by its screen grant and request ID, even if the Android connection stays open. Revocation stops pending work and invalidates approvals.

[Hub tools](../src/core/ask-tools.ts) validate the details and keep all execution local. For a change or a protected view, the active client must return a one-use ticket bound to the request and screen. Clear simple timers, grocery additions and typed views can do this automatically. Drafts and uncertain actions require review. Hub rechecks permissions before execution. See the [linked screen check](../tests/hub-ask.e2e.mjs).

For a grocery group, the model supplies the individual names in order. Hub checks the complete span against the current words, including quantities. One SQLite transaction covers all rows, revisions and the device receipt. Undo checks each affected revision before reverting any row. An append-only screen gets the same response for new and existing items. See the [rollback and retry checks](../tests/ask.test.ts).

Personal Tugboat owns private account access, longer conversations and work across services. It can use the task handoff below. The interpreter has no household tools, agent session or personal memory. If another client adopts these proposals, share the contract and fixtures while keeping permissions and execution in Hub.

Use the [kitchen check](guide/README.md#kitchen-check) for human speech and real room noise. The [conversation tests](../tests/hub-conversation.e2e.mjs) and [widget tests](../tests/hub-widgets.e2e.mjs) use synthetic input.

## Household task handoff

Hub works independently of personal Tugboat. A personal sender on the same computer can deliver selected tasks. In **More → Access → Personal Tugboats**, select an adult owner and create a key. Copy the displayed address and key only into the trusted sender. Anyone with the key can act as that sender.

Use a fictional task to test. **Refresh status** shows past deliveries. A sender can be offline even when its tasks are visible. To revoke access, match the owner and short identifier, then disconnect it. Existing tasks stay on the board. Check the board before resending after a key change.

Developers with a separate copy of the sender can use `node tools/hub-demo.mjs --sender PATH_TO_HUB_BRIDGE_TS`. This uses a temporary home and key. The ordinary sample needs neither tool.

## Updating

Stop the running home and export a backup from the [launcher](guide/README.md#a-saved-home). Keep the transfer code separate. Start the new source from its own directory under the same user account. Verify the home before retiring the old copy. Avoid running two versions against the same data.
