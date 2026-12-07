// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The RefPack library listing (GET /nd_h3rl/refpacks), shared by the stack panel and the library
// window. Listeners repaint when a fresh listing arrives.
import { api } from "../../../../scripts/api.js";
import { getJSON, PREFIX } from "../core/api.js";

let libCache = null, libPromise = null;
const listeners = new Set();

export function onLibrary(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export const cachedLibrary = () => libCache;

export async function loadLibrary(force = false) {
  if (!force && libCache) return libCache;
  if (!force && libPromise) return libPromise;
  libPromise = getJSON("refpacks").then((d) => {
    const byFile = {};
    for (const p of d.packs || []) byFile[p.file] = p;
    for (const s of d.scenes || []) byFile[s.file] = { ...s, groups: (s.groups || []).map((g) => ({ ...g })) };
    libCache = { ...d, byFile };
    globalThis.__ndh3rlLib = libCache;
    for (const fn of listeners) { try { fn(libCache); } catch (e) { console.warn("[ND H3 RefPack] listener:", e); } }
    return libCache;
  }).finally(() => { libPromise = null; });
  return libPromise;
}

export const previewURL = (file, v = null, type = "pack") =>
  api.apiURL(`${PREFIX}/refpacks/preview?file=${encodeURIComponent(file)}${type === "scene" ? "&type=scene" : ""}&t=${v ?? (Date.now() >> 14)}`);
