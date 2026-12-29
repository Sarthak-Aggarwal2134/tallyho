# Third-party notices

Tallyho ships the third-party components below. Each is used **unmodified** and keeps its
own licence. The fonts and two of the grammars are files in this repository; the others are npm dependencies. (This file
records the notices those licences require; it is not legal advice. The project's own licence is
the [MIT licence](LICENSE).)

## elkjs 0.12.2

- **What it does here:** lays out the Agents and Graph diagrams (the ELK "layered" algorithm), run
  in a Web Worker in the renderer.
- **Licence:** Eclipse Public License 2.0 **or** GNU General Public License 3.0 or later
  (`SPDX-License-Identifier: EPL-2.0 OR GPL-3.0-or-later`).
- **Copyright:** Copyright (c) 2019 TypeFox and others; Copyright (c) 2021 Kiel University and others
  (Eclipse Layout Kernel, https://www.eclipse.org/elk/).
- **Modifications:** none. The build bundles the published `elkjs/lib/elk.bundled.js` file into the
  layout worker; only the bundler's module wrapper is added around it.
- **Source code:** the complete source code of elkjs is available at
  https://github.com/kieler/elkjs (this version: https://github.com/kieler/elkjs/tree/0.12.2), and
  the published package at https://www.npmjs.com/package/elkjs/v/0.12.2.
- **Licence text:** the official EPL-2.0 text is at https://www.eclipse.org/legal/epl-2.0/ and is
  reproduced in full at the end of this file as shipped in the elkjs package (only heading levels
  changed to fit this file).

## @xyflow/react 13.1.0 and @xyflow/system 1.0.2 (React Flow)

- **What it does here:** draws the diagrams (nodes, edges, pan and zoom).
- **Licence:** MIT. Source: https://github.com/xyflow/xyflow

```
MIT License

Copyright (c) 2019-2025 webkid GmbH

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

## Fonts

These files stand in `src/renderer/src/assets/fonts/` and ship inside the app. Each is the file of the project's own release, byte
for byte; only the file's name is shorter. All are under the SIL Open Font License 1.1 (`SPDX-License-Identifier: OFL-1.1`). Its full
text, with the copyright line of the project, is beside the files as `OFL-*.txt` and is copied into the built app with them.

| File | Font | In the release archive | SHA-256 of the file |
| --- | --- | --- | --- |
| `JetBrainsMono.ttf` | JetBrains Mono 2.304 | `fonts/variable/JetBrainsMono[wght].ttf` | `662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016` |
| `JetBrainsMono-Italic.ttf` | JetBrains Mono 2.304 | `fonts/variable/JetBrainsMono-Italic[wght].ttf` | `f115aaa12113718c02ce72864fe6823b87241bc23d3e44cf1220155f861063f2` |
| `GeistMono.woff2` | Geist Mono 1.10.0 | `geist-font/GeistMono/webfonts/GeistMono[wght].woff2` | `a3046bc79f8898944237f1a313717eb814d269de934e00f8ab9501d473f84c6e` |
| `GeistMono-Italic.woff2` | Geist Mono 1.10.0 | `geist-font/GeistMono/webfonts/GeistMono-Italic[wght].woff2` | `91c98ea1f2d6a313e939546b3ff1cb56ca1afd35f4f158e1c9283af3f3a88457` |
| `Geist.woff2` | Geist 1.10.0 | `geist-font/Geist/webfonts/Geist[wght].woff2` | `67bf41ef6cef0fc7d3e1e5abe1e04e1e1d4ba0792ae2da13658b72c1b6b7c2ef` |
| `FiraCode.woff2` | Fira Code 6.2 | `woff2/FiraCode-VF.woff2` | `408e876a202f15ea6ee307a70a65cf40ceb222c589a0b17e0a3a371db96dd49f` |
| `InterVariable.woff2` | Inter 4.1 | `web/InterVariable.woff2` | `693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3` |

| Project | Release archive | SHA-256 of the archive | Copyright |
| --- | --- | --- | --- |
| https://github.com/JetBrains/JetBrainsMono | https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip | `6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf` | Copyright 2020 The JetBrains Mono Project Authors |
| https://github.com/vercel/geist-font | https://github.com/vercel/geist-font/releases/download/v1.10.0/geist-font-v1.10.0.zip | `d1d0044f445342e257e83689207d38c0ebb027906b37f353d31ffb773af13232` | Copyright 2026 The Geist Project Authors |
| https://github.com/tonsky/FiraCode | https://github.com/tonsky/FiraCode/releases/download/6.2/Fira_Code_v6.2.zip | `0949915ba8eb24d89fd93d10a7ff623f42830d7c5ffc3ecbf960e4ecad3e3e79` | Copyright (c) 2014, The Fira Code Project Authors |
| https://github.com/rsms/inter | https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip | `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e` | Copyright (c) 2016 The Inter Project Authors |

The archive of Fira Code has no licence file, so `OFL-FiraCode.txt` is the file `LICENSE` of its repository at the tag 6.2.

---

## Tree-sitter and its grammars

- **What it does here:** reads the code of a repo for the code index (`src/main/codeIndex/`), in a thread of its own. Nothing of
  the repo runs, and nothing leaves the Mac.
- **web-tree-sitter 0.27.3:** MIT, Copyright (c) 2018 Max Brunsfeld. Source: https://github.com/tree-sitter/tree-sitter
- **The grammars** are ready WebAssembly files, unmodified. The build copies those of `src/main/codeIndex/grammars.json` into the app and
  no others. All but the last two are from the npm package `@vscode/tree-sitter-wasm` 0.3.1 (MIT, Copyright (c) Microsoft Corporation,
  https://github.com/Microsoft/vscode-tree-sitter-wasm). The last two are files in this repository, in `resources/grammars/`, taken from
  the npm packages `@tree-sitter-grammars/tree-sitter-hcl` 1.2.0 and `@tree-sitter-grammars/tree-sitter-yaml` 0.7.1, with the
  licence of each beside them; it is copied into the built app with them.

| File | Source | Licence | Copyright |
| --- | --- | --- | --- |
| `tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm` | https://github.com/tree-sitter/tree-sitter-typescript | MIT | Copyright (c) 2017 Max Brunsfeld |
| `tree-sitter-javascript.wasm` | https://github.com/tree-sitter/tree-sitter-javascript | MIT | Copyright (c) 2014 Max Brunsfeld |
| `tree-sitter-python.wasm` | https://github.com/tree-sitter/tree-sitter-python | MIT | Copyright (c) 2016 Max Brunsfeld |
| `tree-sitter-go.wasm` | https://github.com/tree-sitter/tree-sitter-go | MIT | Copyright (c) 2014 Max Brunsfeld |
| `tree-sitter-java.wasm` | https://github.com/tree-sitter/tree-sitter-java | MIT | Copyright (c) 2017 Ayman Nadeem |
| `tree-sitter-c-sharp.wasm` | https://github.com/tree-sitter/tree-sitter-c-sharp | MIT | Copyright (c) 2014-2023 Max Brunsfeld, Damien Guard, Amaan Qureshi, and contributors |
| `tree-sitter-rust.wasm` | https://github.com/tree-sitter/tree-sitter-rust | MIT | Copyright (c) 2017 Maxim Sokolov |
| `tree-sitter-ruby.wasm` | https://github.com/tree-sitter/tree-sitter-ruby | MIT | Copyright (c) 2016 Rob Rix |
| `tree-sitter-php.wasm` | https://github.com/tree-sitter/tree-sitter-php | MIT | Copyright (c) 2017 Josh Vera, GitHub |
| `tree-sitter-cpp.wasm` | https://github.com/tree-sitter/tree-sitter-cpp | MIT | Copyright (c) 2014 Max Brunsfeld |
| `tree-sitter-bash.wasm` | https://github.com/tree-sitter/tree-sitter-bash | MIT | Copyright (c) 2017 Max Brunsfeld |
| `tree-sitter-powershell.wasm` | https://github.com/airbus-cert/tree-sitter-powershell | MIT | Copyright (c) 2023 Airbus CERT |
| `tree-sitter-terraform.wasm` | https://github.com/tree-sitter-grammars/tree-sitter-hcl | Apache-2.0 | see `LICENSE-tree-sitter-hcl.txt` |
| `tree-sitter-yaml.wasm` | https://github.com/tree-sitter-grammars/tree-sitter-yaml | MIT | Copyright (c) 2024 tree-sitter-grammars contributors; Copyright (c) 2019-2021 Ika |

SHA-256 of `tree-sitter-terraform.wasm`: `0d9ef3ae926acc0411bfecba9b34df4ea659061917b96455570a45a70824e890`; of `tree-sitter-yaml.wasm`: `e752dc21c3591df9b45692fe417d101f45d1828c28c44d79005f4066dc7e4e91`.

The text of the MIT licence is below, under "Other runtime dependencies".

## Built-in theme palettes

The twelve named built-in themes use colour values from the published palettes below. Colour values are
data, not code: each lives in `src/shared/themes/builtins.ts` with its `source` and `license`. A few values
are adjusted to pass this app's contrast checks; each adjustment is commented there. Licences were read from
each project's own licence file (or its README or `package.json` where it has none) on 2026-12-21.
High Contrast Dark and High Contrast Light, like Light, Dark and Thread, are this project's own and need no notice.

| Theme | Source | Licence |
| --- | --- | --- |
| Dracula | https://github.com/dracula/dracula-theme | MIT, Copyright (c) 2023 Dracula Theme |
| Nord | https://github.com/nordtheme/nord | MIT, Copyright (c) 2016-present Sven Greb |
| Solarized Light, Solarized Dark | https://github.com/altercation/solarized | MIT, Copyright (c) 2011 Ethan Schoonover |
| Gruvbox Dark | https://github.com/morhetz/gruvbox | MIT (the README says "MIT/X11" and `package.json` says `MIT`; the repository has no licence file, so the text is the community fork's https://github.com/gruvbox-community/gruvbox `LICENSE.md`), Copyright (c) 2018 Pavel Pertsev |
| Catppuccin Mocha, Catppuccin Latte | https://github.com/catppuccin/catppuccin | MIT, Copyright (c) 2021 Catppuccin |
| Tokyo Night | https://github.com/tokyo-night/tokyo-night-vscode-theme | MIT, Copyright (c) 2018-present Enkia |
| GitHub Light, GitHub Dark | https://github.com/primer/github-vscode-theme | MIT, Copyright (c) 2020 Primer |

Every palette above is under the MIT licence (`SPDX-License-Identifier: MIT`), reproduced once here for all of them.

```
MIT License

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

## Other runtime dependencies

These ship with the app too, each unmodified and under its own licence. Versions and licences were
read from each package's `package.json` and `LICENSE` file in `node_modules`. The full text of each
licence is in that package's `LICENSE` file, which npm includes in the package.

| Package | Version | Licence | Used for |
| --- | --- | --- | --- |
| react, react-dom, scheduler | 19.3.1, 19.3.1, 0.28.0 | MIT | the window's user interface |
| react-compiler-runtime | 1.0.0 | MIT | dependency of React Flow (@xyflow/react) |
| zustand | 5.1.0 | MIT | UI state |
| zod | 4.6.7 | MIT | checking every message, file and request at the app's edges |
| @xterm/xterm, @xterm/addon-fit | 6.0.0, 0.11.0 | MIT | the terminal drawer |
| node-pty (with node-addon-api, a build-time helper) | 1.1.0 (7.1.1) | MIT | runs Claude Code in a pseudo-terminal |
| @modelcontextprotocol/server, @modelcontextprotocol/node, @modelcontextprotocol/core | 2.6.0, 2.1.3, 2.6.0 | Apache-2.0 (see below) | the app's own MCP tools for Claude Code |
| @hono/node-server, hono | 2.1.13, 4.13.27 | MIT | HTTP layer used by the MCP packages |
| @opentelemetry/api | 1.9.1 | Apache-2.0 | dependency of the MCP server package |
| classcat, csstype | 5.0.5, 3.2.4 | MIT | dependencies of React Flow |
| d3-color, d3-dispatch, d3-drag, d3-interpolate, d3-selection, d3-timer, d3-transition, d3-zoom | 3.1.1, 3.0.2, 3.0.1, 3.0.2, 3.0.1, 3.0.2, 3.0.2, 3.0.1 | ISC | dependencies of React Flow (pan and zoom) |
| d3-ease | 3.0.2 | BSD-3-Clause | dependency of React Flow |
| react-diff-view | 3.3.3 | MIT | draws the lines of a change in the Changes tab |
| gitdiff-parser, classnames, shallow-equal, warning, loose-envify, js-tokens, lodash | 0.3.1, 2.5.1, 3.1.0, 4.0.3, 1.4.0, 4.0.0, 4.18.1 | MIT | dependencies of react-diff-view |
| diff-match-patch | 1.0.5 | Apache-2.0 (see below) | dependency of react-diff-view: what differs within a line |
| refractor (Prism's grammars) | 5.0.0 | MIT | the colours of a language in the Changes tab, in a worker |
| hastscript, hast-util-parse-selector, parse-entities, character-entities, character-entities-legacy, character-reference-invalid, comma-separated-tokens, decode-named-character-reference, is-alphabetical, is-alphanumerical, is-decimal, is-hexadecimal, property-information, space-separated-tokens | 9.0.3, 4.0.0, 4.0.2, 2.0.2, 3.0.0, 2.0.1, 2.0.3, 1.3.0, 2.0.1, 2.0.1, 2.0.1, 2.0.1, 7.2.0, 2.0.2 | MIT | dependencies of refractor |
| web-tree-sitter | 0.27.3 | MIT | reads code for the code index (see "Tree-sitter and its grammars") |
| lucide-react | 1.85.0 | ISC (some icons MIT, see below) | the line icons in the window (only the icons the app imports are bundled) |

### MIT licence (react, react-dom, scheduler, react-compiler-runtime, zustand, zod, xterm, node-pty, node-addon-api, hono, @hono/node-server, classcat, csstype, react-diff-view, refractor and their dependencies)

Copyright holders, as printed in each package's `LICENSE` file:

- react, react-dom, scheduler: Copyright (c) Meta Platforms, Inc. and affiliates.
- react-compiler-runtime: declares `MIT` in its `package.json` and ships no `LICENSE` file; its repository is https://github.com/facebook/react, so Meta's copyright line above applies (the package itself carries no copyright text).
- web-tree-sitter: Copyright (c) 2018 Max Brunsfeld
- zustand: Copyright (c) 2019 Paul Henschel
- zod: Copyright (c) 2025 Colin McDonnell
- @xterm/xterm: Copyright (c) 2017-2019, The xterm.js authors; Copyright (c) 2014-2016, SourceLair Private Company
- @xterm/addon-fit: Copyright (c) 2019, The xterm.js authors
- node-pty: Copyright (c) 2012-2015, Christopher Jeffrey; Copyright (c) 2016, Daniel Imms; Copyright (c) 2018 - present Microsoft Corporation
- node-addon-api: Copyright (c) 2017 Node.js API collaborators
- hono, @hono/node-server: Copyright (c) Yusuke Wada and Hono contributors
- classcat: Copyright (c) Jorge Bucaran
- csstype: Copyright (c) 2017-2018 Fredrik Nicol
- react-diff-view: Copyright (c) 2017 Gray Zhang
- gitdiff-parser: Copyright (c) 2020 Baidu EFE
- classnames: Copyright (c) 2018 Jed Watson
- shallow-equal: Copyright © 2023 Misha Moroshko and Philip Su
- warning: Copyright (c) 2013-present, Facebook, Inc.
- loose-envify: Copyright (c) 2015 Andres Suarez <zertosh@gmail.com>
- js-tokens: Copyright (c) 2014, 2015, 2016, 2017, 2018 Simon Lydell
- lodash: Copyright OpenJS Foundation and other contributors <https://openjsf.org/>, based on Underscore.js, copyright Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors <http://underscorejs.org/>
- refractor: Copyright (c) Titus Wormer <tituswormer@gmail.com>, Copyright (c) Lea Verou (the grammars, from Prism)
- character-entities, character-entities-legacy, character-reference-invalid, is-alphabetical, is-alphanumerical, is-decimal, is-hexadecimal: Copyright (c) 2015 or 2016 Titus Wormer <tituswormer@gmail.com>
- comma-separated-tokens, hast-util-parse-selector, space-separated-tokens: Copyright (c) 2016 Titus Wormer <tituswormer@gmail.com>
- decode-named-character-reference, hastscript, parse-entities, property-information: Copyright (c) Titus Wormer <tituswormer@gmail.com>

```
MIT License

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

### Model Context Protocol SDK packages (Apache-2.0, with some MIT parts)

`@modelcontextprotocol/server`, `@modelcontextprotocol/node` and `@modelcontextprotocol/core` declare `Apache-2.0`. Their `LICENSE` file says
the project is moving from MIT to Apache-2.0: new code is Apache-2.0, and contributions whose
authors have not yet agreed to relicense stay under the MIT licence (Copyright (c) 2024-2025 Model
Context Protocol a Series of LF Projects, LLC, same text as above). Documentation is CC-BY-4.0.
The Apache License 2.0 is at https://www.apache.org/licenses/LICENSE-2.0 and is included in full in
each package's `LICENSE` file. Source: https://github.com/modelcontextprotocol/typescript-sdk.
`@opentelemetry/api` is also Apache-2.0 (https://github.com/open-telemetry/opentelemetry-js).
No `NOTICE` file ships with these packages.

`diff-match-patch` is Apache-2.0 too (Copyright 2018 The diff-match-patch Authors, https://github.com/google/diff-match-patch); its
`LICENSE` file has the full text, and no `NOTICE` file ships with it.

### ISC licence (d3-color, d3-dispatch, d3-drag, d3-interpolate, d3-selection, d3-timer, d3-transition, d3-zoom)

```
Copyright 2010-2026 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

### BSD 3-Clause licence (d3-ease)

```
Copyright 2010-2026 Mike Bostock
Copyright 2001 Robert Penner
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this
  list of conditions and the following disclaimer.

* Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

* Neither the name of the author nor the names of contributors may be used to
  endorse or promote products derived from this software without specific prior
  written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### lucide-react (ISC, with some icons under MIT)

lucide-react 1.85.0 is ISC-licensed; source https://github.com/lucide-icons/lucide. Its `LICENSE` file adds that
some icons are derived from the Feather project under the MIT licence. Of the icons the app uses, `check`, `hash`,
`plus`, `search` and `terminal` are on that list. Both notices, as shipped in the package:

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

```
The MIT License (MIT) (for the icons listed in lucide-react's LICENSE file as derived from Feather)

Copyright (c) 2013-present Cole Bemis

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

## Eclipse Public License 2.0 (full text, from elkjs 0.12.2 `LICENSE.md`)

### Eclipse Public License - v 2.0

THE ACCOMPANYING PROGRAM IS PROVIDED UNDER THE TERMS OF THIS ECLIPSE
PUBLIC LICENSE (“AGREEMENT”). ANY USE, REPRODUCTION OR DISTRIBUTION OF
THE PROGRAM CONSTITUTES RECIPIENT'S ACCEPTANCE OF THIS AGREEMENT.

#### 1. DEFINITIONS

“Contribution” means:

-   a\) in the case of the initial Contributor, the initial content
    Distributed under this Agreement, and
-   b\) in the case of each subsequent Contributor:
    -   i\) changes to the Program, and
    -   ii\) additions to the Program;

    where such changes and/or additions to the Program originate from
    and are Distributed by that particular Contributor. A Contribution
    “originates” from a Contributor if it was added to the Program by
    such Contributor itself or anyone acting on such Contributor's
    behalf. Contributions do not include changes or additions to the
    Program that are not Modified Works.

