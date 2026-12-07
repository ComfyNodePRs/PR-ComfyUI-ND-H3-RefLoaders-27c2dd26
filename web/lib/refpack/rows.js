// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// RefPack Stack rows, pure (no DOM, no ComfyUI imports): state, role rules,
// auto role ids and the label readout. Mirrors ndh3rl/refpack/stack_node.py.
import { expandStrengths } from "../index/weights.js";
import { number } from "../index/numbering.js";

export const STACK_NAME = "NDH3RefPackStack";
export const ROLES = ["subject", "character", "item", "video", "motion", "outfit", "location", "reference", "audio", "style"];
export const ROLES_FOR = {
  image: ["subject", "character", "item", "outfit", "location", "style", "reference"],
  video: ["video", "motion", "reference"],
  audio: ["audio", "reference"],
};
export const DEFAULT_ROLE = { image: "character", video: "video", audio: "audio" };
export const SUBJECT_ROLES = ["subject", "character", "item"];
export const WEIGHT_MIN = 0.05;
export const WEIGHT_MAX = 10;

export function clampWeight(w) {
  const n = Number(w);
  if (!Number.isFinite(n)) return 1;
  return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, Math.round(n * 100) / 100));
}

/** The role a pack starts with: the reference type saved in it (Create's Type, 0.1.1) when it
 *  suits the pack's media, else the kind's default. Mirrors stack_node.add_row. */
export function defaultRole(info) {
  const kind = info?.kind;
  const saved = info?.meta?.ref_type;
  if (saved && ROLES.includes(saved) && (!ROLES_FOR[kind] || ROLES_FOR[kind].includes(saved))) return saved;
  return DEFAULT_ROLE[kind] || "";
}

export function newRow(info, uid) {
  const kind = info?.kind;
  return { uid, type: info?.type === "scene" ? "scene" : "pack", file: info?.file || "", name: info?.name || "",
    kind: kind || "", role: info?.type === "scene" ? "" : (defaultRole(info) || "reference"), role_id: 0, weight: 1, on: true };
}

export function parseStack(raw) {
  let v;
  try { v = typeof raw === "string" ? JSON.parse(raw || "{}") : raw; } catch (e) { return { version: 1, rows: [] }; }
  if (Array.isArray(v)) v = { rows: v };
  const rows = Array.isArray(v?.rows) ? v.rows.filter((r) => r && r.file) : [];
  return { version: 1, rows: rows.map((r) => ({ ...r, weight: clampWeight(r.weight ?? 1), role_id: Number(r.role_id) || 0,
    on: r.on !== false, type: r.type === "scene" ? "scene" : "pack" })) };
}

export const serializeStack = (state) => JSON.stringify({ version: 1, rows: state.rows || [] });

/** An error for a row that cannot run (shown in the panel before queueing), or "". */
export function rowError(row, info) {
  if (!info) return "not found in models/refpacks";
  if (row.type === "scene") return "";
  const allowed = ROLES_FOR[info.kind];
  if (allowed && row.role && !allowed.includes(row.role)) {
    return `${info.kind} RefPack cannot take the ${row.role} role (${allowed.join(", ")})`;
  }
  return "";
}

/** The weight's shape: "×1", "×3", "×2 + 0.50", "0.40". */
export function weightText(w) {
  const s = expandStrengths(clampWeight(w));
  const whole = s.filter((x) => x >= 1).length, tail = s.find((x) => x < 1);
  if (!whole) return tail != null ? tail.toFixed(2) : "off";
  return `×${whole}` + (tail != null ? ` + ${tail.toFixed(2)}` : "");
}

/** The refpacks part of a refindex description for these rows, with auto
 *  role ids resolved like BExplains add_pack (first free id per role,
 *  subjects/characters/items share subject numbers). `upstream` groups
 *  (an earlier stack's) come first. */
export function describeRows(rows, library, upstream = []) {
  const out = upstream.map((g) => ({ ...g }));
  const usedRole = (role) => new Set(out.filter((g) => g.role === role).map((g) => g.role_id));
  for (const row of rows) {
    if (!row.on || !(row.weight > 0)) continue;
    const info = library?.[row.file];
    if (row.type === "scene") {
      for (const g of info?.groups || []) {
        // merge_bundles: a scene keeps its ids unless an earlier group took them
        const used = usedRole(g.role);
        let id = Number(g.role_id) || 1;
        if (used.has(id)) { id = 1; while (used.has(id)) id += 1; }
        out.push({ name: g.name, file: row.file, role: g.role, role_id: id, subject_id: null,
          strengths: expandStrengths(clampWeight(row.weight)),
          entries: Array.from({ length: g.count || 1 }, () => ({ kind: g.kind || kindForRole(g.role) })) });
      }
      continue;
    }
    if (!info || rowError(row, info)) continue;
    const role = row.role || defaultRole(info) || "reference";
    let id = Number(row.role_id) || 0;
    if (!id) {
      const used = SUBJECT_ROLES.includes(role) && role === "subject"
        ? new Set(out.filter((g) => SUBJECT_ROLES.includes(g.role)).map((g) => g.subject_id ?? g.role_id))
        : usedRole(role);
      id = 1; while (used.has(id)) id += 1;
    }
    out.push({ name: info.name || row.file, file: row.file, role, role_id: id,
      subject_id: role === "subject" ? id : null, strengths: expandStrengths(clampWeight(row.weight)),
      entries: (info.entries || [{ kind: info.kind }]).map((e) => ({ kind: e.kind || info.kind })),
      ...(info.meta && Object.keys(info.meta).length ? { meta: { ...info.meta } } : {}) });
  }
  return out;
}

export function kindForRole(role) {
  if (role === "video" || role === "motion") return "video";
  if (role === "audio") return "audio";
  return "image";
}

/** Labels per row uid, after `before` = {image, video, audio} labels taken by
 *  media and RefMods (and earlier stacks' groups in `upstream`). */
export function rowLabels(rows, library, before = {}, upstream = []) {
  const media = { pictures: [], videos: [], audios: [] };
  for (let i = 0; i < (before.image || 0); i++) media.pictures.push({ uid: `b:p${i}`, name: "" });
  for (let i = 0; i < (before.video || 0); i++) media.videos.push({ uid: `b:v${i}`, name: "", paired_audio: false });
  for (let i = 0; i < (before.audio || 0); i++) media.audios.push({ uid: `b:a${i}`, name: "" });
  const refpacks = describeRows(rows, library, upstream);
  let ix;
  try { ix = number({ task: "h3_video", media, refmods: [], refpacks }); } catch (e) { return { error: e.message, groups: [] }; }
  const own = ix.groups.filter((g) => g.source === "refpack").slice(upstream.length);
  return { groups: own, index: ix };
}
