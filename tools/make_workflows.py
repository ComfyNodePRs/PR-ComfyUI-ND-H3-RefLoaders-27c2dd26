# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Neural Dreamer
"""Builds workflows/*.json (ComfyUI UI format 0.4) from the nodes' own INPUT_TYPES.

Run from the repo root with ComfyUI importable (tests/py/conftest.py sets it up):
    python tools/make_workflows.py
Model file names are ComfyUI's defaults for H3 Ref2VA / H3 Image; pick yours in the loaders.
"""
import importlib.util
import json
import os
import sys
import uuid

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tests", "py"))
import conftest  # noqa: E402,F401  (ComfyUI on sys.path)

spec = importlib.util.spec_from_file_location("ndpack", os.path.join(ROOT, "__init__.py"),
                                              submodule_search_locations=[ROOT])
pack = importlib.util.module_from_spec(spec)
sys.modules["ndpack"] = pack
spec.loader.exec_module(pack)
OURS = pack.NODE_CLASS_MAPPINGS
PRIMS = {"INT", "FLOAT", "STRING", "BOOLEAN", "ND_H3_MENTION_TEXT"}

# Core nodes: (inputs [(name, type, widget?)], outputs [(name, type)], default widgets_values)
CORE = {
    "UNETLoader": ([], [("MODEL", "MODEL")], ["minimax_h3_ref2va_pruned_int8_convrot.safetensors", "default"]),
    "CLIPLoader": ([], [("CLIP", "CLIP")], ["qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors", "minimax", "default"]),
    "VAELoader": ([], [("VAE", "VAE")], ["minimax_h3_video_vae_fp16.safetensors"]),
    "KSampler": ([("model", "MODEL"), ("positive", "CONDITIONING"), ("negative", "CONDITIONING"),
                  ("latent_image", "LATENT")], [("LATENT", "LATENT")], [42, "fixed", 30, 4.0, "euler", "simple", 1.0]),
    "VAEDecode": ([("samples", "LATENT"), ("vae", "VAE")], [("IMAGE", "IMAGE")], []),
    "VAEDecodeAudio": ([("samples", "LATENT"), ("vae", "VAE")], [("AUDIO", "AUDIO")], []),
    "CreateVideo": ([("images", "IMAGE"), ("audio", "AUDIO")], [("VIDEO", "VIDEO")], [24, "auto", "sRGB", "auto", "none"]),
    "SaveVideo": ([("video", "VIDEO")], [], ["video/ND_H3", "auto", "auto", "auto"]),
    "SaveImage": ([("images", "IMAGE")], [], ["ND_H3"]),
    "PreviewImage": ([("images", "IMAGE")], [], []),
    "PreviewAny": ([("source", "*")], [], []),
    "MarkdownNote": ([], [], [""]),
    "CLIPTextEncode": ([("clip", "CLIP")], [("CONDITIONING", "CONDITIONING")], [""]),
}


class WF:
    def __init__(self):
        self.nodes, self.links, self.nid, self.lid = [], [], 0, 0
        self.defs = []

    def add(self, type_, pos, widgets=None, size=None, title=None, defined=None):
        self.nid += 1
        node = {"id": self.nid, "type": type_, "pos": list(pos), "size": list(size or [320, 160]), "flags": {},
                "order": self.nid - 1, "mode": 0, "inputs": [], "outputs": [],
                "properties": {"Node name for S&R": type_}, "widgets_values": []}
        if title:
            node["title"] = title
        if defined is not None:                     # a subgraph instance
            ins, outs, wv = defined
            node["inputs"] = [dict(i) for i in ins]
            node["outputs"] = [dict(o, links=[]) for o in outs]
            node["widgets_values"] = wv
        elif type_ in OURS:
            it = OURS[type_].INPUT_TYPES()
            vals = dict(widgets or {})
            for sec in ("required", "optional"):
                for name, spec_ in it.get(sec, {}).items():
                    typ, opts = spec_[0], (spec_[1] if len(spec_) > 1 else {})
                    combo = isinstance(typ, (list, tuple))
                    is_widget = (combo or typ in PRIMS) and not opts.get("forceInput")
                    if is_widget:
                        default = vals.pop(name) if name in vals else (
                            opts.get("default", typ[0] if combo and typ else
                                     {"INT": 0, "FLOAT": 0.0, "BOOLEAN": False}.get(typ, "")))
                        node["widgets_values"].append(default)
                        node["inputs"].append({"name": name, "type": "COMBO" if combo else typ,
                                               "widget": {"name": name}, "link": None})
                    else:
                        node["inputs"].append({"name": name, "type": typ, "link": None})
            if vals:
                raise KeyError(f"{type_}: unknown widgets {sorted(vals)}")
            node["outputs"] = [{"name": n, "type": t, "links": []}
                               for n, t in zip(OURS[type_].RETURN_NAMES, OURS[type_].RETURN_TYPES)]
        else:
            ins, outs, wv = CORE[type_]
            node["inputs"] = [{"name": n, "type": t, "link": None} for n, t in ins]
            node["outputs"] = [{"name": n, "type": t, "links": []} for n, t in outs]
            node["widgets_values"] = list(widgets) if widgets is not None else list(wv)
        self.nodes.append(node)
        return node

    def link(self, a, out, b, inp):
        oi = next(i for i, o in enumerate(a["outputs"]) if o["name"] == out)
        ii = next(i for i, x in enumerate(b["inputs"]) if x["name"] == inp)
        self.lid += 1
        typ = a["outputs"][oi]["type"]
        a["outputs"][oi]["links"].append(self.lid)
        b["inputs"][ii]["link"] = self.lid
        self.links.append([self.lid, a["id"], oi, b["id"], ii, typ])

    def note(self, pos, text, size=(420, 220)):
        return self.add("MarkdownNote", pos, [text], size=size)

    def dump(self, path):
        data = {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, os.path.basename(path))), "revision": 0,
                "last_node_id": self.nid, "last_link_id": self.lid, "nodes": self.nodes, "links": self.links,
                "groups": [], "config": {}, "extra": {"ds": {"scale": 0.75, "offset": [0, 0]}}, "version": 0.4}
        if self.defs:
            data["definitions"] = {"subgraphs": self.defs}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)


