# AGENTS.md

Repo-specific knowledge for the Meta-messenger-bot (Mari-v3 / Mirai fork).

## Layout
- `index.js` — entry: health-check HTTP server, spawns `main.js` as a child, does
  the fallback email/password login (only when no usable `appstate.json`).
- `main.js` — real bot: loads config, connects DB, logs in via `includes/metachat`,
  loads commands/events, starts the MQTT listener.
- `includes/listen.js` — event dispatcher (message / reply / reaction / e2ee / admin).
- `includes/handle/*` — per-type handlers (`handleCommand`, `handleReaction`, ...).
- `modules/commands/*` — command modules (`config`, `run`, optional `handleReaction`).
- `includes/metachat/` — bundled FCA library (MQTT listener, plugins, e2ee bridge).
  It has its own `CHANGELOG.md`; add an entry there for library changes.
- `config.json` / `acc.json` / `appstate.json` — runtime config and credentials.

## Build / run
- `node index.js` (or `npm start`). Node 20+ (repo targets 20.x).
- No test suite wired up. Syntax check with `node --check <file>`.

## Conventions & gotchas
- Permission field is the misspelled `hasPermssion` (`hasPermission` is silently ignored).
  Levels: 0 everyone; 1 bot admin only (MAIN_ADMIN + SECOND_ADMIN_L1); 2 group admin +
  every bot admin (MAIN_ADMIN, SECOND_ADMIN_L1, SECOND_ADMIN); 3 = legacy, same as 1.
  All checks live in `utils/adminPerm.js` (`canUse`, `isBotAdmin`, `isBlockedByMode`).
- Admins: `config.json` keys `MAIN_ADMIN`, `SECOND_ADMIN` (level 2), `SECOND_ADMIN_L1`
  (level 1). `global.config.ADMINBOT` is a hidden alias of `MAIN_ADMIN` (legacy code).
  Manage with `admin add|remove|list`; main admins via `self`. Admin UIDs: config.json only.
- Global modes (`admin_only_mode` in systemData): `admin only` (bot admins) and
  `admin qtv only` (bot admins + group admins). `adminonly.js` was replaced by `admin.js`.
- Prefix resolution: personal prefix is stored in `global.systemData("user_prefixes")`
  and read by `includes/handle/handleCommand.js`; group prefix lives in thread data.
- `main.js` runs `global.systemData.get/set` backed by Mongo (`System` model).
- **Login**: never trigger the `acc.json` email/password login when a valid
  `appstate.json` exists — a second session invalidates the appstate's session and
  shows up as a random logout.
- **Appstate round-trip**: `utils.getAppState` must read the jar with
  `{ allPaths: true }` (a real browser export includes path-scoped cookies such
  as the `/login/device-based/` ones) and export only facebook.com cookies —
  the runtime mirrors cookies onto `.messenger.com` internally, and those don't
  belong in a browser appstate. `loginHelper` must set each cookie with its
  exact exported domain/path; forcing `www.facebook.com` merges host-only and
  `.facebook.com` cookies and can invalidate the session on the next export.
- **MQTT listener** (`includes/metachat/plugins/listenMqtt.js`): all reconnect
  paths must tear down the previous client first (`detachAndEnd`) and remove its
  listeners *before* `end()`, otherwise stale handlers schedule extra reconnects
  (reconnect storm) and duplicate events. Reconnect is single-flight via
  `ctx._reconnectTimer`; `getSeqID` is single-flight via `ctx._seqIdRunning`
  and `refreshSessionAndReconnect` is coalesced via `ctx._refreshing`. Opening
  more than one chat socket at a time is what Facebook sees as a new login →
  logout/lock. `stopListening` sets `ctx._listening = false` so a late
  `error`/`close` can't resurrect it. A fresh `getSeqID` clears `ctx.syncToken`
  so the next connect uses `messenger_sync_create_queue` with a new
  `initial_titan_sequence_id`. `api._ctx` exposes the internal context.
  `persistAppStateIfConfigured` refuses to write an appstate whose `c_user` is
  non-numeric/`deleted` or whose `xs` is missing/`deleted` — a session-less
  export must never overwrite the good file (that is the "random logout").
  Reconnects back off exponentially (`ctx._reconnectDelay`, 1s→60s, reset in
  `getSeqID` on a successful re-validate) so a sustained outage can't turn into
  a burst of re-logins.
- **Canvas**: `canvas` (node-canvas) needs cairo/pango dev headers and will not
  build on most hosts. Use `utils/canvasCompat.js` (a shim over the prebuilt
  `@napi-rs/canvas` exposing `createCanvas`/`loadImage`/`registerFont` and a
  `toBuffer()` that defaults to PNG) instead of `require("canvas")`.
- **Module dep auto-install** (`main.js`): when a command/event declares a
  dependency that isn't installed, the loader runs `npm install` in the project
  root (`global.client.mainPath`). Keep that try/catch — a failed install must
  not throw out of the loader.
