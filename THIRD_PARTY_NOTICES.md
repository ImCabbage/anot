# Third-Party Notices

Anot adapts prompt material from the pstack skills and bundles the Mermaid
renderer. The upstream licenses and attribution notices are reproduced below.
The Anot project code itself is licensed under the MIT License in
[`LICENSE`](LICENSE).

Retrieved and pinned on 2026-12-12.

---

## pstack skills

- Project: `backnotprop/pstack` (standalone mirror of `cursor/plugins/pstack`)
- Commit: `67d4f267d4a4c346d75fdfea0a00d278f00f7fbd`
- Files used as prompt sources:
  - `skills/teach/SKILL.md` — explanation and diagram guidance
  - `skills/bro/SKILL.md` — plain-language restatement
- Source: https://github.com/backnotprop/pstack
- License: MIT
- Copyright: Copyright (c) 2026 Lauren Tan

The prompts in `src/actions.mjs` are adaptations, not verbatim copies:

- **Explain** uses `teach`'s plain definition, smallest-complete-answer,
  concrete-mechanism, and no-framing-labels principles. The codebase exploration
  and multi-turn teaching flow are removed because the popup answers one
  selected passage.
- **Summary** uses `bro` as the plain, jargon-light restatement model. It is
  constrained to one sentence and a Chinese length budget; the surrounding
  conversation is removed.
- **Diagram** uses `teach`'s diagram guidance: prefer a Mermaid picture only
  when it explains the relationship better than prose, let labels carry the
  meaning, and do not force every detail into one diagram. The output is limited
  to a single fenced Mermaid block for this popup.
- `pstack` does not contain a dedicated one-shot summary or general-purpose
  diagram skill. `statechart` is specific to TLA+/Lean formal verification and
  was not used.

The `grill-me` repository (`mattpocock/skills`) was also checked. Its
`grill-me`/`grilling` skills are plan interviews, and its `teach` skill is a
stateful multi-session teaching workspace; none matches the three one-shot
actions, so no text from that repository is used.

The pstack repository publishes the following license text:

```text
MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## Mermaid

- Project: `mermaid-js/mermaid`
- Version: 11.17.2
- Vendored file: `native/mermaid.min.js`
- License file: `native/mermaid.LICENSE`
- Source: https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4011.17.2
- License: MIT

Mermaid's published bundle contains its own third-party dependencies. Their
permissive license notices are retained in the minified bundle where the
upstream build preserves them; consult the official Mermaid distribution for
the complete transitive dependency list.

```text
The MIT License (MIT)

Copyright (c) 2014 - 2022 Knut Sveidqvist

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## License compatibility summary

- **MIT** (pstack, Mermaid): permits use, modification, redistribution and
  commercial use, provided the copyright and permission notices are included.
- No GPL, AGPL, non-commercial, or unlicensed third-party text or code is
  intentionally included in the direct prompt/rendering sources above.

This notice is provided for engineering compliance and is not legal advice.
Review it before publishing a release if your distribution terms differ.
