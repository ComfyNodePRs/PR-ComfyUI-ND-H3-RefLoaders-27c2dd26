// Optional DOM smoke test of the Reference Map live preview (needs jsdom; not in npm test).
// Usage: JSDOM=/path/to/node_modules/jsdom node tests/smoke/ref_map.smoke.mjs
import { mkdtempSync, mkdirSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { JSDOM } = await import(pathToFileURL(join(process.env.JSDOM || "jsdom", "lib/api.js")).href);
const root = mkdtempSync(join(tmpdir(), "ndh3rl-smoke-"));
mkdirSync(join(root, "scripts")); mkdirSync(join(root, "extensions"));
cpSync(fileURLToPath(new URL("../../web", import.meta.url)), join(root, "extensions/nd"), { recursive: true });
writeFileSync(join(root, "scripts/app.js"), `export const app = { exts: [], registerExtension(e) { this.exts.push(e); }, graph: { _nodes: [], links: {}, getNodeById(id) { return this._nodes.find((n) => n.id === id); }, getLink(id) { return this.links[id]; }, subgraphs: new Map() },
  canvas: { setDirty() {}, ds: { scale: 1 } }, extensionManager: { setting: { get: () => undefined } } };
globalThis.app = app;`);
const LIB = { packs: [
  { file: "anna.safetensors", name: "anna", type: "pack", kind: "image", count: 2, entries: [{ kind: "image", vision: [1, 512, 384, 3] }, { kind: "image", vision: [1, 512, 384, 3] }], fit: {}, roles: ["character"] },
  { file: "clip.safetensors", name: "clip", type: "pack", kind: "video", count: 1, entries: [{ kind: "video" }], fit: {} }],
  scenes: [{ file: "s.references.safetensors", name: "s", type: "scene", groups: [{ role: "character", role_id: 1, name: "anna", count: 2 }] }], folders: [] };
writeFileSync(join(root, "scripts/api.js"), `export const api = { apiURL: (p) => "/api" + p, clientId: "c", fetchApi: async () => new Response("{}"), addEventListener() {}, removeEventListener() {} };`);
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://127.0.0.1:8188/" });
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "CustomEvent", "localStorage", "getComputedStyle", "requestAnimationFrame", "MutationObserver", "innerWidth", "innerHeight", "Image", "KeyboardEvent", "MouseEvent", "HTMLCanvasElement", "FormData"]) {
  if (dom.window[k] !== undefined) { try { globalThis[k] = dom.window[k]; } catch (e) { Object.defineProperty(globalThis, k, { value: dom.window[k], configurable: true }); } }
}
const { app } = await import(pathToFileURL(join(root, "scripts/app.js")).href);
const core = await import(pathToFileURL(join(root, "extensions/nd/lib/core/api.js")).href);
core.setFetcher(async (p) => new Response(JSON.stringify(p.endsWith("/token") ? { token: "t" } : p.endsWith("/refpacks") ? LIB : { names: [] })));
await import(pathToFileURL(join(root, "extensions/nd/ext_media_loader.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_refmod_stack.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_refpack_stack.js")).href);
await import(pathToFileURL(join(root, "extensions/nd/ext_ref_map.js")).href);
const lib = await import(pathToFileURL(join(root, "extensions/nd/lib/refpack/stack_panel.js")).href);
function makeNode(type, id, widgets, inputs = [], outputs = []) {
  function T() {}
  for (const e of app.exts) e.beforeRegisterNodeDef?.(T, { name: type });
  const n = new T();
  Object.assign(n, { graph: app.graph, id, type, properties: {}, widgets, inputs, outputs, size: [600, 600] });
  n.addWidget = () => ({}); n.addDOMWidget = (nm, t, el) => { document.body.append(el); return { element: el }; };
  n.setDirtyCanvas = () => {}; n.computeSize = () => [600, 400];
  app.graph._nodes.push(n);
  n.onNodeCreated?.();
  return n;
}
const loader = makeNode("NDH3MediaLoader", 1, [{ name: "media_state", value: JSON.stringify({ version: 1, items: [{ kind: "picture", name: "p", file: "p.png [input]", uid: "u" }] }) }], [], [{ name: "media", links: [1] }]);
const stack = makeNode("NDH3RefPackStack", 2, [{ name: "stack_state", value: JSON.stringify({ version: 1, rows: [
  { uid: "a", type: "pack", file: "anna.safetensors", role: "character", role_id: 0, weight: 2.5, on: true },
  { uid: "b", type: "pack", file: "clip.safetensors", role: "character", role_id: 0, weight: 1, on: true },
  { uid: "c", type: "scene", file: "s.references.safetensors", weight: 1, on: true }] }) }],
  [{ name: "refpacks", link: null }], [{ name: "refpacks", links: [2] }]);
app.graph._nodes.push({ graph: app.graph, id: 3, type: "NDH3RefEncode", inputs: [{ name: "media", link: 1 }, { name: "refpacks", link: 2 }], outputs: [] });
app.graph.links = { 1: { origin_id: 1, origin_slot: 0, target_id: 3, target_slot: 0 }, 2: { origin_id: 2, origin_slot: 0, target_id: 3, target_slot: 1 } };
await lib.loadLibrary(true);
globalThis.__ndh3rlLib = await lib.loadLibrary();
const map = makeNode("NDH3ReferenceMap", 4, [{ name: "prompt_format", value: "H3 Video" }, { name: "llm_style", value: "compact" }],
  [{ name: "refs", link: null }, { name: "media", link: 3 }, { name: "mods", link: null }, { name: "refpacks", link: 4 }], []);
app.graph.links[3] = { origin_id: 1, origin_slot: 0, target_id: 4, target_slot: 1 };
app.graph.links[4] = { origin_id: 2, origin_slot: 0, target_id: 4, target_slot: 3 };
map._rmPanel.refresh(true);
console.log(map._rmPanel.state.textContent);
console.log(map._rmPanel.pre.textContent);
map._rmPanel.executed("PY TEXT");
console.log("after run:", map._rmPanel.state.textContent, map._rmPanel.pre.textContent);
console.log("ndApi:", map.ndApi.kind, JSON.stringify(map.ndApi.meta()));
map._rmPanel.destroy(); stack._rpPanel?.destroy?.();
console.log("SMOKE OK");
process.exit(0);
