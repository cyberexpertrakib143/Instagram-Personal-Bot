"use strict";

// showOnceViewAttachment — reply to a "view once" photo/video with `!oncesh`
// and the bot re-uploads the cached media back into the thread.
//
// Messenger delivers view-once media over the same MQTT delta as a normal
// attachment, but the media URL is only valid for a short window and the media
// itself is gone once opened. So as soon as a message arrives we remember its
// attachment metadata, and for anything flagged view-once we download the bytes
// to disk immediately (the URL expires). `!oncesh` then serves that local copy.
//
// E2EE threads are handled by the Labyrinth bridge: incoming encrypted media is
// already decrypted to a local http URL by `includes/metachat/e2ee/e2ee.js`
// before it reaches us, and a synthetic `replyTo` attachment is rebuilt there
// too. `api.resolveE2EEAttachment` is used as a final fallback.

const fs = require("fs");
const path = require("path");
const axios = require("axios");

const CACHE_DIR = path.join(__dirname, "cache", "onceview");
const TTL_MS = 30 * 60 * 1000; // 30 minutes, same window the rest of the bot uses
const MAX_ENTRIES = 300;

// messageID -> { atts: [{ type, localPath?, url?, mimeType?, filename? }], expiry }
global._showOnceAttachCache = global._showOnceAttachCache || new Map();

const MEDIA_TYPES = new Set(["photo", "video", "animated_image", "audio", "sticker"]);

const EXT_MIME = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", bmp: "image/bmp",
  mp4: "video/mp4", mov: "video/quicktime", avi: "video/x-avi", mkv: "video/x-matroska",
  webm: "video/webm",
  mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac",
};
const MIME_EXT = {
  "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "video/x-matroska": "mkv",
  "audio/mpeg": "mp3", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/wav": "wav",
};

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

// A view-once message can be flagged in more than one place depending on the
// path it arrived through (native E2EE bridge, MQTT delta, reply metadata) and
// different builds spell the field differently — check all of them.
function isViewOnce(event, att) {
  if (att) {
    if (att.isViewOnce || att.viewOnce || att.is_view_once || att.view_once || att.isOnce) return true;
  }
  if (event) {
    if (event.isViewOnce || event.viewOnce || event.is_view_once || event.isOnce) return true;
    const t = String(event.type || "");
    if (/view_?once|ephemeral|_once$/i.test(t)) return true;
  }
  return false;
}

function extFromAtt(att) {
  if (att && att.mimeType && MIME_EXT[String(att.mimeType).toLowerCase()]) {
    return MIME_EXT[String(att.mimeType).toLowerCase()];
  }
  const p = String((att && (att.filename || att.path || att.fileName)) || "").split(".").pop().toLowerCase();
  if (p && /^[a-z0-9]{2,5}$/.test(p)) return p;
  if (!att) return "bin";
  if (att.type === "photo" || att.type === "animated_image") return "jpg";
  if (att.type === "video") return "mp4";
  if (att.type === "audio") return "ogg";
  if (att.type === "sticker") return "webp";
  return "bin";
}

async function downloadToDisk(url, ext) {
  ensureCacheDir();
  const name = Date.now() + "_" + Math.random().toString(36).slice(2, 10) + "." + ext;
  const dest = path.join(CACHE_DIR, name);
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: 30000 });
  fs.writeFileSync(dest, Buffer.from(res.data));
  return dest;
}

function pruneCache() {
  const now = Date.now();
  for (const [key, entry] of global._showOnceAttachCache) {
    if (entry.expiry < now) global._showOnceAttachCache.delete(key);
  }
  // Bound memory: drop the oldest entries once over the cap.
  while (global._showOnceAttachCache.size > MAX_ENTRIES) {
    const oldest = global._showOnceAttachCache.keys().next().value;
    global._showOnceAttachCache.delete(oldest);
  }
}

