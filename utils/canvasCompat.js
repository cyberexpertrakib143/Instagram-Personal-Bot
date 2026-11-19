"use strict";

// Compatibility layer for the legacy `canvas` (node-canvas) API on top of
// `@napi-rs/canvas`. node-canvas needs cairo/pango dev headers and a native
// build, which most hosting images don't ship; `@napi-rs/canvas` is a
// prebuilt binary and is what the rest of this repo already uses. This shim
// keeps the handful of node-canvas call sites working without a toolchain:
//
//   const Canvas = require("../../utils/canvasCompat");
//   const { loadImage, createCanvas } = Canvas;
//   Canvas.registerFont(path, { family: "Kalpurush" });
//
// Differences handled here:
//   - `registerFont(path, { family })` -> `GlobalFonts.registerFromPath(path, family)`
//   - `canvas.toBuffer()` (node-canvas defaults to PNG) -> `toBuffer("image/png")`
//   - `loadImage` accepts a path / Buffer / data URL / http(s) URL
const napi = require("@napi-rs/canvas");

function registerFont(filePath, options) {
    const family = options && (options.family || options.name);
    try {
        return napi.GlobalFonts.registerFromPath(filePath, family);
    } catch (err) {
        console.error("[canvasCompat] registerFont failed:", (err && err.message) || err);
        return null;
    }
}

function wrapCanvas(canvas) {
    if (!canvas || canvas.__nodeCanvasCompat) return canvas;
    const originalToBuffer = canvas.toBuffer.bind(canvas);
    canvas.toBuffer = function (mime, config) {
        if (typeof mime === "string" && mime) return originalToBuffer(mime, config);
        return originalToBuffer("image/png");
    };
    Object.defineProperty(canvas, "__nodeCanvasCompat", { value: true, enumerable: false });
    return canvas;
}

function createCanvas(width, height) {
    return wrapCanvas(napi.createCanvas(width, height));
}

function loadImage(source, ...rest) {
    return napi.loadImage(source, ...rest);
}

module.exports = Object.assign({}, napi, {
    createCanvas,
    loadImage,
    registerFont
});
