"use strict";

const axios = require("axios");
const fs = require("fs");
const path = require("path");
const FormData = require("form-data");

module.exports.config = {
  name: "mirax",
  aliases: ["marix", "img"],
  version: "3.0.0",
  hasPermssion: 1,
  credits: "rX",
  description: "MiraX AI — browse every model, run a preset, a tool or your own prompt",
  commandCategory: "image",
  usages:
    "mirax                      -> model list\n" +
    "mirax -m <query>           -> search models\n" +
    "mirax --<model> -t         -> that model's templates\n" +
    "mirax --<model> -p         -> that model's presets\n" +
    "mirax --<model> -c <text>  -> custom prompt\n" +
    "mirax --<text2img> -c <text> -> prompt only, no photo\n" +
    "mirax --<tool>             -> what a tool needs\n" +
    "mirax --<tool> -o <label>  -> run a tool with an option (hair / age …)\n" +
    "mirax --<tool> +           -> reply 2 photos (clothes / face swap)\n" +
    "mirax <template>           -> reply a photo\n" +
    "mirax -c                   -> credits left",
  cooldowns: 15,
  dependencies: { axios: "", "form-data": "" },
};

const API_BASE = "https://mirax.lovie.me".replace(/\/+$/, "");
const API_KEY = "mimg_4462c513e777372b8871fd293d27cb1fb41b7e9a";
const MARIX_TOKEN = "";

const CACHE_DIR = path.join(__dirname, "cache");
const MAX_BYTES = 15 * 1024 * 1024;
const CACHE_TTL = 60 * 1000;

const prefix = () => (global.config && global.config.PREFIX) || "!";

const SMALL_CAPS = {
  a: "ᴀ", b: "ʙ", c: "ᴄ", d: "ᴅ", e: "ᴇ", f: "ꜰ", g: "ɢ", h: "ʜ", i: "ɪ", j: "ᴊ",
  k: "ᴋ", l: "ʟ", m: "ᴍ", n: "ɴ", o: "ᴏ", p: "ᴘ", q: "ǫ", r: "ʀ", s: "s", t: "ᴛ",
  u: "ᴜ", v: "ᴠ", w: "ᴡ", x: "x", y: "ʏ", z: "ᴢ",
};

function B(str) {
  return String(str).replace(/[a-z]/g, (c) => SMALL_CAPS[c]);
}

const TG_LINE = `📩 ${B("Telegram")} : @miraxAi_bot`;

// The site calls the ready-made effects "templates" in some places and
// "presets" in others, so both spellings map to the same mode.
const FLAGS = {
  "-t": "templates", "--templates": "templates", "-templates": "templates",
  "-p": "presets", "--presets": "presets", "-l": "presets", "--list": "presets",
  "-c": "custom", "--custom": "custom",
  "-m": "models", "--models": "models",
  "-o": "option", "--option": "option", "--opt": "option",
  "+": "second", "++": "second",
  "-h": "help", "--help": "help",
};

const cache = new Map();

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function authHeaders() {
  return API_KEY ? { "x-api-key": API_KEY } : {};
}

function send(api, msg, threadID, replyID) {
  return new Promise((resolve, reject) => {
    api.sendMessage(msg, threadID, (err, info) => (err ? reject(err) : resolve(info)), replyID);
  });
}

function setReact(api, emoji, messageID) {
  return new Promise((resolve) => {
    if (!messageID || typeof api.setMessageReaction !== "function") return resolve();
    try {
      api.setMessageReaction(emoji, messageID, () => resolve(), true);
    } catch (e) {
      resolve();
    }
  });
}

// ---------------------------------------------------------------- API calls

async function fetchModels() {
  return cached("models", async () => {
    const { data } = await axios.get(`${API_BASE}/generators`, { timeout: 30000 });
    if (!data || !data.success) throw new Error((data && data.error) || "could not load models");
    const list = (data.generators || []).map((g) => ({
      slug: g.slug,
      name: g.name || g.slug,
      group: g.group || "",
      widget: g.widget || "",
      custom: !!g.custom,
      multi: !!g.multi,
      source: "generator",
      templateCount: g.templateCount != null ? g.templateCount : (g.templates || []).length,
    }));
    list.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    return list;
  });
}

