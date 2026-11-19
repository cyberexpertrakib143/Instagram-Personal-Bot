module.exports = function ({ api, models }) {
  setInterval(function () {
    if (global.config.NOTIFICATION) {
      require("./handle/handleNotification.js")({ api });
    }
  }, 1000 * 60);

  const fs = require("fs");
  const Users = require("./controllers/users")({ models, api }),
        Threads = require("./controllers/threads")({ models, api }),
        Currencies = require("./controllers/currencies")({ models });
  const logger = require("../utils/log.js");
  const rxLog  = require("../utils/rxLog.js");
  const moment = require('moment-timezone');
  const axios  = require("axios");

  // ── RX-FCA: E2EE Mentions Proxy ─────────────────────────────────────────────
  const { patchE2EEMentions } = require("./metachat/e2ee/e2eeMentionsProxy");
  // ── RX-FCA: Thread Sync (on startup) ────────────────────────────────────────
  const handleThreadSync = require("./handle/handleThreadSync");
  // ── RX-FCA: Cookie Freshness Check ──────────────────────────────────────────
  const checkCookieFresh = require("../utils/cookieFresh");

  /////////////////////////////////////////////////////////////////////////////

  var day = moment.tz("Asia/Dhaka").day();
  const checkttDataPath = __dirname + '/../modules/commands/tt/';
  
  setInterval(async() => {
    const day_now = moment.tz("Asia/Dhaka").day();
    if (day != day_now) {
      day = day_now;
      const checkttData = fs.readdirSync(checkttDataPath);
      console.log('--> CHECKTT: New Day');
      
      checkttData.forEach(async(checkttFile) => {
        const checktt = JSON.parse(fs.readFileSync(checkttDataPath + checkttFile));
        checktt.day.forEach(e => { e.count = 0; });
        checktt.time = day_now;
        fs.writeFileSync(checkttDataPath + checkttFile, JSON.stringify(checktt, null, 4));
      });

      if (day_now == 1) {
        console.log('--> CHECKTT: New Week');
        checkttData.forEach(async(checkttFile) => {
          const checktt = JSON.parse(fs.readFileSync(checkttDataPath + checkttFile));
          checktt.week.forEach(e => { e.count = 0; });
          fs.writeFileSync(checkttDataPath + checkttFile, JSON.stringify(checktt, null, 4));
        });
      }
      global.client.sending_top = false;
    }
  }, 1000 * 10);

  //////////////////////////////////////////////////////////////////////
  (async function () {
    try {
      logger("On-demand dynamic data loading enabled! Skipping heavy startup database pre-loads.", '[ DATABASE ]');
    } catch (error) {
        return logger.loader("Failed to configure dynamic loader environment", 'error');
    }
  }());
  
  const admin = global.config.ADMINBOT || []; 
  logger("┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓", "[ SYSTEM ]");
  for(let i = 0; i <= admin.length -1; i++){
    let count = i + 1;
    logger(` ADMIN ID ${count}: ${(!admin[i]) ? "Empty" : admin[i]}`, "[ ADMIN ]");
  }
  logger(` BOT ID: ${api.getCurrentUserID()}`, "[ SYSTEM ]");
  logger(` PREFIX: ${global.config.PREFIX}`, "[ SYSTEM ]");
  logger(` BOT NAME: ${(!global.config.BOTNAME) ? "Maria Bot" : global.config.BOTNAME}`, "[ SYSTEM ]");
  logger("┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛", "[ SYSTEM ]");

  const handleCommand = require("./handle/handleCommand")({ api, models, Users, Threads, Currencies });
  const handleCommandEvent = require("./handle/handleCommandEvent")({ api, models, Users, Threads, Currencies });
  const handleReply = require("./handle/handleReply")({ api, models, Users, Threads, Currencies });
  const handleReaction = require("./handle/handleReaction")({ api, models, Users, Threads, Currencies });
  const handleEvent = require("./handle/handleEvent")({ api, models, Users, Threads, Currencies });
  const handleRefresh = require("./handle/handleRefresh")({ api, models, Users, Threads, Currencies });
  const handleCreateDatabase = require("./handle/handleCreateDatabase")({  api, Threads, Users, Currencies, models });

  logger.loader(`Ping load source code: ${Date.now() - global.client.timeStart}ms`);

  // ── RX-FCA: Cookie freshness check ──────────────────────────────────────────
  rxLog.divider('RX-FCA SYSTEM BOOT');
  try {
    const appstatePath = global.config.APPSTATEPATH || 'appstate.json';
    checkCookieFresh(appstatePath);
  } catch (e) {
    rxLog.warn('Cookie check skipped: ' + e.message, '〘 COOKIE 〙');
  }

  // ── RX-FCA: Startup thread sync (fire-and-forget, 5s delay) ─────────────────
  // 5s delay দেওয়া হয়েছে যাতে bot পুরোপুরি ready হওয়ার পরে sync শুরু হয়
  setTimeout(() => {
    handleThreadSync({ api, Threads, Users })
      .catch(e => rxLog.error('Thread sync error: ' + (e && e.message || e), '〘 THREAD-SYNC 〙'));
  }, 5000);
  const datlichPath = __dirname + "/../modules/commands/data/datlich.json";

  const monthToMSObj = { 1: 2678400000, 2: 2419200000, 3: 2678400000, 4: 2592000000, 5: 2678400000, 6: 2592000000, 7: 2678400000, 8: 2678400000, 9: 2592000000, 10: 2678400000, 11: 2592000000, 12: 2678400000 };
  
  const checkTime = (time) => new Promise((resolve) => {
    time.forEach((e, i) => time[i] = parseInt(String(e).trim()));
    const getDayFromMonth = (month) => (month == 0) ? 0 : (month == 2) ? (time[2] % 4 == 0 ? 29 : 28) : ([1, 3, 5, 7, 8, 10, 12].includes(month)) ? 31 : 30;
    if (time[1] > 12 || time[1] < 1) resolve("[!]➜ Invalid month");
    if (time[0] > getDayFromMonth(time[1]) || time[0] < 1) resolve("[!]➜ Invalid day");
    if (time[2] < 2022) resolve("[!]➜ Which era are you living in?");
    if (time[3] > 23 || time[3] < 0) resolve("[!]➜ Invalid hour");
    if (time[4] > 59 || time[4] < 0) resolve("[!]➜ Invalid minute");
    if (time[5] > 59 || time[5] < 0) resolve("[!]➜ Invalid second");
    let yr = time[2] - 1970;
    let yearToMS = (yr) * 31536000000 + (Math.floor((yr - 2) / 4)) * 86400000;
    let monthToMS = 0;
    for (let i = 1; i < time[1]; i++) monthToMS += monthToMSObj[i];
    if (time[2] % 4 == 0 && time[1] > 2) monthToMS += 86400000;
    let dayToMS = time[0] * 86400000;
    let hourToMS = time[3] * 3600000;
    let minuteToMS = time[4] * 60000;
    let secondToMS = time[5] * 1000;
    resolve(yearToMS + monthToMS + dayToMS + hourToMS + minuteToMS + secondToMS - 86400000);
  });

  const tenMinutes = 10 * 60 * 1000;
  const checkAndExecuteEvent = async () => {
    // Ensure the parent directory exists before writing — modules/commands/data/
    // isn't shipped in the repo by default, so writeFileSync would otherwise
    // throw ENOENT (no such file or directory) here.
    const datlichDir = require('path').dirname(datlichPath);
    if (!fs.existsSync(datlichDir)) fs.mkdirSync(datlichDir, { recursive: true });
    if (!fs.existsSync(datlichPath)) fs.writeFileSync(datlichPath, JSON.stringify({}, null, 4));
    var data = JSON.parse(fs.readFileSync(datlichPath));
    var timeVN = moment().tz('Asia/Dhaka').format('DD/MM/YYYY_HH:mm:ss').split("_");
    timeVN = [...timeVN[0].split("/"), ...timeVN[1].split(":")];
    let temp = [];
    let vnMS = await checkTime(timeVN);
    
    for (let boxID in data) {
      for (let e of Object.keys(data[boxID])) {
        let getTimeMS = await checkTime(e.split("_"));
        if (getTimeMS < vnMS) {
          if (vnMS - getTimeMS < tenMinutes) {
            data[boxID][e]["TID"] = boxID;
            temp.push(data[boxID][e]); 
          }
          delete data[boxID][e];
          fs.writeFileSync(datlichPath, JSON.stringify(data, null, 4));
        }
      }
    }

    for (let el of temp) {
      try {
        var all = (await Threads.getInfo(el["TID"])).participantIDs;
        all.splice(all.indexOf(api.getCurrentUserID()), 1);
        var body = el.REASON || "HEY EVERYONE", mentions = [];
        for (let i = 0; i < all.length; i++) {
          if (i < body.length) mentions.push({ tag: body[i], id: all[i], fromIndex: i });
        }
        var out = { body, mentions };
        if (el.ATTACHMENT) {
          out.attachment = [];
          for (let a of el.ATTACHMENT) {
            let getAttachment = (await axios.get(encodeURI(a.url), { responseType: "arraybuffer"})).data;
            let path = __dirname + `/../modules/commands/cache/${a.fileName}`;
            fs.writeFileSync(path, Buffer.from(getAttachment, 'utf-8'));
            out.attachment.push(fs.createReadStream(path));
          }
        }
        if (el.BOX) await api.setTitle(el.BOX, el.TID);
        api.sendMessage(out, el.TID, () => {
          if (el.ATTACHMENT) el.ATTACHMENT.forEach(a => fs.unlinkSync(__dirname + `/../modules/commands/cache/${a.fileName}`));
        });
      } catch (e) { console.log(e); }
    }
  };
  setInterval(checkAndExecuteEvent, 60000);

  const eventTimestamps = [];

  // ── RX-FCA: Duplicate-event guard ────────────────────────────────────────
  // Safety net against the hourly MQTT listener refresh (main.js) briefly
  // running two live sockets at once — if that ever happens, the same event
  // arrives twice and would otherwise be processed (and replied to) twice.
  const _seenEventKeys = new Map(); // key -> timestamp
  // Reconnect-এ Facebook sync queue replay করে — একই event ১৫ সেকেন্ডের বেশি
  // পরেও আবার আসতে পারে (fetched seqID edge-এ থাকলে পুরনো delta-ও আসে)।
  // তাই window বাড়িয়ে ৩ মিনিট করা হলো; messageID key-তে collision risk নেই।
  const _DEDUPE_WINDOW_MS = 3 * 60 * 1000;
  const _pruneSeenEventKeys = (now) => {
    for (const [key, ts] of _seenEventKeys) {
      if (now - ts > _DEDUPE_WINDOW_MS) _seenEventKeys.delete(key);
    }
  };
  const _isDuplicateEvent = (event, now) => {
    // message_reply / message একই মেসেজের দুই রূপ (reply হলে আলাদা delta) —
    // key থেকে type বাদ দিই, শুধু messageID যথেষ্ট।
    //
    // Reaction events carry the *target* message's ID in `messageID`, so a
    // plain `msg:<id>` key would collide with the original message (and with
    // every other reaction to it), silently swallowing the reaction. Key
    // reactions by reactor + emoji instead.
    const isReaction = event.type === 'message_reaction' || event.type === 'e2ee_message_reaction';
    const reactReactor = event.type === 'e2ee_message_reaction'
      ? (event.userID != null ? event.userID : event.senderID)
      : (event.senderID != null ? event.senderID : event.userID);
    const key = isReaction && event.messageID
      ? `react:${event.messageID}:${reactReactor}:${event.reaction != null ? event.reaction : ''}`
      : event.messageID
      ? `msg:${event.messageID}`
      : `${event.type}:${event.threadID}:${event.senderID}:${event.timestamp}:${(event.body || '').slice(0, 50)}`;
    _pruneSeenEventKeys(now);
    if (_seenEventKeys.has(key)) return true;
    _seenEventKeys.set(key, now);
    return false;
  };
  // ─────────────────────────────────────────────────────────────────────────

  return async (event) => {
    const now = Date.now();

    if (_isDuplicateEvent(event, now)) {
      try {
        rxLog.warn(`Duplicate event skipped (type: ${event.type})`, '〘 DEDUPE 〙');
      } catch (err) { /* Ignored */ }
      return;
    }

    eventTimestamps.push(now);
    while (eventTimestamps.length > 0 && eventTimestamps[0] < now - 10000) {
      eventTimestamps.shift();
    }
    const count10s = eventTimestamps.length;

    try {
      rxLog.capture(event, count10s);
    } catch (err) {
      // Ignored
    }

    try {
      // Run on-demand database registration / loading first to prevent any race conditions
      await handleCreateDatabase({ event });

      const { threadID, author, image, type, logMessageType, logMessageBody, logMessageData } = event;
      var data_anti = JSON.parse(fs.readFileSync(global.anti, "utf8"));

      if (type == "change_thread_image") {
      var threadInf = await api.getThreadInfo(threadID);
      const findAd = threadInf.adminIDs.find((el) => el.id === author);
      const findAnti = data_anti.boximage.find(item => item.threadID === threadID);
      if (findAnti) {
        if (findAd || author == api.getCurrentUserID()) {
          findAnti.url = event.image.url;
          fs.writeFileSync(global.anti, JSON.stringify(data_anti, null, 4));
        } else {
          const res = await axios.get(findAnti.url, { responseType: "stream" });
          return api.changeGroupImage(res.data, threadID);
        }
      }
    }

    if (logMessageType === "log:thread-name") {
      var threadInf = await api.getThreadInfo(threadID);
      const findAd = threadInf.adminIDs.find((el) => el.id === author);
      const findAnti = data_anti.boxname.find(item => item.threadID === threadID);
      if (findAnti) {
        if (findAd || author == api.getCurrentUserID()) {
          findAnti.name = logMessageData.name;
          fs.writeFileSync(global.anti, JSON.stringify(data_anti, null, 4));
        } else {
          return api.setTitle(findAnti.name, threadID);
        }
      }
    }

    if (logMessageType === "log:user-nickname") {
      const findAnti = data_anti.antiNickname.find(item => item.threadID === threadID);
      if (findAnti && author != api.getCurrentUserID()) {
          return api.changeNickname(findAnti.data[logMessageData.participant_id] || "", threadID, logMessageData.participant_id);
      }
    }

    if (logMessageType === "log:unsubscribe") {
      const findAnti = data_anti.antiout[threadID] ? true : false;
      if (findAnti && author == logMessageData.leftParticipantFbId) {
          api.addUserToGroup(logMessageData.leftParticipantFbId, threadID, () => {});
      }
    }

    let prefix = (global.data.threadData.get(event.threadID) || {}).PREFIX || global.config.PREFIX;
    let name = await Users.getNameUser(event.senderID);
    
    // Rent/approval gate removed: groups are auto-approved when the bot is added (see modules/events/joinNoti.js).

    // OnceView plugin: cache view-once media the moment it arrives (fire-and-forget).
    try {
      if (api.OnceView && /^(e2ee_)?message(_reply)?$/.test(event.type)) {
        api.OnceView.track(event).catch(() => {});
      }
    } catch (_) {}

    switch (event.type) {
      case "message":
      case "message_reply":
      case "message_unsend":
        await handleCreateDatabase({ event });
        await handleCommand({ event });
        await handleReply({ event });
        await handleCommandEvent({ event });
        break;
      // ── E2EE (end-to-end encrypted) messages ──────────────────────────────
      // threadID is a JID ("...@msgr" or "...@facebook.com"), which api.sendMessage
      // already routes through the Labyrinth bridge automatically.
      //
      // RX-FCA Mentions Proxy: E2EE group-এ event.mentions খালি থাকলে
      // getThreadInfo(numericID) দিয়ে সব participant fetch করে patch করা হয়।
      case "e2ee_message":
      case "e2ee_message_reply":
        await handleCreateDatabase({ event });
        event = await patchE2EEMentions(api, event);  // [RX-FCA] proxy
        await handleCommand({ event });
        await handleReply({ event });
        await handleCommandEvent({ event });
        break;
      case "e2ee_message_unsend":
        // Normalize to the base type so command/module code that checks
        // event.type (e.g. resent.js's anti-unsend logic) works unchanged.
        event.type = "message_unsend";
        await handleCreateDatabase({ event });
        event = await patchE2EEMentions(api, event);  // [RX-FCA] proxy
        await handleCommand({ event });
        await handleReply({ event });
        await handleCommandEvent({ event });
        break;
      case "e2ee_message_edit":
        await handleCommandEvent({ event });
        break;
      // ─────────────────────────────────────────────────────────────────────
      case "event":
        await handleCreateDatabase({ event });
        await handleEvent({ event });
        await handleRefresh({ event });
        break;
      // Group photo change live e "change_thread_image" type hishebe ashe;
      // event modules (antichange etc.) er jonno "log:thread-image" e normalize kora hocche.
      case "change_thread_image":
        event.logMessageType = "log:thread-image";
        event.logMessageData = event.image || {};
        event.senderID = event.author;
        await handleCreateDatabase({ event });
        await handleEvent({ event });
        break;
      case "message_reaction":
      case "e2ee_message_reaction":
        if (event.type === "e2ee_message_reaction") event.type = "message_reaction";
        await handleCreateDatabase({ event });
        {
          // Was the message being reacted to actually sent BY the bot?
          // - Normal threads: senderID on the reaction event is the
          //   original message's author, compare directly.
          // - E2EE threads: prefer the authoritative _e2eeBotSentMsgIds set
          //   (populated in sendMessage.js for every message the bot sends)
          //   over senderID, since senderID relies on having seen the
          //   original message go by first — messages sent before that
          //   tracking existed (or missed for any reason) would otherwise
          //   never trigger the unsend.
          const isE2EEThread = typeof event.threadID === "string" && event.threadID.includes("@");
          const isOwnMessage = isE2EEThread
            ? ((global._e2eeBotSentMsgIds && global._e2eeBotSentMsgIds.has(String(event.messageID))) ||
               String(event.senderID) === String(api.getCurrentUserID()))
            : String(event.senderID) === String(api.getCurrentUserID());

          if (global.config.iconUnsend.status && isOwnMessage && event.reaction == global.config.iconUnsend.icon) {
            // For E2EE threads: ensure the messageID → JID mapping is registered
            // before calling unsendMessage. The bot's own sent messages are already
            // in _e2eeMessageMap (added by sendMessage.js), but as a safety net we
            // also register from the reaction event's threadID (which IS the JID for
            // e2ee_message_reaction events, per _mapReaction in e2ee.js).
            if (event.messageID) {
              const _reactJid = (event.e2ee && event.e2ee.chatJid)
                ? String(event.e2ee.chatJid)
                : (typeof event.threadID === "string" && event.threadID.includes("@") ? event.threadID : null);
              if (_reactJid) {
                global._e2eeMessageMap = global._e2eeMessageMap || new Map();
                global._e2eeMessageMap.set(String(event.messageID), _reactJid);
              }
            }
            api.unsendMessage(event.messageID)
          }
        }
        await handleReaction({ event });
        break;
    }
    } catch (err) {
      rxLog.bug(err, event.type || "unknown");
    }
  };
};
