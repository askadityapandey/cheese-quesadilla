use rune::{El, color::hex, el};

// Original 7x7 glyphs, drawn on a two-point grid. No font or raster asset dependency.
pub fn glyph(name: &str) -> El {
    let rows: [u8; 7] = match name {
        "animate" => [8, 28, 42, 73, 42, 28, 8],
        "microphone" => [28, 34, 34, 107, 62, 8, 28],
        "speed-curve" => [1, 2, 4, 8, 16, 32, 127],
        "mask" => [28, 34, 73, 85, 73, 34, 28],
        "ducking" => [65, 65, 34, 20, 8, 8, 127],
        "marker" => [62, 34, 62, 34, 62, 8, 8],
        "colour" => [8, 28, 62, 127, 62, 28, 8],
        "attributes" => [31, 17, 125, 85, 117, 68, 124],
        "start" => [66, 70, 78, 94, 78, 70, 66],
        "previous" => [2, 6, 14, 30, 14, 6, 2],
        "play" => [16, 24, 28, 30, 28, 24, 16],
        "pause" => [54, 54, 54, 54, 54, 54, 54],
        "import" => [8, 8, 42, 28, 8, 65, 127],
        "export" => [8, 28, 42, 8, 8, 65, 127],
        "save" => [127, 65, 93, 93, 65, 93, 127],
        "open" => [0, 56, 68, 127, 65, 66, 124],
        "undo" => [16, 32, 127, 33, 17, 1, 62],
        "redo" => [4, 2, 127, 66, 68, 64, 62],
        "split" => [34, 85, 34, 8, 20, 34, 65],
        "caption" => [127, 65, 93, 73, 73, 65, 127],
        "video" => [127, 65, 81, 89, 81, 65, 127],
        "audio" => [2, 14, 10, 10, 58, 106, 100],
        "snap" => [99, 99, 65, 65, 65, 34, 28],
        "fit" => [119, 65, 8, 28, 8, 65, 119],
        "check" => [0, 1, 2, 68, 40, 16, 0],
        "link" => [28, 34, 68, 8, 17, 34, 28],
        "trash" => [28, 127, 34, 42, 42, 34, 28],
        _ => [127, 65, 85, 73, 85, 65, 127],
    };
    let mut icon = el().size(14., 14.);
    for (y, bits) in rows.iter().enumerate() {
        for x in 0..7 {
            if bits & (1 << (6 - x)) != 0 {
                icon = icon.child(
                    el().absolute(x as f32 * 2., y as f32 * 2.)
                        .size(2., 2.)
                        .fill(hex("#dedede").unwrap()),
                );
            }
        }
    }
    icon
}
pub fn for_key(key: &str) -> Option<&'static str> {
    Some(match key {
        "animate-layer" | "animate-text" => "animate",
        "voiceover" | "begin-recording" | "recording-controls" => "microphone",
        "speed-ramps" => "speed-curve",
        "mask-key" => "mask",
        "audio-ducking" => "ducking",
        "play" => "play",
        "start" => "start",
        "step-back" => "previous",
        "step-next" => "play",
        "open" | "open-confirm" => "open",
        "import" | "library-import" | "empty-import" => "import",
        "export" => "export",
        "save" | "save-as" | "save-close" => "save",
        "undo" | "reject-agent" => "undo",
        "redo" => "redo",
        "split" => "split",
        "add-caption" | "captions-browser" | "open-captions-browser" => "caption",
        "open-markers" | "add-marker" => "marker",
        "colour-controls" => "colour",
        "copy-attributes" | "paste-attributes" => "attributes",
        "accept-agent" | "caption-save" => "check",
        "snap" => "snap",
        "timeline-fit" => "fit",
        "ripple-delete" | "delete" => "trash",
        _ => return None,
    })
}
