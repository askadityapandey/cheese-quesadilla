use super::*;
pub struct Draft {
    enter: String,
    exit: String,
    in_ms: TextEdit,
    out_ms: TextEdit,
    target: Value,
    part: bool,
    device: String,
    track: String,
    key: TextEdit,
}
impl Default for Draft {
    fn default() -> Self {
        Self {
            enter: "rise".into(),
            exit: "fade".into(),
            in_ms: TextEdit::new("320"),
            out_ms: TextEdit::new("220"),
            target: Value::Null,
            part: false,
            device: String::new(),
            track: "A1".into(),
            key: TextEdit::new("#00ff00"),
        }
    }
}
pub fn open_animation(s: &mut State) {
    let target = arr(&s.timeline()["captions"])
        .into_iter()
        .find(|c| c["id"] == s.selected_caption)
        .or_else(|| s.selected());
    if let Some(c) = target {
        let a = &c["animation"];
        s.finishing.enter = a["enter"].as_str().unwrap_or("rise").into();
        s.finishing.exit = a["exit"].as_str().unwrap_or("fade").into();
        s.finishing.in_ms = TextEdit::new(a["inMs"].as_u64().unwrap_or(320).to_string());
        s.finishing.out_ms = TextEdit::new(a["outMs"].as_u64().unwrap_or(220).to_string());
        s.finishing.target = c;
        s.finishing.part = false;
        s.modal = "layer-animation".into();
    }
}
fn apply_animation(s: &mut State, preview: bool) {
    let c = s.finishing.target.clone();
    let start = if c["startMs"].is_number() {
        num(&c["startMs"])
    } else {
        num(&c["timelineStartMs"])
    };
    let length = if c["endMs"].is_number() {
        num(&c["endMs"]) - start
    } else {
        num(&c["durationMs"])
    };
    let Ok(i) = s.finishing.in_ms.text.parse::<u64>() else {
        s.error = "Enter an entrance duration in milliseconds".into();
        return;
    };
    let Ok(o) = s.finishing.out_ms.text.parse::<u64>() else {
        s.error = "Enter an exit duration in milliseconds".into();
        return;
    };
    if i > 10000 || o > 10000 || i + o > length as u64 {
        s.error = "Entrance + exit must fit inside this layer (max 10,000ms each)".into();
        return;
    }
    let a = json!({"enter":s.finishing.enter,"exit":s.finishing.exit,"inMs":i,"outMs":o});
    s.edit(if c["startMs"].is_number() {
        json!({"type":"UPDATE_CAPTION","id":c["id"],"props":{"animation":a}})
    } else {
        json!({"type":"UPDATE_CLIP_PROPS","clipId":c["id"],"props":{"animation":a}})
    });
    if preview {
        if s.data["playing"] == true {
            s.send(json!({"action":"play"}));
        }
        s.send(json!({"action":"seek","timeMs":start}));
        s.send(json!({"action":"play"}));
    }
    s.modal.clear();
}
fn effect(s: &mut State, key: &str, value: Value) {
    let mut p = json!({});
    p[key] = value;
    s.props(p);
}
fn clear(s: &mut State, key: &str) {
    if let Some(c) = s.selected() {
        s.edit(json!({"type":"CLEAR_EFFECT","clipId":c["id"],"effect":key}));
    }
}
fn adjust(s: &mut State, group: &str, key: &str, step: f64, min: f64, max: f64) {
    if let Some(c) = s.selected() {
        if c[group].is_object() {
            let mut v = c[group].clone();
            v[key] = json!((num(&v[key]) + step).clamp(min, max));
            effect(s, group, v);
        }
    }
}
fn control(
    s: &State,
    group: &'static str,
    key: &'static str,
    title: &str,
    step: f64,
    min: f64,
    max: f64,
) -> El {
    let value = s.selected().map(|c| num(&c[group][key])).unwrap_or(0.);
    row()
        .gap(6.)
        .child(label(format!("{title} {value:.2}")).grow(1.))
        .child(button(format!("{group}-{key}-less"), "−", move |s, _| {
            adjust(s, group, key, -step, min, max)
        }))
        .child(button(format!("{group}-{key}-more"), "+", move |s, _| {
            adjust(s, group, key, step, min, max)
        }))
}
pub fn panel(s: &State, mut p: El) -> El {
    p = p.gap(10.).max_h(510.).scroll(Default::default());
    match s.modal.as_str() {
        "layer-animation" => {
            p = p.child(label("LAYER ANIMATION")).child(note(
                "Subtle motion for video, images and text. Manual keyframes stay intact.",
            ));
            p = p.child(
                row()
                    .gap(8.)
                    .child(button(
                        "animation-entrance",
                        format!("{} Entrance", if !s.finishing.part { "[x]" } else { "[ ]" }),
                        |s, _| s.finishing.part = false,
                    ))
                    .child(button(
                        "animation-exit",
                        format!("{} Exit", if s.finishing.part { "[x]" } else { "[ ]" }),
                        |s, _| s.finishing.part = true,
                    )),
            );
            let current = if s.finishing.part {
                &s.finishing.exit
            } else {
                &s.finishing.enter
            };
            for pair in [
                [("none", "None"), ("fade", "Fade")],
                [("rise", "Rise"), ("float", "Float")],
                [("slide-left", "Slide left"), ("slide-right", "Slide right")],
                [("soft-pop", "Soft pop"), ("zoom", "Gentle zoom")],
            ] {
                let mut r = row().gap(8.);
                for (key, title) in pair {
                    r = r.child(
                        button(
                            format!("anim-{key}"),
                            format!("{} {title}", if current == key { "[x]" } else { "[ ]" }),
                            move |s, _| {
                                if s.finishing.part {
                                    s.finishing.exit = key.into()
                                } else {
                                    s.finishing.enter = key.into()
                                }
                            },
                        )
                        .grow(1.),
                    );
                }
                p = p.child(r);
            }
            p = p
                .child(
                    row()
                        .gap(8.)
                        .child(
                            field("animation-in", "Entrance ms", &s.finishing.in_ms, |s| {
                                &mut s.finishing.in_ms
                            })
                            .grow(1.),
                        )
                        .child(
                            field("animation-out", "Exit ms", &s.finishing.out_ms, |s| {
                                &mut s.finishing.out_ms
                            })
                            .grow(1.),
                        ),
                )
                .child(
                    row()
                        .gap(8.)
                        .child(primary(
                            "apply-preview-animation",
                            "Apply & play",
                            |s, _| apply_animation(s, true),
                        ))
                        .child(button("apply-animation", "Apply", |s, _| {
                            apply_animation(s, false)
                        }))
                        .child(button("cancel", "Cancel", |s, _| s.modal.clear())),
                );
        }
        "speed-ramps" => {
            p=p.child(label("SPEED RAMP")).child(note("Smooth source-speed curves. Pitch is preserved; later clips on this track move to fit."));
            for (id, title, points) in [
                (
                    "ramp-slow-fast",
                    "Slow → fast",
                    json!([{"at":0,"speed":0.5},{"at":1,"speed":2.}]),
                ),
                (
                    "ramp-fast-slow",
                    "Fast → slow",
                    json!([{"at":0,"speed":2.},{"at":1,"speed":0.5}]),
                ),
                (
                    "ramp-montage",
                    "Montage · fast / slow / fast",
                    json!([{"at":0,"speed":2.},{"at":0.35,"speed":0.5},{"at":0.65,"speed":0.5},{"at":1,"speed":2.}]),
                ),
                ("ramp-reset", "Reset to 1×", json!([])),
            ] {
                p = p.child(button(id, title, move |s, _| {
                    if let Some(c) = s.selected() {
                        s.edit(json!({"type":"SET_SPEED_RAMP","clipId":c["id"],"points":points}));
                    }
                }));
            }
            p=p.child(note("Each preset is one Undo step. Custom control points are available through CLI / agent edits."));
        }
        "mask-key" => {
            p=p.child(label("MASK / CHROMA KEY")).child(note("Mask coordinates follow the layer. Green / blue screen works on any video or image."));
            p=p.child(row().gap(8.).child(button("mask-ellipse","Ellipse",|s,_|effect(s,"mask",json!({"kind":"ellipse","x":0.5,"y":0.5,"width":0.8,"height":0.8,"feather":0.02,"invert":false})))).child(button("mask-rectangle","Rectangle",|s,_|effect(s,"mask",json!({"kind":"rectangle","x":0.5,"y":0.5,"width":0.8,"height":0.8,"feather":0.02,"invert":false})))).child(button("clear-mask","Clear",|s,_|clear(s,"mask"))));
            if s.selected().is_some_and(|c| c["mask"].is_object()) {
                for (key, title, step, min, max) in [
                    ("x", "Center X", 0.05, 0., 1.),
                    ("y", "Center Y", 0.05, 0., 1.),
                    ("width", "Width", 0.05, 0.01, 1.),
                    ("height", "Height", 0.05, 0.01, 1.),
                    ("feather", "Feather", 0.01, 0., 0.25),
                ] {
                    p = p.child(control(s, "mask", key, title, step, min, max));
                }
                p = p.child(button("invert-mask", "Invert mask", |s, _| {
                    if let Some(c) = s.selected() {
                        let mut m = c["mask"].clone();
                        m["invert"] = json!(m["invert"] != true);
                        effect(s, "mask", m);
                    }
                }));
            }
            p=p.child(field("key-color","Screen colour · #RRGGBB",&s.finishing.key,|s|&mut s.finishing.key)).child(row().gap(8.).child(button("green-key","Green",|s,_|{s.finishing.key=TextEdit::new("#00ff00");effect(s,"chromaKey",json!({"color":"#00ff00","tolerance":0.18,"softness":0.1,"spill":0.7}));})).child(button("blue-key","Blue",|s,_|{s.finishing.key=TextEdit::new("#0000ff");effect(s,"chromaKey",json!({"color":"#0000ff","tolerance":0.18,"softness":0.1,"spill":0.7}));})).child(button("custom-key","Apply colour",|s,_|effect(s,"chromaKey",json!({"color":s.finishing.key.text,"tolerance":0.18,"softness":0.1,"spill":0.7})))).child(button("clear-key","Clear",|s,_|clear(s,"chromaKey"))));
            if s.selected().is_some_and(|c| c["chromaKey"].is_object()) {
                for (key, title, step, min, max) in [
                    ("tolerance", "Tolerance", 0.02, 0., 0.7),
                    ("softness", "Softness", 0.02, 0.001, 0.5),
                    ("spill", "Spill removal", 0.1, 0., 1.),
                ] {
                    p = p.child(control(s, "chromaKey", key, title, step, min, max));
                }
            }
        }
        "audio-ducking" => {
            p = p.child(label("MUSIC DUCKING")).child(note(
                "Select a voice track. Music dips during speech and recovers through pauses.",
            ));
            for track in arr(&s.timeline()["tracks"]).into_iter().filter(|t| {
                t["kind"] != "caption" && s.selected().is_some_and(|c| c["trackId"] != t["id"])
            }) {
                let id = string(&track["id"]);
                p=p.child(button(format!("duck-{id}"),format!("Follow speech on {id}"),move|s,_|effect(s,"ducking",json!({"trackId":id,"amountDb":-16.,"attackMs":120,"releaseMs":450,"noiseDb":-32.,"minSilenceMs":250}))));
            }
            if s.selected().is_some_and(|c| c["ducking"].is_object()) {
                for (key, title, step, min, max) in [
                    ("amountDb", "Music reduction dB", 2., -40., 0.),
                    ("attackMs", "Attack ms", 50., 0., 2000.),
                    ("releaseMs", "Release ms", 100., 0., 5000.),
                ] {
                    p = p.child(control(s, "ducking", key, title, step, min, max));
                }
            }
            p = p.child(button("clear-ducking", "Disable ducking", |s, _| {
                clear(s, "ducking")
            }));
        }
        "voiceover" => {
            p=p.child(label("RECORD VOICEOVER")).child(note("Starts at the playhead. Choose headphones to avoid recording playback from speakers."));
            if s.data["micActive"] == true || s.data["recording"] == true {
                p = p
                    .child(label("[REC] MICROPHONE ACTIVE"))
                    .child(primary(
                        "finish-recording",
                        "Stop & add to timeline",
                        |s, _| {
                            s.send(json!({"action":"stop_recording"}));
                            s.modal.clear();
                        },
                    ))
                    .child(button("discard-recording", "Cancel & discard", |s, _| {
                        s.send(json!({"action":"cancel_recording"}))
                    }));
            } else {
                p = p.child(button(
                    "refresh-microphones",
                    "Refresh microphones",
                    |s, _| s.send(json!({"action":"audio_devices"})),
                ));
                for d in arr(&s.data["audioDevices"]) {
                    let id = string(&d["id"]);
                    p = p.child(button(
                        format!("device-{id}"),
                        format!(
                            "{} {}",
                            if s.finishing.device == id {
                                "[x]"
                            } else {
                                "[ ]"
                            },
                            string(&d["name"])
                        ),
                        move |s, _| s.finishing.device = id.clone(),
                    ));
                }
                for track in arr(&s.timeline()["tracks"])
                    .into_iter()
                    .filter(|t| t["kind"] == "audio" && t["locked"] != true)
                {
                    let id = string(&track["id"]);
                    p = p.child(button(
                        format!("record-track-{id}"),
                        format!(
                            "{} Record into {id}",
                            if s.finishing.track == id {
                                "[x]"
                            } else {
                                "[ ]"
                            }
                        ),
                        move |s, _| s.finishing.track = id.clone(),
                    ));
                }
                p=p.child(button("new-recording-track","+ New audio track",|s,_|{let tracks=arr(&s.timeline()["tracks"]);let mut n=1;while tracks.iter().any(|t|t["id"]==format!("A{n}")){n+=1;}let id=format!("A{n}");s.edit(json!({"type":"ADD_TRACK","track":{"id":id,"kind":"audio","muted":false,"locked":false}}));s.finishing.track=id;}));
                p=p.child(note("Destination must be empty after the playhead. Add an audio track if needed. Saved WAV files remain available after Undo."));
                p=p.child(primary("begin-recording","Record microphone",|s,_|{s.send(json!({"action":"start_recording","device":s.finishing.device,"trackId":s.finishing.track,"preview":true}));s.modal.clear();}).disabled(s.finishing.device.is_empty()));
            }
        }
        _ => {}
    }
    if s.modal != "layer-animation" {
        p = p.child(button("cancel", "Done", |s, _| s.modal.clear()));
    }
    p
}

fn note(message:impl AsRef<str>)->El {let mut lines=String::new();let mut width=0;for word in message.as_ref().split_whitespace(){if width>0&&width+1+word.len()>54 {lines.push('\n');width=0;}else if width>0 {lines.push(' ');width+=1;}lines.push_str(word);width+=word.len();}muted(lines)}
