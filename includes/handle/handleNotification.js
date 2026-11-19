module.exports = function ({ api }) {
    const moment = require("moment-timezone");
    const alertTarget = require("../../utils/alertTarget");
    const botID = api.getCurrentUserID();
    const form = {
        av: botID,
        fb_api_req_friendly_name: "CometNotificationsDropdownQuery",
        fb_api_caller_class: "RelayModern",
        doc_id: "5025284284225032",
        variables: JSON.stringify({
            "count": 5,
            "environment": "MAIN_SURFACE",
            "menuUseEntryPoint": true,
            "scale": 1
        })
    };
try {
api.httpPost("https://www.facebook.com/api/graphql/", form, (error, response) => {
            if (error || !response) return;
            let data;
            try {
                data = JSON.parse(response).data.viewer;
            } catch (_) {
                return; // malformed / non-JSON response — nothing to report
            }
            if (!data || !data.notifications_page) return;
            const getMinutesOfTime = (d1, d2) => Math.ceil((d2.getTime() - d1.getTime()) / (60 * 1000));
            for (const notification of data.notifications_page.edges) {
                if (notification.node.row_type !== 'NOTIFICATION') continue;
                const audio = data.notifications_sound_path[1];
                const count = data.notifications_unseen_count;
                const body = notification.node.notif.body.text;
                const link = notification.node.notif.url;
                const timestamp = notification.node.notif.creation_time.timestamp;
                const time = moment.tz(timestamp * 1000, "Asia/Dhaka").format("HH:mm:ss || DD/MM/YYYY");
                if (getMinutesOfTime(new Date(timestamp * 1000), new Date()) <= 1) {
                    const msg = `===【 NOTIFICATION 】===
━━━━━━━━━━━━━━━━━━━━
[⏰] → Time: ${time}
[💬] → Message: ${body}
━━━━━━━━━━━━━━━━━━━━
[🔗] → Link: ${link}`;
      // Deliver to the configured alert recipient. When that inbox is E2EE,
      // alertTarget routes through the Labyrinth bridge using the JID we
      // actually learned for the peer (a constructed JID is not deliverable).
      const target = alertTarget.primaryRecipient(global.config.NDH && global.config.NDH[0]);
      if (!target) continue;
      alertTarget.sendAlert(api, target, msg);
                }
            }
        });
    } catch (e) {
      //  console.error(`An error occurred while sending notification: ${e}`);
    }
};
