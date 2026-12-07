// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Neural Dreamer
// Interface strings, English and Russian. Locale: ComfyUI's Comfy.Locale, else the browser.
const STRINGS = {
  en: {
    close: "Close", size: "Size", window: "Window", text: "Text", reset: "Reset", cancel: "Cancel", ok: "OK",
    hidden: "hidden: {n}", hiddenTip: "{n} item(s) in hidden blocks are not sent. Show the block in Settings to send them.",
    pictures: "Pictures", video: "Video", audio: "Audio", settings: "Settings",
    imageFit: "Image fit", padColor: "Padding color (HEX)", asSaved: "as saved",
    fitCrop: "Crop: cover the frame and trim the edges",
    fitPad: "Pad: fit whole, fill the borders with the padding color",
    fitStretch: "Stretch: fill the frame, proportions not kept",
    fitKeep: "Keep: every picture keeps its own shape",
    badHex: "Use a six-digit RGB hex value, e.g. #FFFFFF",
    copy: "Copy", copied: "Copied",
  },
  ru: {
    close: "Закрыть", size: "Размер", window: "Окно", text: "Текст", reset: "Сброс", cancel: "Отмена", ok: "OK",
    hidden: "скрыто: {n}", hiddenTip: "{n} элем. в скрытых блоках не отправляются. Включите блок в настройках.",
    pictures: "Картинки", video: "Видео", audio: "Аудио", settings: "Настройки",
    imageFit: "Image fit", padColor: "Padding color (HEX)", asSaved: "как сохранено",
    fitCrop: "Crop: заполнить кадр и обрезать края",
    fitPad: "Pad: вписать целиком, поля залить цветом",
    fitStretch: "Stretch: растянуть на кадр без сохранения пропорций",
    fitKeep: "Keep: каждая картинка в своей форме",
    badHex: "Нужен шестизначный RGB HEX, например #FFFFFF",
    copy: "Копировать", copied: "Скопировано",
  },
};

export function locale(app = globalThis.app) {
  const s = app?.extensionManager?.setting?.get?.("Comfy.Locale")
    || globalThis.navigator?.language || "en";
  return String(s).toLowerCase().startsWith("ru") ? "ru" : "en";
}

export function t(key, vars = {}, lang = locale()) {
  const s = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_m, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export { STRINGS };
