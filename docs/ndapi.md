# `node.ndApi` — contract for ND UI Builder and other front-ends

Every ND H3 RefLoaders node with a panel exposes `node.ndApi` (version 1). A host such as ND UI Builder's
Node Embed widget can read the node's state, follow its changes, drive it with actions, paint thumbnails on
its own canvas and open the node's windows inside its own popup host with its own theme and scale. Nothing
here needs ND UI Builder's code; the only shared names are this object and the `--ndk-*` CSS variables.

| Node | `kind` |
|---|---|
| ND H3 Media Loader | `h3rl-media-loader` |
| ND H3 RefMod Stack | `h3rl-refmod-stack` |
| ND H3 RefPack Stack | `h3rl-refpack-stack` |
| ND H3 Reference Prompt | `h3rl-ref-prompt` |
| ND H3 Reference Map | `h3rl-ref-map` |

Collector, Reference Encode, Duration and the RefPack/RefMod helper nodes have no panel and no `ndApi`.

## Common members

```js
node.ndApi = {
  kind, version: 1,
  getState(),               // JSON-serializable copy of the node's state
  meta(),                   // counters, labels and names (per kind, below)
  subscribe(fn) -> unsub,   // fn({kind, reason}); reason "state" | "theme" | "scale"
  paint(id, canvas, w, h),  // Promise<boolean>: draws item `id` cover-fitted, or false if unknown
  actions: { ... },         // per kind, below
  openWindow(name, { host, vars, scale }),
  setTheme(vars | null),    // {"--ndk-accent": "#f60", ...}; null = back to ComfyUI's theme
  setScale(factor | null),  // 1 = 100 %
  describe(),               // {kind, version, actions: [...names], windows: [...names]}
  theme, scale,             // what setTheme / setScale last set
};
```

* **subscribe** fires on every change: the panels call `notify("state")` when they write, and while at
  least one subscriber exists the state is also compared every 400 ms, so edits made elsewhere (undo,
  another panel, a loaded workflow) are reported too. An explicit notify is not repeated by the watch.
* **openWindow** — `host` is the element the window is appended to (`ctx.popupHost()`), `vars` the theme
  variables (`ctx.vars()`), `scale` the window scale (`ctx.kitScale() / 100`). When omitted, the values from
  `setTheme` / `setScale` apply. Windows are themed through `--ndk-*` → `--rl-*` tokens
  (`web/lib/core/theme.js`), so a host repaints them without reloading.
* Items are addressed by `uid` (a number is accepted as an index when no uid matches).

## Theme variables

`--ndk-bg, --ndk-s1, --ndk-s2, --ndk-s3, --ndk-text, --ndk-muted, --ndk-faint, --ndk-accent, --ndk-accent2,
--ndk-on-accent, --ndk-border, --ndk-border-strong, --ndk-danger, --ndk-warning, --ndk-success,
--ndk-field-bg, --ndk-field-border`. Each falls back to ComfyUI's own variable, then to a built-in colour.

## Media Loader — `h3rl-media-loader`

* `getState()` → `{items, blocks, layout}` (the `media_state` items, block visibility, split ratios).
* `meta()` → `{count, hidden, blocks, limits: {pictures: 9, videos: 3, audios: 3}, labels: {uid: [tags]},
  names: {uid: name}}`. A video with a paired soundtrack has two tags.
* `actions`: `add(files)`, `remove(uid)`, `setEnabled(uid, on)`, `move(uid, toIndex)`,
  `setBlocks({pictures, video, audio})` (refuses to hide every block), `openClipEditor(uid, opts)`,
  `openSettings(opts)`, `settings()`, `unloadAll()`. (0.1.2: `open()`, `addSplitter()` and the `loader`
  window were removed with the node's "Open loader…" and splitter buttons.)
* windows: `settings`, `editor` (`{item: uid | index}`).
* `paint(uid, …)` draws a picture; videos and audio get a labelled placeholder.

## RefMod Stack — `h3rl-refmod-stack`

* `getState()` → `stack_state`: `{picks: [{uid, name, on, visual: {file, mode, w, …}, audio: {…}}], budget}`.
* `meta()` → `{entries, slots, names: {uid: name}}`.
* `actions`: `addPick(libraryItem)`, `removePick(uid)`, `setEnabled(uid, on)`,
  `setWeight(uid, w, channel?)` (`"visual"` / `"audio"`, both by default; 0–10, 2.7 = two full copies and
  one at 0.7), `move(uid, to)`, `openLibrary(opts)`, `openCreate(opts)`, `savePreset(name, category)`,
  `loadPreset(name)`, `open()`, `reload()`.
* windows: `library`, `stack`.

## RefPack Stack — `h3rl-refpack-stack`

* `getState()` → `{version: 1, rows: [{uid, type: "pack" | "scene", file, role, role_id, weight, on}]}`.
* `meta()` → `{rows, groups: [{name, role, role_id, alias, labels}], roles_for}`; labels include the offset
  from the Media Loader, RefMod stacks and earlier RefPack stacks.
* `actions`: `addPick(file, role?)`, `removePick(uid)`, `setWeight(uid, 0.05–10)`,
  `setRole(uid, role, roleId = 0)` (0 = auto), `setEnabled(uid, on)`, `move(uid, to)`, `openLibrary(opts)`,
  `openCreate(opts)`, `savePreset(name)`, `loadPreset(name)`, `saveScene(name)`, `loadScene(file)`,
  `rescan()`.
* windows: `library` (`{tab: "packs" | "scenes" | "create" | "edit"}`), `create`.

## Reference Prompt — `h3rl-ref-prompt`

* `getState()` → `{text}`.
* `meta()` → `{mentions, warnings, resolved}` (resolved against the live index).
* `actions`: `getText()`, `setText(text)`, `listCandidates(query)` → `[{token, title, tags, kind, source,
  preview}]`, `insertMention(token)` (at the caret when the text has focus, else at the end),
  `resolve()` → `{resolved, mentions, warnings}`.

## Reference Map — `h3rl-ref-map`

* `getState()` → `{text, index}`: the map shown (live preview, or the last run's output while the graph
  still matches it) and the index.
* `meta()` → `{tags}`.
* `actions`: `refresh()`, `copy()`, `copyLlm()`.
