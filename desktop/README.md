# Desktop architecture

Rune owns the native window, accessibility tree, GPU drawing, native file
dialogs and mouse interactions. `bridge.rs` starts the sibling native
`splice-engine.exe --desktop-backend <project>`. Commands and snapshots use
UTF-8 JSON lines over private stdin/stdout pipes. There is one persistent
TypeScript `Session`, not a second editor implementation in Rust.

The session engine owns validation, undo/redo, project persistence, rendering, playback
and the existing MCP endpoint. `AgentHost` permits both frontends to host the
same agent controller. Graphical input is tagged human; MCP input remains
agent-originated. Permission requests include a monotonic ID, preventing stale
approval buttons from approving a later request.

The reader thread drains the engine continuously, retaining only the newest
snapshot and RGBA preview frame. Rune is woken when data arrives. Rendering
work stays off the window thread. Preview frames are 480×270 (270×480 in
portrait); export keeps the project resolution. Kino composes both preview
and export, including captions. `compositedPreview` prevents either frontend
from drawing captions a second time. Kino preview and render/vision workers use
separate persistent JSON-RPC pipes. The explicit FFmpeg comparison mode retains
the original UI caption overlay. Closing a dirty window prompts to save,
discard or continue.

Rune and all five upstream patches are pinned to the same revision. The Rust
toolchain is pinned locally to the upstream-required version; this does not
change the user's default toolchain. Development builds can locate the engine
in this repository's `dist` directory. Packaged builds prefer the sibling
executable and need neither Node nor the source tree. Ship `kino.exe` alongside
the desktop and session executables.

The branded launch alias is `dist/cheese-quesadilla.exe`. Original 7×7 icons
in `icons.rs` are painted on a two-point grid; the UI uses neutral grays and
monospaced control labels. Thumbnail messages are decoded off the window thread
and retain only three samples per asset. Drag geometry snaps either clip edge
within eight screen points, previews trim bounds and commits one shared command
on release. Track locks and overlap validation remain enforced by the core.

Large videos prepare 640px all-intra proxies at their source rate (capped at
60 fps), using unique temporary artifacts under the project cache. Only Kino's
preview timeline substitutes these paths; export and vision use originals.
The preview cache is bounded to 32 compositions and invalidates on visual edits,
including callers mutating a project in place. Pending seeks coalesce; closing
the player suppresses late frames. Decode failures pause playback with retry.

`Recovery` checkpoints desktop edits separately from explicit saves. Drafts
include undo/redo and agent-review state and are offered only when their saved
base matches the current project file. Explicit discard removes the draft;
relink is an undoable core edit with media-kind and source-range validation.
Desktop exports report progress, reject concurrent requests, retain completion
or error details and allow an explicit retry from the current timeline.

The desktop build wrapper uses optimization level 0 and eight codegen units for
the small UI crate, retaining thin LTO for the cached Rune bitcode. Dependencies
keep their optimized release artifacts. Direct
`cargo build --release` still uses the size-focused manifest profile.
For changes confined to the Rust UI, `npm run build:desktop -- --desktop-only`
reuses the already-built session and Kino executables. Use the full build after
changing TypeScript or the media engine.