// swapfaces.ai is the same platform as myimg.ai but exposes far more actions
// (face swap, clothes swap, hair/age/emotion edits, video …). Its tools are a
// second kind of "model" here, driven through POST /api/swapfaces.
async function fetchTools() {
  return cached("tools", async () => {
    try {
      const { data } = await axios.get(`${API_BASE}/tools`, { timeout: 30000 });
      if (!data || !data.success) return [];
      return (data.tools || [])
        .filter((t) => t.runnable)
        .map((t) => ({
          slug: t.slug,
          name: titleCase(t.slug),
          group: t.category || "tools",
          widget: "",
          custom: false,
          multi: false,
          source: "tool",
          input: t.input || "image",
          photos: 1,
          templateCount: t.presetCount || 0,
          optionGroups: t.optionGroups || [],
          hasPrompt: !!t.hasPrompt,
          heading: t.heading || "",
          actionType: t.actionType || "",
        }));
    } catch (e) {
      return [];
    }
  });
}

/** Every model the bot can run: the generators first, then the tools. */
async function fetchAllModels() {
  return cached("all", async () => {
    const [generators, tools] = await Promise.all([fetchModels(), fetchTools()]);
    return [...generators, ...tools];
  });
}

async function fetchTemplates(generator) {
  return cached(`tpl:${generator || "*"}`, async () => {
    const url = generator
      ? `${API_BASE}/templates?generator=${encodeURIComponent(generator)}`
      : `${API_BASE}/templates`;
    const { data } = await axios.get(url, { timeout: 30000, headers: authHeaders() });
    if (!data || !data.success) throw new Error((data && data.error) || "could not load templates");
    return data.templates || [];
  });
}

/** One tool's full shape (media kind, photo count, preset field, chips). */
async function fetchToolDetail(slug) {
  return cached(`tool:${slug}`, async () => {
    try {
      const { data } = await axios.get(`${API_BASE}/tool?slug=${encodeURIComponent(slug)}`, { timeout: 30000 });
      return data && data.success ? data.tool : null;
    } catch (e) {
      return null;
    }
  });
}

async function fetchAxes(generator) {
  return cached(`axes:${generator}`, async () => {
    try {
      const { data } = await axios.get(
        `${API_BASE}/custom-options?generator=${encodeURIComponent(generator)}`,
        { timeout: 30000 }
      );
      const options = (data && data.options) || {};
      return Object.keys(options).filter((k) => k !== "__promptTemplate");
    } catch (e) {
      return [];
    }
  });
}

async function getQuota() {
  const { data } = await axios.get(`${API_BASE}/api/quota`, { timeout: 30000, headers: authHeaders() });
  if (!data || !data.success) throw new Error((data && data.error) || "could not load credits");
  return data.quota || null;
}

async function generate(image, { template, style, generator, textMode, tool, preset, options, image2 }) {
  const headers = { ...authHeaders() };

  if (tool) {
    // A swapfaces tool: POST /api/swapfaces with the tool slug. Two-photo tools
    // (clothes swap, face swap) carry the second photo as `image2`.
    const form = new FormData();
    if (image) form.append("image", image.buffer, { filename: image.filename });
    if (image2) form.append("image2", image2.buffer, { filename: image2.filename });
    form.append("tool", tool);
    if (preset) form.append("preset", preset);
    if (style) form.append("style", style);
    for (const [k, v] of Object.entries(options || {})) {
      if (v != null && v !== "") form.append(k, String(v));
    }
    if (MARIX_TOKEN) form.append("token", MARIX_TOKEN);

    const { data } = await axios.post(`${API_BASE}/api/swapfaces`, form, {
      timeout: 600000,
      maxBodyLength: MAX_BYTES * 3,
      headers: { ...form.getHeaders(), ...headers },
    });
    if (!data || !data.success) throw new Error((data && data.error) || "generation failed");
    return { ...data.result, quota: data.quota || null };
  }

  if (textMode && !image) {
    // t2i pages take a prompt and nothing else; the API posts it to
    // /api/image/text-to-image-v2, so a JSON body is enough.
    const { data } = await axios.post(
      `${API_BASE}/api/myimg`,
      { style, generator, token: MARIX_TOKEN || undefined },
      { timeout: 300000, headers: { ...headers, "Content-Type": "application/json" } }
    );
    if (!data || !data.success) throw new Error((data && data.error) || "generation failed");
    return { ...data.result, quota: data.quota || null };
  }

  const form = new FormData();
  form.append("image", image.buffer, { filename: image.filename });
  if (template) form.append("template", template);
  if (style) form.append("style", style);
  if (generator) form.append("generator", generator);
  if (MARIX_TOKEN) form.append("token", MARIX_TOKEN);

  const { data } = await axios.post(`${API_BASE}/api/myimg`, form, {
    timeout: 300000,
    maxBodyLength: MAX_BYTES * 2,
    headers: { ...form.getHeaders(), ...headers },
  });

  if (!data || !data.success) throw new Error((data && data.error) || "generation failed");
  return { ...data.result, quota: data.quota || null };
}

