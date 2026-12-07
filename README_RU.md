# ND H3 RefLoaders

Автономные загрузчики референсов MiniMax H3 для ComfyUI: Media Loader, стеки RefMod и RefPack, единая нумерация
всех референсов, один энкодер, Reference Map для языковых моделей и поле промпта с @-упоминаниями. Работает
самостоятельно: Fantastic Prompt Builder, RefMods и RefPacks ставить не нужно (их файлы и типы связей совместимы
в обе стороны).

**Версия 1.0.0** · MIT · ComfyUI 0.46 или новее

*English version: [README.md](README.md).*

## Ноды (категория `ND/H3 RefLoaders`)

| Нода | Что делает |
|---|---|
| **ND H3 Media Loader** | Картинки, клипы и аудио перетаскиванием, вставкой или выбором файла; редактор клипов (трим, кроп, поворот, отражение, размер, звук, захват кадра). Блоки Pictures / Video / Audio можно скрывать (в заголовке «hidden: N»); пропорции блоков настраиваются в Settings. |
| **ND H3 Media Splitter** | Медиа загрузчика отдельными выходами IMAGE / AUDIO. |
| **ND H3 RefMod Stack** | RefMod с весом по каналам (2.7 = две полные копии и одна 0.7), вкл/выкл, перетаскивание, пресеты, цепочки; библиотека с Create / Edit (Image fit по умолчанию Pad и #FFFFFF). |
| **ND H3 RefPack Stack** | RefPack и сцены: роль (список по виду пака), role id (auto или фиксированный), вес 0.05–10, вкл/выкл, пресеты, цепочки, «Сохранить как сцену»; библиотека с Create / Edit (перетаскивание и вставка медиа, кроп/обрезка, Image fit по умолчанию Keep, превью при сохранении) и метаданные пака: тип референса (стек ставит его как роль), имя субъекта, внешность, сохраняемые детали, голос, описание. |
| **ND H3 Reference Collector** | Медиа + RefMod + RefPack в одной связи `refs`, нумерация считается один раз. |
| **ND H3 Reference Prompt** | Промпт с @-упоминаниями: после `@` список с превью; пропавший референс подсвечен красным и уходит именем без тега. Работает в сабграфах. Один выход `prompt_pack` — сразу в Reference Encode или Reference Map. |
| **ND H3 Prompt Pack Unpack** | Разбирает `prompt_pack` на `prompt`, `refs` и `reference_map`. Старые графы с тремя выходами Reference Prompt получают эту ноду сами. |
| **ND H3 Reference Map** | Каждый тег и его источник, скомпилированный промпт и `llm_context` (при `llm_style` detailed — сохранённые метаданные RefMod и RefPack) без загрузки моделей; живое превью с кнопкой Copy. |
| **ND H3 Reference Encode** | Один энкодер для H3 Ref2VA и H3 Image. Входы `model`, `clip`, `vae` (vae кодирует референсы и наружу не отдаётся). Выходы: `model` (нужен: пачка из 2–4 картинок и замер времени оборачивают модель), `positive`, `latent`, `reference_map`, `reference_json`. Негативного промпта нет. |
| **ND H3 Duration** | Секунды → число кадров H3 (17n+5 при 24 fps). |
| Create / Edit RefMod, Create / Edit RefPack, Save / Load RefPack Scene, Inspect RefMod | Вспомогательные ноды окон библиотеки; можно использовать и напрямую. |

## Нумерация

Один счётчик на вид (`<Picture n>`, `<Video n>`, `<Audio n>`) идёт подряд: Media Loader (картинки; для каждого
видео его звук, потом само видео; отдельное аудио), стеки RefMod (порядок бандла, каждая копия), стеки RefPack
(по виду, затем группа, копия, запись). Метки в строках стеков уже учитывают эти смещения, в том числе через
Collector.

## @-упоминания

`@Picture 2`, `@Video 1`, `@Audio 1` — медиа; `@Mod:Hero` — все слоты первой копии RefMod через пробел
(`<Picture 3> <Audio 3>`); `@Mod:Hero.voice`, `@Mod:Hero.look`; `@Pack:Anna` — ролевой алиас пака
(`<Character 1>`); `@Pack:Anna.picture`; имена с пробелами — `@Pack:[Мой пак]`; `#2` выбирает второй из
одноимённых; `@@` — просто `@`. Наведение на голубое упоминание показывает ту же карточку, что список по `@`
(AUD / VID, если картинки нет). Подробно: [docs/mention_syntax.md](docs/mention_syntax.md).

## Примеры

`workflows/`: 01 только медиа · 02 медиа и два RefMod Stack цепочкой · 03 роли RefPack (character, outfit,
location, motion; Auto outfit; веса 0.7 и 2.0) · 04 всё вместе с Reference Prompt и Map · 05 промпт от LLM по
`llm_context` (короткий системный промпт: [docs/llm_instruction.md](docs/llm_instruction.md)). Полные брифы, обновлённые под медиа, RefMod и RefPack: [docs/prompts/](docs/prompts/) · 06 Reference Prompt в сабграфе · 07 H3 Image.

## Установка

**1.0.0.** Нужен ComfyUI 0.46 или новее (родной MiniMax H3) и Python 3.10+.

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/neural-dreamer/ComfyUI-ND-H3-RefLoaders.git
```

Зависимости ставятся в то же окружение, где запущен ComfyUI (`av` нужен только для видео и аудио):

```bash
pip install -r ComfyUI-ND-H3-RefLoaders/requirements.txt
```

Перезапусти ComfyUI. Ноды в категории **ND/H3 RefLoaders**.

Если аккаунт GitHub не `neural-dreamer`, подставь его адрес клона. Те же две ссылки должны стоять в `pyproject.toml`.

Файлы лежат в `models/refmods`, `models/refpacks` и `input/nd_h3rl/`.

## Для авторов интерфейсов

Каждая нода с панелью даёт `node.ndApi` (состояние, подписка, действия, окна в вашем popup host, тема через
`--ndk-*`): [docs/ndapi.md](docs/ndapi.md).

## Credits / Благодарности

ND H3 RefLoaders построен на работе этих проектов. Огромное спасибо их авторам.

- **RefMods** — [ComfyUI-MiniMaxH3Mod](https://github.com/Luisacaotica/ComfyUI-MiniMaxH3Mod),
  автор **Luisa (Luisacaotica)**, MIT.
  Что взято: runtime и формат файлов RefMod (включая бандлы v5).
  Спасибо за то, что придумали RefMod и сделали работу с референсами в H3 намного удобнее.
- **Fantastic MiniMax H3 Prompt Builder** —
  [ComfyUI-Fantastic-MiniMaxH3-PromptBuilder](https://github.com/Adudeguyman/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder),
  автор **Adudeguyman**, MIT.
  Что взято: Media Loader, редактор клипов (трим, кроп и т. д.), RefMod Stack / Library / Create / Edit и
  энкодер Media + RefMods. Код взят из
  [форка neural-dreamer](https://github.com/neural-dreamer/ComfyUI-Fantastic-MiniMaxH3-PromptBuilder), где
  добавлены Image Fit и Padding Color.
  Спасибо за загрузчики и редактор, из которых вырос этот пак.
- **RefPacks** — [ComfyUI-RefPacks](https://github.com/BExplains/ComfyUI-RefPacks) и
  [ComfyUI-MiniMax-H3-RefPacks](https://github.com/BExplains/ComfyUI-MiniMax-H3-RefPacks),
  автор **Bjørn Furuknap (BExplains)**, MIT.
  Что взято: формат RefPack и сцен, роли и ролевой компилятор промпта H3.
  Спасибо за исходный дизайн RefPacks и чистый, хорошо документированный код.

Полные тексты лицензий: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); происхождение каждого файла:
[docs/ORIGINS.md](docs/ORIGINS.md).

## Лицензия

MIT, Copyright (c) 2026 Neural Dreamer. См. [LICENSE](LICENSE).