“Contributor” means any person or entity that Distributes the Program.

“Licensed Patents” mean patent claims licensable by a Contributor which
are necessarily infringed by the use or sale of its Contribution alone
or when combined with the Program.

“Program” means the Contributions Distributed in accordance with this
Agreement.

“Recipient” means anyone who receives the Program under this Agreement
or any Secondary License (as applicable), including Contributors.

“Derivative Works” shall mean any work, whether in Source Code or other
form, that is based on (or derived from) the Program and for which the
editorial revisions, annotations, elaborations, or other modifications
represent, as a whole, an original work of authorship.

“Modified Works” shall mean any work in Source Code or other form that
results from an addition to, deletion from, or modification of the
contents of the Program, including, for purposes of clarity any new file
in Source Code form that contains any contents of the Program. Modified
Works shall not include works that contain only declarations,
interfaces, types, classes, structures, or files of the Program solely
in each case in order to link to, bind by name, or subclass the Program
or Modified Works thereof.

“Distribute” means the acts of a) distributing or b) making available in
any manner that enables the transfer of a copy.

“Source Code” means the form of a Program preferred for making
modifications, including but not limited to software source code,
documentation source, and configuration files.

“Secondary License” means either the GNU General Public License, Version
2.0, or any later versions of that license, including any exceptions or
additional permissions as identified by the initial Contributor.

