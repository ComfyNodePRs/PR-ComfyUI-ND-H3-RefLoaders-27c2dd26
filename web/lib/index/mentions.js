// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Port of ndh3rl/refindex/mentions.py. Both run on tests/fixtures/mentions/*.json.
import { KIND_LABEL } from "./numbering.js";

const LEFT_OK = new Set([..."([{\"'«—,;:"]);
const BARE = "[^\\s.@#\\[\\]<>,;:!?(){}\"'«»]+";
const MOD_CHANNELS = { look: "look", voice: "voice", picture: "image", video: "video", audio: "audio" };
const PACK_CHANNELS = { picture: "image", video: "video", audio: "audio" };
const MEDIA = { picture: "image", video: "video", audio: "audio" };

// Group names as in the Python regex; JS has no \b after a channel the same way,
// so the channel is followed by a lookahead for a non-word character or end.
const TOKEN_SRC = "@@"
  + "|@(?<media>Picture|Video|Audio) (?<num>\\d+)"
  + `|@(?<src>Mod|Pack):(?:\\[(?<xb>[^\\]]*)\\]|(?<xn>${BARE}))`
  + "(?:#(?<k>\\d+))?(?:\\.(?<ch>[A-Za-z]+)(?![A-Za-z0-9_]))?";

const isSpace = (c) => /\s/u.test(c);
const leftOk = (text, i) => i === 0 || isSpace(text[i - 1]) || LEFT_OK.has(text[i - 1]);

export function find(text) {
  const out = [];
  const re = new RegExp(TOKEN_SRC, "gu");
  const s = text || "";
  let m;
  while ((m = re.exec(s)) !== null) {
    const i = m.index;
    const raw = m[0];
    const end0 = i + raw.length;
    if (raw === "@@") { out.push([i, end0, { type: "escape" }]); continue; }
    if (!leftOk(s, i)) continue;
    const gr = m.groups;
    if (gr.media) {
      out.push([i, end0, { type: "media", kind: MEDIA[gr.media.toLowerCase()], n: Number(gr.num) }]);
      continue;
    }
    const name = gr.xb !== undefined ? gr.xb : gr.xn;
    let ch = gr.ch;
    let end = end0;
    const src = gr.src.toLowerCase();
    const table = src === "mod" ? MOD_CHANNELS : PACK_CHANNELS;
    if (ch !== undefined && !(ch.toLowerCase() in table)) {
      end = end0 - ch.length - 1;
      ch = undefined;
    }
    out.push([i, end, { type: src, name, k: gr.k ? Number(gr.k) : null, channel: ch ? ch.toLowerCase() : null }]);
  }
  return out;
}

const plain = (info) => (info.type === "media" ? `${KIND_LABEL[info.kind]} ${info.n}` : info.name);

function pickGroup(index, source, name, k) {
  let exact = index.groups.filter((g) => g.source === source && g.name === name);
  if (!exact.length) exact = index.groups.filter((g) => g.source === source && g.name.toLowerCase() === name.toLowerCase());
  if (!exact.length) return [null, "missing"];
  if (k != null) return k >= 1 && k <= exact.length ? [exact[k - 1], "ok"] : [null, "missing"];
  return [exact[0], exact.length > 1 ? "ambiguous" : "ok"];
}

export function resolveOne(index, info) {
  if (info.type === "media") {
    const lab = `<${KIND_LABEL[info.kind]} ${info.n}>`;
    if (index.entries.some((e) => e.label === lab)) return [lab, "ok", [lab]];
    return [plain(info), "missing", []];
  }
  const source = info.type === "mod" ? "refmod" : "refpack";
  const [group, status] = pickGroup(index, source, info.name, info.k);
  if (!group) return [plain(info), "missing", []];
  if (group.enabled === false || !(group.labels || []).length) return [plain(info), "disabled", []];
  const ch = info.channel;
  let labels;
  if (source === "refmod") {
    if (ch == null) labels = [...group.first_copy];
    else if (ch === "look" || ch === "voice") labels = (group.channels[ch] || []).slice(0, 1);
    else {
      labels = group.first_copy.filter((lab) => index.entries.some((e) => e.label === lab
        && e.kind === MOD_CHANNELS[ch] && e.channel === "look")).slice(0, 1);
    }
  } else if (ch == null) {
    if (group.alias) labels = [group.alias];
    else if (group.role === "subject" && group.subject) labels = [group.subject];
    else labels = [...group.first_copy];
  } else {
    const kind = PACK_CHANNELS[ch];
    labels = group.first_copy.filter((lab) => lab.startsWith(`<${KIND_LABEL[kind]} `));
  }
  if (!labels.length) return [plain(info), "missing", []];
  return [labels.join(" "), status, labels];
}

function warning(raw, status, info) {
  const what = { media: "reference", mod: "RefMod", pack: "RefPack" }[info.type];
  if (status === "missing") return `${raw}: ${what} not found or disabled; inserted the plain name without a tag`;
  if (status === "disabled") return `${raw}: ${what} is disabled or has weight 0; inserted the plain name without a tag`;
  if (status === "ambiguous") return `${raw}: several ${what}s share this name; used the first (write #2, #3 to pick another)`;
  return null;
}

export function resolve(text, index) {
  const s = text || "";
  const parts = [];
  const mentions = [];
  const warnings = [];
  let pos = 0;
  for (const [start, end, info] of find(s)) {
    parts.push(s.slice(pos, start));
    pos = end;
    if (info.type === "escape") { parts.push("@"); continue; }
    const raw = s.slice(start, end);
    const [out, status] = resolveOne(index, info);
    parts.push(out);
    mentions.push({ raw, span: [start, end], status, out });
    const w = warning(raw, status, info);
    if (w) warnings.push(w);
  }
  parts.push(s.slice(pos));
  return { input: s, resolved: parts.join(""), mentions, warnings };
}

export function checkNativeTags(text, index) {
  const have = new Set(index.entries.map((e) => e.label));
  const out = [];
  for (const m of (text || "").matchAll(/<(Picture|Video|Audio) (\d+)>/g)) {
    if (!have.has(m[0])) out.push(`${m[0]} in the prompt has no reference`);
  }
  return [...new Set(out)];
}
