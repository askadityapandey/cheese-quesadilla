# Ground truth

Inspected the installed `tui@0.4.1` package before writing UI or agent code.
Its `package.json` exports `tui`, `tui/agent`, and `tui/prompt`, with separate
`scriptc` TypeScript entrypoints and Node ESM runtime/declaration entrypoints.

## Verified signatures

- `runApp({ view: (frame) => void, keys?: (key, frame) => boolean, agent?, mouse?, fps? })`
- `createTestApp({ ...appOptions, columns?, rows? })` provides `press`, `type`,
  `screen`, `click`, `wheel`, `focus`, `resize`, and `advance`.
- `split(rect, 'rows' | 'columns', sizes, gap?)`, `align(rect, options)`, `inset(rect, padding)`.
- `createImage(pixels: Uint8Array, width, height)`, `drawImage(frame, rect, image)`,
  `updateImage(image, pixels?, width?, height?)`, `freeImage(frame, image)`.
- `createCanvas('blocks' | 'braille')`; `resize(columns, rows)`, `line`, `rect`,
  `set`; `drawCanvas(frame, rect, canvas)`.
- Components use `Root(frame, props, body)` plus parts: `Listbox.Content`,
  `Tabs.List`, `Textarea.Field`, `Dialog.Content`.
- `createFilter().update(lines, query, budget?)`, `.count`, `.at(index)`.
- `createKeymap(bindings).handle(key)`, `.help()`; `drawHelp(frame, rect, entries)`.
- `definePrimitive({ name, state, api, agent, slots })` exposes custom domain
  actions through the supported component agent extension.
- `createAgent(app, { allow?: (action) => boolean })` provides `snapshot()` and
  `act({ steps: [{ ref, action, args: string[] }] })`.
- `agentServer({ name, allow })` supplies the `runApp` agent option. Its
  `<name> mcp` command connects to an already running terminal session.
- `tui/prompt` exports async `text`, `select`, `multiselect`, `confirm`, and
  `spinner`/`progress` handles. No guessed generic `prompt()` API is used.

`allow` is synchronous. A disk action requiring approval must be refused,
queued, and executed after a real user keypress. Agent-dispatched keys must
never authorize their own pending request.

## Local toolchain

- Node: 24.12.0; npm: 11.6.2
- ffmpeg, ffprobe, ffplay: 8.1.2 full Windows build
- tui: 0.4.1 (the only project npm dependency)
- scriptc: 0.5.2, installed outside the repository under
  `C:\Users\Aditya\.codex\tools\splice-scriptc`

`scriptc --help` was checked. Windows native linking invokes Zig. The initial
build caught SC1090 in validation (rewritten); core coverage then passed.

## Milestone 1 verification

- `node --test test/state.test.ts`: 19 passed, 0 failed.
- Node test coverage: 100% lines across `schema.ts` and `state.ts`.
- `scriptc coverage src/state.ts --fail-on blockers`: all statements compile.
- `scriptc coverage src/index.ts --fail-on blockers`: 211/211 statements
  compile; no blockers. The report also identifies three runtime-typed paths
  and two checked type claims around JSON cloning/validation.
- `scriptc build src/index.ts -o dist/splice.exe`: passed with Zig 0.16.0 on
  the build process's `PATH`.
- Native executable smoke tests: `--help`, `--new <temporary project>`, and
  `--check <temporary project>` passed. The temporary project was removed.

## Milestones 2–5 verification

| Checkpoint | Verification | Commit |
| --- | --- | --- |
| 1 | 19 core tests, native coverage/build and CLI baseline smoke | `993b68b` |
| 2 | 23 tests, real FFmpeg pipeline, native build and CLI edit/export test | `33b0392` |
| 3 | 30 tests, headless studio, playback, agent review, native build | `06b19db` |
| 4 | 37 tests, real MCP transport, native CLI/MCP bridge tests and build | `8587992` |
| 5 | 43 checks in default `node --test`; stripped release build; standalone and live-session smoke tests | Final implementation commit |

The final native coverage report analyzes 7,852 statements with no blockers.
It also reports runtime-typed paths, eleven checked JSON type claims, and one
SC6101 performance warning. These are documented diagnostics, not failed checks.

The standalone smoke copies the binary outside the repository, then exercises
help, import, split, trim, captions, timestamped frame/contact-sheet rendering,
MP4 export, and persistent undo/redo. The native CLI test also loads a version-1
project without the optional `fadeOutMs` extension.

A native studio session was exercised in a real PTY with MCP enabled. A separate
native MCP client queried it, split a clip, observed two clips and `[AI]` IDs,
received an export approval prompt, and was unable to approve it through agent
keys. The request was denied and the dirty-quit confirmation exited cleanly.

`npm ci` was tested, including the reproducible compatibility patch. Hardware
encoder probing/fallback is implemented; actual media tests use software
encoding. See [compatibility details](compatibility.md) for the Windows TCP
adapter and the upstream compiler type-alias issue.

## Mouse-first studio update

The studio now exposes clickable toolbar/transport controls, a preview scrub
bar, native Windows file choosers, dialog action buttons, and clip move/trim
dragging with one undo entry per gesture. Empty projects retain their import
guidance even after a blank preview frame has been decoded.

- Default `node --test`: 49 passed, no failures or skips.
- `npm run build -- --out dist/splice-mouse.exe`: stripped native build passed.
- Native CLI/MCP regression tests and standalone render smoke passed using
  `dist/splice-mouse.exe`.
- Native studio rendered the new toolbar and Import dialog in a PTY.
- The default `dist/splice.exe` was left intact because a user session has it
  open. Launch the alternate executable to see the updated controls.