// Resolve one attachment to a local file path, downloading if necessary.
// Returns null when there is no usable source.
async function materialize(att, api) {
  if (!att) return null;
  if (att.localPath && fs.existsSync(att.localPath)) return att.localPath;

  // E2EE attachments without a plain URL need decrypting before download.
  if (att.isE2EE && !(att.url && /^https?:\/\//.test(att.url)) && typeof api.resolveE2EEAttachment === "function") {
    att = await api.resolveE2EEAttachment(att);
  }
  const url = att && att.url;
  if (!url || !/^https?:\/\//.test(url)) return null;
  try {
    return await downloadToDisk(url, extFromAtt(att));
  } catch (_) {
    return null;
  }
}

module.exports.config = {
  name: "oncesh",
  version: "1.0.0",
  hasPermssion: 0,
  credits: "Mirai",
  description: "View-once image/video replay — reply to a view-once (or any photo/video) with !oncesh and the bot resends it from cache",
  commandCategory: "general",
  usages: "[reply to a view-once photo/video]",
  cooldowns: 3,
  aliases: ["showonce", "viewonce", "vv"],
};

// ── Cache attachments as messages arrive ──────────────────────────────────────
// Metadata is stored for every media message (cheap, in memory). The bytes are
// downloaded eagerly only for view-once media, whose URL expires fast.
module.exports.handleEvent = async function ({ event, api }) {
  try {
    pruneCache();
    const atts = Array.isArray(event.attachments) ? event.attachments : [];
    const media = atts.filter((a) => a && MEDIA_TYPES.has(a.type));
    if (!media.length) return;
    if (!event.messageID) return;

    const once = isViewOnce(event, media[0]);
    const record = { atts: [], expiry: Date.now() + TTL_MS };

    for (const att of media) {
      const item = {
        type: att.type,
        url: att.url,
        mimeType: att.mimeType || EXT_MIME[extFromAtt(att)],
        filename: att.filename || att.fileName,
      };
      if (once) {
        const local = await materialize(att, api);
        if (local) item.localPath = local;
      }
      record.atts.push(item);
    }
    global._showOnceAttachCache.set(String(event.messageID), record);
  } catch (_) {
    // Never let a cache miss break event dispatch.
  }
};

// ── !oncesh ───────────────────────────────────────────────────────────────────
module.exports.run = async function ({ api, event }) {
  const { threadID, messageID, messageReply } = event;

  if (!messageReply) {
    return api.sendMessage(
      "📸 View-once media replay করতে হলে যেই once-view photo/video-তে reply করবেন, সেটাতে reply দিয়ে `!oncesh` লিখুন।",
      threadID,
      messageID
    );
  }

  const targetID = String(messageReply.messageID || "");
  const candidates = [];

  // 1) Media we cached when the original message arrived.
  const cached = targetID ? global._showOnceAttachCache.get(targetID) : null;
  if (cached && cached.expiry >= Date.now()) {
    for (const a of cached.atts) candidates.push(a);
  }
  // 2) Media the dispatcher recovered for the reply (normal + resolved E2EE).
  for (const a of (messageReply.attachments || [])) {
    if (a && MEDIA_TYPES.has(a.type)) candidates.push(a);
  }

  if (!candidates.length) {
    return api.sendMessage(
      "⚠️ এই message-এ কোনো photo/video পাওয়া যাইনি — শুধু once-view image/video-তে reply করে `!oncesh` দিন।",
      threadID,
      messageID
    );
  }

  const streams = [];
  for (const att of candidates) {
    const filePath = await materialize(att, api);
    if (filePath) streams.push(fs.createReadStream(filePath));
  }

  if (!streams.length) {
    return api.sendMessage(
      "⚠️ Media-টা আর পাওয়া যাচ্ছে না (once-view media expire হয়ে গেছে)।",
      threadID,
      messageID
    );
  }

  return api.sendMessage(
    { body: "📸 Once-view media", attachment: streams },
    threadID,
    messageID,
    () => {
      // The files stay in the disk cache for the TTL; streams can be closed now.
      streams.forEach((s) => { try { s.close && s.close(); } catch (_) {} });
    }
  );
};
