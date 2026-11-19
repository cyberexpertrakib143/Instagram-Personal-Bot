module.exports.config = {
  name: "accept",
  aliases: ["acp"],
  version: "1.2.0",
  hasPermssion: 2,
  credits: "Mirai Team",
  description: "Accept or cancel friend requests with beautiful frame UI 💫",
  commandCategory: "friend request",
  usages: "accept",
  cooldowns: 0
};

const getBotName = () =>
  (global.config && (global.config.BOTNAME || global.config.BOT_NAME)) || "Bot";

const getUsername = (url) => {
  try {
    const u = new URL(url);
    if (u.pathname.includes("profile.php")) return "No username";
    const name = u.pathname.replace(/\//g, "");
    return name || "No username";
  } catch {
    return "No username";
  }
};

module.exports.handleReply = async ({ handleReply, event, api }) => {
  const { author, listRequest } = handleReply;
  if (author != event.senderID) return;

  const args = event.body.trim().split(/ +/);
  const action = (args[0] || "").toLowerCase();

  if (!["add", "cancel"].includes(action))
    return api.sendMessage("⚠ | Please choose: add <number | all> ba cancel <number | all>", event.threadID);

  const isAdd = action === "add";
  const friendlyName = isAdd
    ? "FriendingCometFriendRequestConfirmMutation"
    : "FriendingCometFriendRequestDeleteMutation";
  const docId = isAdd ? "3147613905362928" : "4108254489275063";

  let targets = args.slice(1);
  if (targets[0] && targets[0].toLowerCase() === "all") {
    targets = listRequest.map((_, i) => String(i + 1));
  }
  if (targets.length === 0)
    return api.sendMessage(`⚠ | Number den. Example: ${action} 1 3  ba  ${action} all`, event.threadID);

  const success = [];
  const failed = [];
  const jobs = [];

  for (const stt of targets) {
    const u = listRequest[parseInt(stt) - 1];
    if (!u) {
      failed.push(`Not found index ${stt}`);
      continue;
    }

    const form = {
      av: api.getCurrentUserID(),
      fb_api_caller_class: "RelayModern",
      fb_api_req_friendly_name: friendlyName,
      doc_id: docId,
      variables: JSON.stringify({
        input: {
          source: "friends_tab",
          actor_id: api.getCurrentUserID(),
          friend_requester_id: u.node.id,
          client_mutation_id: Math.round(Math.random() * 19).toString()
        },
        scale: 3,
        refresh_num: 0
      })
    };

    jobs.push({
      name: u.node.name,
      req: api.httpPost("https://www.facebook.com/api/graphql/", form)
    });
  }

  for (const job of jobs) {
    try {
      const res = await job.req;
      if (JSON.parse(res).errors) failed.push(job.name);
      else success.push(job.name);
    } catch {
      failed.push(job.name);
    }
  }

  const verb = isAdd ? "accepted" : "cancelled";
  let msg = `✅ | Successfully ${verb} ${success.length} friend requests:\n`;
  msg += success.map((n, i) => `${i + 1}. ${n}`).join("\n");
  if (failed.length > 0)
    msg += `\n\n❌ | Failed ${failed.length}:\n${failed.join("\n")}`;

  api.sendMessage(msg, event.threadID, event.messageID);
};

module.exports.run = async ({ event, api }) => {
  const form = {
    av: api.getCurrentUserID(),
    fb_api_req_friendly_name: "FriendingCometFriendRequestsRootQueryRelayPreloader",
    fb_api_caller_class: "RelayModern",
    doc_id: "4499164963466303",
    variables: JSON.stringify({ input: { scale: 3 } })
  };

  let listRequest;
  try {
    const res = JSON.parse(await api.httpPost("https://www.facebook.com/api/graphql/", form));
    listRequest = res.data.viewer.friending_possibilities.edges;
  } catch {
    return api.sendMessage("❌ | Friend request list ante parlam na (doc_id expire hote pare).", event.threadID);
  }

  if (!listRequest || listRequest.length === 0)
    return api.sendMessage("✅ | No friend requests found.", event.threadID);

  let msg = `╭─‣ 👥 𝐅𝐫𝐢𝐞𝐧𝐝 𝐑𝐞𝐪𝐮𝐞𝐬𝐭𝐬 🎀\n├‣ 𝐁𝐨𝐭𝐍𝐚𝐦𝐞: ${getBotName()}\n├‣ 𝐓𝐨𝐭𝐚𝐥 𝐔𝐬𝐞𝐫𝐬: ${listRequest.length}\n╰────────────◊\n`;

  let i = 0;
  for (const user of listRequest) {
    i++;
    msg += `\n╭─‣ ${i}: ${user.node.name}\n├‣ UID: ${user.node.id}\n├‣ Username: ${getUsername(user.node.url)}\n╰────────────◊\n`;
  }

  msg += `\n📄 | 𝐑𝐞𝐩𝐥𝐲: add <number | all>  ba  cancel <number | all>\nℹ | Example: add 1 3 5  |  cancel all`;

  api.sendMessage(msg, event.threadID, (err, info) => {
    if (err) return;
    global.client.handleReply.push({
      name: this.config.name,
      messageID: info.messageID,
      listRequest,
      author: event.senderID
    });
  });
};
