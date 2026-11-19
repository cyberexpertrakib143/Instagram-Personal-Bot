module.exports.config = {
  name: "bump",
  version: "1.0.1",
  hasPermssion: 0,
  credits: "rX",
  description: "Bump a message — reply to any message with !bump to bring it to the top of the chat",
  commandCategory: "general",
  usages: "[on|off|text <text>|selftext <text>]",
  cooldowns: 3,
};

module.exports.run = async function ({ api, event, args }) {
  const { threadID, messageID, senderID, messageReply } = event;

  const plugin = typeof api.bumpMessage === "function" ? api.bumpMessage : null;
  if (!plugin || typeof plugin.getConfig !== "function" || typeof plugin.setConfig !== "function") {
    return api.sendMessage("⚠️ Bump plugin is not loaded.", threadID, messageID);
  }

  const adminList = (global.config && (global.config.ADMINBOT || global.config.adminBot)) || [];
  const isBotAdmin = adminList.map(String).includes(String(senderID));
  const sub = (args[0] || "").toLowerCase();

  // ── Admin toggle: !bump on / !bump off ─────────────────────────────────────
  if (sub === "on" || sub === "off") {
    if (!isBotAdmin) {
      return api.sendMessage("⛔ Only bot admins can turn bump on/off.", threadID, messageID);
    }
    const cfg = plugin.getConfig();
    cfg.enabled = sub === "on";
    plugin.setConfig(cfg);
    return api.sendMessage(`✅ Bump is now ${cfg.enabled ? "ON 🟢" : "OFF 🔴"}`, threadID, messageID);
  }

  // ── Admin text override: !bump text <text> ─────────────────────────────────
  if (sub === "text") {
    if (!isBotAdmin) {
      return api.sendMessage("⛔ Only bot admins can change the bump text.", threadID, messageID);
    }
    const cfg = plugin.getConfig();
    cfg.text = args.slice(1).join(" ").trim();
    plugin.setConfig(cfg);
    return api.sendMessage(
      cfg.text
        ? `✅ Bump text set to:\n${cfg.text}`
        : "✅ Bump text cleared — the original message text will be used.",
      threadID,
      messageID
    );
  }

  // ── Admin selftext override: !bump selftext <text> ─────────────────────────
  if (sub === "selftext") {
    if (!isBotAdmin) {
      return api.sendMessage("⛔ Only bot admins can change the self-bump text.", threadID, messageID);
    }
    const cfg = plugin.getConfig();
    cfg.selftext = args.slice(1).join(" ").trim();
    plugin.setConfig(cfg);
    return api.sendMessage(
      cfg.selftext
        ? `✅ Self-bump text set to:\n${cfg.selftext}`
        : "✅ Self-bump text cleared.",
      threadID,
      messageID
    );
  }

  // ── Main: bump a replied-to message ────────────────────────────────────────
  if (!messageReply) {
    return api.sendMessage(
      "📌 Reply to the message you want to bump, then type !bump.",
      threadID,
      messageID
    );
  }

  const cfg = plugin.getConfig();
  if (!cfg.enabled) {
    return api.sendMessage("🔴 Bump is currently OFF.", threadID, messageID);
  }

  const targetID = messageReply.messageID;
  const isSelf = String(messageReply.senderID) === String(api.getCurrentUserID());

  let text = cfg.text;
  if (!text) {
    text = isSelf && cfg.selftext ? cfg.selftext : (messageReply.body || "");
  }

  // E2EE threads have no MQTT Lightspeed bump path. A JID (contains "@") is the
  // definitive marker of an E2EE chat — fail clearly instead of an opaque
  // "MQTT client not available" error from the plugin.
  if (typeof threadID === "string" && threadID.includes("@")) {
    return api.sendMessage("⚠️ Bump is not supported in end-to-end encrypted chats yet.", threadID, messageID);
  }

  try {
    // Silent on success: no "Bumped!" confirmation message is sent.
    await api.bumpMessage(targetID, threadID, { body: text });
  } catch (err) {
    console.error("bump error:", err && (err.error || err.message || err));
    return api.sendMessage(
      `⚠️ Failed to bump: ${err && (err.error || err.message) ? (err.error || err.message) : "unknown error"}`,
      threadID,
      messageID
    );
  }
};
