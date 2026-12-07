// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
import { postJSON } from "./api.js";

// The common Neural Dreamer NSFW switch (R2-7, D11.7), shared with the ND LoRA
// gallery on purpose: one eye turns NSFW previews on or off in every ND window.
//   localStorage["nd-nsfw-show"] = "1" (shown), <html data-nd-nsfw="show|hide">,
//   the window event "nd-nsfw-change" (detail.show), synced across tabs.
// These three names are ND-wide, not ndh3rl-prefixed (allowed in tests/py/test_namespace.py).

export const NSFW_KEY = "nd-nsfw-show";
export const NSFW_EVENT = "nd-nsfw-change";
let memShow = false;            // when the browser keeps nothing

export function nsfwShown() {
  try { return globalThis.localStorage?.getItem(NSFW_KEY) === "1"; } catch { return memShow; }
}

export function applyNsfw() {
  try { document.documentElement.dataset.ndNsfw = nsfwShown() ? "show" : "hide"; } catch { /* no document */ }
}

export function setNsfwShown(on) {
  memShow = !!on;
  try { if (on) localStorage.setItem(NSFW_KEY, "1"); else localStorage.removeItem(NSFW_KEY); } catch { /* private mode */ }
  applyNsfw();
  window.dispatchEvent(new CustomEvent(NSFW_EVENT, { detail: { show: !!on } }));
}

let wired = false;
/** Follow the switch from other tabs and set <html data-nd-nsfw> once. */
export function wireNsfw() {
  if (wired || typeof window === "undefined") return;
  wired = true;
  window.addEventListener("storage", (e) => {
    if (e.key !== NSFW_KEY && e.key !== null) return;
    applyNsfw();
    window.dispatchEvent(new CustomEvent(NSFW_EVENT, { detail: { show: nsfwShown() } }));
  });
  applyNsfw();
}

// The ND gallery's icons (24-unit, stroked).
const ICONS = {
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/>'
    + '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-6.5 0-10-7-10-7a18.4 18.4 0 0 1 5.06-5.94"/><path d="M2 2l20 20"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V6z"/>',
};

export function icon(name) {
  const s = document.createElement("span");
  s.className = "ndmr-ico";
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" `
    + `stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  return s;
}

/** The eye for a library bar: shows / hides NSFW previews everywhere. */
export function eyeButton() {
  wireNsfw();
  const b = document.createElement("button");
  b.className = "ndmr-btn ndmr-eye";
  const paint = () => {
    const on = nsfwShown();
    b.replaceChildren(icon(on ? "eye" : "eyeOff"), document.createTextNode(on ? "NSFW shown" : "NSFW hidden"));
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "NSFW previews are shown. Click to blur them again (every ND window)."
      : "NSFW previews are blurred and their text hidden. Click to show them (every ND window).";
  };
  b.addEventListener("click", (e) => { e.stopPropagation(); setNsfwShown(!nsfwShown()); });
  const follow = () => { if (!b.isConnected && b.dataset.seen) { window.removeEventListener(NSFW_EVENT, follow); return; } paint(); };
  window.addEventListener(NSFW_EVENT, follow);
  requestAnimationFrame?.(() => { if (b.isConnected) b.dataset.seen = "1"; });
  paint();
  return b;
}

/** The NSFW tag drawn over a blurred preview. */
export function nsfwTag() {
  const t = document.createElement("span");
  t.className = "ndmr-nsfwtag";
  t.textContent = "NSFW";
  return t;
}

/**
 * The inspector's "Mark NSFW" toggle. POSTs {...body, nsfw} to `url`, updates item.nsfw and calls after().
 * say(message, isError) reports.
 */
export function markButton(item, url, body, say, after) {
  const b = document.createElement("button");
  b.className = "ndmr-btn nsfwmark" + (item.nsfw ? " on" : "");
  b.append(icon("shield"), document.createTextNode(item.nsfw ? " Marked NSFW \u2014 unmark" : " Mark NSFW"));
  b.title = item.nsfw ? "Remove the NSFW mark (kept in a .nd.json file beside the file)"
    : "Mark as NSFW: its preview is blurred and its card text hidden while NSFW is hidden (kept in a .nd.json file beside the file)";
  b.addEventListener("click", async (e) => {
    e.stopPropagation();
    b.disabled = true;
    try {
      const d = await postJSON(url, { ...body, nsfw: !item.nsfw });
      item.nsfw = !!d.nsfw;
      say?.(item.nsfw ? "Marked NSFW." : "NSFW mark removed.");
      after?.();
    } catch (err) {
      say?.(`Couldn't change the mark: ${err.message}`, true);
      b.disabled = false;
    }
  });
  return b;
}

/** Library CSS: blur marked previews, hide their card text, unless the switch is on. */
export const NSFW_CSS = `
.ndmr-ico{display:inline-flex;align-items:center;justify-content:center;line-height:0;}
.ndmr-ico svg{width:calc(13px * var(--ndmh3-fs, 1));height:calc(13px * var(--ndmh3-fs, 1));display:block;pointer-events:none;}
.ndmr-eye{display:inline-flex;align-items:center;gap:5px;}
.ndmr-eye.on{border-color:var(--rl-accent);color:var(--rl-text);}
.ndmr-cthumb,.ndmr-ithumb{position:relative;}
.ndmr-cthumb img,.ndmr-ithumb img{transition:filter .12s,transform .12s;}
.ndmr-card.nsfw .ndmr-cthumb img,.ndmr-ithumb.nsfw img{filter:blur(14px) brightness(.8);transform:scale(1.25);}
.ndmr-nsfwtag{display:none;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2;padding:1px 7px;
  border-radius:999px;font-size:calc(9.5px * var(--ndmh3-fs, 1));line-height:1.5;letter-spacing:.06em;font-weight:700;color:#fff;
  background:rgba(8,10,14,.6);pointer-events:none;font-family:system-ui,sans-serif;}
.ndmr-card.nsfw .ndmr-nsfwtag,.ndmr-ithumb.nsfw .ndmr-nsfwtag{display:block;}
.ndmr-card.nsfw .ndmr-cdesc{visibility:hidden;}
html[data-nd-nsfw="show"] .ndmr-card.nsfw .ndmr-cthumb img,html[data-nd-nsfw="show"] .ndmr-ithumb.nsfw img{filter:none;transform:none;}
html[data-nd-nsfw="show"] .ndmr-card.nsfw .ndmr-nsfwtag,html[data-nd-nsfw="show"] .ndmr-ithumb.nsfw .ndmr-nsfwtag{display:none;}
html[data-nd-nsfw="show"] .ndmr-card.nsfw .ndmr-cdesc{visibility:visible;}
.ndmr-btn.nsfwmark.on{border-color:var(--rl-accent);color:var(--rl-text);}
`;