#### 2. GRANT OF RIGHTS

-   a\) Subject to the terms of this Agreement, each Contributor hereby
    grants Recipient a non-exclusive, worldwide, royalty-free copyright
    license to reproduce, prepare Derivative Works of, publicly display,
    publicly perform, Distribute and sublicense the Contribution of such
    Contributor, if any, and such Derivative Works.
-   b\) Subject to the terms of this Agreement, each Contributor hereby
    grants Recipient a non-exclusive, worldwide, royalty-free patent license
    under Licensed Patents to make, use, sell, offer to sell, import and
    otherwise transfer the Contribution of such Contributor, if any, in
    Source Code or other form. This patent license shall apply to the
    combination of the Contribution and the Program if, at the time the
    Contribution is added by the Contributor, such addition of the
    Contribution causes such combination to be covered by the
    Licensed Patents. The patent license shall not apply to any other
    combinations which include the Contribution. No hardware per se is
    licensed hereunder.
-   c\) Recipient understands that although each Contributor grants the
    licenses to its Contributions set forth herein, no assurances are
    provided by any Contributor that the Program does not infringe the
    patent or other intellectual property rights of any other entity. Each
    Contributor disclaims any liability to Recipient for claims brought by
    any other entity based on infringement of intellectual property rights
    or otherwise. As a condition to exercising the rights and licenses
    granted hereunder, each Recipient hereby assumes sole responsibility to
    secure any other intellectual property rights needed, if any. For
    example, if a third party patent license is required to allow Recipient
    to Distribute the Program, it is Recipient's responsibility to acquire
    that license before distributing the Program.
