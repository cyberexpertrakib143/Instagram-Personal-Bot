"use strict";

const assert = require("assert");

console.log("Starting effects test suite...");

const ctx = {
    userID: "100000000000000",
    clientID: "test_client_id",
    globalOptions: { antiBan: false },
    mqttClient: {
        publish: function (topic, message, opts, cb) {
            if (typeof opts === "function") cb = opts;
            return cb ? cb(null) : undefined;
        },
        on: function () {},
        removeListener: function () {}
    }
};

const mockRes = {
    statusCode: 200,
    body: JSON.stringify({
        payload: {
            actions: [
                { thread_fbid: "12345", message_id: "mid.123", timestamp: Date.now() }
            ]
        }
    })
};

const defaultFuncs = {
    post: function () {
        return Promise.resolve(mockRes);
    }
};

const api = {};
api.OldMessage = require("../plugins/OldMessage")(defaultFuncs, api, ctx);
api.sendMessage = require("../plugins/sendMessage")(defaultFuncs, api, ctx);
api.sendMessageMqtt = require("../plugins/sendMessageMqtt")(defaultFuncs, api, ctx);

// Test 1: Property validation in sendMessage - should not throw for the
// supported option names, and should reject the removed aliases.
async function testPropertyValidation() {
    const validProps = [
        { body: "Hello hearts", textEffect: "hearts" },
        { body: "Hello fire", textEffect: "fire" },
        { body: "Hello confetti", textEffect: 3 },
        { body: "Hello reply", replyTo: "mid.100", textEffect: "hearts" },
        { body: "Hello singular heart", textEffect: "heart" },
        { body: "Hello present", textEffect: "present" },
        { body: "Hello flame", textEffect: "flame" },
        { body: "Hello powerup", power_up_style: "confetti" },
        { body: "Hello powerup id", power_up_style: 5 },
        { body: "Hello avatar love", textEffect: "avatar_love" },
        { body: "Hello avatar angry", textEffect: "avatar_angry" },
        { body: "Hello avatar laugh", power_up_style: "avatar_laugh" },
        { body: "Hello avatar cry", power_up_style: 1003 }
    ];

    for (const msg of validProps) {
        let error = null;
        try {
            // sendMessage is async: swallow the promise, we only care that the
            // synchronous option validation does not reject.
            Promise.resolve(api.sendMessage(msg, "12345", () => {})).catch(() => {});
        } catch (e) {
            error = e;
        }
        assert.strictEqual(error, null, `Should accept property object: ${JSON.stringify(msg)}`);
    }

    // These aliases were accepted-but-ignored before; they must now be rejected
    // so a caller can't silently lose their effect.
    const removedAliases = [
        "text_effect", "text_effect_id", "textEffectId", "textEffectID",
        "effect", "effect_id", "effectID", "text_effect_name",
        "effectName", "effect_name", "powerupStyle", "powerup_style",
        "powerUpStyle", "tags", "buttons", "call_to_actions", "url"
    ];
    for (const alias of removedAliases) {
        let threw = false;
        try {
            const msg = { body: "x" };
            msg[alias] = "1";
            await api.sendMessage(msg, "12345", () => {});
        } catch (e) {
            threw = true;
        }
        assert.strictEqual(threw, true, `Removed alias "${alias}" should now be rejected`);
    }
    console.log("✅ PASS - sendMessage allowedProperties validation for textEffect/power_up_style");
}

