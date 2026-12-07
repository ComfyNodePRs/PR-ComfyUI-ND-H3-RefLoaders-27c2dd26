// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Line-for-line port of ndh3rl/refindex/render.py (reference_map) and llm.py
// (llm_context). Checked on tests/fixtures/render/*.json against Python's output.
const SOURCE_NAME = { media: "media", refmod: "RefMod", refpack: "RefPack" };

export function entryLine(e) {
  let what = e.name || "?";
  if (e.source === "refmod") what += ` · ${e.channel}`;
  else if (e.source === "refpack") what += ` · entry ${(e.entry || 0) + 1}`;
  const extra = [];
  if ((e.copies ?? 1) > 1) extra.push(`copy ${e.copy} of ${e.copies}`);
  const s = e.strength;
  if (s != null && s < 1.0) extra.push(`strength ${s.toFixed(2)}`);
  const tail = extra.length ? `, ${extra.join(", ")}` : "";
  return `${e.label} = ${what} (${SOURCE_NAME[e.source]}${tail})`;
}

export function groupLine(g) {
  const labels = (g.labels || []).join(", ") || "nothing sent";
  if (g.source === "refmod") return `@Mod:${g.name} -> ${(g.first_copy || []).join(" ") || "-"}  [${labels}]`;
  let head = g.alias || g.subject || g.role || "reference";
  if (g.alias && g.subject) head = `${g.alias} -> ${g.subject}`;
  return `@Pack:${g.name} (${g.role} ${g.role_id}): ${head} -> ${labels}`;
}

export function referenceMap(index, warnings = [], prompt = null, extra = []) {
  const lines = index.entries.map(entryLine);
  if (!lines.length) lines.push("No references.");
  if (index.hidden) lines.push(`Media Loader: ${index.hidden} item(s) in hidden blocks, not sent.`);
  if (index.groups.length) {
    lines.push("");
    for (const g of index.groups) {
      if (g.enabled === false || !(g.labels || []).length) {
        lines.push(`${g.source === "refmod" ? "RefMod" : "RefPack"} ${g.name}: disabled or weight 0, not sent`);
      } else lines.push(groupLine(g));
    }
  }
  lines.push(...extra);
  if (warnings.length) { lines.push(""); lines.push(...warnings.map((w) => `WARNING: ${w}`)); }
  if (prompt) lines.push("", "PROMPT", prompt);
  return lines.join("\n");
}

const META_FIELDS = [["concept_type", "Concept"], ["subject_name", "Subject name"], ["appearance", "Appearance"],
  ["voice_description", "Voice"], ["retained_attributes", "Keep"], ["description", "Description"]];

const PACK_FIELDS = META_FIELDS.filter(([k]) => k !== "concept_type");

function metaLines(meta, fields) {
  const out = [];
  for (const [key, title] of fields) {
    const v = String(meta?.[key] || "").split(/\s+/).filter(Boolean).join(" ");
    if (v) out.push(`    ${title}: ${v}`);
  }
  return out;
}

export function llmContext(index, style = "compact") {
  const lines = ["MiniMax H3 references. Cite them by these exact tags in the prompt."];
  for (const g of index.groups) {
    if (!(g.labels || []).length) continue;
    if (g.source === "refmod") {
      lines.push(`- ${g.name}: ${(g.first_copy || []).join(" ")}`);
      if (style === "detailed") {
        lines.push(...metaLines(g.meta, META_FIELDS));
      }
    } else {
      const tag = g.alias || g.subject || (g.first_copy || []).join(" ");
      lines.push(`- ${g.name} (${g.role}): ${tag}` + (style === "detailed" ? `  [${g.labels.join(", ")}]` : ""));
      if (style === "detailed") lines.push(...metaLines(g.meta, PACK_FIELDS));
    }
  }
  const media = index.entries.filter((e) => e.source === "media");
  if (media.length) {
    lines.push("Media:");
    for (const e of media) lines.push(`- ${e.label}: ${e.name || ""}`.trimEnd());
  }
  return lines.join("\n");
}
