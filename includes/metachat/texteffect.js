module.exports.config = {
    name: "texteffect",
    version: "1.0.0",
    hasPermssion: 0,
    credits: "rX",
    description: "Send text with Messenger effects (hearts, gift, confetti, fire, halloween)",
    commandCategory: "utility",
    usages: "[hearts|gift|confetti|fire|halloween] [message]",
    cooldowns: 3
};

module.exports.run = async function ({ api, event, args }) {
    const { threadID, messageID } = event;
    if (!args[0]) {
        return api.sendMessage(
            "⚠️ Usage: texteffect [effect] [message]\n\n" +
            "Available effects (power_up_style):\n" +
            "1. hearts / heart / love\n" +
            "2. gift / present / box\n" +
            "3. confetti / party / celebration\n" +
            "4. fire / flame / hot\n" +
            "5. halloween",
            threadID,
            messageID
        );
    }

    const effectType = args[0].toLowerCase();
    const messageText = args.slice(1).join(" ") || `Testing ${effectType} effect! ✨`;

    return api.sendMessage(
        {
            body: messageText,
            textEffect: effectType
        },
        threadID,
        (err, info) => {
            if (err) {
                return api.sendMessage(`❌ Error sending effect: ${err.message || err}`, threadID, messageID);
            }
        },
        messageID
    );
};
