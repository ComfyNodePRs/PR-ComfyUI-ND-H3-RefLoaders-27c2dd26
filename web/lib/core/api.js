// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// fetch() for our /nd_h3rl/ routes with the session token (synchronizer-token
// pattern, as Fantastic's web_api). State-changing routes demand the header;
// a stale token (server restart) is fetched again once and the call retried.
export const PREFIX = "/nd_h3rl";
export const TOKEN_HEADER = "X-NDH3RL-Token";

let fetcher = (path, opts) => globalThis.fetch(path, opts);
let token = null;
let pending = null;

/** ComfyUI's api.fetchApi (adds /api and the user header) when the extension sets it. */
export function setFetcher(fn) { fetcher = fn; }

export async function getToken(force = false) {
  if (token && !force) return token;
  if (pending && !force) return pending;
  pending = (async () => {
    const r = await fetcher(`${PREFIX}/token`, { method: "GET", cache: "no-store" });
    if (!r.ok) throw new Error(`token request failed (${r.status})`);
    token = (await r.json()).token;
    return token;
  })();
  try { return await pending; } finally { pending = null; }
}

export async function call(path, { method = "GET", body, json, headers = {}, signal } = {}) {
  const url = path.startsWith("/") ? path : `${PREFIX}/${path}`;
  const send = async (fresh) => {
    const h = { ...headers };
    if (method !== "GET") h[TOKEN_HEADER] = await getToken(fresh);
    let payload = body;
    if (json !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(json); }
    return fetcher(url, { method, headers: h, body: payload, signal });
  };
  let r = await send(false);
  if (r.status === 403 && method !== "GET") {
    let info = null;
    try { info = await r.clone().json(); } catch { /* not json */ }
    if (info?.token_required) r = await send(true);
  }
  return r;
}

export async function getJSON(path, opts) {
  const r = await call(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `${path}: HTTP ${r.status}`);
  return data;
}

export const postJSON = (path, json, opts = {}) => getJSON(path, { ...opts, method: "POST", json });

export function _resetForTests() { token = null; pending = null; fetcher = (p, o) => globalThis.fetch(p, o); }
