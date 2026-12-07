// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// The "Image fit" + "Padding color (HEX)" field used by Create/Edit RefMod and
// Create/Edit RefPack. An invalid HEX rolls back to the last good value.
import { h } from "./dom.js";
import { t } from "./i18n.js";
import { REFMOD_MODES, REFPACK_MODES, REFMOD_DEFAULT, REFPACK_DEFAULT, PAD_DEFAULT, checkHex } from "./fit_preview.js";

const TIPS = { Crop: "fitCrop", Pad: "fitPad", Stretch: "fitStretch", Keep: "fitKeep" };

/**
 * fitField({kind: "refmod"|"refpack", value: {fit_mode, pad_color}, asSaved: bool, onChange})
 * -> {el, get(), set(v)}
 */
export function fitField({ kind = "refmod", value = {}, asSaved = false, onChange = () => {} } = {}) {
  const modes = [...(asSaved ? ["as saved"] : []), ...(kind === "refpack" ? REFPACK_MODES : REFMOD_MODES)];
  const def = asSaved ? "as saved" : (kind === "refpack" ? REFPACK_DEFAULT : REFMOD_DEFAULT);
  let mode = modes.includes(value.fit_mode) ? value.fit_mode : def;
  let color = checkHex(value.pad_color) || (asSaved && !value.pad_color ? "" : PAD_DEFAULT);
  const sel = h("select", { class: "ndh3rl-field", title: t(TIPS[mode] || "imageFit") },
    modes.map((m) => h("option", { value: m, selected: m === mode }, m === "as saved" ? t("asSaved") : m)));
  const swatch = h("input", { type: "color", value: color || PAD_DEFAULT, class: "ndh3rl-swatch" });
  const hex = h("input", { type: "text", value: color, placeholder: asSaved ? t("asSaved") : PAD_DEFAULT,
    class: "ndh3rl-field", size: 8, spellcheck: false });
  const padRow = h("label", { class: "ndh3rl-fit-pad" }, t("padColor"), swatch, hex);
  const showPad = () => { padRow.style.display = mode === "Pad" || mode === "as saved" ? "" : "none"; };
  const emit = () => onChange({ fit_mode: mode, pad_color: color });
  sel.onchange = () => { mode = sel.value; sel.title = t(TIPS[mode] || "imageFit"); showPad(); emit(); };
  swatch.oninput = () => { color = swatch.value.toUpperCase(); hex.value = color; emit(); };
  hex.onchange = () => {
    if (asSaved && !hex.value.trim()) { color = ""; emit(); return; }
    const ok = checkHex(hex.value);
    if (!ok) { hex.value = color; hex.title = t("badHex"); return; }     // roll back
    color = ok; hex.value = ok; swatch.value = ok; emit();
  };
  const el = h("div", { class: "ndh3rl-fit" }, h("label", {}, t("imageFit"), sel), padRow);
  showPad();
  return {
    el,
    get: () => ({ fit_mode: mode, pad_color: color }),
    set(v = {}) {
      if (modes.includes(v.fit_mode)) { mode = v.fit_mode; sel.value = mode; }
      const c = checkHex(v.pad_color);
      if (c) { color = c; hex.value = c; swatch.value = c; }
      showPad();
    },
  };
}
