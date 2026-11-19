module.exports = function ({ api, models, Users, Threads, Currencies }) {
    return async function ({ event }) {
        const { handleReaction, commands } = global.client;
        const { messageID, threadID } = event;

        // Which user actually reacted?
        // - Non-E2EE: the MQTT delta sets `senderID` = reactor, `userID` =
        //   original message author.
        // - E2EE: the bridge maps `userID` = reactor, `senderID` = author.
        // Every command handler compares the reactor against
        // `handleReaction.author` (which was stored from the invoker), so
        // normalize `event.userID` to the reactor before dispatch — otherwise
        // the check always fails (author was the bot) and the reaction is
        // silently ignored.
        const isE2EE = event.isE2EE === true
            || event.type === 'e2ee_message_reaction'
            || (typeof threadID === 'string' && threadID.includes('@'));
        const reactor = isE2EE ? event.userID : event.senderID;
        if (reactor != null) event.userID = reactor;

        if (handleReaction.length !== 0) {
            const indexOfHandle = handleReaction.findIndex(e => e.messageID === messageID);

            if (indexOfHandle < 0) return;

            const indexOfMessage = handleReaction[indexOfHandle];
            const handleNeedExec = commands.get(indexOfMessage.name);

            if (!handleNeedExec) {
                return api.sendMessage(global.getText('handleReaction', 'missingValue'), threadID, messageID);
            }

            try {
                let getText2;

                if (handleNeedExec.languages && typeof handleNeedExec.languages === 'object') {
                    getText2 = (...value) => {
                        const react = handleNeedExec.languages || {};

                        if (!react.hasOwnProperty(global.config.language)) {
                            return api.sendMessage(global.getText('handleCommand', 'notFoundLanguage', handleNeedExec.config.name), threadID, messageID);
                        }

                        let lang = handleNeedExec.languages[global.config.language][value[0]] || '';

                        for (let i = value.length - 1; i >= 0; i--) {
                            const expReg = new RegExp('%' + i, 'g');
                            lang = lang.replace(expReg, value[i]);
                        }

                        return lang;
                    };
                } else {
                    getText2 = () => {};
                }

                const Obj = {
                    api,
                    event,
                    models,
                    Users,
                    Threads,
                    Currencies,
                    handleReaction: indexOfMessage,
                    Reaction: indexOfMessage,
                    reactor,
                    getText: getText2
                };

                await handleNeedExec.handleReaction(Obj);
                return;
            } catch (error) {
                return api.sendMessage(global.getText('handleReaction', 'executeError', error), threadID, messageID);
            }
        }
    };
};
