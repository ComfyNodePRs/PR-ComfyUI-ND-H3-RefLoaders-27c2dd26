// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// List edits shared by the ndApi actions: items are addressed by uid (or index).
const at = (list, key) => (typeof key === "number" && !list.some((x) => x?.uid === key) ? key
  : list.findIndex((x) => String(x?.uid) === String(key)));

export function findBy(list, key) { const i = at(list, key); return i >= 0 ? list[i] : null; }

export function removeBy(list, key) {
  const i = at(list, key);
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

export function moveBy(list, key, to) {
  const i = at(list, key);
  if (i < 0) return false;
  const [x] = list.splice(i, 1);
  list.splice(Math.max(0, Math.min(list.length, Number(to) || 0)), 0, x);
  return true;
}

export function setBy(list, key, patch) {
  const x = findBy(list, key);
  if (!x) return false;
  Object.assign(x, typeof patch === "function" ? patch(x) : patch);
  return true;
}

/** Draw a picture (by URL) cover-fitted into a canvas; resolves true when drawn. */
export function paintURL(canvas, url, w, h, label = "") {
  const ctx = canvas?.getContext?.("2d");
  if (!ctx) return Promise.resolve(false);
  canvas.width = w; canvas.height = h;
  const fallback = () => {
    ctx.fillStyle = "#2a2b2e"; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#ccc"; ctx.font = `${Math.max(9, Math.round(h / 6))}px sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(label, w / 2, h / 2);
    return true;
  };
  if (!url) return Promise.resolve(fallback());
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      res(true);
    };
    img.onerror = () => res(fallback());
    img.src = url;
  });
}
