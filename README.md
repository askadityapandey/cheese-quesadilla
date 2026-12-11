# Cheese Quesadilla

A local-first, multi-track video editor with a native Rune desktop frontend,
undoable edits, Kino GPU rendering, headless commands, and live MCP access for
coding agents. The original terminal frontend remains available. The only npm
dependency is `tui@0.4.1`; the desktop frontend uses Rust and Rune.

The desktop has a monochrome interface with original grid-drawn icons. Drag clips
to move them, drag their bright edges to trim, and pull between V1/V2 for overlays.
Snapping aligns either edge to the playhead, cuts and captions; toggle it with
**N**. Click or drag the ruler/empty lanes to scrub. **+ / -** zoom the timeline;
**Fit** shows the whole edit. Media cards and clip strips show thumbnails, with
waveforms under the clip name. Captions accept seconds or `mm:ss.sss`, and volume
can be dragged from 0–200%. Hover controls for help.

Large videos prepare all-intra preview proxies in the OS-temp project cache.
Kino composes these for interactive playback; export always reads original
media. Preview frames are cached with edit-aware invalidation and rapid seeks
coalesce to the latest requested position. Preparing a long proxy takes time;
the status line reports progress and subsequent sessions reuse the cache.

Unsaved desktop edits are checkpointed after 250 ms and on normal close. Reopen
the same project to **Restore draft** after a crash; restoring keeps undo and
agent review history and does not overwrite the saved file. Explicit **Discard
& close** removes the draft. Missing files show **Locate file** on their library
card; relinking preserves edits and can be undone. Export offers landscape /
vertical framing and GPU / CPU encoding, reports progress and completion, and
offers **Retry export** after a failure.

## Everyday editing

**New** lets you name a project, choose a save location, frame rate and canvas.
**Recent** reopens saved projects. A fresh untitled project lives in the user's
local app-data drafts folder. Project settings can change the canvas later.
By default the first imported visual chooses portrait/landscape automatically.
Portrait footage stays proportional on a landscape canvas; use **Fit / Fill**
to choose letterboxing or cropping. Phone display-rotation metadata is respected.

Drag media cards onto any visual/audio track. Shift-select clips to move them as
a group. **Edit** and Ctrl+C/V/D provide copy, paste at playhead and duplicate;
Delete removes the selection. **Layers** adds video and audio tracks, and selects
a layer underneath another one. Additional tracks scroll vertically.

Drag an active video, image or caption in the preview to position it. Drag its
corner handle to resize it; center guides snap placement. The inspector has
rotation, opacity and crop-edge controls. **Add keyframe** records a transform
at the playhead; editing a layer with animation updates/inserts that keyframe.
**Freeze animation here** replaces animation with the current pose. Split,
trim and speed changes preserve source-relative motion. Every drag is one undo.

Caption controls include font size, wrapping width, position presets and a
safe-area overlay. Caption timeline bodies move their timing; edges trim it.
**Auto captions** transcribes the selected clip locally using multilingual
Whisper base. Choose the spoken language for better results, then correct the
editable captions. Generation can be cancelled and is one undoable edit.
The included model is about 148 MB; speech never leaves the computer.

Audio clips have fade handles, fade durations, volume and optional normalization.
**Detach audio** moves a video's sound onto an audio track and mutes its attached
sound. **Dissolve from previous clip** overlaps two adjacent same-track clips by
300 ms, with matching audio fades; click again to remove it. Add more audio tracks
for overlapping music/voice/SFX. Ongoing audio layers are retained as others enter.

Export offers framing, resolution, frame rate, quality and GPU/CPU encoding,
a content-dependent size estimate, progress, cancellation and retry. Rendering
finishes in the temporary cache before replacing the chosen output; cancellation
preserves an existing output. Proxy preparation can also be paused/resumed.

## Captions, reusable edits and finishing