-   d\) Each Contributor represents that to its knowledge it has sufficient
    copyright rights in its Contribution, if any, to grant the copyright
    license set forth in this Agreement.
-   e\) Notwithstanding the terms of any Secondary License, no Contributor
    makes additional grants to any Recipient (other than those set forth in
    this Agreement) as a result of such Recipient's receipt of the Program
    under the terms of a Secondary License (if permitted under the terms of
    Section 3).

#### 3. REQUIREMENTS

3.1 If a Contributor Distributes the Program in any form, then:

-   a\) the Program must also be made available as Source Code, in accordance
    with section 3.2, and the Contributor must accompany the Program with a
    statement that the Source Code for the Program is available under this
    Agreement, and informs Recipients how to obtain it in a reasonable
    manner on or through a medium customarily used for software exchange;
    and
-   b\) the Contributor may Distribute the Program under a license different
    than this Agreement, provided that such license:
    -   i\) effectively disclaims on behalf of all other Contributors all
        warranties and conditions, express and implied, including warranties or
        conditions of title and non-infringement, and implied warranties or
        conditions of merchantability and fitness for a particular purpose;
    -   ii\) effectively excludes on behalf of all other Contributors all
        liability for damages, including direct, indirect, special, incidental
        and consequential damages, such as lost profits;
    -   iii\) does not attempt to limit or alter the recipients' rights in the
        Source Code under section 3.2; and
    -   iv\) requires any subsequent distribution of the Program by any party to
        be under a license that satisfies the requirements of this section 3.