def models(w, image=False):
    unet = w.add("UNETLoader", (-900, 0), ["minimax_h3_ref2va_pruned_int8_convrot.safetensors", "default"], size=(330, 90))
    clip = w.add("CLIPLoader", (-900, 130), size=(330, 110))
    vae = w.add("VAELoader", (-900, 280), ["minimax_h3_image_vae_fp16.safetensors" if image else
                                           "minimax_h3_video_vae_fp16.safetensors"], size=(330, 70))
    avae = None if image else w.add("VAELoader", (-900, 390), ["minimax_h3_audio_vae_fp32.safetensors"], size=(330, 70),
                                     title="Load audio VAE")
    return unet, clip, vae, avae


def encoder(w, unet, clip, vae, avae, pos=(500, 0), **widgets):
    enc = w.add("NDH3RefEncode", pos, widgets, size=(420, 640))
    w.link(unet, "MODEL", enc, "model")
    w.link(clip, "CLIP", enc, "clip")
    w.link(vae, "VAE", enc, "vae")
    if avae is not None:
        w.link(avae, "VAE", enc, "audio_vae")
    return enc


def video_tail(w, enc, clip, vae, avae, x=1000):
    ks = w.add("KSampler", (x, 0), size=(320, 270))
    for o, i in (("model", "model"), ("positive", "positive"), ("latent", "latent_image")):
        w.link(enc, o, ks, i)
    # H3 ignores a negative prompt. KSampler still has the pin, so it gets an empty encode.
    blank = w.add("CLIPTextEncode", (x, 300), [""], size=(320, 90), title="empty (KSampler pin)")
    w.link(clip, "CLIP", blank, "clip")
    w.link(blank, "CONDITIONING", ks, "negative")
    dec = w.add("VAEDecode", (x + 360, 0), size=(220, 50))
    w.link(ks, "LATENT", dec, "samples")
    w.link(vae, "VAE", dec, "vae")
    daud = w.add("VAEDecodeAudio", (x + 360, 100), size=(220, 50))
    w.link(ks, "LATENT", daud, "samples")
    w.link(avae, "VAE", daud, "vae")
    cv = w.add("CreateVideo", (x + 620, 0), size=(260, 80))
    w.link(dec, "IMAGE", cv, "images")
    w.link(daud, "AUDIO", cv, "audio")
    sv = w.add("SaveVideo", (x + 920, 0), size=(360, 300))
    w.link(cv, "VIDEO", sv, "video")
    return ks


def show_map(w, enc, pos):
    p = w.add("PreviewAny", pos, size=(420, 260), title="reference map")
    w.link(enc, "reference_map", p, "source")


EMPTY_MEDIA = json.dumps({"version": 1, "items": [], "blocks": {"pictures": True, "video": True, "audio": True}})
EMPTY_MODS = json.dumps({"picks": [], "budget": 0})


