module.exports.config = {
  name: "antichange",
  version: "1.0.0",
  hasPermssion: 2,
  credits: "rX Abdullah",
  description: "Group name/photo/theme change korle non-admin ke kick (on/off)",
  commandCategory: "system",
  usages: "antichange on/off",
  cooldowns: 3
};

module.exports.run = async function ({ api, event, args, Threads }) {
  const { threadID, messageID } = event;
  const tData = (await Threads.getData(threadID)) || {};
  const data = tData.data || {};

  const a = (args[0] || "").toLowerCase();
  if (a === "on") data.antiChange = true;
  else if (a === "off") data.antiChange = false;
  else data.antiChange = !data.antiChange; // arg na dile toggle

  await Threads.setData(threadID, { data });
  if (global.data && global.data.threadData) {
    global.data.threadData.set(String(threadID), data);
    global.data.threadData.set(parseInt(threadID), data);
  }

  return api.sendMessage(
    `🛡️ AntiChange: ${data.antiChange ? "ON ✅ (name/photo/theme change korle non-admin kick hobe)" : "OFF ❌"}`,
    threadID,
    messageID
  );
};
