const axios = require("axios");
const fs = require("fs");
const path = require("path");

module.exports.config = {
  name: "xdn",
  version: "1.2.0",
  hasPermssion: 2,
  credits: "rX",
  description: "XVideos search + Download & Send Video",
  commandCategory: "nsfw",
  usages: "[query]",
  cooldowns: 10,
  dependencies: {
    "axios": ""
  }
};

module.exports.run = async function ({ api, event, args }) {
  const { threadID, messageID, senderID } = event;
  const query = args.join(" ").trim();

  if (!query) {
    return api.sendMessage("Usage: xdn <search keyword>\nExample: xdn Sunny", threadID, messageID);
  }

  try {
    api.sendMessage(`Searching: ${query}...`, threadID, messageID);

    const res = await axios.get(`https://cyber-ninjas.top/api/?q=${encodeURIComponent(query)}`, {
      timeout: 15000
    });

    const data = res.data;

    if (!data?.status || !data?.data?.videos?.length) {
      return api.sendMessage("No videos found.", threadID, messageID);
    }

    const videos = data.data.videos.slice(0, 6);

    const videosWithThumb = await Promise.all(
      videos.map(async (v) => {
        try {
          const pageRes = await axios.get(v.videoPage, {
            timeout: 8000,
            headers: { "User-Agent": "Mozilla/5.0" }
          });
          const match = pageRes.data.match(/og:image" content="([^"]+)"/i);
          return { ...v, thumb: match ? match[1] : null };
        } catch {
          return { ...v, thumb: null };
        }
      })
    );

    const valid = videosWithThumb.filter(v => v.thumb) || videosWithThumb;

    let caption = `XVideos Search\nQuery: ${query}\nTotal: ${valid.length}\n\n`;
    valid.forEach((v, i) => {
      caption += `${i + 1}. ${v.title}\n`;
    });
    caption += `\nReply with number to download & send the video`;

    const attachments = [];
    for (const v of valid) {
      if (v.thumb) {
        try {
          const img = await axios.get(v.thumb, { responseType: "stream", timeout: 8000 });
          attachments.push(img.data);
        } catch {}
      }
    }

    api.sendMessage({
      body: caption,
      attachment: attachments.length > 0 ? attachments : undefined
    }, threadID, (err, info) => {
      global.client.handleReply.push({
        name: this.config.name,
        messageID: info.messageID,
        author: senderID,
        videos: valid,
        type: "select"
      });
    }, messageID);

  } catch (e) {
    console.error(e);
    return api.sendMessage("An error occurred.", threadID, messageID);
  }
};

module.exports.handleReply = async function ({ api, event, handleReply }) {
  const { threadID, messageID, senderID, body } = event;

  if (handleReply.author !== senderID) return;

  if (handleReply.type !== "select") return;

  const choice = parseInt(body.trim());
  if (isNaN(choice) || choice < 1 || choice > handleReply.videos.length) {
    return api.sendMessage(`Please reply with a valid number (1-${handleReply.videos.length})`, threadID, messageID);
  }

  const selected = handleReply.videos[choice - 1];
  const videoUrl = selected.directMp4Url;

  api.sendMessage(`Downloading video...\n${selected.title}\nPlease wait...`, threadID, messageID);

  const tempPath = path.join(__dirname, "cache", `xdn_${Date.now()}.mp4`);

  if (!fs.existsSync(path.join(__dirname, "cache"))) {
    fs.mkdirSync(path.join(__dirname, "cache"), { recursive: true });
  }

  try {
    const head = await axios.head(videoUrl, { timeout: 10000 }).catch(() => null);
    const size = head?.headers?.["content-length"] ? parseInt(head.headers["content-length"]) : 0;

    if (size > 22 * 1024 * 1024) {
      return api.sendMessage(
        `Video is too large (${(size / 1024 / 1024).toFixed(1)} MB)\nFacebook limit is 25MB.\n\nDirect Link:\n${videoUrl}`,
        threadID,
        messageID
      );
    }

    const response = await axios({
      method: "GET",
      url: videoUrl,
      responseType: "stream",
      timeout: 60000,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      }
    });

    const writer = fs.createWriteStream(tempPath);
    response.data.pipe(writer);

    await new Promise((resolve, reject) => {
      writer.on("finish", resolve);
      writer.on("error", reject);
    });

    api.sendMessage({
      body: `${selected.title}\nQuality: ${selected.quality || "N/A"}`,
      attachment: fs.createReadStream(tempPath)
    }, threadID, () => {
      try { fs.unlinkSync(tempPath); } catch {}
    }, messageID);

  } catch (err) {
    console.error(err);
    api.sendMessage(
      `Failed to download/send the video.\n\nDirect Link:\n${videoUrl}`,
      threadID,
      messageID
    );
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch {}
  }
};