3.2 When the Program is Distributed as Source Code:

-   a\) it must be made available under this Agreement, or if the Program (i)
    is combined with other material in a separate file or files made
    available under a Secondary License, and (ii) the initial Contributor
    attached to the Source Code the notice described in Exhibit A of this
    Agreement, then the Program may be made available under the terms of
    such Secondary Licenses, and
-   b\) a copy of this Agreement must be included with each copy of
    the Program.

3.3 Contributors may not remove or alter any copyright, patent,
trademark, attribution notices, disclaimers of warranty, or limitations
of liability (‘notices’) contained within the Program from any copy of
the Program which they Distribute, provided that Contributors may add
their own appropriate notices.

#### 4. COMMERCIAL DISTRIBUTION

Commercial distributors of software may accept certain responsibilities
with respect to end users, business partners and the like. While this
license is intended to facilitate the commercial use of the Program, the
Contributor who includes the Program in a commercial product offering
should do so in a manner which does not create potential liability for
other Contributors. Therefore, if a Contributor includes the Program in
a commercial product offering, such Contributor (“Commercial
Contributor”) hereby agrees to defend and indemnify every other
Contributor (“Indemnified Contributor”) against any losses, damages and
costs (collectively “Losses”) arising from claims, lawsuits and other
legal actions brought by a third party against the Indemnified
Contributor to the extent caused by the acts or omissions of such
Commercial Contributor in connection with its distribution of the
Program in a commercial product offering. The obligations in this
section do not apply to any claims or Losses relating to any actual or
alleged intellectual property infringement. In order to qualify, an
Indemnified Contributor must: a) promptly notify the Commercial
Contributor in writing of such claim, and b) allow the Commercial
Contributor to control, and cooperate with the Commercial Contributor
in, the defense and any related settlement negotiations. The Indemnified
Contributor may participate in any such claim at its own expense.

