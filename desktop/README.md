# Desktop architecture

Rune owns the native window, accessibility tree, GPU drawing, native file
dialogs and mouse interactions. `bridge.rs` starts the sibling native
`splice-engine.exe --desktop-backend <project>`. Commands and snapshots use
UTF-8 JSON lines over private stdin/stdout pipes. There is one persistent
TypeScript `Session`, not a second editor implementation in Rust.

The engine owns validation, undo/redo, project persistence, rendering, playback
and the existing MCP endpoint. `AgentHost` permits both frontends to host the
same agent controller. Graphical input is tagged human; MCP input remains
agent-originated. Permission requests include a monotonic ID, preventing stale
approval buttons from approving a later request.

The reader thread drains the engine continuously, retaining only the newest
snapshot and RGBA preview frame. Rune is woken when data arrives. Rendering
work stays off the window thread. Preview frames are 480×270 (270×480 in
portrait); export keeps the project resolution. Caption display is a live UI
overlay; FFmpeg ASS rendering remains authoritative for exports and agent
vision output. Closing a dirty window prompts to save, discard or continue.

Rune and all five upstream patches are pinned to the same revision. The Rust
toolchain is pinned locally to the upstream-required version; this does not
change the user's default toolchain. Development builds can locate the engine
in this repository's `dist` directory. Packaged builds prefer the sibling
executable and need neither Node nor the source tree.
