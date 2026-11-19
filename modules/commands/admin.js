const axios = require("axios");
const adminPerm = require("../../utils/adminPerm.js");

module.exports.config = {
    name: "admin",
    aliases: ["adminonly", "adminmode"],
    version: "2.0.0",
    hasPermssion: 0, // each sub-command checks its own permission below
    credits: "rX",
    description: "Admin panel: network ping, add/remove bot admins, list admins, admin-only / admin-qtv-only mode",
    commandCategory: "Admin",
    usages:
        "admin ping\n" +
        "admin list\n" +
        "admin add [@mention | reply | uid] [1|2]\n" +
        "admin remove [@mention | reply | uid]\n" +
        "admin only [on|off]\n" +
        "admin qtv only [on|off]",
    cooldowns: 3
};

const KIND_LABEL = {
    main: "👑 Main admin",
    level1: "🛡️ Admin (permission 1)",
    level2: "🔰 Admin (permission 2)"
};

const HELP =
    "⚙️ 𝐀𝐝𝐦𝐢𝐧 𝐩𝐚𝐧𝐞𝐥\n\n" +
    "• admin ping — network ping\n" +
    "• admin list — admin list\n" +
    "• admin add @user | reply | uid [1|2] — make bot admin (default permission 2)\n" +
    "• admin remove @user | reply | uid — remove bot admin\n" +
    "• admin only [on|off] — only bot admins can use the bot\n" +
    "• admin qtv only [on|off] — only group admins + bot admins can use the bot";

async function netPing() {
    const targets = [
        ["Facebook", "https://www.facebook.com/"],
        ["Google", "https://www.google.com/generate_204"]
    ];
    const lines = [];
    for (const [name, url] of targets) {
        const t0 = Date.now();
        try {
            await axios.get(url, { timeout: 8000, maxRedirects: 0, validateStatus: () => true, responseType: "stream" })
                .then((r) => { try { r.data.destroy(); } catch (_e) {} });
            lines.push(`• ${name}: ${Date.now() - t0} ms`);
        } catch (_e) {
            lines.push(`• ${name}: ❌ timeout`);
        }
    }
    return lines.join("\n");
}

function parseTargets(event, tokens) {
    if (event.messageReply && event.messageReply.senderID) return [String(event.messageReply.senderID)];
    const mentionIDs = Object.keys(event.mentions || {});
    if (mentionIDs.length) return mentionIDs.map(String);
    return tokens.filter((t) => /^\d{5,}$/.test(t));
}