- **`listenerCallback` in `main.js`**: only restart the process on genuine auth
  errors; a `parse_error` or transient socket error must be non-fatal (the
  listener reconnects itself), otherwise one bad message causes a restart storm.
- **sendMessage options**: only `textEffect` (alias/name or numeric id) and
  `power_up_style` (raw enum id) are accepted for effects; every other effect
  alias and the unimplemented `url`/`tags`/`buttons`/`call_to_actions` props are
  rejected on purpose (they used to be accepted-but-ignored).
- **Duplicate guard**: dedupe keys must include reactor + emoji for
  `message_reaction` / `e2ee_message_reaction`, because a reaction's `messageID`
  is the *target* message id and would otherwise collide with the message event.
- **Reaction events**: `event.userID` is the original message author, not the
  reactor. `includes/handle/handleReaction.js` normalizes `event.userID` to the
  reactor (`senderID` for normal, `userID` for e2ee) before dispatch.
- **Message effects** (`power_up_style`): text and avatar effects share the
  single Lightspeed task field `power_up_style`, whose value must be a **JSON
  number** (the web client uses `LSIntEnum.ofNumber`; a quoted string is
  silently ignored server-side). There is no `text_effect_id` field. Enum:
  `LOVE=1, GIFT_WRAP=2, CELEBRATION=3, FIRE=4, HALLOWEEN=5, NOM_NOM_DASH=6,
  NEW_YEARS=7, VALENTINES_DAY=8, ANTI_VALENTINES=9, AVATAR_LOVE=1000,
  AVATAR_ANGER=1001, AVATAR_LAUGH=1002, AVATAR_CRY=1003`. Effects only render
  over the MQTT/Lightspeed path — the legacy HTTP (`OldMessage`) endpoint drops
  the field, so `sendMessage` must not fall back to HTTP for an effect send (a
  missing `/ls_resp` ack is *not* a failure; see `publishLsRequestWithAck`).
  **Avatar effects (1000-1003) additionally require an animated image on the
  same message** — the style alone is persisted (`p.style.asLong = 1000`) but
  the client has nothing to draw, so `sendMessage` uploads the bundled GIF from
  `includes/metachat/effact/` and attaches the returned attachment id.
  `includes/metachat/avatarEffect.js` reads that file on every send (the upload
  id is never cached) and only falls back to the canvas + gifwrap renderer when
  an avatar effect has no on-disk file. `gifwrap` is declared directly in
  `package.json`.
- **Message bump** (`!bump`, `api.bumpMessage`): a bump is not a distinct wire
  type — it is a reply to the target message with `reply_metadata.reply_type = 1`
  (`EntMessageReplyType.BUMP`; `REGULAR` is 0). Built in
  `includes/metachat/plugins/bumpMessage.js`, which publishes the same Lightspeed
  `label: 46` send task as `sendMessage` with the target as `reply_source_id`.
  MQTT-only (HTTP `OldMessage` drops `reply_metadata`). The `/ls_req` envelope
  must have its top-level `payload` as a JSON *string* (a nested object is
  silently dropped and no `/ls_resp` ack arrives). Defaults live in
  `bumpMessage.json`; E2EE JIDs (`@`) are not supported. Command:
  `modules/commands/bump.js` (`!bump`, `!bump on|off`, `!bump text <t>`,
  `!bump selftext <t>`).
- **View-once replay** (`modules/commands/showOnceViewAttachment.js`, `!oncesh`):
  caches every media message by `messageID` (`global._showOnceAttachCache`) and,
  when a message is flagged view-once, eagerly downloads the bytes to
  `modules/commands/cache/onceview/` (the media URL expires fast). Reply to a
  once-view photo/video with `!oncesh` to resend from cache. Non-view-once media
  falls back to `messageReply.attachments` (normal + already-resolved E2EE).
  `handleEvent` is registered for every message via `eventRegistered`.

