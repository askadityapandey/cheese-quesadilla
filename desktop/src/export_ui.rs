use super::*;
pub struct Delivery {
    pub format: String,
    pub codec: String,
    pub tab: String,
    pub bitrate: TextEdit,
    pub custom_fps: TextEdit,
    pub audio: bool,
    pub audio_rate: u32,
    pub sample_rate: u32,
}
impl Default for Delivery {
    fn default() -> Self {
        Self {
            format: "mp4".into(),
            codec: "h264".into(),
            tab: "video".into(),
            bitrate: TextEdit::new(""),
            custom_fps: TextEdit::new(""),
            audio: true,
            audio_rate: 192,
            sample_rate: 48000,
        }
    }
}
fn codecs(format: &str) -> Vec<&'static str> {
    match format {
        "webm" => vec!["vp9"],
        "mkv" => vec!["h264", "hevc", "vp9"],
        _ => vec!["h264", "hevc"],
    }
}
fn format(s: &mut State, value: &str) {
    s.delivery.format = value.into();
    if value=="webm"{s.delivery.sample_rate=48000;}
    if !codecs(value).contains(&s.delivery.codec.as_str()) {
        s.delivery.codec = codecs(value)[0].into();
    }
    s.pending_path = None;
}
fn args(s: &State) -> Result<Value, String> {
    let mut a = json!({"container":s.delivery.format,"codec":s.delivery.codec,"aspect":s.export_aspect,"preset":s.export_preset,"quality":s.export_quality,"audio":s.delivery.audio,"audioBitrateKbps":s.delivery.audio_rate,"sampleRate":s.delivery.sample_rate});
    if !s.delivery.bitrate.text.trim().is_empty() {
        let value = s
            .delivery
            .bitrate
            .text
            .parse::<f64>()
            .map_err(|_| "Enter a video bitrate from 0.1 to 200 Mbps")?;
        if !value.is_finite() || !(0.1..=200.).contains(&value) {
            return Err("Use a video bitrate from 0.1 to 200 Mbps".into());
        }
        a["videoBitrateMbps"] = json!(value);
    }
    if let Ok(value) = s.export_resolution.parse::<u32>() {
        a["resolution"] = json!(value);
    }
    let fps = if !s.delivery.custom_fps.text.trim().is_empty() {
        Some(
            s.delivery
                .custom_fps
                .text
                .parse::<f64>()
                .map_err(|_| "Enter a frame rate from 1 to 120")?,
        )
    } else {
        s.export_fps.parse::<f64>().ok()
    };
    if let Some(value) = fps {
        if !value.is_finite() || !(1.0..=120.).contains(&value) {
            return Err("Use a frame rate from 1 to 120".into());
        }
        a["fps"] = json!(value);
    }
    Ok(a)
}
fn start(s: &mut State) {
    let a = match args(s) {
        Ok(a) => a,
        Err(e) => {
            s.error = e;
            return;
        }
    };
    if let Some(path) = s.pending_path.clone() {
        if !std::path::Path::new(&path)
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(&s.delivery.format))
        {
            s.error = "Output extension must match the selected format".into();
            return;
        }
        s.send(json!({"action":"export","path":path,"overwrite":true,"args":a}));
        s.modal.clear();
        s.pending_path = None;
    }
}
fn choose(s: &mut State, tx: &mut Tx, render: bool) {
    if let Err(e) = args(s) {
        s.error = e;
        return;
    }
    let ext = s.delivery.format.clone();
    tx.save_file(
        FileDialogOptions {
            title: "Export video".into(),
            file_name: Some(format!("cheese-quesadilla-export.{ext}")),
            filters: vec![(format!("{} video", ext.to_uppercase()), vec![ext])],
            ..Default::default()
        },
        move |s: &mut State, r, _| match r {
            Ok(Some(p)) => {
                s.pending_path = Some(p.to_string_lossy().into());
                if render {
                    start(s);
                }
            }
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
pub fn panel(s: &State, _p: El) -> El {
    let mut content = col().gap(7.).w_full();
    match s.delivery.tab.as_str() {
        "audio" => {
            content = content
                .child(button(
                    "export-audio",
                    if s.delivery.audio {
                        "[x] Include timeline audio"
                    } else {
                        "[ ] Silent video"
                    },
                    |s, _| s.delivery.audio = !s.delivery.audio,
                ))
                .child(muted(if s.delivery.format == "webm" {
                    "Audio codec: Opus"
                } else {
                    "Audio codec: AAC"
                }))
                .child(muted("Audio bitrate / kbps"));
            let mut rates = row().gap(5.);
            for rate in [96, 128, 192, 256, 320] {
                rates = rates.child(
                    button(
                        format!("audio-rate-{rate}"),
                        format!(
                            "{} {rate}",
                            if s.delivery.audio_rate == rate {
                                "[x]"
                            } else {
                                "[ ]"
                            }
                        ),
                        move |s, _| s.delivery.audio_rate = rate,
                    )
                    .px(8.),
                );
            }
            content = content.child(rates).child(muted("Sample rate"));
            let mut rates = row().gap(8.);
            for rate in if s.delivery.format=="webm"{vec![48000]}else{vec![44100,48000]} {
                rates = rates.child(button(
                    format!("sample-rate-{rate}"),
                    format!(
                        "{} {} Hz",
                        if s.delivery.sample_rate == rate {
                            "[x]"
                        } else {
                            "[ ]"
                        },
                        rate
                    ),
                    move |s, _| s.delivery.sample_rate = rate,
                ));
            }
            content = content.child(rates);
        }
        "advanced" => {
            content = content
                .child(muted("Quality / used when bitrate is automatic"))
                .child(
                    row().gap(8.).children(
                        [
                            ("small", "Smaller file"),
                            ("standard", "Standard"),
                            ("high", "High"),
                        ]
                        .into_iter()
                        .map(|(key, title)| {
                            button(
                                format!("export-quality-{key}"),
                                format!(
                                    "{} {title}",
                                    if s.export_quality == key {
                                        "[x]"
                                    } else {
                                        "[ ]"
                                    }
                                ),
                                move |s, _| s.export_quality = key.into(),
                            )
                        }),
                    ),
                )
                .child(field(
                    "export-video-bitrate",
                    "Video Mbps / blank = automatic quality",
                    &s.delivery.bitrate,
                    |s| &mut s.delivery.bitrate,
                ))
                .child(field(
                    "export-custom-fps",
                    "Custom FPS / blank = Video tab",
                    &s.delivery.custom_fps,
                    |s| &mut s.delivery.custom_fps,
                ))
                .child(muted("H.264 encoder"))
                .child(
                    row().gap(8.).children(
                        [("auto", "Fast / GPU"), ("software", "Compatible / CPU")]
                            .into_iter()
                            .map(|(key, title)| {
                                button(
                                    format!("preset-{key}"),
                                    format!(
                                        "{} {title}",
                                        if s.export_preset == key { "[x]" } else { "[ ]" }
                                    ),
                                    move |s, _| s.export_preset = key.into(),
                                )
                            }),
                    ),
                )
                .child(muted("HEVC / VP9 and explicit bitrate use CPU encoding."));
        }
        _ => {
            content = content
                .child(muted("Format / container"))
                .child(
                    row()
                        .gap(6.)
                        .children(["mp4", "mov", "mkv", "webm"].into_iter().map(|key| {
                            button(
                                format!("export-format-{key}"),
                                format!(
                                    "{} {}",
                                    if s.delivery.format == key {
                                        "[x]"
                                    } else {
                                        "[ ]"
                                    },
                                    key.to_uppercase()
                                ),
                                move |s, _| format(s, key),
                            )
                        })),
                )
                .child(muted("Video codec"))
                .child(
                    row()
                        .gap(8.)
                        .children(codecs(&s.delivery.format).into_iter().map(|key| {
                            button(
                                format!("export-codec-{key}"),
                                format!(
                                    "{} {}",
                                    if s.delivery.codec == key {
                                        "[x]"
                                    } else {
                                        "[ ]"
                                    },
                                    match key {
                                        "h264" => "H.264",
                                        "hevc" => "HEVC / H.265",
                                        _ => "VP9",
                                    }
                                ),
                                move |s, _| s.delivery.codec = key.into(),
                            )
                        })),
                )
                .child(muted("Framing"))
                .child(
                    row().gap(8.).children(
                        [("16:9", "Landscape"), ("9:16", "Vertical")]
                            .into_iter()
                            .map(|(key, title)| {
                                button(
                                    format!("export-{key}"),
                                    format!(
                                        "{} {title}",
                                        if s.export_aspect == key { "[x]" } else { "[ ]" }
                                    ),
                                    move |s, _| s.export_aspect = key.into(),
                                )
                            }),
                    ),
                )
                .child(muted("Resolution / short edge"))
                .child(
                    row().gap(5.).children(
                        ["project", "480", "720", "1080", "1440", "2160"]
                            .into_iter()
                            .map(|value| {
                                button(
                                    format!("export-resolution-{value}"),
                                    format!(
                                        "{} {}",
                                        if s.export_resolution == value {
                                            "*"
                                        } else {
                                            ""
                                        },
                                        if value == "project" { "Project" } else { value }
                                    ),
                                    move |s, _| s.export_resolution = value.into(),
                                )
                                .px(7.)
                            }),
                    ),
                )
                .child(muted("Frame rate"))
                .child(
                    row().gap(5.).children(
                        ["project", "23.976", "24", "25", "29.97", "30", "50", "60"]
                            .into_iter()
                            .map(|value| {
                                button(
                                    format!("export-fps-{value}"),
                                    format!(
                                        "{} {}",
                                        if s.export_fps == value
                                            && s.delivery.custom_fps.text.is_empty()
                                        {
                                            "*"
                                        } else {
                                            ""
                                        },
                                        value
                                    ),
                                    move |s, _| {
                                        s.export_fps = value.into();
                                        s.delivery.custom_fps = TextEdit::new("");
                                    },
                                )
                                .px(5.)
                            }),
                    ),
                );
        }
    }
    let path = s
        .pending_path
        .as_ref()
        .map(|p| name(p))
        .unwrap_or("Choose output file…".into());
    col()
        .w(600.)
        .max_h(550.)
        .padding(18.)
        .gap(10.)
        .radius(12.)
        .fill(color("#1c1c1c"))
        .border(1., color("#444444"))
        .child(label("EXPORT VIDEO"))
        .child(
            row().gap(8.).children(
                [
                    ("video", "Video"),
                    ("audio", "Audio"),
                    ("advanced", "Advanced"),
                ]
                .into_iter()
                .map(|(key, title)| {
                    button(
                        format!("export-tab-{key}"),
                        format!(
                            "{} {title}",
                            if s.delivery.tab == key { "[x]" } else { "[ ]" }
                        ),
                        move |s, _| s.delivery.tab = key.into(),
                    )
                }),
            ),
        )
        .child(
            el().h(312.)
                .w_full()
                .scroll(Default::default())
                .child(content),
        )
        .child(muted(export_estimate(s)))
        .child(
            button("export-output", path, |s, tx| choose(s, tx, false))
                .help(s.pending_path.clone().unwrap_or_default()),
        )
        .child(
            row()
                .gap(8.)
                .child(button("cancel", "Cancel", |s, _| s.modal.clear()))
                .child(primary("export-confirm", "Export video", |s, tx| {
                    if s.pending_path.is_some() {
                        start(s)
                    } else {
                        choose(s, tx, true)
                    }
                })),
        )
}
