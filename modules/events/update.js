module.exports.config = {
    name: "update",
    eventType: ["log:thread-admins", "log:thread-name", "log:user-nickname", "log:thread-icon", "log:thread-color", "log:thread-call"],
    version: "1.1.0",
    credits: "rX",
    description: "Update team information quickly",
    envConfig: {
        sendNoti: true,
    },
};

module.exports.run = async function ({ event, api, Threads, Users }) {
    const fs = require("fs");
    const moment = require("moment-timezone");
    const iconPath = __dirname + "/emoji.json";
    if (!fs.existsSync(iconPath)) fs.writeFileSync(iconPath, JSON.stringify({}));

    const { threadID, logMessageType, logMessageData = {}, author } = event;

    // E2EE threads (JID-style IDs) have no numeric threadInfo row, so writing
    // back would throw; admin/thread events only ever arrive for classic groups.
    if (typeof threadID === "string" && threadID.includes("@")) return;

    const thread = global.data.threadData.get(threadID) || {};
    if (thread["adminUpdate"] === false) return;

    const { setData, getData } = Threads;
    const sendNoti = global.configModule[this.config.name] && global.configModule[this.config.name].sendNoti;

    // Send with a random avatar effect; falls back to plain text if it fails.
    const AVATAR_EFFECTS = ["avatar_love", "avatar_cry", "avatar_laugh", "avatar_angry"];
    const notify = (body) => {
        const effect = AVATAR_EFFECTS[Math.floor(Math.random() * AVATAR_EFFECTS.length)];
        try {
            api.sendMessage({ body, textEffect: effect }, threadID, (err) => {
                if (err) api.sendMessage(body, threadID, () => {});
            });
        } catch (_e) {
            api.sendMessage(body, threadID, () => {});
        }
    };

    // Bold Unicode converter. Non-strings are coerced so a missing name can
    // never crash the whole handler with "cannot read split of undefined".
    const boldMap = {
        "A": "\u{1D400}", "B": "\u{1D401}", "C": "\u{1D402}", "D": "\u{1D403}", "E": "\u{1D404}", "F": "\u{1D405}", "G": "\u{1D406}", "H": "\u{1D407}", "I": "\u{1D408}", "J": "\u{1D409}", "K": "\u{1D40A}", "L": "\u{1D40B}", "M": "\u{1D40C}",
        "N": "\u{1D40D}", "O": "\u{1D40E}", "P": "\u{1D40F}", "Q": "\u{1D410}", "R": "\u{1D411}", "S": "\u{1D412}", "T": "\u{1D413}", "U": "\u{1D414}", "V": "\u{1D415}", "W": "\u{1D416}", "X": "\u{1D417}", "Y": "\u{1D418}", "Z": "\u{1D419}",
        "a": "\u{1D41A}", "b": "\u{1D41B}", "c": "\u{1D41C}", "d": "\u{1D41D}", "e": "\u{1D41E}", "f": "\u{1D41F}", "g": "\u{1D420}", "h": "\u{1D421}", "i": "\u{1D422}", "j": "\u{1D423}", "k": "\u{1D424}", "l": "\u{1D425}", "m": "\u{1D426}",
        "n": "\u{1D427}", "o": "\u{1D428}", "p": "\u{1D429}", "q": "\u{1D42A}", "r": "\u{1D42B}", "s": "\u{1D42C}", "t": "\u{1D42D}", "u": "\u{1D42E}", "v": "\u{1D42F}", "w": "\u{1D430}", "x": "\u{1D431}", "y": "\u{1D432}", "z": "\u{1D433}",
        "0": "\u{1D7CE}", "1": "\u{1D7CF}", "2": "\u{1D7D0}", "3": "\u{1D7D1}", "4": "\u{1D7D2}", "5": "\u{1D7D3}", "6": "\u{1D7D4}", "7": "\u{1D7D5}", "8": "\u{1D7D6}", "9": "\u{1D7D7}",
    };
    const toBold = (text) => String(text == null ? "" : text).split("").map((c) => boldMap[c] || c).join("");

    const nameOf = async (id) => {
        if (!id) return "Unknown";
        try {
            return (await Users.getNameUser(id)) || String(id);
        } catch (_) {
            return String(id);
        }
    };

    try {
        const dataThread = (await getData(threadID)).threadInfo;
        if (!dataThread) return;
        if (!Array.isArray(dataThread.adminIDs)) dataThread.adminIDs = [];

        // The admin payload key casing differs between the MQTT delta and the
        // GraphQL/HTTP path, so accept both instead of silently doing nothing.
        const adminEvent = logMessageData.ADMIN_EVENT || logMessageData.admin_event || logMessageData.adminEvent;
        const targetID = logMessageData.TARGET_ID || logMessageData.target_id;

        switch (logMessageType) {
            case "log:thread-admins": {
                if (!targetID) break;
                const timeNow = moment.tz("Asia/Dhaka").format("dddd, h:mm A");

                if (adminEvent === "add_admin") {
                    if (!dataThread.adminIDs.some((a) => a.id === targetID)) {
                        dataThread.adminIDs.push({ id: targetID });
                    }
                    if (sendNoti) {
                        const msg = `[ \u{1D400}\u{1D403}\u{1D40C}\u{1D408}\u{1D40D} \u{1D400}\u{1D403}\u{1D403}\u{1D404}\u{1D403} ]
\u30fb${toBold("By")} : ${toBold(await nameOf(author))}
\u30fb${toBold("Made Admin")} : ${toBold(await nameOf(targetID))}
\u30fb${toBold("Time")} : ${toBold(timeNow)}`;
                        notify(msg);
                    }
                } else if (adminEvent === "remove_admin") {
                    dataThread.adminIDs = dataThread.adminIDs.filter((item) => item.id !== targetID);
                    if (sendNoti) {
                        const msg = `[ \u{1D400}\u{1D403}\u{1D40C}\u{1D408}\u{1D40D} \u{1D411}\u{1D404}\u{1D40C}\u{1D40E}\u{1D415}\u{1D404}\u{1D403} ]
\u30fb${toBold("By")} : ${toBold(await nameOf(author))}
\u30fb${toBold("Removed")} : ${toBold(await nameOf(targetID))}
\u30fb${toBold("Time")} : ${toBold(timeNow)}`;
                        notify(msg);
                    }
                }
                break;
            }

            case "log:thread-name": {
                dataThread.threadName = logMessageData.name || thread.threadName || "";
                if (sendNoti) {
                    notify(`[ \u{1D413}\u{1D407}\u{1D411}\u{1D404}\u{1D400}\u{1D403} \u{1D40D}\u{1D400}\u{1D40C}\u{1D404} ]
\u30fb${toBold("By")} : ${toBold(await nameOf(author))}
\u30fb${toBold("New Name")} : ${toBold(dataThread.threadName)}`);
                }
                break;
            }

            case "log:user-nickname": {
                const participantID = logMessageData.participant_id;
                if (!participantID) break;
                if (!dataThread.nicknames) dataThread.nicknames = {};
                const nick = logMessageData.nickname;
                if (nick) dataThread.nicknames[participantID] = nick;
                else delete dataThread.nicknames[participantID];
                if (sendNoti) {
                    notify(`[ \u{1D40D}\u{1D408}\u{1D402}\u{1D40A}\u{1D40D}\u{1D400}\u{1D40C}\u{1D404} ]
\u30fb${toBold("User")} : ${toBold(await nameOf(participantID))}
\u30fb${toBold("New Nickname")} : ${toBold(nick || "reset to original name")}`);
                }
                break;
            }

            case "log:thread-icon": {
                const icon = logMessageData.thread_icon || logMessageData.thread_icon_url;
                const preIcon = JSON.parse(fs.readFileSync(iconPath));
                if (sendNoti) {
                    notify(`[ \u{1D413}\u{1D407}\u{1D411}\u{1D404}\u{1D400}\u{1D403} \u{1D408}\u{1D402}\u{1D40E}\u{1D40D} ]
\u30fb${toBold("Changed By")} : ${toBold(await nameOf(author))}
\u30fb${toBold("Previous")} : ${preIcon[threadID] || "unknown"}
\u30fb${toBold("Current")} : ${icon}`);
                }
                if (icon) {
                    preIcon[threadID] = icon;
                    fs.writeFileSync(iconPath, JSON.stringify(preIcon));
                }
                break;
            }

            case "log:thread-color": {
                const color = logMessageData.thread_color || logMessageData.theme_color;
                if (sendNoti) {
                    notify(`[ \u{1D413}\u{1D407}\u{1D411}\u{1D404}\u{1D400}\u{1D403} \u{1D413}\u{1D407}\u{1D404}\u{1D40C}\u{1D404} ]
\u30fb${toBold("Changed By")} : ${toBold(await nameOf(author))}
\u30fb${toBold("Theme")} : ${toBold(color || "changed")}`);
                }
                break;
            }

            case "log:thread-call": {
                break;
            }
        }

        await setData(threadID, { threadInfo: dataThread });
    } catch (e) {
        console.error("[ adminUpdate ]", e && e.message ? e.message : e);
    }
};