- **Profile picture** (`api.setProfilePicture`, `!setprofilepicture`): the
  plugin uploads the image to `/profile/picture/upload/` (`profile_id`/`av` =
  the bot's own user id) and then runs the `ProfileCometProfilePictureSetMutation`
  GraphQL call with `existing_photo_id` = the upload's `payload.fbid`. Same flow
  as `changeAvatar`/`changeAvt`; it accepts a stream, local path, or URL. The
  command (`modules/commands/setprofilepicture.js`, aliases `setpfp`, `setpp`,
  `setavatar`, `pfp`, `hasPermssion: 1`) takes a replied-to/attached photo, a
  URL, or an E2EE attachment decrypted with `api.resolveE2EEAttachment`.

- **Lightspeed write helper** (`includes/metachat/lsRequest.js`): shared
  `makeLs(ctx)` used by every thread-mutation plugin. It publishes an `/ls_req`
  envelope (`type: 3`, top-level `payload` a JSON *string*) with a `tasks[]`
  batch and resolves when the matching `/ls_resp` arrives (rejects on
  `markOptimisticMessageFailed`). `request_id`s come from a **client-wide**
  `ctx._lsReqCounter` starting at 1000001 - a per-plugin counter would let one
  plugin's ack satisfy another's wait (sendMessage/bumpMessage use
  `100 + random(900)`, hence the high start). Verified task labels:
  `3` typing, `21` mark-read, `23` add participants, `25` update admin,
  `32` rename thread, `33` delete message, `37` set thread image, `46` send,
  `66` accept message request, `140` remove participant, `144` mute thread,
  `146` delete thread / archived, `334` block. All are **stateful** (they live
  inside `tasks[]` with `queue_name`); the flat `type: 4` stateless envelope is
  not used. Some tasks (notably `100003` quick-reaction emoji) get no `/ls_resp`
  at all - resolve those optimistically (see `changeThreadEmoji`).
- **Legacy HTTP thread endpoints are dead**: the `messaging/*` and
  `ajax/mercury/*` handlers most mutation plugins called now 404, so
  `parseAndCheckLogin` throws. Any plugin doing a thread mutation must go
  through `lsRequest.js` (setTitle, changeNickname, changeThreadEmoji,
  changeAdminStatus, addUserToGroup, removeUserFromGroup, changeGroupImage,
  deleteThread, deleteMessage, muteThread, changeArchivedStatus,
  handleMessageRequest, changeBlockedStatus, unsendMessage, markAsRead,
  markAsReadAll, markAsSeen, markAsDelivered). `searchForThread` also falls back
  to searching the account's known thread list.
- **Typing indicator**: `enableTypingIndicator` defaults on (metachat
  `config.json`); the indicator is a Lightspeed `label: 3` task published before
  the humanized delay. The root `config.json` `antiBan` flag is loaded into
  `globalOptions.antiBan`, which is what actually engages the delays / typing
  simulation / throttling in `extra/antiSuspension.js`.

- **Alert recipients** (`config.json` `NDH`, plus `god.uid`): the periodic
  notification digest (`includes/handle/handleNotification.js`) and the `god`
  activity logger (`modules/events/god.js`) both deliver to a configured UID,
  resolved through `utils/alertTarget.js`. Never hardcode a recipient (the old
  `god.js` used a literal `GOD_ID`, and `handleNotification.js` built
  `"${NDH[0]}@msgr"`); add admins to `NDH` instead. `god.js` also has to
  destructure `api` from its run args — without it every `api.*` call threw.
- **E2EE alert routing** (`utils/alertTarget.js`): when an alert recipient's
  inbox is end-to-end encrypted, a numeric send is silently dropped, so the
  helper routes through the Labyrinth bridge instead. It only ever uses a JID
  the account actually *learned* for that peer (`global._e2eeChatJids`, filled
  from `e2ee.js`'s `e2eeMessage` handler and from `handleThreadSync`), or an
  explicit `config.e2ee.alertJids[uid]` override — a constructed `uid:0@msgr`
  is not deliverable and the send hangs until timeout. The E2EE attempt is
  gated on the bridge actually being connected and is bounded by a 10s timeout
  that falls back to the numeric send, so an unreachable peer can never swallow
  an alert. E2EE DMs are only observable when they are 1:1 inboxes with the
  bot; a DM to a UID that has no thread with the bot is not deliverable by any
  path.

- **View-once send/receive** (`api.OnceView`, `!once`, `!once -s`): E2EE-only,
  and the bundled native lib must be rebuilt with `extra/viewonce-go.patch`. The
  patch does two things: it adds `viewOnce` to `SendE2EEImage/VideoOptions`
  (wrapping the media in `ConsumerApplication.ViewOnceMessage`), and it adds the
  missing `ConsumerApplication_Content_ViewOnceMessage` case to
  `extractE2EEMessage` so an *incoming* view-once photo/video is unwrapped to a
  real attachment flagged `Attachment.viewOnce` - without it the attachment list
  is empty and `!once -s` has nothing to show. `e2ee/e2ee.js` maps that flag to
  `isViewOnce` on both `event.attachments` and `messageReply.attachments`.
  The patch also fixes the reply path: `extractE2EEReplyTo` used to return only
  `messageId`/`senderId`/`text`, so the `replyTo` -> attachment fallback in
  `e2ee.js` (used when the in-memory attachment cache is empty, e.g. after a
  restart) was dead code. `ReplyTo` now carries the quoted media metadata
  (`type`, `mimeType`, `directPath`, `mediaKey`, `viewOnce`, ...) and
  `extractQuotedAttachment` unwraps a quoted `ViewOnceMessage`. The
  binaries in `extra/build/` are already patched, built from upstream `c0399a2`
  (v1.1.3 - same revision as the stock binaries, so the `Mx*` export list is
  byte-for-byte identical). Enable sending with `config.json` ->
  `e2ee.onceViewNativeSend` (read into `globalOptions.onceViewNativeSend`); with
  the flag off `OnceView.send` fails closed rather than silently sending a
  permanent photo. See `extra/VIEWONCE_BUILD.md` for the exact build recipe
  (Go >= 1.24; the DLL needs `mingw-w64` + `GOOS=windows` because
  `npm run build:go` only builds the host OS).