Open **Captions** in the media library, or press **Ctrl+F**, to search transcript
words and jump to their actual timeline timestamps. Each result has an Edit
button. Export all captions as **SRT**, **WebVTT** or plain text without rendering
video; overlapping cues, Unicode text and millisecond timestamps are preserved.
The browser shows the first 80 matches; refine the query for longer transcripts.

The caption editor can apply appearance to all captions in one undo. It changes
style/size/wrapping/placement while keeping every caption's words and timing.
Save a named appearance preset and reuse it in another project from the caption
browser. Up to 30 presets live in local app-data, outside the project/repository.

**Edit → Copy attributes / Paste attributes**, or **Ctrl+Shift+C/V**, reuses only
the chosen groups: framing/transforms, animation, colour, or audio. Select several
clips with Shift first. Animation stretches to each target's duration; media,
source trims, clip positions and playback speed stay unchanged. Locked tracks
reject the whole operation and one undo reverses the paste.

The inspector's **Keyframes** panel offers linear, ease-in, ease-out and ease-in/
out motion, previous/next navigation and keyframe deletion. Easing applies after
the current keyframe. Trimming and splitting preserve the original curve through
sliced easing intervals. **Colour** adjusts brightness, contrast and saturation
with a reset button. Kino applies the same grade and easing to preview and export.

Press **M** to add a marker at the playhead. **Edit → Markers** lists and renames,
retimes or deletes markers. Click a ruler marker to seek; clip edges snap to them.
Markers are absolute timeline bookmarks, do not follow clip/ripple moves, and do
not extend video exports. **Name** (Rename clip) changes its timeline/inspector label
without renaming the media file.

The source-backed priorities and remaining work are recorded in
[research/features.json](research/features.json). This is a qualitative reading
of public discussions, not a representative survey or a claim about the current
feature set of another editor. The next backlog is audio ducking, speed ramps,
masks/chroma key and local microphone recording.

## Native desktop studio (Windows)

Run `dist/cheese-quesadilla.exe` by double-clicking it, or in PowerShell:

```powershell
.\dist\cheese-quesadilla.exe --project .\project.splice.json
```

The full Windows ZIP includes `media-tools` (FFmpeg, FFprobe, FFplay), the local
caption model and licenses. Keep those folders, `splice-engine.exe` and `kino.exe`
beside `cheese-quesadilla.exe`. Run `Install.cmd` for a per-user installation and
Start Menu shortcut, or use the folder portably. A source-only build can use tools
on `PATH`; `SPLICE_MEDIA_DIR` overrides the media-tool directory. Node and Rust are not needed to run the
packaged application. Projects use the same JSON format as the CLI and terminal app.
`splice-desktop.exe` remains a compatible launch alias. Internal SPLICE CLI names
and `.splice.json` project files are unchanged.

Click **Import** or drop files into the window. Click media-library entries to
place another instance at the playhead. Click the timeline ruler to seek, drag
clips to move, and drag their edge handles to trim. The inspector exposes clip
effects, track changes and silence detection. **Add caption** opens a text and
timing editor; click an existing caption to edit it. **Export** opens a native
save dialog followed by a choice of 16:9 or 9:16 framing.

Space plays/pauses, arrows step frames, `s` splits, `c` adds a caption, Delete
lifts a selected clip, Ctrl+S saves, and Ctrl+Z/Ctrl+Shift+Z undo/redo. Agent
changes carry `[AI]` markers; use the review buttons or `y`/`U` to accept/reject
the batch. MCP connects to the desktop's existing session and uses its human
approval dialog for export and overwrite-save requests.

To build the desktop application, install Rust 1.99.1 with the MSVC toolchain, Visual
Studio C++ Build Tools and Windows SDK, and the scriptc setup described below:

```powershell
rustup toolchain install 1.99.1 --profile minimal
npm ci
npm run build:kino
npm test
npm run setup:captions
npm run build:desktop
npm run package:windows
node tools/check-windows-package.ts
```

