// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Line-for-line port of ndh3rl/refindex/numbering.py + model.py. Both run on
// tests/fixtures/numbering/*.json; keep them in step.
export const KINDS = ["image", "video", "audio"];
export const KIND_LABEL = { image: "Picture", video: "Video", audio: "Audio" };
export const ROLE_ALIAS = { character: "Character", item: "Item", outfit: "Outfit", location: "Location",
  style: "Style", motion: "Motion" };
export const SUBJECT_ROLES = ["subject", "character", "item"];

export const label = (kind, n) => `<${KIND_LABEL[kind]} ${n}>`;

export function normalize(desc = {}) {
  const media = desc.media || {};
  const d = { task: desc.task || "h3_video",
    media: { pictures: [], videos: [], audios: [], hidden: Number(media.hidden || 0) },
    refmods: [], refpacks: [] };
  for (const key of ["pictures", "videos", "audios"]) d.media[key] = (media[key] || []).map((x) => ({ ...x }));
  for (const mod of desc.refmods || []) {
    d.refmods.push({ name: String(mod.name || "?"), file: mod.file || "", enabled: mod.enabled !== false,
      rows: (mod.rows || []).map((r) => ({ ...r })), meta: { ...(mod.meta || {}) } });
  }
  for (const p of desc.refpacks || []) {
    d.refpacks.push({ name: String(p.name || "?"), file: p.file || "", role: p.role || "reference",
      role_id: Number(p.role_id || 1), subject_id: p.subject_id ?? null, enabled: p.enabled !== false,
      strengths: p.strengths == null ? [1] : p.strengths.map(Number),
      entries: (p.entries || []).map((e) => ({ ...e })),
      ...(p.meta && Object.keys(p.meta).length ? { meta: { ...p.meta } } : {}) });
  }
  return d;
}

export function subjectNumbers(packs) {
  const numbers = new Map();
  const used = new Set();
  packs.forEach((g, gi) => {
    if (!SUBJECT_ROLES.includes(g.role)) return;
    let n = g.subject_id;
    if (n == null && g.role === "subject") n = g.role_id;
    if (n == null) return;
    if (!Number.isInteger(n) || n < 1 || used.has(n)) {
      throw new Error("Subject IDs must be positive and unique across subjects, characters and items.");
    }
    numbers.set(gi, n);
    used.add(n);
  });
  packs.forEach((g, gi) => {
    if (SUBJECT_ROLES.includes(g.role) && !numbers.has(gi)) {
      let n = 1;
      while (used.has(n)) n += 1;
      numbers.set(gi, n);
      used.add(n);
    }
  });
  return numbers;
}

export function number(desc) {
  const d = normalize(desc);
  const counters = { image: 0, video: 0, audio: 0 };
  const entries = [];
  const groups = [];
  const take = (kind) => (counters[kind] += 1);

  // 1. media
  const m = d.media;
  for (const p of m.pictures) {
    const n = take("image");
    entries.push({ id: `m:pic:${p.uid}`, label: label("image", n), kind: "image", n, source: "media",
      name: p.name || "", channel: "picture", uid: p.uid, copy: 1, copies: 1 });
  }
  for (const v of m.videos) {
    if (v.paired_audio) {
      const n = take("audio");
      entries.push({ id: `m:vaud:${v.uid}`, label: label("audio", n), kind: "audio", n, source: "media",
        name: `${v.name || ""} (soundtrack)`, channel: "soundtrack", uid: `${v.uid}:audio`, copy: 1, copies: 1 });
    }
    const n = take("video");
    entries.push({ id: `m:vid:${v.uid}`, label: label("video", n), kind: "video", n, source: "media",
      name: v.name || "", channel: "video", uid: v.uid, copy: 1, copies: 1 });
  }
  for (const a of m.audios) {
    const n = take("audio");
    entries.push({ id: `m:aud:${a.uid}`, label: label("audio", n), kind: "audio", n, source: "media",
      name: a.name || "", channel: "audio", uid: a.uid, copy: 1, copies: 1 });
  }

  // 2. RefMods
  for (const mod of d.refmods) {
    const g = { source: "refmod", name: mod.name, key: mod.name, file: mod.file, enabled: mod.enabled,
      labels: [], first_copy: [], channels: {}, meta: mod.meta };
    const rows = mod.enabled ? mod.rows.filter((r) => Number(r.strength ?? 1) > 0) : [];
    const totals = {};
    for (const r of rows) { const c = r.channel || r.kind; totals[c] = (totals[c] || 0) + 1; }
    const seen = {};
    for (const r of rows) {
      const kind = r.kind;
      if (!(kind in counters)) continue;
      const ch = r.channel || (kind === "audio" ? "voice" : "look");
      seen[ch] = (seen[ch] || 0) + 1;
      const n = take(kind);
      const lab = label(kind, n);
      entries.push({ id: `r:${mod.name}:${ch}:${seen[ch]}`, label: lab, kind, n, source: "refmod",
        name: mod.name, file: r.file || mod.file, channel: ch, copy: seen[ch], copies: totals[ch],
        strength: Number(r.strength ?? 1) });
      g.labels.push(lab);
      (g.channels[ch] ||= []).push(lab);
      if (seen[ch] === 1) g.first_copy.push(lab);
    }
    groups.push(g);
  }

  // 3. RefPacks
  const packs = d.refpacks;
  const live = packs.filter((p) => p.enabled && p.strengths.length);
  const subjects = subjectNumbers(live);
  const packGroups = packs.map((p) => {
    const g = { source: "refpack", name: p.name, key: p.name, file: p.file, role: p.role, role_id: p.role_id,
      enabled: p.enabled && p.strengths.length > 0, labels: [], first_copy: [], kinds: {} };
    if (p.meta) g.meta = { ...p.meta };
    const alias = ROLE_ALIAS[p.role];
    if (alias) g.alias = `<${alias} ${p.role_id}>`;
    if (g.enabled) {
      const li = live.indexOf(p);
      if (subjects.has(li)) g.subject = `<Subject ${subjects.get(li)}>`;
    }
    return g;
  });
  for (const kind of KINDS) {
    packs.forEach((p, pi) => {
      const g = packGroups[pi];
      if (!g.enabled) return;
      const copies = p.strengths.length;
      for (let c = 0; c < copies; c += 1) {
        p.entries.forEach((e, ei) => {
          if (e.kind !== kind) return;
          const n = take(kind);
          const lab = label(kind, n);
          entries.push({ id: `p:${p.name}:${ei}:${c + 1}`, label: lab, kind, n, source: "refpack",
            name: p.name, file: p.file, entry: ei, copy: c + 1, copies, strength: p.strengths[c] });
          g.labels.push(lab);
          (g.kinds[kind] ||= []).push(lab);
          if (c === 0) g.first_copy.push(lab);
        });
      }
    });
  }
  groups.push(...packGroups);
  return { version: 1, order: ["media", "refmods", "refpacks"], task: d.task, counts: { ...counters },
    hidden: d.media.hidden, entries, groups };
}

export function offsetsBefore(index, source) {
  const order = ["media", "refmod", "refpack"];
  const before = new Set(order.slice(0, order.indexOf(source.replace(/s$/, ""))));
  const out = { image: 0, video: 0, audio: 0 };
  for (const e of index.entries) if (before.has(e.source)) out[e.kind] = Math.max(out[e.kind], e.n);
  return out;
}
