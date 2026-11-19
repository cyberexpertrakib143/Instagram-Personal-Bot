module.exports.config = {
  name: "prefix",
  version: "3.3.0",
  hasPermission: 0,
  credits: "rX",
  description: "Show bot prefix with random Messenger effect",
  commandCategory: "system",
  usages: "[]",
  cooldowns: 0
};

const STATUS_EFFECTS = ["fire", "celebration", "love", "gift"];

let lastEffect = null;

// Ager baar jeta chilo seta bad diye random effect pick kore
function pickStatusEffect() {
  let pool = STATUS_EFFECTS.filter(e => e !== lastEffect);
  if (!pool.length) pool = STATUS_EFFECTS;
  const effect = pool[Math.floor(Math.random() * pool.length)];
  lastEffect = effect;
  return effect;
}

function sendAsync(api, message, threadID, messageID) {
  return new Promise((resolve, reject) => {
    try {
      const ret = api.sendMessage(
        message,
        threadID,
        (err, info) => (err ? reject(err) : resolve(info)),
        messageID
      );
      if (ret && typeof ret.then === "function") ret.then(resolve, reject);
    } catch (e) {
      reject(e);
    }
  });
}

module.exports.handleEvent = async function ({ api, event }) {
  const { threadID, body, messageID, senderID } = event;
  if (!body) return;

  const lowerBody = body.toLowerCase();

  // Global + group prefix
  const { PREFIX } = global.config;
  const threadSetting = global.data.threadData.get(threadID) || {};
  const groupPrefix = threadSetting.PREFIX || PREFIX;

  // 🔑 Own prefix check
  const userPrefixData = await global.systemData.get("user_prefixes", {});
  const ownPrefix = userPrefixData[String(senderID)];

  // Trigger words
  if (
    lowerBody === "prefix" ||
    lowerBody === "prefix bot" ||
    lowerBody === "quên prefix r" ||
    lowerBody === "dùng sao"
  ) {
    // 🎨 Style 1
    let statusText = `╭─‣ вσт ѕтαтυѕ
├‣ ѕуѕтєм : ${PREFIX}
├‣ ɢʀᴏᴜᴘ : ${groupPrefix}`;
    if (ownPrefix) statusText += `\n├‣ уσυʀ σwɴ : ${ownPrefix}`;
    statusText += `
├‣ ғʙ : ʀxαвᴅυℓℓαн007
╰────────────◊`;

    const effect = pickStatusEffect();

    // Effect soho pathao, fail hole shudhu text pathao
    try {
      await sendAsync(api, { body: statusText, textEffect: effect }, threadID, messageID);
    } catch (err) {
      try {
        await sendAsync(api, statusText, threadID, messageID);
      } catch (e) {
        console.error("[prefix] send failed:", e?.message || e);
      }
    }
  }
};

module.exports.run = async function () {};
