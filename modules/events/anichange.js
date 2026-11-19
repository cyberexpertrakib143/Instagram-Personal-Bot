// antichange — group name / photo / theme change korle non-admin ke kick.
// Admin hole skip kore "this admin changed the group ..." likhe.
// On/off: `antichange on` / `antichange off` (group-wise, default OFF)

module.exports.config = {
  name: "antichange",
  eventType: ["log:thread-name", "log:thread-color", "log:thread-image"],
  version: "1.0.0",
  credits: "rX Abdullah",
  description: "Kick non-admins who change group name/photo/theme; admins are skipped with a notice"
};

const LABEL = {
  "log:thread-name": "name",
  "log:thread-color": "theme",
  "log:thread-image": "photo"
};

module.exports.run = async function ({ api, event, Threads, Users }) {
  try {
    const { threadID, logMessageType } = event;
    const author = String(event.author || event.senderID || "");
    if (!author || !LABEL[logMessageType]) return;

    // E2EE (JID) thread e group admin info nai
    if (String(threadID).includes("@")) return;

    // feature on/off (per group)
    const tData = (await Threads.getData(threadID)) || {};
    const data = tData.data || {};
    if (data.antiChange !== true) return;

    const botID = String(api.getCurrentUserID());
    if (author === botID) return; // bot nijer change ignore

    const what = LABEL[logMessageType];

    const threadInfo = await api.getThreadInfo(threadID);
    const adminIDs = (threadInfo.adminIDs || []).map(a => String(a.id));

    let isBotAdmin = false;
    try { isBotAdmin = require("../../utils/adminPerm.js").isBotAdmin(author); } catch (_) {}

    const name =
      (global.data.userName && global.data.userName.get(author)) ||
      (await Users.getNameUser(author)) ||
      author;

    // ✅ Admin -> skip, shudhu notice
    if (adminIDs.includes(author) || isBotAdmin) {
      return api.sendMessage(
        `👑 This admin ${name} changed the group ${what}.`,
        threadID
      );
    }

    // ❌ Non-admin -> kick (bot ke group admin hote hobe)
    if (!adminIDs.includes(botID)) {
      return api.sendMessage(
        `⚠️ ${name} changed the group ${what}, but I need group admin permission to kick.`,
        threadID
      );
    }

    api.removeUserFromGroup(author, threadID, (err) => {
      if (err) {
        return api.sendMessage(`⚠️ ${name} changed the group ${what}, but I couldn't kick this user.`, threadID);
      }
      api.sendMessage(`🚫 ${name} was kicked for changing the group ${what}.`, threadID);
    });
  } catch (e) {
    console.error("[antichange]", e && e.message ? e.message : e);
  }
};
