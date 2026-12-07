# @-mention syntax (ND H3 Reference Prompt)

Type `@` in the Reference Prompt box for a list of everything feeding its `refs` input (with previews);
↑/↓ to move, Enter/Tab to insert, Esc to close. Known mentions are highlighted; missing ones turn red.
Hovering a blue mention shows the same card as that list: the name, the tags it resolves to, and the
preview picture. Audio with no picture shows AUD, video with no picture shows VID.

| Write | Becomes | Notes |
|---|---|---|
| `@Picture 2` / `@Video 1` / `@Audio 3` | `<Picture 2>` … | Global number (media → RefMods → RefPacks). |
| `@Mod:Hero` | `<Picture 3> <Audio 3>` | First copy of each of the RefMod's slots, joined by a space. |
| `@Mod:Hero.look` / `@Mod:Hero.voice` | `<Picture 3>` / `<Audio 3>` | First copy of that channel. |
| `@Mod:Hero.picture` / `.video` / `.audio` | the look slot of that kind | |
| `@Pack:Anna` | `<Character 1>` | The pack's role alias; compiled to `<Subject n>` etc. by the encoder. A `subject` role gives its subject tag; a pack without a role gives its first-copy tags. |
| `@Pack:Anna.picture` / `.video` / `.audio` | that pack's first-copy tags of the kind | |
| `@Pack:[My pack]` | | Names with spaces or punctuation go in brackets. |
| `@Mod:Hero#2` | | The second of two references with the same name (`#1` is the default; a warning says when a name is ambiguous). |
| `@@` | `@` | Literal at sign. |

A mention starts at the beginning of the text, after whitespace or after one of `( [ { " ' « — , ; :` —
so e-mail addresses are left alone. Name matching is exact, then case-insensitive.

**Missing or disabled** (removed from the stack, switched off, weight 0): the mention becomes the plain name
(`Hero`, `Picture 2`) without a tag, and `reference_map` carries a warning. Hand-typed `<Picture n>` tags that
point at nothing are warned about too.

**Media renumbering.** The box remembers which loader item each `@Picture n` / `@Video n` / `@Audio n` meant.
When items are reordered the numbers in the text follow them; when an item is removed its mention becomes the
plain name rather than silently pointing at a different file.

Resolution happens in Python (`ndh3rl/refindex/mentions.py`); the JS mirror (`web/lib/index/mentions.js`,
`web/lib/prompt/mention_core.js`) only drives the list and highlighting.
