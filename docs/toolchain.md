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
