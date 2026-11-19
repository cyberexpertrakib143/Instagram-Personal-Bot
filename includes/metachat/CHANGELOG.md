# CHANGELOG

All notable changes to this project will be documented in this file.

## [Unreleased] - 2026-11-15
### Fixed
- **`searchMusic` returned "no songs" on a healthy session**: Facebook rotates
  the RelayModern persisted queries the composer uses. The single hard-coded
  `StoriesCreateMusicSelectorMainPageQuery` doc_id began answering with a
  well-formed but EMPTY connection (HTTP 200, `edges: []`,
  `has_next_page: true`), so `!music` reported that no track matched even though
  the session was valid. `searchMusic` now tries an ordered list of known
  catalogue queries (`StoriesCreateMusicSelectorMainPageQuery`, then the
  `useMWInboxTrayMusicNoteTypeaheadDataSourceQuery` typeahead) and falls through
  on an empty result. Parsing is also liberal: it reads the documented
  `items.edges[].node.item` / `sub_items` shape, then deep-scans the data tree for
  anything shaped like an `AudioAsset`, and accepts both the main-catalogue field
  names (`title` / `display_artist`) and the typeahead ones (`display_title` /
  `display_subtitle`, `song_id`). A hard failure on one query no longer masks a
  working fallback.

## [Unreleased] - 2026-11-13
### Fixed
- **Background appstate write could destroy a good session**: `listenMqtt`'s
  `persistAppStateIfConfigured` (used by the session keeper, the 3h proactive
  refresh and every reconnect) wrote the freshly-exported appstate to disk
  unconditionally. When Facebook invalidates the session the export comes back
  without `c_user`/`xs`, so persisting it wiped the only copy of the
  credentials and every later restart failed to log in — the "random logout".
  It now refuses to write a session-less export, matching the guard `main.js`
  already had.
- **Reconnect request storm**: every dropped socket retried on a flat 1s delay.
  While Facebook refuses the socket each retry re-runs `getSeqID` (a GraphQL
  login check), so a sustained outage looked like a burst of new logins — which
  is what Facebook reacts to by invalidating the session. Reconnects now back
  off exponentially (1s → 60s, stored on `ctx`) and reset once a session is
  re-validated.

- **`sendMessage` reported success on a rejected send**: `publishLsRequestWithAck`
  treated any `/ls_resp` for the request as success and returned
  `{ threadID: null, messageID: null }`. When the server actually rejects the
  send it answers with a `markOptimisticMessageFailed` step (e.g.
  `"Couldn't send."`) — the message never appears, but the caller saw a resolved
  promise. The ack is now scanned for that step and the send rejects with a real
  error (`err.lsFailure = true`); `sendMessage` then falls back to the legacy
  HTTP path or surfaces the failure instead of hiding it. A *missing* ack still
  resolves (the effect-preserving MQTT path must not fall back to HTTP).
- **Stuck "logged out" after a transient auth error**: `getSeqID` sets
  `ctx.loggedIn = false` on an auth-looking error, but nothing ever set it back
  `true`, so the session keeper, the 3h proactive refresh and the 45-min
  heartbeat all became permanent no-ops (each guards on `ctx.loggedIn`) and the
  bot looked logged out until a full process restart. A successful `getSeqID`
  (GraphQL returned a `sync_sequence_id` — proof the session is valid) now
  restores `ctx.loggedIn = true`.

## [Unreleased] - 2026-10-24
### Fixed
- **View-once send was unusable (fails closed)**: the bundled native lib had no
  `viewOnce` option, so `api.OnceView.send` refused every request. The library
  in `extra/build/` was rebuilt with `extra/viewonce-go.patch` from upstream
  `c0399a2` (v1.1.3 - the same revision as the shipped binaries, so the `Mx*`
  export list is unchanged); `SendE2EEImage/Video` now wrap the media in
  `ConsumerApplication.ViewOnceMessage` when `viewOnce` is true. Enabled via
  `config.json` -> `e2ee.onceViewNativeSend` (read into
  `globalOptions.onceViewNativeSend`). `OnceView.send` still fails closed if the
  flag is off, so an old binary can never silently send a permanent photo.
- **`!once -s` had nothing to show**: the native bridge's incoming-message parser
  had no case for `ConsumerApplication_Content_ViewOnceMessage`, so a received
  view-once photo/video produced **zero** attachments - the media was invisible
  to JS and `track()` never cached it. `extractE2EEMessage` now unwraps
  `ViewOnceMessage -> Image/VideoMessage` and flags the attachment with a new
  `Attachment.viewOnce` field; `e2ee/e2ee.js` maps it to `isViewOnce` on both
  `event.attachments` and `messageReply.attachments`. Covered by a Go test that
  fails (0 attachments) without the parser case.
