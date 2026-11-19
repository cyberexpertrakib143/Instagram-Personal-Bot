module.exports.config = {
	name: "uptime",
	aliases: ["up", "runtime", "upt"],
	version: "1.6.0",
	hasPermssion: 0,
	credits: "rX",
	description: "Show bot status with session age, region and random Messenger avatar effect",
	commandCategory: "system",
	usages: "uptime",
	cooldowns: 5
};

const os = require("os");

const STATUS_EFFECTS = ["avatar_love", "avatar_cry", "avatar_laugh", "avatar_angry"];

let lastEffect = null;

function pickStatusEffect() {
	let pool = STATUS_EFFECTS.filter(e => e !== lastEffect);
	if (!pool.length) pool = STATUS_EFFECTS;
	const effect = pool[Math.floor(Math.random() * pool.length)];
	lastEffect = effect;
	return effect;
}

function formatUptime(totalSeconds) {
	totalSeconds = Math.max(0, Math.floor(totalSeconds));

	const days = Math.floor(totalSeconds / 86400);
	const hours = Math.floor((totalSeconds % 86400) / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;

	const parts = [];
	if (days) parts.push(`${days}d`);
	if (days || hours) parts.push(`${hours}h`);
	if (days || hours || minutes) parts.push(`${minutes}m`);
	parts.push(`${seconds}s`);

	return parts.join(" ");
}

function formatBytes(bytes) {
	if (!bytes || bytes < 0) return "0 B";

	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;

	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit++;
	}

	return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function getMqttClient() {
	return (
		global.mqttClient ||
		global.client?.api?.ctx?.mqttClient ||
		global.client?.mqttClient ||
		null
	);
}

function mqttStatus() {
	const client = getMqttClient();

	if (!client) {
		return { label: "🔴 Offline", connected: false };
	}

	const connected =
		typeof client.connected === "boolean" ? client.connected : true;

	return {
		label: connected ? "🟢 Online" : "🟡 Reconnecting",
		connected
	};
}

function botRegion() {
	return (
		global.client?.api?._ctx?.region ||
		global.client?.api?.ctx?.region ||
		global.config?.FCAOption?.region ||
		"N/A"
	);
}

// Always live process uptime
function getBotUptime() {
	return process.uptime();
}

// Age of the login session. The cookies' `creation` field is NOT the real
// session start: tough-cookie stamps it with "now" every time the appstate is
// (re)loaded, and the runtime rewrites appstate.json on startup, so it always
// reports a few minutes. The real session start is embedded in the `xs`
// cookie value as a unix-seconds field: `6:<token>:2:<timestamp>:-1:-1`.
function xsSessionTimestamp(xsValue) {
	if (!xsValue) return null;

	let fields;
	try {
		fields = decodeURIComponent(String(xsValue)).split(":");
	} catch {
		fields = String(xsValue).split(":");
	}

	const isUnixSec = v => /^\d{10}$/.test(v) && Number(v) > 946684800; // > 2000-01-01

	// Field index 3 is the conventional session timestamp; scan as a fallback
	// in case Facebook changes the layout.
	const candidate = fields[3];
	if (candidate && isUnixSec(candidate)) return Number(candidate);

	for (const f of fields) {
		if (isUnixSec(f)) return Number(f);
	}

	return null;
}

function sessionAge() {
	try {
		const path = require("path");
		const fs = require("fs");
		const file = path.join(
			global.client?.mainPath || process.cwd(),
			global.config?.APPSTATEPATH || "appstate.json"
		);

		const raw = JSON.parse(fs.readFileSync(file, "utf8"));
		const cookies = Array.isArray(raw) ? raw : raw?.cookies || [];
		const xs = cookies.find(c => (c.key || c.name) === "xs");

		const startedAt = xsSessionTimestamp(xs?.value);
		if (!startedAt) return "N/A";

		const ageSec = Math.max(0, Date.now() / 1000 - startedAt);
		const hours = Math.floor(ageSec / 3600);
		const minutes = Math.floor((ageSec % 3600) / 60);

		return `${hours}h ${minutes}m ago`;
	} catch {
		return "N/A";
	}
}

function buildReport(event) {
	const totalMem = os.totalmem();
	const usedMem = totalMem - os.freemem();
	const botMem = process.memoryUsage().rss;

	const cpuCount = (os.cpus() || []).length;
	const load = os.loadavg ? os.loadavg()[0] : 0;
	const cpuText =
		cpuCount && load > 0
			? `${Math.min(100, (load / cpuCount) * 100).toFixed(1)}%`
			: "N/A";

	const latency = event?.timestamp
		? Math.max(0, Date.now() - Number(event.timestamp))
		: 0;

	const commandCount = global.client?.commands?.size || 0;
	const botName = global.config?.BOTNAME || "Mari";
	const prefix = global.config?.PREFIX || "!";
	const version = global.config?.version || "N/A";
	const mqtt = mqttStatus();

	return [
		"╭─ MARI STATUS",
		`├ State     : ${mqtt.label}`,
		`├ Uptime    : ${formatUptime(getBotUptime())}`,
		`├ Account   : ${botName}`,
		`├ Prefix    : ${prefix}`,
		`├ Commands  : ${commandCount}`,
		`├ Ping      : ${latency}ms`,
		`├ Session   : ${sessionAge()}`,
		`├ Region    : ${botRegion()}`,
		"├─ Server",
		`│  ⎙ RAM     : ${formatBytes(usedMem)} / ${formatBytes(totalMem)}`,
		`│  ⎙ Bot RAM : ${formatBytes(botMem)}`,
		`│  ⎙ CPU     : ${cpuText}`,
		`│  ⎙ Node    : ${process.version}`,
		`│  ⎙ MQTT    : ${mqtt.connected ? "Online" : "Offline"}`,
		"├─ Bot",
		`│  ⎙ Version : v${version}`,
		"╰─ Author: rX"
	].join("\n");
}

module.exports.run = async function ({ api, event }) {
	const { threadID, messageID } = event;

	const effect = pickStatusEffect();
	const report = buildReport(event);

	try {
		// tryeff er moto: callback/reply chhara, shudhu body + textEffect
		await api.sendMessage({ body: report, textEffect: effect }, threadID);
	} catch (err) {
		try {
			// effect fail korle plain reply
			await api.sendMessage(report, threadID, messageID);
		} catch (e) {
			console.error("[uptime] send failed:", e?.message || e);
		}
	}
};