Rune is pre-release and pinned, together with its patched dependencies, to
revision `8cb8f3c5`. The build wrapper places Cargo output in
`%LOCALAPPDATA%/splice-desktop-build`, outside OneDrive, and uses one compiler
job to fit machines with limited RAM. `CARGO_TARGET_DIR` and `CARGO_BUILD_JOBS`
override those choices. Set `CARGO_TARGET_DIR` when invoking Cargo directly.
`npm run test:desktop` runs the graphical
input tests; `--snap preview.png --scene demo --size 1440x900 --settle`
on the desktop executable renders its demo scene without opening a window.

## Kino rendering

Kino is the default compositor for the desktop, terminal, CLI exports, and MCP
vision actions. Full-timeline RGBA preview frames and exports share Kino's GPU
composition and caption renderer. The UI does not redraw captions over these
frames. Preview uses its own persistent `kino serve` process so export and
contact-sheet jobs can run independently of playback.

The SPLICE project schema, reducer, undo/redo, AI review and approval rules stay
unchanged. The adapter translates clips, cover crops, zoom anchors, overlays,
fades, caption styles and visual mute into Kino's internal timeline. Cached
FFmpeg audio preparation retains pitch-preserving speed changes and per-clip
normalization; Kino mixes those audio layers and encodes/muxes the final MP4.
ffplay remains the preview audio output. FFmpeg also supplies probe, waveform,
silence detection and codec services through `RenderEngine`.

The vendored Kino source is pinned to `askpext/kino` commit `6fa71c5` with small
[compatibility additions](vendor/kino/SPLICE-PATCHES.md). Its MIT and font OFL
licenses are retained. The upstream repository is not modified. Kino builds go
to `%LOCALAPPDATA%/splice-kino-build`; `SPLICE_KINO_TARGET` overrides the build
location and `SPLICE_KINO` can point to another compatible binary at runtime.
Render/audio/chunk caches default to OS temp under `splice-cache/<projectHash>`.
`--cache-dir` still provides an explicit override.

Missing or failed Kino processes report an error; rendering never silently
switches engines. For an explicit legacy comparison, set
`SPLICE_RENDER_ENGINE=ffmpeg`. Movable layers and keyframe animation require
Kino; the legacy exporter rejects these rather than silently losing transforms.
Normal builds and launches use Kino.
Library callers should await `session.engine.dispose?.()` when their session
ends; desktop, terminal and CLI entry points manage their workers automatically.

## Run and build

Requires Node 24+ for development and FFmpeg/ffprobe on `PATH`. ffplay is
optional for preview audio. A compiled executable needs FFmpeg, but does not
need Node or `node_modules`.

```sh
npm ci
npm run build:kino
npm test
npm run build
```

Install `scriptc@0.5.2` separately and a linker (Zig 0.16.0 on this Windows
workspace). The build wrapper finds the local compiler/Zig installed during
setup, or uses `scriptc` on `PATH`; `SPLICE_SCRIPTC` can specify a compiler
executable. It runs native coverage with `--fail-on blockers`, then
`scriptc build --strip`, and builds the companion Kino binary. Output: `dist/splice.exe` on Windows, `dist/splice`
elsewhere. Native coverage reports checked conversions at JSON boundaries;
the build is not a strict zero-diagnostic build.

```sh
./dist/splice.exe --help
./dist/splice.exe --new project.splice.json
./dist/splice.exe project.splice.json --agent
./dist/splice.exe raw.mp4
```

Windows PowerShell also accepts `.\dist\splice.exe`. Source execution uses
`node src/index.ts` in place of the executable.

## Headless editing

Commands save edits to the project immediately. `--json` produces structured
results and errors; failures exit nonzero. Edits default to `origin: agent`;
use `--origin human` for manual CLI edits. Undo/redo and pending review batches
survive separate invocations through a fingerprinted local history journal.