For example, a Contributor might include the Program in a commercial
product offering, Product X. That Contributor is then a Commercial
Contributor. If that Commercial Contributor then makes performance
claims, or offers warranties related to Product X, those performance
claims and warranties are such Commercial Contributor's responsibility
alone. Under this section, the Commercial Contributor would have to
defend claims against the other Contributors related to those
performance claims and warranties, and if a court requires any other
Contributor to pay any damages as a result, the Commercial Contributor
must pay those damages.

#### 5. NO WARRANTY {#warranty}

EXCEPT AS EXPRESSLY SET FORTH IN THIS AGREEMENT, AND TO THE EXTENT
PERMITTED BY APPLICABLE LAW, THE PROGRAM IS PROVIDED ON AN “AS IS”
BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, EITHER EXPRESS OR
IMPLIED INCLUDING, WITHOUT LIMITATION, ANY WARRANTIES OR CONDITIONS OF
TITLE, NON-INFRINGEMENT, MERCHANTABILITY OR FITNESS FOR A PARTICULAR
PURPOSE. Each Recipient is solely responsible for determining the
appropriateness of using and distributing the Program and assumes all
risks associated with its exercise of rights under this Agreement,
including but not limited to the risks and costs of program errors,
compliance with applicable laws, damage to or loss of data, programs or
equipment, and unavailability or interruption of operations.

