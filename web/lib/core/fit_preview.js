// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Geometry of Image Fit, identical to common/fit.py (_fit_canvas): what the
// preview draws is what gets encoded.
export const REFMOD_MODES = ["Crop", "Pad", "Stretch"];
export const REFPACK_MODES = ["Keep", "Crop", "Pad", "Stretch"];
export const REFMOD_DEFAULT = "Pad";
export const REFPACK_DEFAULT = "Keep";
export const PAD_DEFAULT = "#FFFFFF";

// Python's round() is banker's rounding; match it for .5 cases.
export function pyRound(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (Math.abs(d - 0.5) < 1e-12) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

export function checkHex(v) {
  const s = String(v ?? "").trim();
  return /^#?[0-9a-fA-F]{6}$/.test(s) ? `#${s.replace(/^#/, "").toUpperCase()}` : null;
}

/** canvas_32: the frame the first source sets. */
export function canvas32(w0, h0, shortEdge) {
  const scale = Math.min(1, shortEdge / Math.min(h0, w0));
  return [Math.max(32, pyRound((w0 * scale) / 32) * 32), Math.max(32, pyRound((h0 * scale) / 32) * 32)];
}

/** RefPack (BExplains) size: down to `megapixels`, sides multiple of 32. */
export function areaSize(w, h, megapixels, shortEdge = null) {
  let scale = Math.min(1, Math.sqrt((megapixels * 1e6) / (w * h)));
  if (shortEdge != null) scale = Math.min(scale, shortEdge / Math.min(w, h));
  return [Math.max(32, pyRound((w * scale) / 32) * 32), Math.max(32, pyRound((h * scale) / 32) * 32)];
}

/**
 * Where a w x h source lands on a tw x th frame.
 * -> {dx, dy, dw, dh, sx, sy, sw, sh, pad} in frame / source pixels.
 */
export function fitRect(w, h, tw, th, mode) {
  if (mode === "Stretch") return { dx: 0, dy: 0, dw: tw, dh: th, sx: 0, sy: 0, sw: w, sh: h, pad: false };
  if (mode === "Pad") {
    const scale = Math.min(tw / w, th / h);
    const nw = Math.max(1, Math.min(tw, pyRound(w * scale)));
    const nh = Math.max(1, Math.min(th, pyRound(h * scale)));
    return { dx: Math.floor((tw - nw) / 2), dy: Math.floor((th - nh) / 2), dw: nw, dh: nh,
      sx: 0, sy: 0, sw: w, sh: h, pad: true };
  }
  // Crop: comfy.utils.common_upscale(..., "center") trims the source to the target aspect first
  const old = w / h, target = tw / th;
  let x = 0, y = 0;
  if (old > target) x = pyRound((w - w * (target / old)) / 2);
  else if (old < target) y = pyRound((h - h * (old / target)) / 2);
  const sx = x, sy = y, sw = w - 2 * x, sh = h - 2 * y;
  return { dx: 0, dy: 0, dw: tw, dh: th, sx, sy, sw, sh, pad: false };
}

/** Draw a preview of `img` fitted to tw x th on a 2D context (scaled to the canvas). */
export function drawFit(ctx, img, w, h, tw, th, mode, pad = PAD_DEFAULT) {
  const cw = ctx.canvas.width, ch = ctx.canvas.height;
  const k = Math.min(cw / tw, ch / th);
  const ox = (cw - tw * k) / 2, oy = (ch - th * k) / 2;
  ctx.clearRect(0, 0, cw, ch);
  const r = fitRect(w, h, tw, th, mode);
  if (r.pad) { ctx.fillStyle = checkHex(pad) || PAD_DEFAULT; ctx.fillRect(ox, oy, tw * k, th * k); }
  ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, ox + r.dx * k, oy + r.dy * k, r.dw * k, r.dh * k);
}