```sh
splice import project.splice.json raw.mp4 --json
splice import project.splice.json captions.srt --track T1 --json
splice inspect project.splice.json --json
splice split project.splice.json --at 2000 --track V1 --json
splice ripple-delete project.splice.json --clip clip_1 --json
splice jumpcut project.splice.json --noise-db -32 --min-ms 350 --dry-run --json
splice caption add project.splice.json --start 100 --end 1500 --text "Hello" --json
splice undo project.splice.json --json
splice redo project.splice.json --json
splice export project.splice.json -o out.mp4 --aspect 9:16 --json
splice frame project.splice.json --at 500 -o frame.png
splice contact-sheet project.splice.json --from 0 --to 3000 --cols 4 --count 8 -o sheet.png
```

Additional commands: `add-clip --asset ID --track V2 --at MS [--in MS --out MS]`,
`delete --clip ID`, `move --clip ID --at MS [--track V1]`,
`trim --clip ID [--in SOURCE_MS --out SOURCE_MS]`, and
`effects --clip ID --props '{"speed":2,"volume":0.8}'`.
Caption `update` and `delete` use `--id`; updates take the full caption fields.
`splice project.splice.json --export out.mp4` is an export shorthand.
Existing export files require `--overwrite`; vision images refuse overwrite.

Frame and contact-sheet images use the timeline render graph, including gaps,
speed, zoom, B-roll, active captions, and a burned timestamp per sample.

## Studio controls

You can edit with the mouse. The toolbar contains Import, Play/Pause, Split,
Remove, Undo/Redo, Caption, Save, Export, and Help. Disabled buttons become
available when the relevant clip or timeline position is selected.

1. Click **Import → Browse files** to use the Windows file chooser. Pasting a
   quoted file path also works.
2. Click the ruler or preview scrub bar to seek. Click a clip to select it;
   drag its body to move it, or drag its left/right edge to trim it. Each drag
   commits one edit when released, so one Undo restores it.
3. Click **Split** or **Remove**, then **Export → Choose output file → Export
   video**. Caption, approval, help, and quit dialogs all have clickable actions.

The timeline has clickable zoom, Fit, and Auto cut controls. Each lane has
clickable **M** (mute) and **L** (lock) toggles. Toolbar hover hints explain the
current action. Keyboard shortcuts remain available:

| Key | Action |
| --- | --- |
| Space | Play/pause |
| h/l, Left/Right | One frame backward/forward; Shift steps one second |
| j/k, Down/Up | Cycle clips |
| s | Split selected clip at playhead |
| x / d | Ripple delete / lift |
| [ / ] | Trim in/out to playhead |
| + / - / 0 | Zoom timeline / fit |
| a / c / i / e | Jump-cut / caption / import / export dialog |
| u, Ctrl+Z / Ctrl+R, Ctrl+Y | Undo / redo |
| Ctrl+S | Save project |
| y / U | Accept / reject the pending agent batch |
| m / L | Mute / lock active lane |
| / / Tab / ? / q | Media filter / focus / help / quit |

Click timeline clips to select, click/drag the ruler to seek, turn the wheel to
zoom, and Shift+wheel to pan. Scroll the inspector to reach trim, zoom, overlay,
and fade controls. Dialogs trap focus; Escape returns to editing. Unsaved quit
requires confirmation.

To build an alternate executable while an existing Windows instance is open:

```sh
npm run build -- --out dist/splice-mouse.exe
```

The preview uses small RGBA frames with safe-zone guides and live captions.
Playback is driven by a monotonic clock, with persistent source frame streams
and optional ffplay audio. Use frame/contact-sheet output for full-render visual
review. Agent changes carry amber `[AI]` badges. Batch rejection preserves
independent intervening human commands; conflicting dependent edits fail
atomically and remain available for manual review.

## MCP

Keep `splice project.splice.json --agent` running in a terminal. Configure the
client to launch `splice mcp`; the bridge connects to the newest live session.
Replace example paths with the absolute path to your binary.

