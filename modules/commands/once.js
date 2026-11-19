"use strict";

// Thin loader — the command logic lives in includes/metachat/plugins/OnceView.js
//   !once     (reply to photo/video)      -> send as view-once
//   !once -s  (reply to view-once media)  -> bot shows it

module.exports.config = {
  name: "once",
  version: "2.0.0",
  hasPermssion: 0,
  credits: "rX",
  description: "Reply to a photo/video with !once to send it as view-once. Reply to a view-once media with !once -s to view it.",
  commandCategory: "general",
  usages: "[-s]  (reply to a photo/video)",
  cooldowns: 5,
};

module.exports.run = async function ({ api, event, args }) {
  if (!api.OnceView || typeof api.OnceView.command !== "function") {
    return api.sendMessage("⚠️ OnceView plugin load hoy nai.", event.threadID, event.messageID);
  }
  return api.OnceView.command({ event, args });
};
