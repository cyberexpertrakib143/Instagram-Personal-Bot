"use strict";

// Offline tests for the setProfilePicture plugin and the !setprofilepicture
// command. No network: the FCA defaultFuncs are mocked.

const assert = require("assert");
const { Readable } = require("stream");
const EventEmitter = require("events");

console.log("Starting setProfilePicture test suite...");

const ctx = {
  userID: "100000000000000",
  clientID: "test_client_id",
  globalOptions: { antiBan: false },
};

function makePlugin(overrides) {
  const calls = [];
  const defaultFuncs = {
    postFormData: function (url, jar, form) {
      calls.push({ kind: "postFormData", url, form });
      if (overrides && overrides.uploadError) {
        return Promise.resolve({
          statusCode: 200,
          body: JSON.stringify({ error: { error: overrides.uploadError } }),
          request: { headers: {}, uri: {}, method: "POST" },
        });
      }
      return Promise.resolve({
        statusCode: 200,
        body: JSON.stringify({ payload: { fbid: "PHOTO_123" } }),
        request: { headers: {}, uri: {}, method: "POST" },
      });
    },
    post: function (url, jar, form) {
      calls.push({ kind: "post", url, form });
      return Promise.resolve({
        statusCode: 200,
        body: JSON.stringify([{ data: { profile_picture_set: { ok: true } } }]),
        request: { headers: {}, uri: {}, method: "POST" },
      });
    },
  };
  const api = {};
  const fn = require("../plugins/setProfilePicture")(defaultFuncs, api, ctx);
  return { fn, calls };
}

function readable() {
  const s = Readable.from([Buffer.from("fake-image-bytes")]);
  s.path = "avatar.jpg";
  return s;
}

async function testUploadThenSet() {
  const { fn, calls } = makePlugin();
  const ok = await fn(readable(), "", null);
  assert.strictEqual(ok, true, "plugin resolves true on success");
  assert.strictEqual(calls[0].kind, "postFormData");
  assert.strictEqual(calls[0].url, "https://www.facebook.com/profile/picture/upload/");
  assert.strictEqual(calls[1].kind, "post");
  assert.strictEqual(calls[1].url, "https://www.facebook.com/api/graphql/");
  const vars = JSON.parse(calls[1].form.variables);
  assert.strictEqual(vars.input.existing_photo_id, "PHOTO_123", "uses uploaded photo id");
  assert.strictEqual(vars.input.profile_pic_method, "EXISTING");
  assert.strictEqual(vars.input.actor_id, ctx.userID);
  assert.strictEqual(vars.input.skip_cropping, true);
  assert.strictEqual(calls[1].form.doc_id, "5066134240065849");
  console.log("✅ PASS - setProfilePicture uploads then sets the uploaded photo");
}

async function testRejectsNonImage() {
  const { fn } = makePlugin();
  let err = null;
  try { await fn({ not: "an image" }, "", null); } catch (e) { err = e; }
  assert.ok(err, "non-stream/non-path/non-url input is rejected");
  console.log("✅ PASS - setProfilePicture rejects invalid input");
}

async function testUploadErrorPropagates() {
  const { fn } = makePlugin({ uploadError: { error: "Upload denied" } });
  let err = null;
  try { await fn(readable(), "", null); } catch (e) { err = e; }
  assert.ok(err, "upload error is rejected");
  assert.strictEqual(
    JSON.stringify(err).includes("Upload denied"),
    true,
    "upload error message propagates"
  );
  console.log("✅ PASS - setProfilePicture propagates upload errors");
}

const tests = [testUploadThenSet, testRejectsNonImage, testUploadErrorPropagates];

(async function run() {
  for (const t of tests) await t();

  // ── command: reply/attachment/url handling ────────────────────────────────
  global.nodemodule = {
    axios: { get: () => Promise.resolve({ data: Readable.from([Buffer.from("img")]) }) },
  };
  const cmd = require("../../../modules/commands/setprofilepicture");
  const sent = [];
  const api = { sendMessage: (m) => sent.push(m), setProfilePicture: () => Promise.resolve(true) };

  await cmd.run({ api, event: { threadID: "t", messageID: "m", messageReply: { attachments: [{ type: "photo", url: "https://x/y.jpg" }] } }, args: [] });
  assert.ok(/updated/i.test(sent[sent.length - 1]), "reply photo updates the picture");

  await cmd.run({ api, event: { threadID: "t", messageID: "m", attachments: [] }, args: [] });
  assert.ok(/Reply to a photo/i.test(sent[sent.length - 1]), "no photo asks for one");

  await cmd.run({ api, event: { threadID: "t", messageID: "m" }, args: ["https://x/z.png"] });
  assert.ok(/updated/i.test(sent[sent.length - 1]), "url argument updates the picture");

  api.setProfilePicture = () => Promise.reject({ error: "Not logged in" });
  await cmd.run({ api, event: { threadID: "t", messageID: "m" }, args: ["https://x/z.png"] });
  assert.ok(/Failed/.test(sent[sent.length - 1]), "plugin error is reported back");
  console.log("✅ PASS - !setprofilepicture command reply/attach/url/error paths");

  console.log("🎉 ALL setProfilePicture TESTS PASSED SUCCESSFULLY");
})().catch((err) => {
  console.error("❌ FAILED:", err && (err.stack || err.message || err));
  process.exit(1);
});