// ------------------------------------------------------------- model lookup

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function titleCase(slug) {
  return String(slug || "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
}

// `--undress` is a prefix of two slugs, and users abbreviate freely
// ("ai pron gen"), so score every candidate and prefer the shortest slug on a
// tie. `mirax -m <query>` is the reliable escape hatch.
function findModel(models, query) {
  const q = norm(query);
  if (!q) return null;

  const scored = [];
  for (const m of models) {
    const slug = norm(m.slug);
    const name = norm(m.name);
    let score = 0;
    if (slug === q || name === q) score = 100;
    else if (slug.startsWith(q) || name.startsWith(q)) score = 80;
    else if (slug.includes(q) || name.includes(q)) score = 60;
    else if (q.includes(slug)) score = 40;
    else {
      const toks = q.split("-").filter(Boolean);
      const hit = toks.filter((t) => slug.includes(t)).length;
      if (hit) score = 20 + (hit / toks.length) * 10;
    }
    if (score) scored.push({ m, score, len: m.slug.length });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || a.len - b.len || a.m.slug.localeCompare(b.m.slug));
  return scored[0].m;
}

function searchModels(models, query) {
  const toks = norm(query).split("-").filter(Boolean);
  if (!toks.length) return models;
  return models.filter((m) => {
    const hay = `${norm(m.slug)} ${norm(m.name)} ${norm(m.group)}`;
    return toks.every((t) => hay.includes(t));
  });
}

// ----------------------------------------------------------------- rendering

function modelLine(m, i) {
  const bits = [];
  if (m.templateCount > 0) bits.push(`(${m.templateCount})`);
  if (m.custom) bits.push(B("custom"));
  if (m.widget === "t2i") bits.push(B("text2img"));
  if (m.source === "tool") bits.push(B("tool"));
  if (m.multi) bits.push(B("2 photos"));
  return `${i + 1}. ${m.name}${bits.length ? " " + bits.join(" · ") : ""}`;
}

function modelList(models, title) {
  return (
    `🎀 𝗠𝗶𝗿𝗮𝗫 𝗔𝗶 · ${B(title)} (${models.length})\n\n` +
    models.map(modelLine).join("\n") +
    `\n\n${B("presets")}: ${prefix()}mirax --<model> -p` +
    `\n${B("custom")}: ${prefix()}mirax --<model> -c <prompt>`
  );
}

function numbered(list) {
  return list.map((t, i) => `[${i + 1}] ${t.name}`).join("\n");
}

function templateList(model, templates, title) {
  return (
    `🖼️ ${model.name.toUpperCase()} · ${B(title)} (${templates.length})\n\n` +
    numbered(templates) +
    `\n\n${B("use")}: ${prefix()}mirax --${model.slug} -p <name>`
  );
}

function presetList(model, presets, axes) {
  const bits = [];
  if (model.custom) bits.push(B("custom"));
  if (model.multi) bits.push(B("2 photos"));
  return (
    `🎨 ${model.name.toUpperCase()} · ${B("presets")} (${presets.length})\n` +
    (bits.length ? `${bits.join(" · ")}\n` : "") +
    `\n${numbered(presets)}` +
    (axes.length ? `\n\n⚙️ ${B("custom axes")}: ${axes.join(", ")}` : "") +
    `\n\n${B("use")}: ${prefix()}mirax --${model.slug} -p <name>` +
    `\n${B("or")}: ${prefix()}mirax --${model.slug} -c <prompt>`
  );
}

/** A tool's help: what media it takes, plus its presets and option chips. */
function toolHelp(model, detail) {
  const lines = [`🧰 𝗠𝗶𝗿𝗮𝗫 𝗔𝗶 · ${model.name}`, ""];
  if (detail && detail.heading) lines.push(detail.heading, "");
  const media = (detail && detail.input) || model.input;
  const photos = detail ? detail.photos : 1;
  lines.push(`📥 ${B(`takes: ${media}${photos > 1 ? " ×2" : ""}`)}`);
  if (detail && detail.secondRole) lines.push(`➕ ${B(`second file: the ${detail.secondRole}`)}`);
  if (detail && detail.presets && detail.presets.length) {
    lines.push(
      "",
      `🎨 ${B("presets")} (${detail.presets.length})`,
      numbered(detail.presets.map((p) => ({ name: p.label })))
    );
  }
  for (const g of (detail && detail.optionGroups) || []) {
    lines.push("", `⚙️ ${B("options")} · ${g.group}`, g.options.map((o) => o.label).join(" · "));
  }
  lines.push("", `${B("run")}: ${prefix()}mirax --${model.slug}${photos > 1 ? " +" : ""}`);
  const groups = (detail && detail.optionGroups) || [];
  if (groups.length) {
    lines.push(`${B("with an option")}: ${prefix()}mirax --${model.slug} -o ${groups[0].options[0].label}`);
  }
  if (model.hasPrompt) lines.push(`${B("with a prompt")}: ${prefix()}mirax --${model.slug} -c <text>`);
  return lines.filter(Boolean).join("\n");
}

function modelHelp(model) {
  const bits = [];
  if (model.custom) bits.push(B("custom prompt"));
  if (model.multi) bits.push(B("needs 2 photos"));
  if (model.widget === "t2i") bits.push(B("text2img"));
  return (
    `🎀 𝗠𝗶𝗿𝗮𝗫 𝗔𝗶 · ${model.name}\n\n` +
    `${B("presets")}: ${prefix()}mirax --${model.slug} -p\n` +
    `${B("custom")}: ${prefix()}mirax --${model.slug} -c <prompt>` +
    (model.templateCount === 0 ? `\n\n${B("this model has no presets")}` : "") +
    (bits.length ? `\n${bits.join(" · ")}` : "")
  );
}

function helpText() {
  return `🎀 𝗠𝗶𝗿𝗮𝗫 𝗔𝗶\n\n${module.exports.config.usages}`;
}

function fmtDuration(sec) {
  const s = Math.max(1, Math.round(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${s}s`;
}

function quotaLines(q, verbose = false) {
  if (!q) return verbose ? [B("No limits on this key.")] : [];
  const lines = [];

  if (q.revoked) lines.push(`🚫 ${B(`Key revoked${q.revokedReason ? ` (${q.revokedReason})` : ""}`)}`);
  if (q.daysLeft != null) lines.push(`⏳ ${B(`Key expires in ${Math.max(0, q.daysLeft)}d`)}`);
  else if (verbose) lines.push(`⏳ ${B("Key never expires")}`);

  if (q.credits) {
    const c = q.credits;
    lines.push(`🎟️ ${B(`Credits: ${c.remaining}/${c.limit} left${c.oneTime ? " (one-time)" : ""}`)}`);
    if (c.remaining <= 0) lines.push(TG_LINE);
  } else if (verbose) lines.push(`🎟️ ${B("Credits: unlimited")}`);

  if (q.daily) {
    const d = q.daily;
    lines.push(`📅 ${B(`Daily: ${d.remaining}/${d.limit} left`)}`);
    lines.push(`🔄 ${B(`Refreshes in ${fmtDuration(d.resetsInSec)}`)}`);
  } else if (verbose) lines.push(`📅 ${B("Daily: no limit")}`);

  return lines;
}

function limitMessage(err) {
  const body = err && err.response && err.response.data;
  if (!body || typeof body !== "object" || Buffer.isBuffer(body)) return null;
  const q = body.quota || null;

  if (body.code === "daily_limit" && q && q.daily) {
    const out = [
      `⏳ ${B(`Daily limit reached (${q.daily.used}/${q.daily.limit})`)}`,
      `🔄 ${B(`Refreshes in ${fmtDuration(q.daily.resetsInSec)}`)}`,
    ];
    if (q.credits) out.push(`🎟️ ${B(`Credits: ${q.credits.remaining}/${q.credits.limit} left`)}`);
    return out.join("\n");
  }
  if (body.code === "key_revoked") {
    const reason =
      q && q.credits && q.revokedReason === "credits used up"
        ? `all ${q.credits.limit} credits are used up`
        : (q && q.revokedReason) || "no longer valid";
    return `🚫 ${B(`This key has been revoked — ${reason}.`)}\n\n${TG_LINE}`;
  }
  if (body.code === "limit_reached") {
    const c = q && q.credits;
    return (
      (c ? `🎟️ ${B(`No credits left (${c.remaining}/${c.limit}).`)}` : `🎟️ ${B("No credits left.")}`) +
      `\n\n${TG_LINE}`
    );
  }
  return null;
}

// ------------------------------------------------------------ arg handling

function parseArgs(args) {
  const tokens = (args || []).map((s) => String(s)).filter(Boolean);
  const out = { model: null, mode: null, arg: null, option: null, second: false };
  let i = 0;

  // `--<model>` comes first and may be split over several words
  // ("--ai porn gen"), so consume tokens until a known flag shows up.
  if (tokens[i] && /^--/.test(tokens[i])) {
    const head = tokens[i].slice(2);
    if (head && !FLAGS[`--${head.toLowerCase()}`] && !FLAGS[`-${head.toLowerCase()}`]) {
      const parts = [head];
      i++;
      while (i < tokens.length && !FLAGS[tokens[i].toLowerCase()]) parts.push(tokens[i++]);
      out.model = parts.join("-");
    }
  }

  const rest = [];
  for (; i < tokens.length; i++) {
    const low = tokens[i].toLowerCase();
    if (!out.mode && FLAGS[low]) {
      out.mode = FLAGS[low];
      continue;
    }
    // `-o <label>` takes the next token as the option value.
    if (out.mode === "option" && out.option == null) {
      out.option = tokens[i];
      continue;
    }
    rest.push(tokens[i]);
  }
  if (out.mode === "second") out.second = true;
  out.arg = rest.join(" ").trim() || null;
  return out;
}

function pickAttachments(event) {
  const rep = (event.messageReply && event.messageReply.attachments) || [];
  const own = Array.isArray(event.attachments) ? event.attachments : [];
  return (rep.length ? rep : own).filter((a) => a && a.url);
}

function getUrl(attachment) {
  if (!attachment) return null;
  const candidates = [
    attachment.url,
    attachment.largePreviewUrl,
    attachment.previewUrl,
    attachment.thumbnailUrl,
    attachment.uri,
    attachment.src,
  ];
  for (const u of candidates) {
    if (typeof u === "string" && /^https?:\/\//i.test(u)) return u;
  }
  if (attachment.payload && typeof attachment.payload.url === "string" && /^https?:\/\//i.test(attachment.payload.url)) {
    return attachment.payload.url;
  }
  return null;
}

async function resolveAttachment(api, attachment) {
  if (!attachment) return null;
  if (
    attachment.isE2EE &&
    !(attachment.url && /^https?:\/\//.test(attachment.url)) &&
    typeof api.resolveE2EEAttachment === "function"
  ) {
    try {
      attachment = await api.resolveE2EEAttachment(attachment);
    } catch (e) {}
  }
  return attachment;
}

function extFromUrl(url) {
  try {
    const raw = path.extname(new URL(url).pathname || "");
    if (raw && raw.length <= 5) return raw;
  } catch (e) {}
  return ".jpg";
}

async function download(url) {
  const res = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 90000,
    maxContentLength: MAX_BYTES,
    maxBodyLength: MAX_BYTES,
    headers: { "User-Agent": "Mozilla/5.0" },
  });
  return { buffer: Buffer.from(res.data), filename: `mirax-src${extFromUrl(url)}` };
}

function readError(err) {
  const body = err && err.response && err.response.data;
  if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
    if (typeof body.error === "string") return body.error;
    if (body.detail) return typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
  }
  if (Buffer.isBuffer(body)) {
    try {
      const j = JSON.parse(body.toString());
      if (j.error) return j.error;
    } catch (e) {}
  }
  return (err && err.message) || "unknown error";
}


// ------------------------------------------------------------------- runner

module.exports.run = async function ({ api, event, args }) {
  const { threadID, messageID } = event;
  const reply = (m) => send(api, m, threadID, messageID);

  const text = (args || []).join(" ").trim();
  const urlMatch = text.match(/^https?:\/\/\S+/i);
  const urlInArgs = urlMatch ? urlMatch[0] : null;

  const { model: modelQuery, mode, arg, option, second } = parseArgs(args);

  const rawAttachments = pickAttachments(event);
  const attachments = [];
  for (const a of rawAttachments) attachments.push(await resolveAttachment(api, a));
  const photoUrls = attachments.map(getUrl).filter(Boolean);
  if (!photoUrls.length && urlInArgs) photoUrls.push(urlInArgs);
  const hasPhoto = photoUrls.length > 0;

  try {
    const models = await fetchAllModels();

    if (mode === "help") return reply(helpText());

    // `-c` on its own is the credits shorthand; `--<model> -c <text>` is a prompt.
    if (mode === "custom" && !modelQuery && !arg) {
      const quota = await getQuota();
      return reply(`🎟️ ${B("Mirax Credits")}\n\n${quotaLines(quota, true).join("\n")}`);
    }

    if (mode === "models") {
      const found = searchModels(models, arg || "");
      if (!found.length) return reply(`🔍 ${B(`no model matches "${arg}"`)}\n\n${prefix()}mirax -m`);
      return reply(modelList(found, arg ? `models · ${arg}` : "models"));
    }

    if (!mode && !modelQuery && !arg && !hasPhoto) return reply(modelList(models, "models"));

    if (mode === "templates") {
      if (!modelQuery) {
        const templates = await fetchTemplates(null);
        return reply(
          `🖼️ ${B("all templates")} (${templates.length})\n\n${numbered(templates)}\n\n` +
            `${B("per model")}: ${prefix()}mirax --<model> -t`
        );
      }
      const model = findModel(models, modelQuery);
      if (!model) return reply(`🔍 ${B(`no model matches "${modelQuery}"`)}\n\n${prefix()}mirax -m`);
      if (model.source === "tool") {
        const detail = await fetchToolDetail(model.slug);
        return reply(toolHelp(model, detail));
      }
      const templates = await fetchTemplates(model.slug);
      if (!templates.length) return reply(modelHelp(model));
      return reply(templateList(model, templates, "templates"));
    }

    if (mode === "presets" || mode === "custom" || mode === "option" || mode === "second") {
      const model = modelQuery ? findModel(models, modelQuery) : null;
      if (!model) {
        return reply(
          `🔍 ${B("pick a model first")}\n\n${prefix()}mirax -m\n\n` +
            `${B("e.g.")} ${prefix()}mirax --${models[0].slug} -${mode === "presets" ? "p" : "c"}`
        );
      }

      // A swapfaces tool runs its own way: media kind, photo count and options
      // all come from GET /tool, not from the template list.
      if (model.source === "tool") {
        return await runTool({ api, event, threadID, messageID, reply, model, mode, arg, option, photoUrls });
      }

      if (!hasPhoto) {
        // t2i pages generate from the prompt alone, so `--<model> -c <text>`
        // runs straight away rather than waiting for a photo.
        const textMode = model.widget === "t2i";
        if (mode === "custom" && arg && textMode) {
          return await runGeneration({
            api, event, threadID, messageID, reply,
            photoUrl: null, template: null, style: arg, generator: model.slug, label: arg, textMode: true,
          });
        }
        if (mode === "custom") {
          return reply(
            `✍️ ${B("custom prompt")}: ${prefix()}mirax --${model.slug} -c <prompt>\n\n${modelHelp(model)}`
          );
        }
        const presets = await fetchTemplates(model.slug);
        if (!presets.length) return reply(modelHelp(model));
        const hits = arg
          ? presets.filter(
              (t) =>
                t.name.toLowerCase().includes(arg.toLowerCase()) ||
                String(t.id || "").toLowerCase().includes(arg.toLowerCase())
            )
          : presets;
        if (!hits.length) {
          return reply(
            `🔍 ${B(`no preset matches "${arg}" in ${model.name}`)}\n\n${prefix()}mirax --${model.slug} -p`
          );
        }
        const axes = await fetchAxes(model.slug);
        return reply(presetList(model, hits, axes));
      }

      if (mode === "presets" && !arg) {
        return reply(
          `🎨 ${B(`pick a preset for ${model.name}`)}\n\n${prefix()}mirax --${model.slug} -p\n\n` +
            `${B("or a prompt")}: ${prefix()}mirax --${model.slug} -c <text>`
        );
      }

      return await runGeneration({
        api, event, threadID, messageID, reply,
        photoUrl: photoUrls[0],
        template: mode === "presets" ? arg : null,
        style: mode === "custom" ? arg : null,
        generator: model.slug,
        label: arg,
      });
    }

    // `--<model>` on its own: a tool's help (or a run, if a photo is attached),
    // otherwise that model's templates.
    if (modelQuery && !arg) {
      const model = findModel(models, modelQuery);
      if (!model) return reply(`🔍 ${B(`no model matches "${modelQuery}"`)}\n\n${prefix()}mirax -m`);
      if (model.source === "tool") {
        if (hasPhoto) {
          return await runTool({ api, event, threadID, messageID, reply, model, mode, arg, option, photoUrls });
        }
        const detail = await fetchToolDetail(model.slug);
        return reply(toolHelp(model, detail));
      }
      const templates = await fetchTemplates(model.slug);
      if (!templates.length) return reply(modelHelp(model));
      return reply(templateList(model, templates, "templates"));
    }

    // Bare template name: generate when a photo is attached, otherwise help the
    // user find the right preset.
    if (arg) {
      if (hasPhoto) {
        return await runGeneration({
          api, event, threadID, messageID, reply,
          photoUrl: photoUrls[0], template: arg, style: null, generator: null, label: arg,
        });
      }
      const all = await fetchTemplates(null);
      const q = arg.toLowerCase();
      const hits = all.filter(
        (t) => t.name.toLowerCase().includes(q) || String(t.id || "").toLowerCase().includes(q)
      );
      if (!hits.length) return reply(`🔍 ${B(`no template matches "${arg}"`)}\n\n${prefix()}mirax -t`);
      return reply(
        `🖼️ ${B("templates matching")} "${arg}" (${hits.length})\n\n${numbered(hits)}\n\n` +
          `${B("reply a photo with")}: ${prefix()}mirax <template>`
      );
    }

    return reply(helpText());
  } catch (err) {
    return reply(limitMessage(err) || `❌ ${readError(err)}`).catch(() => {});
  }
};

/** Run a swapfaces tool: check its media, resolve the option, then POST. */
async function runTool({ api, event, threadID, messageID, reply, model, mode, arg, option, photoUrls }) {
  const detail = await fetchToolDetail(model.slug);
  const needs = detail ? detail.photos : model.photos || 1;
  const media = (detail && detail.input) || model.input;
  const groups = (detail && detail.optionGroups) || [];

  if (!photoUrls.length) return reply(toolHelp(model, detail));
  if (needs > 1 && photoUrls.length < 2) {
    return reply(
      `📷 ${B(`this tool needs ${needs} files — the ${(detail && detail.secondRole) || "second"} too`)}\n\n` +
        `${B("reply to a message that has both, or pass two image URLs")}\n\n${toolHelp(model, detail)}`
    );
  }

  // `-p <label>` picks a gallery preset; `-o <label>` picks an option chip;
  // a bare `-o` lists the chips.
  let preset = null;
  if (mode === "presets" && arg) preset = arg;
  if (mode === "option") {
    if (!option) {
      if (!groups.length) return reply(`${B("this tool has no options")}\n\n${toolHelp(model, detail)}`);
      return reply(toolHelp(model, detail));
    }
    preset = option;
  }
  const style = mode === "custom" ? arg : null;

  await setReact(api, "⏳", messageID);
  try {
    const images = [];
    for (const u of photoUrls.slice(0, Math.max(1, needs))) {
      const img = await download(u);
      if (!img.buffer.length) throw new Error("the file is empty");
      if (img.buffer.length > MAX_BYTES) throw new Error(`file is too large (${img.buffer.length} bytes)`);
      images.push(img);
    }

    const result = await generate(images[0], { tool: model.slug, style, preset, image2: images[1] || null });
    if (!result || !result.resultUrl) throw new Error("no file returned by API");

    await deliver({ api, threadID, messageID, result, label: model.name, model: model.slug, media, source: "tool" });
    await setReact(api, "✅", messageID);
  } catch (err) {
    await reply(limitMessage(err) || `❌ ${B("failed")}: ${readError(err)}`).catch(() => {});
    await setReact(api, "❌", messageID);
  }
}

async function runGeneration({ api, event, threadID, messageID, reply, photoUrl, template, style, generator, label, textMode }) {
  if (!photoUrl && !(textMode && style)) {
    return reply(
      `📷 ${B("reply to a photo (or attach one / pass an image URL)")}\n\n` +
        `${B("usage")}: ${prefix()}mirax ${generator ? `--${generator} ` : ""}${style ? `-c ${label}` : label}`
    );
  }

  await setReact(api, "⏳", messageID);
  try {
    let image = null;
    if (photoUrl) {
      image = await download(photoUrl);
      if (!image.buffer.length) throw new Error("the photo is empty");
      if (image.buffer.length > MAX_BYTES) throw new Error(`photo is too large (${image.buffer.length} bytes)`);
    }

    const result = await generate(image, { template, style, generator, textMode });
    if (!result || !result.resultUrl) throw new Error("no image returned by API");

    await deliver({ api, threadID, messageID, result, label, model: generator, source: "generator" });
    await setReact(api, "✅", messageID);
  } catch (err) {
    await reply(limitMessage(err) || `❌ ${B("failed")}: ${readError(err)}`).catch(() => {});
    await setReact(api, "❌", messageID);
  }
}

/** Download the result and post it with the usual caption. */
async function deliver({ api, threadID, messageID, result, label, model, media, source }) {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  const tmpFile = path.join(CACHE_DIR, `mirax-${result.actionId || Date.now()}${extFromUrl(result.resultUrl)}`);

  let stream = null;
  try {
    const imgRes = await axios.get(result.resultUrl, { responseType: "arraybuffer", timeout: 180000 });
    fs.writeFileSync(tmpFile, Buffer.from(imgRes.data));

    stream = fs.createReadStream(tmpFile);
    stream.on("error", () => {});

    const title = result.template || (source === "tool" ? label : result.style ? B("custom prompt") : label);
    // The API resolves result.generator through a global template-id map, so a
    // preset shared across pages can report a different one than the user
    // pinned. Prefer the explicit choice; fall back to the API's answer.
    const shownModel = model || result.generator;

    await send(
      api,
      {
        body:
          `✅ ${title}\n` +
          (result.templateId ? `🖼️ ${B("template")}: ${result.templateId}\n` : "") +
          (source === "tool" ? `🧰 ${B("tool")}: ${label}${media ? ` · ${media}` : ""}\n` : "") +
          (shownModel ? `🧩 ${B("model")}: ${shownModel}\n` : "") +
          `⏱️ ${result.costTime != null ? result.costTime + "s" : "—"} · ` +
          `${result.consumedCredits != null ? result.consumedCredits + " credits" : "—"}`,
        attachment: stream,
      },
      threadID,
      messageID
    );
  } finally {
    if (stream) stream.destroy();
    setTimeout(() => fs.unlink(tmpFile, () => {}), 5000);
  }
}

