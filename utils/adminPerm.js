/**
 * Central permission helper.
 *
 * Command permission levels (command.config.hasPermssion):
 *   0 = everyone
 *   1 = bot admin only  -> MAIN admin + SECOND admins that were given level 1
 *   2 = group admin + every bot admin (main, level-1, level-2)
 *   (3 = legacy value, treated exactly like 1)
 *
 * Bot admin kinds:
 *   MAIN   -> config.json "MAIN_ADMIN"        (full power, can grant level 1)
 *   LEVEL1 -> config.json "SECOND_ADMIN_L1"   (2nd admin that can use level 1 commands)
 *   LEVEL2 -> config.json "SECOND_ADMIN"      (2nd admin, same as a group admin: level 2 commands)
 *
 * Admin UIDs live ONLY in config.json (same policy as self.js) — never in the DB.
 *
 * Global "only" modes (stored in global.systemData "admin_only_mode"):
 *   false / "off"     -> everyone can use the bot
 *   true  / "admin"   -> only bot admins (main + all second admins)
 *   "qtv"             -> bot admins + group admins
 */
const fs = require("fs");

const MODE_KEY = "admin_only_mode";

function _list(key) {
  const cfg = global.config || {};
  if (!Array.isArray(cfg[key])) cfg[key] = [];
  return cfg[key];
}

const has = (arr, uid) => arr.map(String).includes(String(uid));

const isMainAdmin = (uid) => has(_list("MAIN_ADMIN"), uid);
const isLevel1Admin = (uid) => has(_list("SECOND_ADMIN_L1"), uid);
const isLevel2Admin = (uid) => has(_list("SECOND_ADMIN"), uid);

/** Any kind of bot admin. */
const isBotAdmin = (uid) => isMainAdmin(uid) || isLevel1Admin(uid) || isLevel2Admin(uid);

/** "main" | "level1" | "level2" | null */
function getAdminKind(uid) {
  if (isMainAdmin(uid)) return "main";
  if (isLevel1Admin(uid)) return "level1";
  if (isLevel2Admin(uid)) return "level2";
  return null;
}

/** Can run permission-1 commands (main admin or level-1 second admin). */
const hasLevel1 = (uid) => isMainAdmin(uid) || isLevel1Admin(uid);

/**
 * Core check used by handleCommand.
 * @param {number} reqPerm   command.config.hasPermssion
 * @param {string} uid       sender id
 * @param {boolean} isGroupAdmin sender is admin of the current group
 */
function canUse(reqPerm, uid, isGroupAdmin) {
  reqPerm = Number(reqPerm) || 0;
  if (reqPerm <= 0) return true;
  if (reqPerm === 2) return isBotAdmin(uid) || !!isGroupAdmin;
  return hasLevel1(uid); // 1 and legacy 3+
}

/** Group admin lookup (works with the cached thread info, falls back to Threads.getInfo). */
async function isGroupAdmin(threadID, uid, Threads) {
  threadID = String(threadID);
  if (threadID.includes("@")) return false; // e2ee JIDs: no group admin info available
  let info = null;
  try {
    info = (global.data && global.data.threadInfo && global.data.threadInfo.get(threadID)) || null;
    if (!info && Threads && typeof Threads.getInfo === "function") info = await Threads.getInfo(threadID);
  } catch (_e) {
    info = null;
  }
  const ids = info && Array.isArray(info.adminIDs) ? info.adminIDs : [];
  return ids.some((el) => String(el.id) === String(uid));
}

/** Normalised global mode: "off" | "admin" | "qtv" */
async function getMode() {
  let v = false;
  try { v = await global.systemData.get(MODE_KEY, false); } catch (_e) {}
  if (v === "qtv") return "qtv";
  if (v === true || v === "admin" || v === "on") return "admin";
  return "off";
}

async function setMode(mode) {
  const stored = mode === "qtv" ? "qtv" : mode === "admin" ? true : false;
  await global.systemData.set(MODE_KEY, stored);
  return mode;
}

/**
 * Returns true when the sender is BLOCKED by the global only-mode.
 * Used by handleCommand and handleCommandEvent.
 */
async function isBlockedByMode(threadID, uid, Threads) {
  const mode = await getMode();
  if (mode === "off") return false;
  if (isBotAdmin(uid)) return false;
  if (mode === "qtv") return !(await isGroupAdmin(threadID, uid, Threads));
  return true; // "admin"
}