module.exports.run = async function ({ api, event, args, Users }) {
    const { threadID, messageID } = event;
    const senderID = String(event.senderID);
    const send = (msg) => api.sendMessage(msg, threadID, messageID);

    let sub = (args[0] || "").toLowerCase();
    let rest = args.slice(1);

    // legacy: "adminonly on" / "adminonly off" / "adminonly"
    if (["on", "off"].includes(sub)) { rest = [sub]; sub = "only"; }

    // ---- ping (everyone)
    if (sub === "ping") {
        const start = Date.now();
        const ping = await netPing();
        const evTs = Number(event.timestamp || event.timestampMs || 0);
        const lag = evTs ? `\n⏱ Message delay: ${Math.max(0, start - evTs)} ms` : "";
        return send(`🏓 𝐍𝐞𝐭𝐰𝐨𝐫𝐤 𝐏𝐢𝐧𝐠\n${ping}${lag}`);
    }

    // ---- list (everyone)
    if (sub === "list" || sub === "all") {
        const cfg = global.config;
        const groups = [
            ["main", cfg.MAIN_ADMIN],
            ["level1", cfg.SECOND_ADMIN_L1],
            ["level2", cfg.SECOND_ADMIN]
        ];
        let out = [];
        for (const [kind, ids] of groups) {
            if (!ids || !ids.length) continue;
            out.push(`${KIND_LABEL[kind]}:`);
            for (const id of ids) {
                let name = id;
                try { name = (await Users.getNameUser(id)) || id; } catch (_e) {}
                out.push(`  - ${name} (${id})`);
            }
        }
        const mode = await adminPerm.getMode();
        const modeTxt = mode === "admin" ? "🔒 admin only" : mode === "qtv" ? "🔒 admin qtv only" : "🔓 off";
        return send(`📋 𝐀𝐝𝐦𝐢𝐧 𝐥𝐢𝐬𝐭\n\n${out.join("\n") || "No admin"}\n\nOnly-mode: ${modeTxt}`);
    }

    // ---- everything below needs permission 1 (main admin / level-1 admin)
    const needLevel1 = ["add", "remove", "rm", "delete", "del", "only", "qtv", "qtvonly"];
    if (needLevel1.includes(sub) && !adminPerm.hasLevel1(senderID)) {
        return send("⛔ You don't have permission to use this (only main admin / permission-1 admin).");
    }

    // ---- add
    if (sub === "add") {
        let tokens = rest.slice();
        let level = 2;
        const last = tokens[tokens.length - 1];
        if (last === "1" || last === "2") { level = Number(last); tokens.pop(); }

        const targets = parseTargets(event, tokens);
        if (!targets.length) return send("⚠️ Mention someone, reply to their message, or give a UID.\nUsage: admin add [@user | reply | uid] [1|2]");

        if (level === 1 && !adminPerm.isMainAdmin(senderID)) {
            return send("⛔ Only the main admin can give permission 1.");
        }

        const botID = String(api.getCurrentUserID ? api.getCurrentUserID() : "");
        const lines = [];
        for (const id of targets) {
            if (id === botID) { lines.push(`• ${id}: ❌ can't add the bot itself`); continue; }
            // a level-1 admin must not be able to downgrade/overwrite someone with level 1
            if (!adminPerm.isMainAdmin(senderID) && adminPerm.isLevel1Admin(id)) {
                lines.push(`• ${id}: ❌ only the main admin can change a permission-1 admin`);
                continue;
            }
            const res = adminPerm.addSecondAdmin(id, level);
            let name = id;
            try { name = (await Users.getNameUser(id)) || id; } catch (_e) {}
            if (res === "main") lines.push(`• ${name}: already main admin`);
            else if (res === "same") lines.push(`• ${name}: already admin (permission ${level})`);
            else lines.push(`• ${name}: ✅ ${res === "changed" ? "updated to" : "added as"} admin (permission ${level})`);
        }
        return send(`👮 𝐀𝐝𝐦𝐢𝐧\n${lines.join("\n")}`);
    }

    // ---- remove
    if (["remove", "rm", "delete", "del"].includes(sub)) {
        const targets = parseTargets(event, rest);
        if (!targets.length) return send("⚠️ Mention someone, reply to their message, or give a UID.\nUsage: admin remove [@user | reply | uid]");
        const lines = [];
        for (const id of targets) {
            if (!adminPerm.isMainAdmin(senderID) && adminPerm.isLevel1Admin(id)) {
                lines.push(`• ${id}: ❌ only the main admin can remove a permission-1 admin`);
                continue;
            }
            const res = adminPerm.removeSecondAdmin(id);
            let name = id;
            try { name = (await Users.getNameUser(id)) || id; } catch (_e) {}
            if (res === "main") lines.push(`• ${name}: ❌ main admin (use "self remove" / edit MAIN_ADMIN in config)`);
            else if (res === "none") lines.push(`• ${name}: not an admin`);
            else lines.push(`• ${name}: ✅ removed`);
        }
        return send(`👮 𝐀𝐝𝐦𝐢𝐧\n${lines.join("\n")}`);
    }

    // ---- only / qtv only
    let target = null; // "admin" | "qtv"
    let flag = null;
    if (sub === "only") { target = "admin"; flag = (rest[0] || "").toLowerCase(); }
    else if (sub === "qtvonly") { target = "qtv"; flag = (rest[0] || "").toLowerCase(); }
    else if (sub === "qtv" && (rest[0] || "").toLowerCase() === "only") { target = "qtv"; flag = (rest[1] || "").toLowerCase(); }

    if (target) {
        const current = await adminPerm.getMode();
        let enable;
        if (flag === "on") enable = true;
        else if (flag === "off") enable = false;
        else if (!flag) enable = current !== target; // toggle
        else return send(`⚠️ Usage: admin ${target === "qtv" ? "qtv only" : "only"} [on|off]`);

        if (enable) {
            await adminPerm.setMode(target);
            return send(target === "admin"
                ? "🔒 𝐀𝐝𝐦𝐢𝐧-𝐨𝐧𝐥𝐲 𝐦𝐨𝐝𝐞 𝐎𝐍 — only bot admins can use the bot (including trigger commands like baby/prefix)."
                : "🔒 𝐀𝐝𝐦𝐢𝐧 𝐐𝐓𝐕-𝐨𝐧𝐥𝐲 𝐦𝐨𝐝𝐞 𝐎𝐍 — only group admins + bot admins can use the bot.");
        }
        if (current === target) await adminPerm.setMode("off");
        return send(`🔓 ${target === "admin" ? "Admin-only" : "Admin QTV-only"} mode OFF${current === target ? " — everyone can use the bot again." : " (it was not active)."}`);
    }

    return send(HELP);
};