- **`!once -s` broke after a restart**: `e2ee/e2ee.js` has a fallback that
  rebuilds the quoted media from `replyTo` when the in-memory attachment cache
  is empty, but the native bridge only ever sent `messageId` / `senderId` /
  `text` on `ReplyTo` - so the fallback was dead code and a reply to a view-once
  photo reported "kono photo/video paoa jayni". `extractE2EEReplyTo` now decodes
  the quoted payload (including a nested `ViewOnceMessage`) and `ReplyTo`
  carries the media metadata (`type`, `mimeType`, `directPath`, `mediaKey`,
  `viewOnce`, ...). Covered by Go tests that fail with 0 media fields without
  the change, plus a JS test that drives the real `_mapMsg`.

## [Unreleased] - 2026-10-06
### Added
- **`plugins/OnceView.js`** (`api.OnceView`): view-once media support. `track`
  / `onReceived` cache flagged media to `cache/onceview/` as it arrives
  (30 min TTL), `show` replays it into the same thread only, `send` is
  fail-closed because the native lib has no `viewOnce` send option (a plain
  send would be a normal photo). `listen.js` calls `track` for every message.
- **View-once native send**: `extra/lib/index.mjs` (`sendE2EEImage/Video`) and
  `e2ee/e2ee.js` (`sendMedia`) forward a `viewOnce` option (and skip the local
  media cache for it). Needs the rebuilt native lib: see `extra/viewonce-go.patch`
  and `extra/VIEWONCE_BUILD.md`. `onceViewNativeSend` stays off until then.
- **Learned E2EE chat-JID registry** (`global._e2eeChatJids`, uid to JID):
  every E2EE message the bridge delivers now records the real chat JID for its
  numeric peer, and `handleThreadSync` does the same when it lists E2EE
  threads. `utils/alertTarget.js` uses this (or an explicit
  `config.e2ee.alertJids[uid]`) to route bot alerts - the notification digest
  and the `god` logger - to a peer whose inbox is E2EE, where a numeric send is
  silently dropped. A JID is never constructed: an invented `uid:0@msgr` is not
  deliverable and the send just hangs.

### Fixed
- **Dead legacy HTTP endpoints retired by Facebook**: the `messaging/*` and
  `ajax/mercury/*` handlers that most thread-mutation plugins called now answer
  404 (or a non-JSON body), so `parseAndCheckLogin` threw and every group action
  failed. These plugins now build the same Lightspeed task the Messenger web
  client sends and publish it over MQTT through the new shared
  `includes/metachat/lsRequest.js` helper: `setTitle` (32), `changeNickname`
  (44), `changeThreadEmoji` (100003), `changeAdminStatus` (25), `addUserToGroup`
  (23), `removeUserFromGroup` (140), `changeGroupImage` (37), `deleteThread`
  (146), `deleteMessage` (33), `muteThread` (144), `changeArchivedStatus` (146),
  `handleMessageRequest` (66 / 146), `changeBlockedStatus` (334). Verified live
  against a real account: every task is acked on `/ls_resp` and the server
  applies it (thread name/emoji/mute/archive round-tripped).
- **`unsendMessage` / `markAsSeen` / `markAsReadAll` / `markAsDelivered`** used
  retired endpoints too. `unsendMessage` now routes through the Lightspeed
  delete task (E2EE unsends still go through the bridge), `markAsSeen` /
  `markAsReadAll` walk the inbox with `markAsRead`, and `markAsDelivered`
  resolves immediately (delivery receipts ride the MQTT connection now).

### Changed
- **Typing indicator was never actually shown**: `sendMessage` / `OldMessage`
  computed a humanized delay but hard-coded `showTyping = false` in every
  branch, so the bot sent replies with no typing cue. The indicator is now
  published before the delay (and stopped after), and `enableTypingIndicator`
  defaults to on.
- **`antiBan` now honors config**: the root `config.json` `antiBan` flag is
  loaded into `globalOptions`, so the humanized delays, typing simulation and
  volume throttling in `extra/antiSuspension.js` actually engage. Defaulted to
  `true`, and `autoMarkDelivery` enabled so the account behaves like the web
  client.

