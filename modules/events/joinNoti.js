const fs = require("fs-extra");
const path = require("path");
const axios = require("axios");
const Canvas = require("../../utils/canvasCompat");
let GIFEncoder = null;
try {
  GIFEncoder = require("gifencoder");
} catch (_e) {
  console.log("[joinnoti] gifencoder not installed, will use static image");
}

Canvas.registerFont(path.join(__dirname, "cache", "kalpurush.ttf"), {
  family: "Kalpurush"
});

module.exports.config = {
  name: "joinNoti",
  version: "5.0.0",
  credits: "rX",
  eventType: ["log:subscribe"],
  description: "Animated GIF welcome with rotating profile frames and random background"
};

// Ring + rotating ꙰ symbols around a circular profile
function drawFrame(ctx, img, cx, cy, r, color, angle, symCount = 8) {
  // photo (clean circle clip)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  // solid full-circle border (no gaps/marks)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.stroke();
  ctx.restore();

  // rotating ꙰ symbols orbiting the frame
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.round(r * 0.32)}px Kalpurush, sans-serif`;
  const orbit = r + Math.round(r * 0.28);
  for (let i = 0; i < symCount; i++) {
    const a = angle + (i * Math.PI * 2) / symCount;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * orbit, cy + Math.sin(a) * orbit);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillText("꙰", 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

module.exports.run = async function ({ api, event, Users }) {

  const { threadID, logMessageData } = event;
  const added = logMessageData.addedParticipants?.[0];
  if (!added) return;

  const userID = added.userFbId;
  const botID = api.getCurrentUserID();

  // =============== CASE 1: BOT ADDED ===============
  if (userID == botID) {

    // Auto-approve the group the moment the bot is added (no rent/approval needed).
    try {
      const approved = await global.systemData.get("approved_threads", []);
      if (!approved.find((e) => String(e.t_id) === String(threadID))) {
        const d = new Date();
        const fmt = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
        approved.push({ t_id: threadID, user: String(event.author || "Everyone"), time_start: fmt, time_end: "Unlimited" });
        await global.systemData.set("approved_threads", approved);
      }
    } catch (e) {
      console.error("[joinNoti] auto-approve failed:", e.message);
    }

    // Random avatar effect (same effects as uptime.js); falls back to plain text if it fails.
    const welcomeText = "𝐓𝐡𝐚𝐧𝐤𝐬 𝐟𝐨𝐫 𝐚𝐝𝐝𝐢𝐧𝐠 𝐦𝐞 ❤️\n𝐓𝐲𝐩𝐞 !𝐡𝐞𝐥𝐩 𝐭𝐨 𝐬𝐞𝐞 𝐦𝐲 𝐜𝐨𝐦𝐦𝐚𝐧𝐝𝐬!";
    const AVATAR_EFFECTS = ["avatar_love", "avatar_cry", "avatar_laugh", "avatar_angry"];
    const effect = AVATAR_EFFECTS[Math.floor(Math.random() * AVATAR_EFFECTS.length)];
    try {
      await api.sendMessage({ body: welcomeText, textEffect: effect }, threadID);
    } catch (_e) {
      api.sendMessage(welcomeText, threadID);
    }

    await api.changeNickname("Sııƞƞeɽ 倫ッ", threadID, botID);

    return;
  }

  // =============== CASE 2: NORMAL USER ADDED ===============

  const userName = added.fullName;

  const info = await api.getThreadInfo(threadID);
  const groupName = info.threadName;
  const adminCount = info.adminIDs.length;
  const memberCount = info.participantIDs.length;

  const male = info.userInfo.filter(u => u.gender === "MALE").length;
  const female = info.userInfo.filter(u => u.gender === "FEMALE").length;

  const inviterID = event.author;
  const inviterName = await Users.getNameUser(inviterID);

  // =============== MULTIPLE USERS ADDED AT ONCE: styled text only ===============
  const addedList = (logMessageData.addedParticipants || []).filter(p => p.userFbId != botID);
  if (addedList.length > 1) {
    const mentions = [];
    const names = addedList.map((p, i) => {
      const tag = `@${p.fullName}`;
      mentions.push({ tag, id: p.userFbId });
      const memberNo = memberCount - addedList.length + i + 1;
      return `➤ ${tag} ➜ 𝐌𝐞𝐦𝐛𝐞𝐫 𝐍𝐨. ${memberNo}`;
    });

    const body =
      `🌸 𝐖𝐞𝐥𝐜𝐨𝐦𝐞 𝐭𝐨 ${groupName} 🌸\n\n` +
      `${names.join("\n")}\n\n` +
      `✨ 𝐖𝐞 𝐚𝐫𝐞 𝐧𝐨𝐰 ${memberCount} 𝐦𝐞𝐦𝐛𝐞𝐫𝐬 𝐢𝐧 𝐭𝐡𝐢𝐬 𝐟𝐚𝐦𝐢𝐥𝐲\n` +
      `💌 𝐀𝐝𝐝𝐞𝐝 𝐛𝐲 ➜ ${inviterName}\n\n` +
      `♂️ ${male}  •  ♀️ ${female}  •  👑 ${adminCount}\n` +
      `꙰ 𝐌𝐢𝐫𝐚𝐢 𝐯𝟒 ꙰`;

    const AVATAR_EFFECTS = ["avatar_love", "avatar_cry", "avatar_laugh", "avatar_angry"];
    const effect = AVATAR_EFFECTS[Math.floor(Math.random() * AVATAR_EFFECTS.length)];
    try {
      return await api.sendMessage({ body, mentions, textEffect: effect }, threadID);
    } catch (_e) {
      return api.sendMessage({ body, mentions }, threadID);
    }
  }

  const avatarURL = `https://graph.facebook.com/${userID}/picture?width=512&height=512&access_token=6628568379%7Cc1e620fa708a1d5696fb991c1bde5662`;
  const inviterAvatarURL = `https://graph.facebook.com/${inviterID}/picture?width=512&height=512&access_token=6628568379%7Cc1e620fa708a1d5696fb991c1bde5662`;
  const groupPhotoURL = info.imageSrc;

  const backgrounds = [
    "https://i.postimg.cc/KvKRcxmh/0e915f11edad950d8356a26a96f1d9d9.jpg",
    "https://i.postimg.cc/3whRZGpC/169243.jpg",
    "https://i.postimg.cc/4yyn9Ttv/2Ayk-GB.jpg",
    "https://i.postimg.cc/PrBNP95c/360-F-665314071-v-Zb-Ef-Kb-Imd0l-Tgt-B9tb-Dyeoh74FCb-WJz.jpg",
    "https://i.postimg.cc/4y0yvFbq/43afd01dc42127c352f1fde070cc2be0.jpg",
    "https://i.postimg.cc/YqJjhZCT/48fd6b0f4be38d891f1d1e779a63c8d3.jpg",
    "https://i.postimg.cc/MKcvZqq3/anime-aesthetic-pictures-lqtumoq8zq18qvfs.jpg",
    "https://i.postimg.cc/pXgyp4dy/cropped-anime-girls-bunny-ears-mx-shimmer-wallpaper-preview.jpg",
    "https://i.postimg.cc/c4V6r2JS/dark-sunset-wallpaper-1366x768-81373-46.jpg",
    "https://i.postimg.cc/9F4rXCCL/demon-slayer-zenitsu-agatsuma-around-blue-lightning-with-black-backgorund-hd-anime-HD.jpg",
    "https://i.postimg.cc/zXLVD88Q/desktop-wallpaper-chill-anime-on-dog-dog-spring-lofi.jpg",
    "https://i.postimg.cc/zvQvwPSS/efbca9cd58be501870f823c6bf18b3ba.jpg",
    "https://i.postimg.cc/BQ8XZ4J9/f6c517ccc8bab364676add8b07c0736d.jpg",
    "https://i.postimg.cc/HsJVWdd5/HD-wallpaper-anime-original-girl-lantern-night-umbrella.jpg",
    "https://i.postimg.cc/jSP2NcW6/Kurumi.jpg",
    "https://i.postimg.cc/Fs2178KR/RPMc-Bv-KKHCckgo-Ry-Uh-He-Z.jpg",
    "https://i.postimg.cc/MpVHR5c9/sunset-minimalist-wallpaper-1600x900-81072-47.jpg",
    "https://i.postimg.cc/RV3NC44s/Uj-Jo-Pk.jpg",
    "https://i.postimg.cc/sg7xSmBv/wp5894854.jpg",
    "https://i.postimg.cc/90k0PNtN/wp6231959.jpg"
  ];

  const backgroundURL = backgrounds[Math.floor(Math.random() * backgrounds.length)];

  const cache = path.join(__dirname, "cache");
  fs.ensureDirSync(cache);

  const avt = path.join(cache, `avt_${userID}.png`);
  const inv = path.join(cache, `inv_${inviterID}.png`);
  const grp = path.join(cache, `grp_${threadID}.png`);
  const bgFile = path.join(cache, `bg.png`);
  const out = path.join(cache, `welcome_${userID}.gif`);

  try {

    fs.writeFileSync(avt, (await axios.get(avatarURL, { responseType: "arraybuffer" })).data);
    fs.writeFileSync(inv, (await axios.get(inviterAvatarURL, { responseType: "arraybuffer" })).data);
    if (groupPhotoURL)
      fs.writeFileSync(grp, (await axios.get(groupPhotoURL, { responseType: "arraybuffer" })).data);
    fs.writeFileSync(bgFile, (await axios.get(backgroundURL, { responseType: "arraybuffer" })).data);

    const bg = await Canvas.loadImage(bgFile);
    const av = await Canvas.loadImage(avt);
    const inviterPic = await Canvas.loadImage(inv);
    const g = groupPhotoURL ? await Canvas.loadImage(grp) : null;

    // ---------- STATIC LAYER (drawn once) ----------
    const base = Canvas.createCanvas(1280, 720);
    const b = base.getContext("2d");
    b.drawImage(bg, 0, 0, 1280, 720);

    b.fillStyle = "rgba(0,0,0,0.55)";
    b.fillRect(0, 0, 1280, 130);

    b.textAlign = "left";
    b.fillStyle = "#fff";
    b.font = "bold 35px Kalpurush";
    b.fillText(groupName, 180, 60);
    b.font = "26px Kalpurush";
    b.fillText(`${memberCount} members`, 180, 100);
    b.fillText(`${adminCount} admins`, 360, 100);

    b.font = "bold 28px Kalpurush";
    b.fillText("Invited by:", 950, 50);
    b.font = "bold 30px Kalpurush";
    b.fillStyle = "#ff69b4";
    b.fillText(inviterName, 950, 90);

    // NEON WELCOME TEXT
    b.textAlign = "center";
    b.font = "bold 80px Kalpurush";
    b.fillStyle = "#39FF14";
    b.shadowColor = "#39FF14";
    b.shadowBlur = 45;
    b.fillText("WELCOME", 640, 200);
    b.shadowColor = "white";
    b.shadowBlur = 15;
    b.fillStyle = "#d9ffd9";
    b.fillText("WELCOME", 640, 200);

    // NEON USERNAME
    b.font = "bold 56px Kalpurush";
    b.fillStyle = "#39FF14";
    b.shadowColor = "#39FF14";
    b.shadowBlur = 35;
    b.fillText(userName, 640, 520);
    b.shadowColor = "white";
    b.shadowBlur = 12;
    b.fillStyle = "#CCFFCC";
    b.fillText(userName, 640, 520);

    b.shadowBlur = 0;
    b.shadowColor = "transparent";

    // FOOTER
    b.fillStyle = "rgba(0,0,0,0.55)";
    b.fillRect(0, 650, 1280, 70);
    b.font = "28px Kalpurush";
    b.fillStyle = "#fff";
    b.fillText(`✰ ${memberCount} Members     ♂️ ${male} Male     ♀️ ${female} Female     ★ Thanks for using: Mirai v4`, 640, 695);

    // one scene draw, used by both GIF frames and the static fallback
    const drawScene = (ctx, scale, t) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, 1280 * scale, 720 * scale);
      ctx.scale(scale, scale);
      ctx.drawImage(base, 0, 0);

      if (g) drawFrame(ctx, g, 80, 65, 50, "#00bfff", t, 6);          // group
      drawFrame(ctx, inviterPic, 1190, 65, 45, "#ff69b4", -t, 6);     // inviter
      drawFrame(ctx, av, 640, 360, 115, "#00ff00", t, 12);            // new member
    };

    let sendFile = out;                                   // .gif
    const pngOut = path.join(cache, `welcome_${userID}.png`);

    // ---------- GIF (falls back to normal image on any failure) ----------
    try {
      if (!GIFEncoder) throw new Error("gifencoder missing");

      const SCALE = 0.75;                                 // 960x540 -> small & fast
      const W = Math.round(1280 * SCALE);
      const H = Math.round(720 * SCALE);
      const FRAMES = 24;

      const encoder = new GIFEncoder(W, H);
      const writeStream = fs.createWriteStream(out);
      const finished = new Promise((res, rej) => {
        writeStream.on("finish", res);
        writeStream.on("error", rej);
      });
      encoder.createReadStream().pipe(writeStream);
      encoder.start();
      encoder.setRepeat(0);      // infinite loop
      encoder.setDelay(60);
      encoder.setQuality(15);

      const canvas = Canvas.createCanvas(W, H);
      const ctx = canvas.getContext("2d");

      for (let f = 0; f < FRAMES; f++) {
        drawScene(ctx, SCALE, (f / FRAMES) * Math.PI * 2);
        encoder.addFrame(ctx);
      }

      encoder.finish();
      await finished;
    } catch (gifErr) {
      console.log("[joinnoti] GIF failed, sending normal image:", gifErr.message);
      const sc = Canvas.createCanvas(1280, 720);
      drawScene(sc.getContext("2d"), 1, 0);
      fs.writeFileSync(pngOut, sc.toBuffer());
      sendFile = pngOut;
    }

    api.sendMessage(
      {
        body: `🌸 Welcome @${userName} to ${groupName}!`,
        attachment: fs.createReadStream(sendFile),
        mentions: [{ tag: `@${userName}`, id: userID }]
      },
      threadID,
      () => {
        [avt, inv, bgFile, out, pngOut].forEach(p => fs.existsSync(p) && fs.unlinkSync(p));
        if (groupPhotoURL && fs.existsSync(grp)) fs.unlinkSync(grp);
      }
    );

  } catch (e) {
    console.log(e);
    api.sendMessage("❌ Error while generating welcome image!", threadID);
  }
};