#### 6. DISCLAIMER OF LIABILITY {#disclaimer}

EXCEPT AS EXPRESSLY SET FORTH IN THIS AGREEMENT, AND TO THE EXTENT
PERMITTED BY APPLICABLE LAW, NEITHER RECIPIENT NOR ANY CONTRIBUTORS
SHALL HAVE ANY LIABILITY FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING WITHOUT LIMITATION LOST
PROFITS), HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OR DISTRIBUTION OF THE PROGRAM OR THE
EXERCISE OF ANY RIGHTS GRANTED HEREUNDER, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGES.

#### 7. GENERAL

If any provision of this Agreement is invalid or unenforceable under
applicable law, it shall not affect the validity or enforceability of
the remainder of the terms of this Agreement, and without further action
by the parties hereto, such provision shall be reformed to the minimum
extent necessary to make such provision valid and enforceable.

If Recipient institutes patent litigation against any entity (including
a cross-claim or counterclaim in a lawsuit) alleging that the Program
itself (excluding combinations of the Program with other software or
hardware) infringes such Recipient's patent(s), then such Recipient's
rights granted under Section 2(b) shall terminate as of the date such
litigation is filed.

All Recipient's rights under this Agreement shall terminate if it fails
to comply with any of the material terms or conditions of this Agreement
and does not cure such failure in a reasonable period of time after
becoming aware of such noncompliance. If all Recipient's rights under
this Agreement terminate, Recipient agrees to cease use and distribution
of the Program as soon as reasonably practicable. However, Recipient's
obligations under this Agreement and any licenses granted by Recipient
relating to the Program shall continue and survive.

