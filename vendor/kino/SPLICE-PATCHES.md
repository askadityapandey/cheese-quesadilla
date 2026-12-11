# SPLICE compatibility additions

Upstream: https://github.com/askpext/kino
Pinned commit: 6fa71c5d2c7ddd719550bcb4cb429255494265b3 (Kino 0.2.0).
MIT license and bundled font's OFL license are retained. No upstream repository
is modified by this checkout.

Optional backward-compatible IR fields preserve existing SPLICE project behavior:

- `clips[].viewport`: normalized width/height, anchorX/anchorY. A fixed rectangle
  receives a GPU cover crop and anchored animated zoom through UV coordinates.
  Existing Kino clips without this field retain aspect-fit transforms.
- `clips[].durationMs`: allows SPLICE's round-to-nearest duration rather than
  changing edit boundaries to Kino's ceil. Validated to differ by at most 1 ms.
- `clips[].fadeOutMs`: outgoing opacity ramp, included in evaluated plan hashes.
- Fractional canvas frame rates (such as 29.97) are retained in frame clocks,
  VFR decoding and H.264 timing rather than truncating existing project settings.
- `captions[].style = "accent-highlight"`: the existing uniform accent style.
- `audio.normalizeMix = false`: retain per-clip opt-in loudness normalization;
  use SPLICE's existing final limiter instead of normalizing the entire mix.
- FFmpeg/FFprobe children use CREATE_NO_WINDOW on Windows for desktop operation.
- Final render intermediates stay in the selected cache, including when the
  output directory is synced. Same-volume publication is a rename; cross-volume
  publication copies the verified final MP4 to the requested destination.

SPLICE prepares cached, pitch-preserving audio trims through the RenderEngine
codec utility boundary and sends them as audio layers to Kino. Project files
remain unchanged. Preview and export share the same translated Kino timeline,
GPU compositor and caption renderer. Native upstream entry points remain usable.


Additional layer support:
- Viewports support aspect-preserving contain/cover, crop fractions and geometric
  scale separate from animated UV zoom. Display-rotation metadata determines
  decode dimensions for phone footage.
- Clip keyframes interpolate position, scale, rotation, opacity and crop in
  clip-relative milliseconds. Temporal ordering within a track permits explicit
  incoming dissolves without allowing arbitrary/triple video overlaps.
- Captions support free normalized placement, 1080p-relative font size and
  canvas-relative wrapping width; text backgrounds follow placement.
- Render RPC accepts validated CRF quality; the value is part of chunk keys.
  GPU geometry/caption extensions are represented in the JSON schema and caches
  use the updated compositor version. Source defaults remain compatible.

- Layer keyframes also carry optional easing and normalized easing intervals.
  The evaluator remaps the curve interval so SPLICE trims/splits retain the same
  motion instead of restarting ease-in/out on each fragment. Invalid intervals
  are rejected. Clip colour controls map to the existing Kino Style pipeline.

- Procedural entrance/exit animation composes with existing transforms; captions
  share the same evaluator. Retained offsets preserve split/trim phase.
- Source-speed curves use analytic integration/inversion for video sampling.
  SPLICE prepares pitch-preserving variable-rate audio with FFmpeg Rubber Band,
  runtime tempo commands and smoothing disabled (smoothing produced an extra
  tail transient in the synthetic cue test). Speech/music use the same prepared
  files for preview and export. Upstream direct audio planning remains constant
  speed; variable-rate audio is supplied by the SPLICE adapter.
- GPU uniforms/shader support rectangle/ellipse masks with feather/invert,
  chroma-distance keying and dominant-channel spill removal. These fields are
  validated in Rust and represented in the timeline JSON schema. Cache version
  includes the compositor effects revision.

- Preview assets may carry `sourceOffsetMs`: the source-clock start of an
  independently cached proxy segment. The compositor subtracts it only when
  decoding that asset; clip timing, transforms and captions keep their clocks.
  SPLICE exports use original assets without offsets.
- VFR detection samples packet PTS instead of decoded frames. PTS are sorted and
  deduplicated before comparing intervals, so B-frame decode order is handled
  without an expensive high-resolution sample decode during preview startup.
