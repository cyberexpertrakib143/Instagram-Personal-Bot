"use strict";
/**
 * alertTarget — shared resolver for bot alert/notification recipients.
 *
 * Alerts (the periodic notification digest, the `god` activity logger, …) are
 * addressed to a plain numeric Facebook UID. Some of those inboxes are
 * end-to-end encrypted (E2EE), and in that case a numeric send is silently
 * dropped by Facebook — the message only lands if it is routed through the
 * Labyrinth E2EE bridge with a real chat JID.
 *
 * We never *construct* a JID (an invented `uid:0@msgr` is not deliverable and
 * the send hangs until timeout). Instead we use a JID the account actually
 * observed for that peer, learned when they message the bot over E2EE:
 *
 *   1. `config.e2ee.alertJids[uid]` — an explicit operator override.
 *   2. `global._e2eeChatJids`      — learned JIDs, uid → JID (see e2ee.js).
 *
 * If neither is known we fall back to the numeric send, which is what a
 * non-encrypted inbox needs anyway. When a learned JID exists the E2EE send is
 * attempted with a bounded timeout and falls back to numeric on failure, so an
 * unreachable E2EE peer can never swallow an alert.
 */

const E2EE_SEND_TIMEOUT_MS = 10000;

function _norm(uid) {
  return String(uid == null ? "" : uid).replace(/\D/g, "");
}

function _learnedJid(uid) {
  const id = _norm(uid);
  if (!id) return null;
  const map = global._e2eeChatJids;
  if (map && typeof map.get === "function") {
    const jid = map.get(id);
    if (jid && String(jid).includes("@")) return String(jid);
  }
  return null;
}

function _configuredJid(uid) {
  const id = _norm(uid);
  if (!id) return null;
  const cfg = (global.config && global.config.e2ee && global.config.e2ee.alertJids) || {};
  const jid = cfg[id];
  return jid && String(jid).includes("@") ? String(jid) : null;
}

/** Resolve the best known chat JID for a recipient UID, or null. */
function resolveJid(uid) {
  return _configuredJid(uid) || _learnedJid(uid) || null;
}

/** True when a recipient is known to be reachable over E2EE. */
function isE2EE(uid) {
  return !!resolveJid(uid);
}

/** The live E2EE bridge, if the library has connected one, else null. */
function _bridge(api) {
  try {
    if (api && typeof api.getE2EEBridge === "function") {
      const b = api.getE2EEBridge();
      if (b) return b;
    }
  } catch (_) {}
  return (global.GoatBot && global.GoatBot._e2eeBridge) || null;
}

/** True when the E2EE bridge exists and reports itself connected/ready. */
function _bridgeReady(bridge) {
  if (!bridge) return false;
  try {
    if (typeof bridge.isReady === "function") return !!bridge.isReady();
  } catch (_) {}
  return !!(bridge._e2eeConnected || (bridge.getState && bridge.getState().fullyReady));
}

/**
 * Send `message` to a recipient UID, routing over the E2EE bridge when a JID
 * is known for that peer and falling back to the numeric send otherwise.
 * `api.sendMessage` already routes a JID threadID through the bridge, so this
 * works for both the text and the callback styles.
 *
 * E2EE is only attempted when the bridge is actually connected, and the send
 * is bounded: an unreachable peer can otherwise hang indefinitely. On any
 * failure — or after E2EE_SEND_TIMEOUT_MS — the message is re-sent numerically
 * (which is also the correct path for a non-encrypted inbox). The returned
 * promise settles on whichever path wins, so callers never await a hung bridge.
 */
function sendAlert(api, uid, message, callback) {
  const id = _norm(uid);
  const done = typeof callback === "function" ? callback : function () {};
  if (!id) {
    const err = new Error("alertTarget: empty recipient uid");
    done(err);
    return Promise.reject(err);
  }

  const jid = resolveJid(id);
  const bridge = _bridge(api);
  if (!jid || !_bridgeReady(bridge)) {
    return Promise.resolve(api.sendMessage(message, id, done));
  }

  return new Promise(function (resolve) {
    let settled = false;
    let timer = null;

    function settle(err, res) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      done(err, res);
      resolve(err ? { ok: false, error: err, viaE2EE: false } : res);
    }

    function fallback() {
      Promise.resolve(api.sendMessage(message, id))
        .then(function (res) { settle(null, res); })
        .catch(function (err) { settle(err); });
    }

    timer = setTimeout(fallback, E2EE_SEND_TIMEOUT_MS);

    Promise.resolve(api.sendMessage(message, jid))
      .then(function (res) { settle(null, res); })
      // A prompt E2EE failure falls back immediately; a hang is caught by the
      // timer above. Either way the numeric send is the safety net.
      .catch(fallback);
  });
}

/**
 * The recipient(s) an alert should be delivered to, in priority order:
 * an explicit `configured` value, then `config.NDH` (notification recipients).
 * Returns the first usable UID, or null.
 */
function primaryRecipient(configured) {
  const candidates = [];
  if (configured) candidates.push(configured);
  const ndh = (global.config && global.config.NDH) || [];
  for (const u of ndh) candidates.push(u);
  for (const c of candidates) {
    const id = _norm(c);
    if (id) return id;
  }
  return null;
}

module.exports = {
  resolveJid,
  isE2EE,
  sendAlert,
  primaryRecipient,
  E2EE_SEND_TIMEOUT_MS
};
