# License

This package carries two bodies of work under two different licenses. Read this
file before redistributing any part of it.

## Original work — MIT

Everything this repository authored — `src/`, `assets/`, `scripts/`,
`skills/`, `ig5-mcp.mjs`, and the package manifest — is MIT licensed. The full
text is the repository's [root LICENSE](../../../LICENSE):

```
MIT License

Copyright (c) 2026 DeepSeek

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

## `ig5/` — CC BY-NC-SA 4.0

`ig5/` is a source copy of `dsh-infinite-gen-5@1.6.0`, which its authors publish
under **Creative Commons Attribution-NonCommercial-ShareAlike 4.0
International**. The complete license text is `ig5/LICENSE`.

That grant is narrower than MIT in two ways that matter here:

- **NonCommercial.** Using `ig5/` as part of a commercial offering needs the
  copyright holder's separate permission. The MIT text above covers only the
  original work; it grants nothing for `ig5/`.
- **ShareAlike.** A derivative work that carries `ig5/` has to be distributed
  under CC BY-NC-SA 4.0, which is not compatible with MIT.

`.artifacts/vendor-ig5.mjs` records the upstream commit this copy came from.

## Consequences for distribution

Both are released together here, so an installation that ships `ig5/` ships a
CC BY-NC-SA 4.0 body of work. Do not publish a package that carries `ig5/`
under an MIT-only manifest. The engine lanes in `ig5/adapters/` need the
upstream 1.06 GB runtime, which this package does not carry; the three data
lanes (`ig5_crypto`, `ig5_protocol`, `ig5_package`) run on plain Node.
