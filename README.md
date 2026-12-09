# SPLICE

Local-first, multi-track terminal video editor in TypeScript, using `tui` and
FFmpeg. Projects are readable versioned JSON with integer millisecond times.

## Current checkpoint

Milestone 1 is complete: schema validation, immutable timeline commands, SRT parsing,
200-entry undo/redo, and a minimal CLI. The media pipeline, studio UI, playback,
and MCP integration are subsequent milestones and are not available yet.

Verification: 19 passing core tests, 100% line coverage, no native coverage
blockers, and a built Windows executable smoke-tested for help, project
creation, and project validation.

```sh
npm ci
npm test
node src/index.ts --help
node src/index.ts --new project.splice.json
node src/index.ts --check project.splice.json
```

Creating a project uses exclusive creation and refuses to overwrite a file.

## Core architecture

`src/schema.ts` defines assets, four tracks (`V2`, `V1`, `A1`, `T1`), clips,
captions, project validation, default factories, and SRT parsing.

`src/state.ts` exposes `createHistory(project)` and `dispatch(history, command)`.
Every edit produces a new project snapshot. Locked tracks are unchanged,
invalid edits fail atomically, moves clamp to free space, and undo/redo keeps
200 snapshots. Silence spans use source milliseconds; cut placement respects
clip speed. Overlapping silence spans are merged before ripple removal.

`test/state.test.ts` exercises edits, validation, locking, overlap behavior,
source/time conversion, SRT import, and undo/redo branching.

## Native build

Use Node 24+ and install `scriptc@0.5.2` as an external compiler tool. The
project's only npm dependency is `tui@0.4.1`. Windows linking additionally needs
Zig on `PATH` (this workspace uses Zig 0.16.0).

```sh
scriptc coverage src/index.ts --fail-on blockers
scriptc build src/index.ts -o dist/splice --strip
```

On Windows use `dist/splice.exe`. See [toolchain notes](docs/toolchain.md) for
the inspected `tui` signatures and local tool versions.