def packs_state(rows):
    return json.dumps({"version": 1, "rows": [
        {"uid": f"rp{n}", "type": "pack", "file": f, "name": f.rsplit(".", 1)[0], "kind": k, "role": r,
         "role_id": 0, "weight": wt, "on": True} for n, (f, k, r, wt) in enumerate(rows, 1)]})


def wf01(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    loader = w.add("NDH3MediaLoader", (-450, 0), {"media_state": EMPTY_MEDIA}, size=(440, 520))
    dur = w.add("NDH3Duration", (-450, 560), {"seconds": 5.0}, size=(300, 60))
    enc = encoder(w, unet, clip, vae, avae, prompt="<Picture 1> walks through the city at night, the camera follows.")
    w.link(loader, "media", enc, "media")
    w.link(dur, "length", enc, "length")
    video_tail(w, enc, clip, vae, avae)
    show_map(w, enc, (1000, 340))
    w.note((-450, 650), "## Media only\nDrop pictures, clips or audio on the **ND H3 Media Loader**. Each gets a tag "
           "(`<Picture 1>`, `<Video 1>`, `<Audio 1>`) shown on its tile; cite the tags in the prompt.\n\n"
           "Pick your H3 Ref2VA model, the minimax CLIP and both VAEs in the loaders on the left.")
    w.dump(path)


def wf02(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    loader = w.add("NDH3MediaLoader", (-450, -300), {"media_state": EMPTY_MEDIA}, size=(440, 420))
    s1 = w.add("NDH3RefModStack", (-450, 160), {"stack_state": EMPTY_MODS}, size=(440, 300), title="RefMods: characters")
    s2 = w.add("NDH3RefModStack", (-450, 500), {"stack_state": EMPTY_MODS}, size=(440, 300), title="RefMods: voices")
    w.link(s1, "mods", s2, "mods")
    col = w.add("NDH3RefCollector", (60, 0), size=(300, 100))
    w.link(loader, "media", col, "media")
    w.link(s2, "mods", col, "mods")
    enc = encoder(w, unet, clip, vae, avae, prompt="<Picture 2> talks to <Picture 1> in the voice of <Audio 1>.")
    w.link(col, "refs", enc, "refs")
    video_tail(w, enc, clip, vae, avae)
    show_map(w, enc, (1000, 340))
    w.note((60, 160), "## Media + RefMods\nOpen **Browse library…** on each RefMod Stack and pick RefMods (or make "
           "new ones in the library's Create tab). The second stack numbers its tags after the first one and "
           "after the Media Loader; the labels on each row show the tags to cite.", size=(400, 220))
    w.dump(path)


def wf03(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    stack = w.add("NDH3RefPackStack", (-450, 0), {"stack_state": packs_state([
        ("character.safetensors", "image", "character", 2.0), ("outfit.safetensors", "image", "outfit", 0.7),
        ("location.safetensors", "image", "location", 1.0), ("dance.safetensors", "video", "motion", 1.0)])},
        size=(560, 420))
    dur = w.add("NDH3Duration", (-450, 460), {"seconds": 5.0}, size=(300, 60))
    enc = encoder(w, unet, clip, vae, avae, prompt="<Character 1> dances like <Motion 1> at <Location 1>.",
                  auto_outfit=True)
    w.link(stack, "refpacks", enc, "refpacks")
    w.link(dur, "length", enc, "length")
    rmap = w.add("NDH3ReferenceMap", (500, 700), size=(420, 360))
    w.link(stack, "refpacks", rmap, "refpacks")
    video_tail(w, enc, clip, vae, avae)
    show_map(w, enc, (1000, 340))
    w.note((-450, 560), "## RefPack roles\nThe stack holds a character (weight 2.0: two full copies), an outfit "
           "(weight 0.7: softened), a location and a motion clip. **Auto outfit** adds \"wearing the outfit in …\" "
           "when the prompt does not mention it. Replace the file names with your packs from the library "
           "(Browse library… / Create…). Queue only the Reference Map to see the tags without loading a model.",
           size=(520, 230))
    w.dump(path)


def mixed(w, pos=(-450, -300)):
    x, y = pos
    loader = w.add("NDH3MediaLoader", (x, y), {"media_state": EMPTY_MEDIA}, size=(440, 380))
    mods = w.add("NDH3RefModStack", (x, y + 420), {"stack_state": EMPTY_MODS}, size=(440, 280))
    packs = w.add("NDH3RefPackStack", (x, y + 740), {"stack_state": packs_state([
        ("anna.safetensors", "image", "character", 1.0), ("jacket.safetensors", "image", "outfit", 1.0),
        ("dance.safetensors", "video", "motion", 1.0)])}, size=(560, 360))
    col = w.add("NDH3RefCollector", (x + 600, y), size=(300, 100))
    w.link(loader, "media", col, "media")
    w.link(mods, "mods", col, "mods")
    w.link(packs, "refpacks", col, "refpacks")
    return col


def wf04(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    col = mixed(w)
    rp = w.add("NDH3RefPrompt", (160, -150), {"text": "@Pack:anna walks past @Picture 2 like @Pack:dance, "
                                                      "speaking with @Mod:Hero.voice"}, size=(420, 220))
    w.link(col, "refs", rp, "refs")
    rmap = w.add("NDH3ReferenceMap", (160, 120), size=(420, 380))
    w.link(rp, "prompt_pack", rmap, "refs")
    enc = encoder(w, unet, clip, vae, avae, pos=(620, 0))
    w.link(rp, "prompt_pack", enc, "refs")
    unpack = w.add("NDH3PromptPackUnpack", (160, 760), size=(300, 100))
    w.link(rp, "prompt_pack", unpack, "prompt_pack")
    resolved = w.add("PreviewAny", (500, 760), size=(420, 200), title="resolved prompt")
    w.link(unpack, "prompt", resolved, "source")
    video_tail(w, enc, clip, vae, avae, x=1100)
    show_map(w, enc, (1100, 340))
    w.note((160, 540), "## Everything at once\nMedia first, then RefMods, then RefPacks: one counter per kind across "
           "all three. Type **@** in the Reference Prompt for a list of references; its one output, "
           "`prompt_pack`, goes straight into `refs` (Reference Encode uses its prompt while its own is empty). "
           "**Prompt Pack Unpack** splits it into prompt, refs and the map.", size=(420, 200))
    w.dump(path)


def wf05(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    col = mixed(w)
    rmap = w.add("NDH3ReferenceMap", (160, -150), {"llm_style": "detailed"}, size=(420, 380))
    w.link(col, "refs", rmap, "refs")
    ctx = w.add("PreviewAny", (160, 270), size=(420, 260), title="llm_context → your LLM node")
    w.link(rmap, "llm_context", ctx, "source")
    enc = encoder(w, unet, clip, vae, avae, pos=(620, 0),
                  prompt="(paste or wire the prompt your LLM wrote, citing the tags from llm_context)")
    w.link(rmap, "refs", enc, "refs")
    video_tail(w, enc, clip, vae, avae, x=1100)
    show_map(w, enc, (1100, 340))
    w.note((160, 570), "## Prompt from a language model\nThe Reference Map runs without loading H3 and outputs "
           "`llm_context`: every reference with the exact tag to cite. Feed it to any LLM node as context, and "
           "wire the LLM's text output into **prompt** on Reference Encode (right-click → convert prompt to input). "
           "No LLM node is bundled; this pack works with whichever one you use.\n\nA ready system prompt for the "
           "LLM (English and Russian), fed with `llm_context` and `reference_map`: `docs/llm_instruction.md` in "
           "this node pack.", size=(420, 240))
    w.dump(path)


def wf06(path):
    w = WF()
    unet, clip, vae, avae = models(w)
    col = mixed(w)
    sid = str(uuid.uuid5(uuid.NAMESPACE_URL, "ndh3rl-prompt-subgraph"))
    inner = WF()
    rp = inner.add("NDH3RefPrompt", (300, 100), {"text": "@Pack:anna dances like @Pack:dance"}, size=(420, 220))
    rp["inputs"][0]["link"] = 1
    rp["inputs"][1]["link"] = 2
    rp["outputs"][0]["links"] = [3]
    sub = {"id": sid, "version": 1, "state": {"lastGroupId": 0, "lastNodeId": 1, "lastLinkId": 3, "lastRerouteId": 0},
           "revision": 0, "config": {}, "name": "Reference Prompt (subgraph)",
           "inputNode": {"id": -10, "bounding": [0, 100, 120, 80]},
           "outputNode": {"id": -20, "bounding": [800, 100, 120, 80]},
           "inputs": [{"id": str(uuid.uuid5(uuid.NAMESPACE_URL, sid + "text")), "name": "text",
                       "type": "ND_H3_MENTION_TEXT", "linkIds": [1], "localized_name": "text", "pos": [100, 124]},
                      {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, sid + "refs")), "name": "refs", "type": "ND_H3_REFS",
                       "linkIds": [2], "localized_name": "refs", "pos": [100, 144]}],
           "outputs": [{"id": str(uuid.uuid5(uuid.NAMESPACE_URL, sid + "pack")), "name": "prompt_pack",
                        "type": "ND_H3_PROMPT_PACK", "linkIds": [3], "localized_name": "prompt_pack", "pos": [820, 124]}],
           "widgets": [], "nodes": inner.nodes, "groups": [],
           "links": [{"id": 1, "origin_id": -10, "origin_slot": 0, "target_id": rp["id"], "target_slot": 0,
                      "type": "ND_H3_MENTION_TEXT"},
                     {"id": 2, "origin_id": -10, "origin_slot": 1, "target_id": rp["id"], "target_slot": 1,
                      "type": "ND_H3_REFS"},
                     {"id": 3, "origin_id": rp["id"], "origin_slot": 0, "target_id": -20, "target_slot": 0,
                      "type": "ND_H3_PROMPT_PACK"}],
           "extra": {}}
    w.defs.append(sub)
    host = w.add(sid, (160, -150), size=(420, 240), defined=(
        [{"localized_name": "text", "name": "text", "type": "ND_H3_MENTION_TEXT", "widget": {"name": "text"}, "link": None},
         {"localized_name": "refs", "name": "refs", "type": "ND_H3_REFS", "link": None}],
        [{"localized_name": "prompt_pack", "name": "prompt_pack", "type": "ND_H3_PROMPT_PACK"}],
        ["@Pack:anna dances like @Pack:dance at the street in @Picture 1"]))
    host["properties"] = {"proxyWidgets": [["-1", "text"]]}
    w.link(col, "refs", host, "refs")
    enc = encoder(w, unet, clip, vae, avae, pos=(620, 0))
    w.link(host, "prompt_pack", enc, "refs")
    video_tail(w, enc, clip, vae, avae, x=1100)
    show_map(w, enc, (1100, 340))
    w.note((160, 140), "## Reference Prompt inside a subgraph\nThe prompt node sits in a subgraph whose `text` "
           "input is shown on the subgraph node. Typing **@** there lists the references reaching the inner node "
           "through `refs`, with the same highlighting.", size=(420, 180))
    w.dump(path)


def wf07(path):
    w = WF()
    unet, clip, vae, _ = models(w, image=True)
    loader = w.add("NDH3MediaLoader", (-450, -100), {"media_state": json.dumps(
        {"version": 1, "items": [], "blocks": {"pictures": True, "video": False, "audio": False}})}, size=(440, 380))
    stack = w.add("NDH3RefPackStack", (-450, 320), {"stack_state": packs_state([
        ("character.safetensors", "image", "character", 1.0), ("painterly.safetensors", "image", "style", 1.0)])},
        size=(560, 300))
    col = w.add("NDH3RefCollector", (160, -100), size=(300, 100))
    w.link(loader, "media", col, "media")
    w.link(stack, "refpacks", col, "refpacks")
    enc = encoder(w, unet, clip, vae, None, pos=(500, 0), generation_mode="Image", length=2, width=1024,
                  height=1024, prompt="<Character 1> on a rooftop at dusk, in the style of <Style 1>.")
    w.link(col, "refs", enc, "refs")
    ks = w.add("KSampler", (1000, 0), [42, "fixed", 20, 1.0, "euler", "simple", 1.0], size=(320, 270))
    for o, i in (("model", "model"), ("positive", "positive"), ("latent", "latent_image")):
        w.link(enc, o, ks, i)
    blank = w.add("CLIPTextEncode", (1000, 300), [""], size=(320, 90), title="empty (KSampler pin)")
    w.link(clip, "CLIP", blank, "clip")
    w.link(blank, "CONDITIONING", ks, "negative")
    dec = w.add("VAEDecode", (1360, 0), size=(220, 50))
    w.link(ks, "LATENT", dec, "samples")
    w.link(vae, "VAE", dec, "vae")
    save = w.add("SaveImage", (1620, 0), size=(400, 400))
    w.link(dec, "IMAGE", save, "images")
    show_map(w, enc, (1000, 340))
    w.note((160, 60), "## H3 Image\nUse the H3 Image model, its VAE and the minimax CLIP. Pictures only: the "
           "loader's Video and Audio blocks are hidden, and clip or voice references are refused with a clear "
           "error. `length` 1–4 is the number of images.", size=(320, 200))
    w.dump(path)


BUILDERS = {"01_media_only": wf01, "02_refmods": wf02, "03_refpacks_roles": wf03, "04_mixed_all": wf04,
            "05_llm_prompt": wf05, "06_prompt_in_subgraph": wf06, "07_image_mode": wf07}

if __name__ == "__main__":
    out = os.path.join(ROOT, "workflows")
    os.makedirs(out, exist_ok=True)
    for name, fn in BUILDERS.items():
        fn(os.path.join(out, name + ".json"))
        print("wrote", name)