// Test 2: OldMessage form payload effect injection (power_up_style)
try {
    const capturedForms = [];
    const testDefaultFuncs = {
        post: function (url, jar, form) {
            capturedForms.push(Object.assign({}, form));
            return Promise.resolve(mockRes);
        }
    };

    const oldMsgApi = {};
    const oldMsgFunc = require("../plugins/OldMessage")(testDefaultFuncs, oldMsgApi, ctx);

    // Test textEffect: "hearts" -> power_up_style: 1
    oldMsgFunc({ body: "Heart effect", textEffect: "hearts" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test textEffect: "flame" -> power_up_style: 4
    oldMsgFunc({ body: "Fire effect", textEffect: "flame" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test replyTo alias & present synonym
    oldMsgFunc({ body: "Reply with effect", replyTo: "mid.999", textEffect: "present" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test halloween effect (enum 5)
    oldMsgFunc({ body: "Halloween effect", textEffect: "halloween" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test power_up_style raw value -> effect id
    oldMsgFunc({ body: "Powerup confetti", power_up_style: "confetti" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test avatar effect -> power_up_style
    oldMsgFunc({ body: "Avatar love", textEffect: "avatar_love" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    // Test numeric avatar id -> power_up_style
    oldMsgFunc({ body: "Avatar cry", power_up_style: 1003 }, "12345", (err, res) => {
        assert.strictEqual(err, null);
    });

    assert.strictEqual(capturedForms.length, 7);
    assert.strictEqual(capturedForms[0]["power_up_style"], 1, "hearts effect should map to 1");
    assert.strictEqual(capturedForms[1]["power_up_style"], 4, "flame synonym should map to 4");
    assert.strictEqual(capturedForms[2]["replied_to_message_id"], "mid.999", "replyTo alias should be set as replied_to_message_id");
    assert.strictEqual(capturedForms[2]["power_up_style"], 2, "present synonym should map to 2");
    assert.strictEqual(capturedForms[3]["power_up_style"], 5, "halloween should map to 5");
    assert.strictEqual(capturedForms[4]["power_up_style"], 3, "power_up_style 'confetti' should map to 3");
    assert.strictEqual(capturedForms[5]["power_up_style"], 1000, "avatar_love should map to power_up_style 1000");
    assert.strictEqual(capturedForms[6]["power_up_style"], 1003, "numeric 1003 should map to power_up_style 1003");
    assert.strictEqual(capturedForms[6]["text_effect_id"], undefined, "text_effect_id is not a real payload field and must never be set");

    console.log("✅ PASS - OldMessage payload effect and replyTo mapping");
} catch (err) {
    console.error("❌ FAIL - OldMessage test failed:", err);
    process.exit(1);
}

// Test 3: sendMessageMqtt payload effect injection (power_up_style)
try {
    let publishedContent = null;
    const testMqttCtx = {
        userID: "100000000000000",
        clientID: "test_client_id",
        globalOptions: {},
        mqttClient: {
            publish: function (topic, contentStr, cb) {
                publishedContent = JSON.parse(contentStr);
                return cb(null, "OK");
            }
        }
    };

    const mqttApi = {};
    const sendMessageMqttFunc = require("../plugins/sendMessageMqtt")(defaultFuncs, mqttApi, testMqttCtx);

    sendMessageMqttFunc({ body: "Halloween!", textEffect: "halloween", replyTo: "mid.777" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
        assert(publishedContent && publishedContent.payload, "Payload should exist");
        const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
        const tasks = payloadObj.tasks;
        assert(Array.isArray(tasks) && tasks.length > 0, "Tasks array should exist");
        const task0Payload = typeof tasks[0].payload === "string" ? JSON.parse(tasks[0].payload) : tasks[0].payload;
        assert.strictEqual(task0Payload.power_up_style, 5, "halloween should map to power_up_style 5");
        assert.strictEqual(task0Payload.text_effect_id, undefined, "text_effect_id must never be set");
        assert(task0Payload.reply_metadata, "reply_metadata should be created from replyTo alias");
        assert.strictEqual(task0Payload.reply_metadata.reply_source_id, "mid.777");
    });

    // Avatar effect travels in power_up_style.
    publishedContent = null;
    sendMessageMqttFunc({ body: "Avatar angry!", textEffect: "avatar_angry" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
        const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
        const task0Payload = typeof payloadObj.tasks[0].payload === "string" ? JSON.parse(payloadObj.tasks[0].payload) : payloadObj.tasks[0].payload;
        assert.strictEqual(task0Payload.power_up_style, 1001, "avatar_angry should map to power_up_style 1001");
        assert.strictEqual(task0Payload.text_effect_id, undefined, "avatar effect must not set text_effect_id");
    });

    // Numeric avatar id.
    publishedContent = null;
    sendMessageMqttFunc({ body: "Avatar laugh!", power_up_style: 1002 }, "12345", (err, res) => {
        assert.strictEqual(err, null);
        const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
        const task0Payload = typeof payloadObj.tasks[0].payload === "string" ? JSON.parse(payloadObj.tasks[0].payload) : payloadObj.tasks[0].payload;
        assert.strictEqual(task0Payload.power_up_style, 1002, "numeric 1002 should map to power_up_style 1002");
        assert.strictEqual(task0Payload.text_effect_id, undefined, "numeric avatar effect must not set text_effect_id");
    });

    // Effect names resolve through power_up_style (never text_effect_id).
    publishedContent = null;
    sendMessageMqttFunc({ body: "Alias routing", power_up_style: "confetti" }, "12345", (err, res) => {
        assert.strictEqual(err, null);
        const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
        const task0Payload = typeof payloadObj.tasks[0].payload === "string" ? JSON.parse(payloadObj.tasks[0].payload) : payloadObj.tasks[0].payload;
        assert.strictEqual(task0Payload.power_up_style, 3, "confetti should map to power_up_style 3");
        assert.strictEqual(task0Payload.text_effect_id, undefined, "text_effect_id must never be set");
    });

    console.log("✅ PASS - sendMessageMqtt payload effect and replyTo mapping");
} catch (err) {
    console.error("❌ FAIL - sendMessageMqtt test failed:", err);
    process.exit(1);
}

// Test 4: sendMessage must NOT fall back to the legacy HTTP endpoint when the
// MQTT publish succeeds but no /ls_resp ack arrives — otherwise the effect is
// dropped and the message arrives as plain text.
async function testNoAckDoesNotFallBackToHttp() {
    let publishedContent = null;
    let httpCalls = 0;

    const noAckCtx = {
        userID: "100000000000000",
        clientID: "test_client_id",
        globalOptions: { antiBan: false },
        mqttClient: {
            publish: function (topic, contentStr, opts, cb) {
                if (typeof opts === "function") cb = opts;
                publishedContent = JSON.parse(contentStr);
                if (cb) cb(null);
            },
            on: function () {},
            removeListener: function () {}
        }
    };
    const noAckDefaultFuncs = {
        post: function () {
            httpCalls++;
            return Promise.resolve(mockRes);
        }
    };

    const noAckApi = {};
    const sendMessageFunc = require("../plugins/sendMessage")(noAckDefaultFuncs, noAckApi, noAckCtx);

    await new Promise(function (resolve) {
        sendMessageFunc({ body: "Avatar love!", textEffect: "avatar_love" }, "12345", function () {
            resolve();
        });
    });

    assert.strictEqual(httpCalls, 0, "effect send must not fall back to HTTP when only the ack is missing");
    assert(publishedContent && publishedContent.payload, "MQTT payload should have been published");
    const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
    const task0Payload = typeof payloadObj.tasks[0].payload === "string" ? JSON.parse(payloadObj.tasks[0].payload) : payloadObj.tasks[0].payload;
    assert.strictEqual(task0Payload.power_up_style, 1000, "avatar_love must be published as numeric power_up_style 1000");
    assert.strictEqual(typeof task0Payload.power_up_style, "number", "power_up_style must be a JSON number, not a string");
    assert.strictEqual(task0Payload.text_effect_id, undefined, "text_effect_id must never be set");
}

// Test 5: avatar effects attach a freshly built GIF to the MQTT payload, so the
// client has an animated image to render the effect over.
async function testAvatarEffectBuildsGifAttachment() {
    let publishedContent = null;
    const uploadedStreams = [];

    const avatarCtx = {
        userID: "100000000000000",
        clientID: "test_client_id",
        globalOptions: { antiBan: false },
        mqttClient: {
            publish: function (topic, contentStr, opts, cb) {
                if (typeof opts === "function") cb = opts;
                publishedContent = JSON.parse(contentStr);
                if (cb) cb(null);
            },
            on: function () {},
            removeListener: function () {}
        }
    };
    const avatarDefaultFuncs = {
        post: function () { return Promise.resolve(mockRes); },
        postFormData: function (url, jar, form) {
            const entry = form.farr;
            uploadedStreams.push(entry && entry.value);
            return Promise.resolve({
                statusCode: 200,
                body: JSON.stringify({ payload: { metadata: [{ image_id: "999888777" }] } })
            });
        }
    };

    const avatarApi = {};
    const avatarSendMessage = require("../plugins/sendMessage")(avatarDefaultFuncs, avatarApi, avatarCtx);

    await new Promise(function (resolve) {
        avatarSendMessage({ body: "Avatar love!", textEffect: "avatar_love" }, "12345", function () {
            resolve();
        });
    });

    assert.strictEqual(uploadedStreams.length, 1, "avatar effect should upload exactly one GIF");
    const stream = uploadedStreams[0];
    assert(stream && typeof stream.path === "string" && stream.path.endsWith(".gif"), "uploaded stream should be named *.gif");

    const chunks = [];
    await new Promise(function (resolve, reject) {
        stream.on("data", function (c) { chunks.push(c); });
        stream.on("end", resolve);
        stream.on("error", reject);
    });
    const gif = Buffer.concat(chunks);
    assert.strictEqual(gif.slice(0, 6).toString("ascii"), "GIF89a", "built attachment must be a GIF");

    const payloadObj = typeof publishedContent.payload === "string" ? JSON.parse(publishedContent.payload) : publishedContent.payload;
    const task0Payload = typeof payloadObj.tasks[0].payload === "string" ? JSON.parse(payloadObj.tasks[0].payload) : payloadObj.tasks[0].payload;
    assert.strictEqual(task0Payload.power_up_style, 1000, "avatar_love must keep numeric power_up_style 1000");
    assert.strictEqual(task0Payload.send_type, 3, "avatar effect message must be an attachment send");
    assert.deepStrictEqual(task0Payload.attachment_fbids, ["999888777"], "uploaded GIF id must be attached to the message");
    console.log("✅ PASS - avatar effect builds and attaches a GIF");
}

testPropertyValidation().then(function () {
    return testNoAckDoesNotFallBackToHttp();
}).then(function () {
    console.log("✅ PASS - no-ack MQTT send keeps effect and skips HTTP fallback");
    return testAvatarEffectBuildsGifAttachment();
}).then(function () {
    console.log("\n🎉 ALL EFFECT TESTS PASSED SUCCESSFULLY");
}).catch(function (err) {
    console.error("❌ FAIL - effect test suite failed:", err);
    process.exit(1);
});
