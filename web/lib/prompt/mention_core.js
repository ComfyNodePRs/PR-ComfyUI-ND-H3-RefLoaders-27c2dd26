// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The @-mention widget's pure logic: the token at the caret, the candidate list,
// insertion, highlight spans and the media rewrite after a reorder.
import { resolve, find, resolveOne } from "../index/mentions.js";
import { modName } from "../index/describe.js";

const LEFT_OK = new Set([..."([{\"'«—,;:"]);
const BARE_NAME = /^[^\s.@#[\]<>,;:!?(){}"'«»]+$/u;

export const nameToken = (name) => (BARE_NAME.test(name) ? name : `[${String(name).replace(/\]/g, "")}]`);

/** The mention being typed: {start (index of "@"), query} or null. */
export function tokenAtCaret(text, caret) {
  const s = (text || "").slice(0, caret);
  const at = s.lastIndexOf("@");
  if (at < 0) return null;
  if (at > 0 && !(/\s/u.test(s[at - 1]) || LEFT_OK.has(s[at - 1]))) return null;
  if (s[at + 1] === "@" || (at > 0 && s[at - 1] === "@")) return null;
  const q = s.slice(at + 1);
  const ok = /^[^\s@]*$/u.test(q) || /^(Picture|Video|Audio) \d*$/i.test(q) || /^(Mod|Pack):\[[^\]]*$/i.test(q);
  return ok ? { start: at, query: q } : null;
}

/**
 * RefMod name (as the index numbers it) -> preview stem for /refmods/preview, from the
 * stacks' picks. The stem is the pick's saved `preview`, else the file without extension
 * and pair suffix (where Create saves it).
 */
export function modPreviews(pickLists) {
  const out = {};
  for (const picks of pickLists || []) {
    for (const p of picks || []) {
      const ch = p?.visual?.file ? p.visual : p?.audio?.file ? p.audio : null;
      if (!ch) continue;
      const name = modName(ch.file, p.label || p.name);
      if (out[name]) continue;
      out[name] = p.preview || String(ch.file).replace(/\.safetensors$/i, "").replace(/_(visual|video|audio)$/i, "");
    }
  }
  return out;
}

/** Everything that can be mentioned, in encoder order. `previews` maps an
 *  index entry id or group key to an image URL. */
export function candidates(index, previews = {}) {
  const out = [];
  for (const e of index.entries) {
    if (e.source !== "media") continue;
    const word = e.label.slice(1, -1);           // "Picture 2"
    out.push({ token: `@${word}`, title: e.name || word, tags: e.label, kind: e.kind, source: "media",
      preview: previews[e.id] || null, key: e.id });
  }
  const seen = {};
  for (const g of index.groups) {
    if (!(g.labels || []).length) continue;
    const src = g.source === "refmod" ? "Mod" : "Pack";
    const k = (seen[`${src}:${g.name}`] = (seen[`${src}:${g.name}`] || 0) + 1);
    const base = `@${src}:${nameToken(g.name)}${k > 1 ? `#${k}` : ""}`;
    const tags = g.source === "refmod" ? (g.first_copy || []).join(" ")
      : (g.alias || (g.role === "subject" && g.subject) || (g.first_copy || []).join(" "));
    const kind = g.source === "refmod" ? (g.channels?.look?.length ? "image" : "audio") : (g.role || "image");
    out.push({ token: base, title: g.name, tags, kind, source: g.source,
      role: g.role || null, preview: previews[`${g.source}:${g.name}`] || null, key: `${g.source}:${g.name}:${k}` });
    if (g.source === "refmod" && g.channels?.look?.length && g.channels?.voice?.length) {
      out.push({ token: `${base}.look`, title: `${g.name} · look`, tags: g.channels.look[0], kind: "image", source: g.source,
        preview: previews[`${g.source}:${g.name}`] || null, key: `${g.source}:${g.name}:${k}:look` });
      out.push({ token: `${base}.voice`, title: `${g.name} · voice`, tags: g.channels.voice[0], kind: "audio", source: g.source,
        preview: null, key: `${g.source}:${g.name}:${k}:voice` });
    }
  }
  return out;
}

export function filterCandidates(list, query) {
  const q = (query || "").toLowerCase().replace(/^(mod|pack):\[?/, (m) => m.replace("[", ""));
  if (!q) return list.slice();
  return list.filter((c) => c.token.slice(1).toLowerCase().replace(/[[\]]/g, "").includes(q.replace(/[[\]]/g, ""))
    || c.title.toLowerCase().includes(q));
}

/** Replace the typed token with the candidate; -> {text, caret}. */
export function insertCandidate(text, tok, caret, cand) {
  const before = text.slice(0, tok.start);
  let after = text.slice(caret);
  const ins = cand.token + (after.startsWith(" ") ? "" : " ");
  return { text: before + ins + after, caret: before.length + ins.length };
}

const CHANNEL_KIND = { look: "image", voice: "audio", picture: "image", video: "video", audio: "audio" };

/**
 * The @-list card for a highlighted mention, or null when it does not resolve.
 * Same shape as `candidates()`: title, token, tags, kind, role, preview.
 * Channel forms that are not their own row (`.picture`, `.video`, `.audio`)
 * reuse the parent card; a voice/audio channel shows no picture.
 */
export function cardForMention(raw, index, previews = {}) {
  const text = String(raw || "").trim();
  if (!text.startsWith("@") || text.startsWith("@@")) return null;
  const list = candidates(index, previews);
  const exact = list.find((c) => c.token.toLowerCase() === text.toLowerCase());
  if (exact) return exact;
  const hits = find(text);
  if (hits.length !== 1) return null;
  const [start, end, info] = hits[0];
  if (info.type === "escape" || start !== 0 || end !== text.length) return null;
  const [out, status] = resolveOne(index, info);
  if (status === "missing" || status === "disabled" || !out) return null;
  if (info.type === "media") {
    const word = String(out).replace(/[<>]/g, "");
    return list.find((c) => c.token.toLowerCase() === `@${word}`.toLowerCase()) || null;
  }
  const srcWord = info.type === "mod" ? "Mod" : "Pack";
  const source = info.type === "mod" ? "refmod" : "refpack";
  const k = info.k || 1;
  const baseTok = `@${srcWord}:${nameToken(info.name)}${k > 1 ? `#${k}` : ""}`;
  const base = list.find((c) => c.token.toLowerCase() === baseTok.toLowerCase());
  const ch = info.channel || null;
  const kind = (ch && CHANNEL_KIND[ch]) || base?.kind || "reference";
  const audioCh = kind === "audio" && !!ch;
  return {
    token: ch ? `${base?.token || baseTok}.${ch}` : (base?.token || text),
    title: `${base?.title || info.name}${ch ? ` · ${ch}` : ""}`,
    tags: out,
    kind,
    source,
    role: ch ? null : (base?.role || null),
    preview: audioCh ? null : (base?.preview || previews[`${source}:${info.name}`] || null),
    key: `${base?.key || `${source}:${info.name}`}:${ch || "all"}`,
  };
}

/** [{start, end, status}] for the highlight layer. */
export function highlightSpans(text, index) {
  return resolve(text, index).mentions.map((m) => ({ start: m.span[0], end: m.span[1], status: m.status, out: m.out }));
}

/** {label: [entry id, name]} of the media, to follow an item when the loader reorders. */
export function mediaIds(index) {
  const out = {};
  for (const e of index.entries) if (e.source === "media") out[e.label] = [e.id, e.name || ""];
  return out;
}

/** Rewrite @Picture n / @Video n / @Audio n that pointed at an item now numbered
 *  differently. A removed item's mention becomes its plain name (as a missing
 *  reference would be sent), so it never silently points at another item. */
export function rewriteMedia(text, oldIds, index) {
  const now = {};
  for (const [label, [id]] of Object.entries(mediaIds(index))) now[id] = label;
  let changed = false;
  const out = (text || "").replace(/(^|[\s([{"'«—,;:])@(Picture|Video|Audio) (\d+)/gu, (m, left, kind, n) => {
    const [id, name] = oldIds?.[`<${kind} ${n}>`] || [];
    if (!id) return m;
    const label = now[id];
    if (!label) { changed = true; return `${left}${name || `${kind} ${n}`}`; }
    if (label === `<${kind} ${n}>`) return m;
    changed = true;
    return `${left}@${label.slice(1, -1)}`;
  });
  return { text: out, changed };
}