// ---------------------------------------------------------------- persistence
function _save() {
  const configPath = global.client && global.client.configPath;
  if (!configPath) return;
  let fileCfg = {};
  try { fileCfg = JSON.parse(fs.readFileSync(configPath, "utf8")); } catch (_e) { fileCfg = {}; }
  fileCfg.MAIN_ADMIN = _list("MAIN_ADMIN").map(String);
  fileCfg.SECOND_ADMIN = _list("SECOND_ADMIN").map(String);
  fileCfg.SECOND_ADMIN_L1 = _list("SECOND_ADMIN_L1").map(String);
  delete fileCfg.ADMINBOT; // legacy key, replaced by MAIN_ADMIN
  fs.writeFileSync(configPath, JSON.stringify(fileCfg, null, 4), "utf8");
  // keep require() cache in sync for modules that still do require(configPath)
  try { const c = require.cache[require.resolve(configPath)]; if (c) c.exports = fileCfg; } catch (_e) {}
}

function _remove(arr, uid) {
  const i = arr.map(String).indexOf(String(uid));
  if (i > -1) arr.splice(i, 1);
  return i > -1;
}

/**
 * Add (or change level of) a second admin.
 * @param level 1 | 2   (default 2)
 * @returns {"added"|"changed"|"same"|"main"}
 */
function addSecondAdmin(uid, level = 2) {
  uid = String(uid);
  if (isMainAdmin(uid)) return "main";
  const l1 = _list("SECOND_ADMIN_L1");
  const l2 = _list("SECOND_ADMIN");
  const prev = getAdminKind(uid);
  const want = Number(level) === 1 ? "level1" : "level2";
  if (prev === want) return "same";
  _remove(l1, uid);
  _remove(l2, uid);
  (want === "level1" ? l1 : l2).push(uid);
  _save();
  return prev ? "changed" : "added";
}

/** Remove a second admin. Main admins can't be removed here (use `self remove`). */
function removeSecondAdmin(uid) {
  uid = String(uid);
  if (isMainAdmin(uid)) return "main";
  const a = _remove(_list("SECOND_ADMIN_L1"), uid);
  const b = _remove(_list("SECOND_ADMIN"), uid);
  if (!a && !b) return "none";
  _save();
  return "removed";
}

/**
 * Called once from main.js after config is loaded:
 *  - MAIN_ADMIN is the source of truth (legacy ADMINBOT is migrated into it)
 *  - global.config.ADMINBOT stays as a hidden alias of MAIN_ADMIN so every old
 *    `global.config.ADMINBOT` check keeps meaning "main admin".
 */
function init() {
  const cfg = global.config;
  const legacy = Array.isArray(cfg.ADMINBOT) ? cfg.ADMINBOT : [];
  if (!Array.isArray(cfg.MAIN_ADMIN)) cfg.MAIN_ADMIN = [];
  for (const id of legacy) if (!has(cfg.MAIN_ADMIN, id)) cfg.MAIN_ADMIN.push(String(id));
  cfg.MAIN_ADMIN = cfg.MAIN_ADMIN.map(String).filter(Boolean);
  if (!Array.isArray(cfg.SECOND_ADMIN)) cfg.SECOND_ADMIN = [];
  if (!Array.isArray(cfg.SECOND_ADMIN_L1)) cfg.SECOND_ADMIN_L1 = [];
  cfg.SECOND_ADMIN = cfg.SECOND_ADMIN.map(String).filter(Boolean);
  cfg.SECOND_ADMIN_L1 = cfg.SECOND_ADMIN_L1.map(String).filter(Boolean);
  Object.defineProperty(cfg, "ADMINBOT", {
    configurable: true,
    enumerable: false, // never written back into config.json
    get() { return cfg.MAIN_ADMIN; },
    set(v) { cfg.MAIN_ADMIN = v; },
  });
}

module.exports = {
  init,
  isMainAdmin, isLevel1Admin, isLevel2Admin, isBotAdmin, hasLevel1, getAdminKind,
  canUse, isGroupAdmin,
  getMode, setMode, isBlockedByMode,
  addSecondAdmin, removeSecondAdmin,
};