## [Unreleased] - 2026-10-04
### Fixed
- **Real-browser appstate dropped path-scoped cookies on re-export**: a browser
  export contains cookies whose path is not `/` (e.g. the device-based login
  cookies under `/login/device-based/`). `utils.getAppState` read the jar with
  path matching, so those cookies were silently omitted when the appstate was
  written back to disk. It now reads every path (`{ allPaths: true }`) and
  de-dupes by key+domain+path, and only facebook.com cookies are exported (the
  runtime's `.messenger.com` mirrors are internal and were bloating the file).
- **Appstate loading used the wrong domain/cookie shape**: `loginHelper` forced
  every cookie onto `www.facebook.com` (merging host-only and `.facebook.com`
  cookies) and serialised `expires` in a format tough-cookie could not parse.
  Cookies are now set with their exact exported domain/path and a robust
  `expires` (number, ISO string, or RFC-1123).
- **MQTT listener could open several chat sockets at once (looked like a
  logout / led to account lock)**: `getSeqID` is now single-flight (retries stay
  in one chain), `refreshSessionAndReconnect` is coalesced, and `stopListening`
  marks the listener stopped so a late `error`/`close` can't resurrect it. A
  successful `getSeqID` clears `syncToken` so the next connect uses
  `messenger_sync_create_queue` with a fresh `initial_titan_sequence_id`.
- **WebSocket `Host` header was hard-coded** to `edge-chat.facebook.com` even
  when the endpoint from the page used a different edge host; it now follows
  the endpoint URL.
- **Host process restarted on every listener error**: `listenerCallback`
  treated any error (including a single unparseable message) as fatal and
  called `process.exit(1)`. Only genuine auth errors restart now; parse errors
  and transient socket errors are handled by the listener's own reconnect.
### Changed
- **`sendMessage` option surface trimmed**: only `textEffect` (alias/name or
  numeric id) and `power_up_style` (raw enum id) are accepted for effects.
  The old `text_effect`, `text_effect_id`, `textEffectId`, `textEffectID`,
  `effect`, `effect_id`, `effectID`, `text_effect_name`, `effectName`,
  `effect_name`, `powerupStyle`, `powerup_style`, `powerUpStyle` aliases were
  accepted-but-ignored and are now rejected, as are the unimplemented `url`,
  `tags`, `buttons` and `call_to_actions` props. `OldMessage`,
  `sendMessageMqtt` and `avatarEffect` were trimmed to match.
### Added
- **`api.setProfilePicture(image, caption, timestamp, callback)`** and the
  `!setprofilepicture` command (`setpfp`, `setpp`, `setavatar`, `pfp`): change
  the bot's own profile picture. The plugin accepts a readable stream, a local
  path, or an http(s) URL, uploads it to `/profile/picture/upload/` and then
  runs `ProfileCometProfilePictureSetMutation` against the returned photo id —
  the same flow as `changeAvatar`, exposed under a clearer name. The command
  takes the image from a replied-to/attached photo, a URL argument, or an E2EE
  attachment (decrypted via `api.resolveE2EEAttachment`), and is bot-admin only
  (`hasPermssion: 1`). Covered by `Test/test-setProfilePicture.js`.

## [Unreleased] - 2026-10-03
### Added
- **`api.bumpMessage(messageID, threadID, options, callback)`**: bump an
  existing message to the top of a chat. On the wire a bump is just a reply
  with `reply_type: 1` (`EntMessageReplyType.BUMP`), so the plugin publishes a
  normal Lightspeed send task whose `reply_metadata` points at the target
  message (`reply_source_id`) — verified against the Messenger web bundle
  (`MAWReplyBuilder_Message` / `MAWCreateOptimisticSecureMessage`). The text is
  copied from the target message unless overridden. Bumps go out over MQTT
  only; the legacy HTTP endpoint drops `reply_metadata`. Defaults (enabled,
  custom text, self-bump text, notify) live in `bumpMessage.json`. E2EE JIDs
  (`@`) are not supported; the `/ls_req` envelope must carry its top-level
  `payload` as a JSON *string* (a nested object is silently dropped, so no
  `/ls_resp` ack arrives).
- **`!bump` command** (`modules/commands/bump.js`): reply to any message with
  `!bump` to bump it. Admins can toggle it (`!bump on|off`) and override the
  text (`!bump text <t>`, `!bump selftext <t>`).
### Changed
- **Avatar effects use a bundled GIF uploaded per send**: avatar effects
  (1000-1003) previously generated the animated attachment at runtime from the
  sender's profile photo. The artwork now ships in the repo
  (`includes/metachat/effact/avatar_love.gif`) and is uploaded to Facebook on
  every send so each message carries a fresh attachment id next to
  `power_up_style`. The upload id is not cached â€” a stale id cannot be reused
  across sends. The canvas/gifwrap renderer is kept only as a fallback for
  avatar effects that have no on-disk file. Text effects (1-9) are unchanged.

## [Unreleased] - 2026-10-02
### Fixed
- **Avatar effects arrived as plain text (missing GIF)**: text effects (1-9)
  render from `power_up_style` alone, but avatar effects (1000-1003) only
  render when the message also carries an animated image â€” verified against the
  raw `/t_ms` delta, which stores `p.style.asLong = 1000` yet the client has
  nothing to draw. `sendMessage` now builds a short avatar-effect GIF (the
  sender's profile photo with an emotion overlay, via `@napi-rs/canvas` +
  `gifwrap`), uploads it and attaches it to the same message, so the effect
  renders instead of falling back to text. New `includes/metachat/avatarEffect.js`.
- **Effects arrived as plain text over MQTT**: the `/ls_resp` ack window was
  treated as a hard requirement, so any send that didn't receive a matching ack
  within 15s rejected and `api.sendMessage` silently fell back to the legacy
  HTTP endpoint â€” which drops `power_up_style`, delivering the message with no
  effect. A successful publish now counts as the send confirmation and the ack
  window (2s) is only used to opportunistically recover the real message id, so
  an effect send no longer downgrades to plain text just because the ack was
  missing.
- **Effect id sent as a string**: `power_up_style` was serialised as a quoted
  string (`"1000"`). The field is an int64 enum â€” the web client sends it via
  `LSIntEnum.ofNumber` and Messenger.TS via the numeric `Effect[...]` value â€”
  so it now goes out as a JSON number. Combined with the ack fallback above,
  this is why an effect send could arrive as plain text; avatar effects
  (`avatar_love` = 1000, â€¦) are the most visible case.

## [Unreleased] - 2026-10-01
### Fixed
- **Reactions silently dropped (duplicate guard collision)**: a reaction event
  carries the *target* message's id in `messageID`, so the `type|thread|messageID`
  dedupe key collided with the original message event and with every other
  reaction to that message â€” reactions were being discarded as "duplicates".
  Reaction keys now include the reactor and the emoji (`extra/monitor/eventGuard.js`).
- **MQTT reconnect storm / apparent logout**: every path into a fresh connection
  now tears the previous client down first (`detachAndEnd`), removing its
  listeners *before* `end()` so the old socket can't schedule its own reconnect.
  Reconnect scheduling is single-flight (`ctx._reconnectTimer`), and the proactive
  3h refresh + 45-minute silent heartbeat use the same safe teardown.
  `stopListening()` also detaches listeners before ending.
- **`api._ctx` exposed** so the host process can check live connection state.

## [Unreleased] - 2026-09-30
### Fixed
- **Effects never rendered (root cause)**: text effects were being written to a
  `text_effect_id` task field that does not exist in Facebook's Lightspeed
  payload, so Meta silently ignored it and the message arrived as plain text.
  Every effect is now written to the real `power_up_style` field, whose value is
  the `MessagePowerUp` enum id (`LOVE=1, GIFT_WRAP=2, CELEBRATION=3, FIRE=4,
  HALLOWEEN=5, NOM_NOM_DASH=6, NEW_YEARS=7, VALENTINES_DAY=8, ANTI_VALENTINES=9,
  AVATAR_LOVE=1000 â€¦ AVATAR_CRY=1003`). Verified against the Messenger web
  bundle, the `mautrix/meta` `Messenger.Effect` enum and `beer-psi/messenger-dumper`.
- **Effect id mapping**: `fire`/`flame`/`hot` map to `4` and
  `celebration`/`confetti`/`party` to `3`, matching the enum. The bogus
  `sparkles`/`star` â†’ `"5"` mapping was removed (`5` is `HALLOWEEN`); those
  names now resolve to nothing instead of sending the wrong effect. New names
  `halloween` (5), `nom_nom_dash` (6), `new_years` (7), `valentines_day` (8)
  and `anti_valentines` (9) are supported.
- **Effect field never left the process**: `resolveEffect` now returns `null`
  for unknown names instead of passing the raw string through, so a typo no
  longer sends a garbage `power_up_style` value.

### Added
- **Avatar Message Effects**: `api.sendMessage` / `api.sendMessageMqtt` / `api.OldMessage` now accept the Messenger avatar effects `avatar_love` (1000), `avatar_angry` / `avatar_anger` (1001), `avatar_laugh` (1002) and `avatar_cry` (1003). These render the sender's avatar with an emotion and are sent through the MQTT task payload field `power_up_style` â€” the same field Messenger's own web client uses. Raw numeric ids are passed straight through in `power_up_style`.
- **`tryeff avatars`**: New sub-command on the `tryeff` effect tester that sends all four avatar effects and reports which payload field each one landed in. `tryeff list` now prints both the text-effect and avatar-effect tables, and the `aliases` report verifies the correct field for every alias case.
- **`uptime` command** (`modules/commands/uptime.js`, aliases `up` / `runtime` / `sysinfo`): posts a framed status card with bot uptime (session + accumulated from `config.UPTIME`), round-trip latency, host/OS/Node/CPU details, live load, RAM and V8 heap gauges, and bot metadata (version, prefix, loaded command count, MQTT region/connection). Each reply rides a randomly chosen avatar effect (`avatar_love` / `avatar_angry` / `avatar_laugh` / `avatar_cry`) via `power_up_style`, and silently falls back to a plain-text send if the effect send fails.

## [Unreleased] - 2026-08-22
### Added
- **Duplicate Event Guard (`extra/monitor/eventGuard.js`)**: Facebook sometimes delivers the same MQTT event (same `threadID` + `messageID`) 2â€“3 times in quick succession. A TTL-based (60s) in-memory guard now wraps the `listenMqtt` callback â€” the first occurrence is processed, every subsequent duplicate is skipped and logged with a red `[ MARI -FCA ]` frame. A periodic cleanup timer keeps memory bounded.
- **`[ MARI -FCA ]` Styled Memory Monitor (`extra/monitor/mariLogger.js`)**: New shared console logger that prints a colored `[ MARI -FCA ]` frame (bright green when normal, bright red on overload) with uncolored message text. Used by the memory monitor and the duplicate-event guard for consistent styling.

### Changed
- **Memory Monitor Output (`extra/monitor/memoryUsage.js`)**: Replaced the old magenta `[MemoryUsage]` lines with `[ MARI -FCA ] hh:mm:ss, d/m/yyyy - Memory usage: X.XX% | FCA Heap: X.XX% | Hosting: X.XX%`. The frame is green while usage is normal and turns red once FCA heap or hosting load reaches 90%, which still triggers automatic cache cleanup via `extra/monitor/cacheCleaner.js`.
- **Monitor Interval**: Default reporting interval reduced from 5 minutes to 1 minute.

### Fixed
- **Memory Monitor Never Started (`index.js`)**: `require('./extra/monitor/memoryUsage')` returns a factory function, but the return value was being destructured directly â€” so `startMonitoring` was `undefined` and the monitor silently never ran (the error was swallowed by a `try/catch`). The factory is now invoked correctly and the monitor starts right after login.

> **Note:** Versions between 1.2.31 and 1.6.5 were released without changelog entries. This file documents changes going forward.

## [1.2.31] - 2026-08-19
### Fixed
- **Post Reaction**: Fixed `setPostReaction` failing to apply reactions correctly on posts.

## [1.2.30] - 2026-07-25
### Fixed
- **Version Comparison**: Fixed a critical bug in version comparison inside the auto-updater (`checkUpdate.js`) that returned invalid results on non-numeric version suffixes (e.g., `1.2.3-beta.1` vs `1.2.2` returning as equal due to `NaN`).
- **NPM Registry 404 Handling**: Resolved issues where unpublished/local packages caused update check failures and threw crash-worthy errors. Handled NPM registry 404 responses gracefully with user-friendly warnings.
- **Changelog Retrieval URL**: Corrected the raw GitHub repository URL to point directly to the main repository (`https://github.com/abdullahrx07/Maria-fca`) instead of outdated fork sources.

### Added
- **Configurable Auto Update**: Implemented a custom, configurable `autoUpdate` option (`options.autoUpdate = true/false`) during the `login()` sequence, allowing developers to disable automatic library updates and process restarts.
- **Dynamic Package Name Resolution**: Enhanced `checkUpdate` to dynamically resolve the package name from `package.json` rather than hardcoding `'xdi-fca'`, providing complete out-of-the-box support for forks and renamed versions.
- **Section-by-Section Dependency Update**: Upgraded user `package.json` updater to search and replace dependency versions across all sections (`dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies`).

## [1.2.29] - 2026-07-20
### Added
- **E2EE Bridge Integration**: Exposed `api.connectE2EE` and `api.getE2EEDeviceData` for seamless and robust native Labyrinth E2EE connection management.
- **Silent Attachment Hosting**: Implemented a multi-provider silent image uploader leveraging ImgBB (fallback to ImageKit) to dynamically host decrypted files.

## [1.2.28] - 2026-07-15
### Fixed
- **Listener Crashes**: Resolved automatic logout, disconnection, and fatal crash loops in the `listenMqtt` protocol listener.
- **Decrypted Media Cache**: Decoupled decrypted media buffers from transient memory, establishing a structured local HTTP caching server on dynamic ports.
