const fs = require("fs");
const path = require("path");
const axios = require("axios");

const PREFIX_SYMBOL = "🎵";
const SEARCH_LIMIT = 50;
const CACHE_DIR = path.join(__dirname, "cache");

function normalize(str) {
	return String(str || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

// Levenshtein-based similarity: 0 (completely different) .. 1 (identical)
function similarity(a, b) {
	if (!a || !b) return 0;
	if (a === b) return 1;
	const m = a.length, n = b.length;
	let prev = Array.from({ length: n + 1 }, (_, j) => j);
	for (let i = 1; i <= m; i++) {
		const cur = [i];
		for (let j = 1; j <= n; j++) {
			cur[j] = Math.min(
				prev[j] + 1,
				cur[j - 1] + 1,
				prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
			);
		}
		prev = cur;
	}
	return 1 - prev[n] / Math.max(m, n);
}

// How well a track matches the query (0..1)
function matchScore(track, query) {
	const nq = normalize(query);
	const title = normalize(track.title);
	const artist = normalize(track.artist);
	let score = Math.max(
		similarity(nq, title),
		similarity(nq, title + artist),
		similarity(nq, artist + title)
	);
	if (nq && title.includes(nq)) score = Math.max(score, 0.85);
	return score;
}

// Compare the query against all tracks and return the closest one
function findBestTrack(tracks, query) {
	let best = null;
	let bestScore = -1;
	for (const track of tracks) {
		const s = matchScore(track, query);
		if (s > bestScore) {
			bestScore = s;
			best = track;
		}
	}
	return { best, bestScore };
}

// Try the common field names for a playable audio URL
function getAudioUrl(track) {
	const candidates = [
		track.audioUrl, track.audio_url, track.audio,
		track.playableUrl, track.playable_url,
		track.progressiveDownloadUrl, track.progressive_download_url,
		track.previewUrl, track.preview_url, track.previewAudioUrl,
		track.downloadUrl, track.download_url,
		track.streamUrl, track.stream_url,
		track.url, track.uri, track.src
	];
	return candidates.find(u => typeof u === "string" && /^https?:\/\//i.test(u)) || null;
}

async function downloadAudio(url, filePath) {
	const res = await axios.get(url, {
		responseType: "stream",
		timeout: 60000,
		headers: { "User-Agent": "Mozilla/5.0" }
	});
	await new Promise((resolve, reject) => {
		const writer = fs.createWriteStream(filePath);
		res.data.pipe(writer);
		writer.on("finish", resolve);
		writer.on("error", reject);
		res.data.on("error", reject);
	});
}

// Audio only: no body text, just the file
function sendAudioOnly(api, threadID, filePath) {
	return new Promise((resolve, reject) => {
		api.sendMessage(
			{ attachment: fs.createReadStream(filePath) },
			threadID,
			(err, info) => (err ? reject(err) : resolve(info))
		);
	});
}

module.exports.config = {
	name: "music",
	aliases: ["ms", "msticker", "musics"],
	premium: false,
	version: "1.4.0",
	hasPermssion: 0,
	credits: "rX",
	description: "Search 50 tracks, match the closest name, download and send only the audio",
	commandCategory: "music",
	usages: "[song name]",
	cooldowns: 5,
	prefix: true
};

module.exports.run = async function ({ api, event, args }) {
	const { threadID, messageID } = event;

	if (typeof api.searchMusic !== "function") {
		return api.sendMessage(
			"⚠️ Music API load hoyni. includes/metachat/plugins/ e searchMusic.js ache kina check koro.",
			threadID,
			messageID
		);
	}

	const query = args.join(" ").trim();
	if (!query) {
		return api.sendMessage(
			`${PREFIX_SYMBOL} Music\n\n` +
			`!music <song name>  → best match er audio pathabe\n\n` +
			`Example:\n !music believer\n !music shape of you`,
			threadID,
			messageID
		);
	}

	const react = emoji => { try { api.setMessageReaction(emoji, messageID, () => { }, true); } catch (_) { } };
	react("⏳");

	let tracks;
	try {
		tracks = await api.searchMusic(query, { limit: SEARCH_LIMIT });
	} catch (err) {
		react("❌");
		return api.sendMessage(`❌ Search failed: ${err.message || err}`, threadID, messageID);
	}

	if (!tracks || !tracks.length) {
		react("❌");
		return api.sendMessage(`❌ "${query}" er jonno kono gaan paoa jayni.`, threadID, messageID);
	}

	const { best } = findBestTrack(tracks.slice(0, SEARCH_LIMIT), query);

	const audioUrl = getAudioUrl(best);
	if (!audioUrl) {
		react("❌");
		return api.sendMessage(
			`❌ Audio URL paoa jayni.\nTrack keys: ${Object.keys(best).join(", ")}`,
			threadID,
			messageID
		);
	}

	// Preferred path: the music card. It sends the catalogue track's
	// progressive audio URL as a Lightspeed external-media message
	// (send_type 6), so Messenger renders the cover art + playable audio
	// without re-uploading the file. Verified against a live account.
	if (typeof api.sendMusicSticker === "function") {
		try {
			const info = await api.sendMusicSticker(best, threadID);
			react("🎵");
			return info;
		} catch (err) {
			// Fall through to the download + attachment path below.
		}
	}

	if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
	const filePath = path.join(CACHE_DIR, `music_${Date.now()}_${event.senderID}.mp3`);

	try {
		await downloadAudio(audioUrl, filePath);
		const info = await sendAudioOnly(api, threadID, filePath);
		react("🎵");
		return info;
	} catch (err) {
		react("❌");
		return api.sendMessage(`❌ Download/send failed: ${err.message || err}`, threadID, messageID);
	} finally {
		fs.unlink(filePath, () => { });
	}
};