Claude Code `.mcp.json` ([configuration reference](https://code.claude.com/docs/en/mcp)):

```json
{"mcpServers":{"splice":{"type":"stdio","command":"C:/path/to/splice.exe","args":["mcp"]}}}
```

Codex `~/.codex/config.toml` ([configuration reference](https://developers.openai.com/codex/mcp/)):

```toml
[mcp_servers.splice]
command = "C:/path/to/splice.exe"
args = ["mcp"]
```

OpenCode V2 `opencode.json` ([configuration reference](https://opencode.ai/docs/mcp-servers/)):

```json
{"mcp":{"servers":{"splice":{"type":"local","command":["C:/path/to/splice.exe","mcp"]}}}}
```

Tools are `snapshot` and `act`. The `session` component exposes a full timeline
as JSON in `state.timeline`, `state.lastAgentBatch`, and async `state.jobs`.
Pass one JSON object encoded as a string in an action's `args` array:

```json
{"steps":[{"ref":"session","action":"split_at","args":["{\"timeMs\":2000}"]}]}
```

Actions: `seek`, `add_clip`, `split_at`, `ripple_delete`, `trim_clip`,
`set_clip_effects`, `detect_silences`, `apply_jump_cuts`, `upsert_caption`,
`undo`, `redo`, `save_project`, `export_video`, `grab_frame`, and
`render_contact_sheet`. Async actions report queued work; poll snapshot jobs for
completion, errors, and output paths. Vision actions take `outputPath` plus
`timeMs`, or `fromMs`, `toMs`, `cols`, and `count`.

Export and overwrite-save requests return blocked and open an inline approval
prompt. Human `y` executes the queued request once; `n` or Escape denies it.
Do not resubmit an approved export: poll its job. Agents cannot send approval
keys or review their own batches. Other UI components are outside the agent
write policy; use the named session actions.

Windows uses authenticated loopback TCP; Unix uses `tui/agent`'s transport.
See [compatibility notes](docs/compatibility.md) for the reproducible type-only
compiler patch and the Windows runtime limitation it works around.

## Architecture and storage

| Module | Responsibility |
| --- | --- |
| `src/schema.ts`, `src/state.ts` | Validation, integer-ms edits, 200-step history, agent diffs |
| `src/session.ts` | Shared project/session state, persistence, relative media paths |
| `src/media/engine.ts` | Replaceable `RenderEngine` boundary and FFmpeg implementation |
| `src/media/*` | Probing, proxies, RGBA LRU/streams, waveforms, silence detection, render graph/ASS |
| `src/ui/*` | Immediate-mode studio components and modal focus routing |
| `src/agent.ts`, `src/agent-transport.ts` | Named actions, allow policy, live transport |
| `src/index.ts` | Headless commands and studio entrypoint |

Proxy caches, history journals, and temporary render artifacts default to
`os.tmpdir()/splice-cache/<projectHash>`, outside OneDrive. `--cache-dir` is an
explicit override. Removing a cache does not remove the project, but does
discard its undo journal. Relative media paths resolve from the project file.
Exports use temporary artifacts, encoder probing, software fallback, and
progress/ETA reporting. No UI, CLI, or MCP code launches FFmpeg/ffprobe.

## Verification

Tests generate their own four-second media and silence gap; no media blobs are
checked into git. They cover reducer behavior, real FFmpeg output and captions,
Windows ASS paths, CLI persistence, playback, headless UI, agent approvals, and
the real MCP stdio bridge.

```powershell
$env:SPLICE_BIN = (Resolve-Path dist/splice.exe).Path
node --test test/cli.test.ts test/transport.test.ts
node tools/native-smoke.ts
```

The standalone smoke copies the executable to a temporary directory without
`node_modules`, then exercises edits, frames, contact sheets, export, and
undo/redo. [Toolchain notes](docs/toolchain.md) record inspected API signatures
and milestone verification.

## Additional headless edits

All editing surfaces share the same undoable commands. CLI edits default to
agent origin and keep AI review markers; `--origin human` is explicit.

```sh
splice new film.splice.json --name "My film" --aspect auto --fps 30 --json
splice duplicate film.splice.json --clips clip_1,clip_2 --json
splice detach-audio film.splice.json --clip clip_1 --track A1 --json
splice edit film.splice.json --command '{"type":"ADD_TRACK","track":{"id":"V3","kind":"overlay","muted":false,"locked":false}}' --json
splice caption auto film.splice.json --clip clip_1 --language en --json
splice export film.splice.json -o film.mp4 --resolution 1080 --fps 30 --quality standard --encoder software --json
```

`effects --props` accepts `fit`, `transform`, `keyframes`, `audioFadeInMs` and
`audioFadeOutMs`. Transform fields are `x`, `y` (canvas-relative center), `scale`,
`rotation` (degrees), `opacity`, and `crop` (`left/top/right/bottom` fractions).
Keyframes add clip-relative `timeMs`; intermediate poses interpolate linearly.
Caption add/update accepts `--x`, `--y`, `--font-size` (1080p-relative pixels) and
`--width` (canvas fraction). MCP adds `edit_timeline` and `auto_caption`, while
existing effects, caption and export actions accept the same properties.

`node tools/check-long-project.ts <project.splice.json>` constructs a temporary
30-minute timeline from real footage, checks random seeks and a short original-
source export, and writes `dist/qa/long-project.json` without saving the source
project. `node tools/check-windows-package.ts` runs native CLI, local ASR,
Kino export, desktop backend and Rune offscreen checks with only System32 on PATH.
This is an isolated-PATH host check, not a clean Windows VM or a physical
long-duration audio-device synchronization measurement.

New headless workflow examples:

```sh
splice caption find film.splice.json --query "opening sentence" --json
splice caption export film.splice.json -o captions.srt --format srt --json
splice caption style film.splice.json --props '{"style":"minimal","position":"bottom","fontSize":64,"maxWidth":0.8}' --json
splice caption preset-save film.splice.json --id cap_1 --name "My brand" --json
splice paste-attributes film.splice.json --from clip_1 --clips clip_2,clip_3 --groups animation,colour --json
splice marker add film.splice.json --at 1500 --label "First beat" --json
splice effects film.splice.json --clip clip_1 --props '{"label":"Opening shot","colour":{"brightness":0.05,"contrast":1.1,"saturation":0.8}}' --json
```

Each transform keyframe optionally accepts `easing` (`linear`, `ease-in`,
`ease-out`, `ease-in-out`). The optional `easingRange` is retained when slicing a
curve; ordinary new keyframes can omit it. MCP exposes `find_captions` and
`export_captions`; exports require human approval, and generic `edit_timeline`
handles markers, selective paste and bulk styling with agent diff/review.

The integration suite starts actual GPU compositors, FFmpeg and local speech
recognition workers. `npm test` bounds test-file concurrency to two so an 8 GB
Windows host is not asked to initialize many GPU contexts and encoders together.
Assertions and media checks are unchanged; this bounds the test workload rather
than retrying failed renders. `node --test --test-concurrency=2 test/*.test.ts`
is the equivalent direct command.

Select a video/image layer or a text layer, then choose **Animate layer** in the
Inspector. Pick an entrance and exit, set their lengths, and click **Apply & play**.
Rise, Float, Soft pop, Gentle zoom, Fade and both slides are intentionally subtle;
None disables either end. Presets compose with manual keyframes. Splitting or
trimming preserves the original animation phase instead of replaying an entrance.
Entrance and exit durations in the picker must fit the layer.

The Inspector also offers **Speed ramp**, **Mask / key**, and **Music ducking**.
Speed ramps use source-relative rate points, preserve pitch, and ripple later
clips on the same track in one undo. Masks support rectangle/ellipse, feathering
and inversion; chroma key supports custom colours, softness and spill removal.
Ducking detects speech on the chosen voice track and applies an attack/release
envelope to music. Playback and export use the same prepared audio.

**Record voiceover** lists local microphones. Select a device and an unlocked
audio track with no clips after the playhead, then click **Record microphone**.
The status bar shows `[REC] Stop microphone` while recording. Stop adds one clip
at the captured playhead; the WAV is saved under the app settings recordings
directory (or an explicit CLI output), outside the disposable cache. Undo removes
the timeline edit and retains the media. The recording dialog also offers Cancel.
Use headphones when recording with timeline playback. Agent microphone capture
requires human approval; tests capture synthetic audio without opening a device.

```sh
splice animation film.splice.json --clip clip_1 --enter soft-pop --exit fade --in-ms 320 --out-ms 220 --json
splice animation film.splice.json --caption cap_1 --enter rise --exit fade --json
splice speed-ramp film.splice.json --clip clip_1 --points '[{"at":0,"speed":0.5},{"at":1,"speed":2}]' --json
splice audio-devices film.splice.json --json
splice record film.splice.json --device "Microphone (device name)" --seconds 10 --track A2 --at 1500 -o voiceover.wav --json
```

`effects --props` / MCP `set_clip_effects` additionally accept `animation`,
`speedRamp`, `mask`, `chromaKey` and `ducking`. `SET_SPEED_RAMP` ripples duration
changes; `CLEAR_EFFECT` removes `animation`, `mask`, `chromaKey`, or `ducking`.
Custom ramp points start at 0, end at 1, increase in order, and use 0.25–4× rates.
MCP adds `record_voiceover` (`device`, `seconds`, `timeMs`, `trackId`, `outputPath`)
and `cancel_recording`. All edits retain the shared undo and agent review model.


Drag the dividers beside Preview to resize the Media Library and Inspector,
and the divider above Timeline to resize the editing area. **Layout** in the
footer offers panel visibility, Big preview, Big timeline and Editing/reset.
Sizes and visibility are saved in the app settings `workspace.json`, separately
from project files and edit history. Extra tracks scroll vertically together.

**Export** opens settings immediately. The Video tab offers MP4/MOV/MKV/WebM,
compatible H.264/HEVC/VP9 choices, framing, resolution and FPS. Audio controls
include silent export, AAC/Opus (selected by container), bitrate and sample rate.
Advanced controls include quality, target video Mbps, custom 1–120 FPS and the
H.264 GPU/CPU encoder choice. Choose the output file, then export; the filename
extension must match its container. HEVC/VP9 and explicit video bitrate use CPU
encoding. The progress indicator covers composition and delivery conversion.

```sh
splice export film.splice.json -o film.webm --format webm --codec vp9 --fps 25 --audio-kbps 128 --sample-rate 48000 --json
splice export film.splice.json -o film.mov --format mov --codec hevc --video-mbps 12 --no-audio --json
```

MCP `export_video` and desktop export requests accept `container`, `codec`,
`videoBitrateMbps`, `audio`, `audioBitrateKbps` and `sampleRate`. The core
RenderEngine uses `format` for the container; CLI uses `--format`. All formats
retain Kino composition, transforms, masks and animated captions. H.264 can be
remuxed to MOV/MKV; HEVC/VP9 and target video bitrate encode from a high-quality
8-bit Kino intermediate, so these are SDR delivery choices, not lossless masters.


Preview starts from original media while proxy work runs in the background.
High-resolution footage also gets small, independently cached four-second
preview segments around the playhead; ready segments are used immediately and
nearby segments are prefetched. Foreground rendering never waits for a segment
encode. Once a full proxy is ready, it is attached before waveform analysis.
Proxy workers use bounded CPU threads; all derived files remain in the OS-temp
project cache. Source trims, animation clocks, and export media stay unchanged.
Kino checks VFR using sorted packet presentation timestamps instead of decoding
an eight-second sample. B-frame reordering is covered by a regression test.

For an update while an EXE is open, build companions into a separate directory:
In PowerShell, `$env:SPLICE_DIST_DIR='dist/preview-update'` selects the Kino
output directory. `node tools/build.ts --out dist/preview-update/splice-engine.exe`
selects the backend output. `tools/package-windows.ts --source-dir dist/preview-update`
packages that executable set without replacing running binaries.