Everyone is permitted to copy and distribute copies of this Agreement,
but in order to avoid inconsistency the Agreement is copyrighted and may
only be modified in the following manner. The Agreement Steward reserves
the right to publish new versions (including revisions) of this
Agreement from time to time. No one other than the Agreement Steward has
the right to modify this Agreement. The Eclipse Foundation is the
initial Agreement Steward. The Eclipse Foundation may assign the
responsibility to serve as the Agreement Steward to a suitable separate
entity. Each new version of the Agreement will be given a distinguishing
version number. The Program (including Contributions) may always be
Distributed subject to the version of the Agreement under which it was
received. In addition, after a new version of the Agreement is
published, Contributor may elect to Distribute the Program (including
its Contributions) under the new version.

Except as expressly stated in Sections 2(a) and 2(b) above, Recipient
receives no rights or licenses to the intellectual property of any
Contributor under this Agreement, whether expressly, by implication,
estoppel or otherwise. All rights in the Program not expressly granted
under this Agreement are reserved. Nothing in this Agreement is intended
to be enforceable by any entity that is not a Contributor or Recipient.
No third-party beneficiary rights are created under this Agreement.

#### Exhibit A – Form of Secondary Licenses Notice {#exhibit-a}

“This Source Code may also be made available under the following
Secondary Licenses when the conditions for such availability set forth
in the Eclipse Public License, v. 2.0 are satisfied: GNU General Public License v3.0 or later”

> Simply including a copy of this Agreement, including this Exhibit A is
> not sufficient to license the Source Code under Secondary Licenses.
>
> If it is not possible or desirable to put the notice in a particular
> file, then You may include the notice in a location (such as a LICENSE
> file in a relevant directory) where a recipient would be likely to
> look for such a notice.
>
> You may add additional accurate notices of copyright ownership.
