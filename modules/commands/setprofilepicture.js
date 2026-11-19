"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

module.exports.config = {
  name: "setprofilepicture",
  version: "1.0.0",
  hasPermssion: 1, // bot admins only (main admin + level-1 admins)
  credits: "rX",
  description: "Change the bot's profile picture. Reply to a photo, attach one, or give a URL.",
  commandCategory: "system",
  usages: "<reply/attach a photo> | <image url>",
  cooldowns: 10,
  aliases: ["setpfp", "setpp", "setavatar", "pfp"],
};

function pickPhoto(event) {
  const from = [];
  if (event.messageReply && Array.isArray(event.messageReply.attachments)) {
    from.push(...event.messageReply.attachments);
  }
  if (Array.isArray(event.attachments)) from.push(...event.attachments);
  return from.find((a) => a && (a.type === "photo" || a.type === "image" || a.type === "sticker"));
}

async function resolveImageUrl(api, attachment) {
  if (!attachment) return null;
  if (attachment.isE2EE && !(attachment.url && /^https?:\/\//.test(attachment.url)) && typeof api.resolveE2EEAttachment === "function") {
    attachment = await api.resolveE2EEAttachment(attachment);
  }
  return attachment && attachment.url && /^https?:\/\//.test(attachment.url) ? attachment.url : null;
}

function download(url) {
  const axios = global.nodemodule["axios"];
  const tmpFile = path.join(os.tmpdir(), `pfp_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);
  return axios.get(url, { responseType: "stream", timeout: 60000 }).then((res) => {
    return new Promise((resolve, reject) => {
      const writer = fs.createWriteStream(tmpFile);
      res.data.pipe(writer);
      writer.on("finish", () => resolve(tmpFile));
      writer.on("error", reject);
      res.data.on("error", reject);
    });
  });
}

module.exports.run = async function ({ api, event, args }) {
  const { threadID, messageID } = event;

  if (typeof api.setProfilePicture !== "function") {
    return api.sendMessage("⚠️ setProfilePicture plugin is not loaded.", threadID, messageID);
  }

  const argText = (args || []).join(" ").trim();
  const attachment = pickPhoto(event);
  let url = argText && /^https?:\/\//i.test(argText) ? argText : null;

  if (!url && attachment) {
    try {
      url = await resolveImageUrl(api, attachment);
    } catch (err) {
      return api.sendMessage("⚠️ Could not read the attached image.", threadID, messageID);
    }
  }

  if (!url) {
    return api.sendMessage(
      "📷 Reply to a photo, attach one, or give an image URL.\nUsage: !setprofilepicture <reply/url>",
      threadID,
      messageID
    );
  }

  let tmpFile = null;
  let stream = null;
  try {
    tmpFile = await download(url);
    stream = fs.createReadStream(tmpFile);
    // If the plugin errors before consuming the stream (e.g. auth failure),
    // the stream is left unread and would emit an unhandled 'error' when the
    // temp file is removed below. Swallow it — the operation already failed.
    stream.on("error", () => { });
    await api.setProfilePicture(stream, "", null);
    return api.sendMessage("✅ Profile picture updated.", threadID, messageID);
  } catch (err) {
    const msg = err && (err.error || err.message) ? (err.error || err.message) : "unknown error";
    return api.sendMessage(`❌ Failed to update the profile picture: ${msg}`, threadID, messageID);
  } finally {
    if (stream) stream.destroy();
    if (tmpFile) fs.unlink(tmpFile, () => { });
  }
};
