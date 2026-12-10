#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod bridge;
mod icons;
use bridge::Bridge;
use rune::{
    App, AppSpec, CloseResponse, Color, Cursor, Cx, Drag, El, FileDialogOptions, Key, KeyEvent,
    Phase, Pixels, TextEdit, Tx, Waker, col, el, row, text, text_input,
};
use rune::{color::hex, tok::type_};
use serde_json::{Value, json};
use std::collections::HashMap;
fn color(s: &str) -> Color {
    hex(s).unwrap()
}
fn label(s: impl Into<String>) -> El {
    text(s.into())
        .font(type_::LABEL.mono())
        .color(color("#e8e8e8"))
}
fn muted(s: impl Into<String>) -> El {
    text(s.into())
        .font(type_::LABEL.mono())
        .color(color("#909090"))
}
fn arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.)
}
fn string(v: &Value) -> String {
    v.as_str().unwrap_or("").into()
}
fn clock(ms: f64) -> String {
    let n = ms.max(0.) as u64;
    format!("{:02}:{:02}.{:03}", n / 60000, n / 1000 % 60, n % 1000)
}
fn name(path: &str) -> String {
    std::path::Path::new(path)
        .file_name()
        .map(|x| x.to_string_lossy().into())
        .unwrap_or_else(|| path.into())
}
fn button(
    key: impl Into<String>,
    title: impl Into<String>,
    f: impl Fn(&mut State, &mut Tx) + 'static,
) -> El {
    let title = title.into();
    let key = key.into();
    let mut face = row().gap(7.).center_y();
    if let Some(icon) = icons::for_key(&key) {
        face = face.child(icons::glyph(if key == "play" && title == "Pause" {
            "pause"
        } else {
            icon
        }));
    }
    if !matches!(
        key.as_str(),
        "undo" | "redo" | "start" | "step-back" | "step-next"
    ) {
        face = face.child(label(title.clone()));
    }
    el().key(key)
        .role("button")
        .label(title.clone())
        .help(title.clone())
        .focusable(true)
        .h(32.)
        .px(12.)
        .center()
        .radius(3.)
        .clip_rounded(3.)
        .fill(color("#202020"))
        .hover(color("#333333"))
        .cursor(Cursor::Pointer)
        .child(face)
        .on_press(f)
}
fn primary(key: &str, title: &str, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    button(key, title, f)
        .border(1., color("#888888"))
        .fill(color("#383838"))
        .hover(color("#505050"))
}
struct State {
    data: Value,
    pixels: Pixels,
    bridge: Option<Bridge>,
    wake: Option<Waker>,
    error: String,
    modal: String,
    caption: TextEdit,
    start: TextEdit,
    end: TextEdit,
    caption_id: String,
    caption_style: String,
    caption_position: String,
    zoom: f32,
    snap: bool,
    snap_at: Option<f64>,
    drag_mode: String,
    drag_track: String,
    thumb: HashMap<String, Pixels>,
    export_aspect: String,
    export_preset: String,
    slider: Option<(String, f64)>,
    drag: Option<String>,
    ghost: f64,
    pending_path: Option<String>,
    close_after_save: bool,
    sent: Vec<Value>,
    demo: bool,
}
impl Default for State {
    fn default() -> Self {
        Self {
            data: json!({"timeline":{"name":"Untitled","tracks":[{"id":"V2"},{"id":"V1"},{"id":"A1"},{"id":"T1"}],"status":"Connecting to editing engine…"}}),
            pixels: Pixels::new(),
            bridge: None,
            wake: None,
            error: String::new(),
            modal: String::new(),
            caption: TextEdit::new(""),
            start: TextEdit::new("0.000"),
            end: TextEdit::new("2.000"),
            caption_id: String::new(),
            caption_style: "bold-box".into(),
            caption_position: "bottom".into(),
            zoom: 1.,
            snap: true,
            snap_at: None,
            drag_mode: String::new(),
            drag_track: String::new(),
            thumb: HashMap::new(),
            export_aspect: "16:9".into(),
            export_preset: "auto".into(),
            slider: None,
            drag: None,
            ghost: 0.,
            pending_path: None,
            close_after_save: false,
            sent: vec![],
            demo: false,
        }
    }
}
impl State {
    fn timeline(&self) -> &Value {
        &self.data["timeline"]
    }
    fn send(&mut self, v: Value) {
        self.error.clear();
        if let Some(b) = &mut self.bridge {
            if let Err(e) = b.send(v) {
                self.error = e;
            }
        } else if self.demo {
            self.sent.push(v);
        }
    }
    fn edit(&mut self, v: Value) {
        self.send(json!({"action":"edit","command":v}));
    }
    fn selected(&self) -> Option<Value> {
        let t = self.timeline();
        arr(&t["clips"])
            .into_iter()
            .find(|c| c["id"] == t["selectedClipId"])
    }
    fn split(&mut self) {
        self.edit(json!({"type":"SPLIT_AT_PLAYHEAD","timeMs":self.timeline()["playheadMs"],"trackId":self.timeline()["selectedTrackId"].as_str().unwrap_or("V1")}));
    }
    fn caption_open(&mut self, c: Option<&Value>) {
        self.error.clear();
        let at = num(&self.timeline()["playheadMs"]);
        self.caption_id = c.map(|x| string(&x["id"])).unwrap_or_default();
        self.caption = TextEdit::new(c.map(|x| string(&x["text"])).unwrap_or_default());
        self.start = TextEdit::new(format!(
            "{:.3}",
            c.map(|x| num(&x["startMs"])).unwrap_or(at) / 1000.
        ));
        self.end = TextEdit::new(format!(
            "{:.3}",
            c.map(|x| num(&x["endMs"])).unwrap_or(at + 2000.) / 1000.
        ));
        self.caption_style = c.map(|x| string(&x["style"])).unwrap_or("bold-box".into());
        self.caption_position = c.map(|x| string(&x["position"])).unwrap_or("bottom".into());
        self.modal = "caption".into();
    }
    fn caption_save(&mut self) {
        match (parse_time(&self.start.text), parse_time(&self.end.text)) {
            (Some(a), Some(b)) if b > a && !self.caption.text.trim().is_empty() => {
                let props = json!({"startMs":a,"endMs":b,"text":self.caption.text,"style":self.caption_style,"position":self.caption_position});
                if self.caption_id.is_empty() {
                    let mut cap = props;
                    cap["id"] = json!(format!(
                        "cap_gui_{}",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap()
                            .as_nanos()
                    ));
                    self.edit(json!({"type":"ADD_CAPTION","caption":cap}));
                } else {
                    self.edit(json!({"type":"UPDATE_CAPTION","id":self.caption_id,"props":props}));
                }
                self.modal.clear();
            }
            _ => self.error =
                "Enter caption text and an end after the start. Times are in seconds (or mm:ss)."
                    .into(),
        }
    }
    fn props(&mut self, props: Value) {
        if let Some(c) = self.selected() {
            self.edit(json!({"type":"UPDATE_CLIP_PROPS","clipId":c["id"],"props":props}));
        }
    }
}
fn setup(s: &mut State, wake: Waker) {
    s.wake = Some(wake.clone());
    if s.demo {
        return;
    }
    let args: Vec<String> = std::env::args().collect();
    let path = args
        .windows(2)
        .find(|a| a[0] == "--project")
        .map(|a| a[1].clone())
        .unwrap_or_else(|| {
            std::env::current_dir()
                .unwrap_or_default()
                .join("project.splice.json")
                .to_string_lossy()
                .into()
        });
    match Bridge::start(&path, wake) {
        Ok(b) => s.bridge = Some(b),
        Err(e) => s.error = e,
    }
}
fn poll(s: &mut State, _: f64, tx: &mut Tx) -> bool {
    let Some(b) = &s.bridge else { return false };
    let (state, frame, error, thumbnails) = {
        let mut i = b.inbox.lock().unwrap();
        (
            i.state.take(),
            i.frame.take(),
            i.error.take(),
            std::mem::take(&mut i.thumbnails),
        )
    };
    let changed = state.is_some() || frame.is_some() || error.is_some() || !thumbnails.is_empty();
    for (key, (w, h, data)) in thumbnails {
        let pixels = s.thumb.entry(key).or_insert_with(Pixels::new);
        pixels.set(w, h, data);
    }
    if let Some(v) = state {
        s.data = v;
    }
    if let Some((w, h, p)) = frame {
        s.pixels.set(w, h, p);
    }
    if let Some(e) = error {
        s.error = e;
        s.close_after_save = false;
    }
    if s.close_after_save && !s.data["dirty"].as_bool().unwrap_or(true) {
        tx.close_window();
    }
    changed
}
fn import(_: &mut State, tx: &mut Tx) {
    tx.open_files(
        FileDialogOptions {
            title: "Import video, audio, images or subtitles".into(),
            ..Default::default()
        },
        |s: &mut State, r, _| match r {
            Ok(Some(paths)) => {
                for p in paths {
                    s.send(json!({"action":"import","path":p.to_string_lossy()}));
                }
            }
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
fn save(s: &mut State, _: &mut Tx) {
    s.send(json!({"action":"save"}));
}
fn save_as(_: &mut State, tx: &mut Tx) {
    tx.save_file(
        FileDialogOptions {
            title: "Save project as".into(),
            file_name: Some("project.splice.json".into()),
            filters: vec![("SPLICE project".into(), vec!["json".into()])],
            ..Default::default()
        },
        |s: &mut State, r, _| match r {
            Ok(Some(p)) => s.send(json!({"action":"save","path":p.to_string_lossy()})),
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
fn export(_: &mut State, tx: &mut Tx) {
    tx.save_file(
        FileDialogOptions {
            title: "Export video".into(),
            file_name: Some("splice-export.mp4".into()),
            filters: vec![("MP4 video".into(), vec!["mp4".into()])],
            ..Default::default()
        },
        |s: &mut State, r, _| match r {
            Ok(Some(p)) => {
                s.pending_path = Some(p.to_string_lossy().into());
                s.export_aspect = s.timeline()["settings"]["aspect"]
                    .as_str()
                    .unwrap_or("16:9")
                    .into();
                s.modal = "export".into();
            }
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
fn open(_: &mut State, tx: &mut Tx) {
    tx.open_file(
        FileDialogOptions {
            title: "Open project".into(),
            filters: vec![("SPLICE project".into(), vec!["json".into()])],
            ..Default::default()
        },
        |s: &mut State, r, _| match r {
            Ok(Some(p)) => {
                s.pending_path = Some(p.to_string_lossy().into());
                s.modal = "open".into();
            }
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
fn parse_time(input: &str) -> Option<u64> {
    let parts = input.trim().split(':').collect::<Vec<_>>();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    let mut seconds = 0.;
    for (i, part) in parts.iter().enumerate() {
        let value = part.parse::<f64>().ok()?;
        if !value.is_finite() || value < 0. || (i > 0 && value >= 60.) {
            return None;
        }
        seconds = seconds * 60. + value;
    }
    if seconds > 9_007_199_254_740. {
        return None;
    }
    Some((seconds * 1000.).round() as u64)
}
fn relink(_: &mut State, tx: &mut Tx, asset_id: String) {
    tx.open_file(
        FileDialogOptions {
            title: "Locate replacement media".into(),
            ..Default::default()
        },
        move |s: &mut State, r, _| match r {
            Ok(Some(p)) => {
                s.send(json!({"action":"relink","assetId":asset_id,"path":p.to_string_lossy()}))
            }
            Err(e) => s.error = e.to_string(),
            _ => {}
        },
    );
}
fn notices(s: &State) -> El {
    let mut notices = col().w_full().gap(1.);
    if !string(&s.data["previewError"]).is_empty() && arr(&s.data["missingAssets"]).is_empty() {
        notices = notices.child(
            row()
                .h(42.)
                .px(16.)
                .gap(12.)
                .center_y()
                .fill(color("#252525"))
                .child(
                    label(format!(
                        "[ ! ] Preview paused: {}",
                        string(&s.data["previewError"])
                    ))
                    .grow(1.),
                )
                .child(button("retry-preview", "Retry preview", |s, _| {
                    s.send(json!({"action":"retry_preview"}))
                })),
        );
    }
    if !s.data["recovery"].is_null() {
        notices = notices.child(
            row()
                .key("recovery-notice")
                .h(44.)
                .px(16.)
                .gap(12.)
                .center_y()
                .fill(color("#292929"))
                .child(label("[ ! ] Unsaved draft found"))
                .child(muted(string(&s.data["recovery"]["savedAt"])).grow(1.))
                .child(button("recover", "Restore draft", |s, _| {
                    s.send(json!({"action":"recover"}))
                }))
                .child(button("discard-recovery", "Discard draft", |s, _| {
                    s.send(json!({"action":"discard_recovery"}))
                })),
        );
    }
    let missing = arr(&s.data["missingAssets"]);
    if !missing.is_empty() {
        notices = notices.child(
            row()
                .h(40.)
                .px(16.)
                .gap(12.)
                .center_y()
                .fill(color("#252525"))
                .child(label(format!(
                    "[ ! ] {} missing media file(s). Locate them in the library to continue.",
                    missing.len()
                ))),
        );
    }
    if let Some(job) = arr(&s.data["jobs"])
        .iter()
        .rev()
        .find(|j| j["action"] == "export_video")
    {
        let state = string(&job["status"]);
        let mut banner = row()
            .key("export-status")
            .h(42.)
            .px(16.)
            .gap(12.)
            .center_y()
            .fill(color("#252525"));
        banner = banner
            .child(label(if state == "running" {
                format!("[ > ] Exporting / {:.0}%", num(&s.data["exportProgress"]))
            } else if state == "complete" {
                "[ x ] Export complete".into()
            } else {
                "[ ! ] Export failed".into()
            }))
            .child(
                muted(if state == "running" {
                    string(&s.timeline()["status"])
                } else {
                    string(&job["result"])
                })
                .grow(1.),
            );
        if state == "failed" && s.data["canRetryExport"] == true {
            banner = banner.child(button("retry-export", "Retry export", |s, _| {
                s.send(json!({"action":"retry_export"}))
            }));
        }
        notices = notices.child(banner);
    }
    if !s.error.is_empty() {
        notices = notices.child(
            row()
                .h(44.)
                .px(16.)
                .gap(12.)
                .center_y()
                .fill(color("#292929"))
                .child(label(format!("[ ! ] {}", s.error)).grow(1.))
                .child(button("reconnect", "Reconnect", |s, _| {
                    let path = string(&s.data["path"]);
                    if !path.is_empty() {
                        s.bridge.take();
                        match Bridge::start(&path, s.wake.as_ref().unwrap().clone()) {
                            Ok(b) => {
                                s.bridge = Some(b);
                                s.error.clear();
                            }
                            Err(e) => s.error = e,
                        }
                    }
                }))
                .child(button("dismiss-error", "Dismiss", |s, _| s.error.clear())),
        );
    }
    notices
}
fn header(s: &State) -> El {
    row()
        .h(66.)
        .px(20.)
        .gap(12.)
        .center_y()
        .fill(color("#101010"))
        .child(text("[ cq ]").font(type_::TITLE).color(color("#eeeeee")))
        .child(
            col()
                .gap(3.)
                .grow(1.)
                .min_w(0.)
                .child(label(format!(
                    "{}{}",
                    s.timeline()["name"].as_str().unwrap_or("Untitled"),
                    if s.data["dirty"] == true { " •" } else { "" }
                )))
                .child(muted("CHEESE QUESADILLA / LOCAL EDITOR")),
        )
        .child(button("open", "Open", open))
        .child(button("import", "Import", import))
        .child(
            button("undo", "Undo", |s, _| s.edit(json!({"type":"UNDO"})))
                .disabled(s.data["canUndo"] != true),
        )
        .child(
            button("redo", "Redo", |s, _| s.edit(json!({"type":"REDO"})))
                .disabled(s.data["canRedo"] != true),
        )
        .child(button("save", "Save", save))
        .child(button("save-as", "Save as…", save_as))
        .child(
            primary("export", "Export", export).disabled(
                num(&s.timeline()["durationMs"]) <= 0.
                    || arr(&s.data["jobs"])
                        .iter()
                        .any(|j| j["action"] == "export_video" && j["status"] == "running"),
            ),
        )
}
fn library(s: &State) -> El {
    let mut list = col().gap(8.).w_full();
    for a in arr(&s.timeline()["assets"]) {
        let id = string(&a["id"]);
        let audio = a["kind"] == "audio";
        let place = id.clone();
        let mut card = col().gap(6.).padding(8.).w_full().fill(color("#202020")).radius(3.)
            .hover(color("#292929")).focusable(true).key(format!("asset-{id}")).role("button").label(format!("Place {} at playhead",name(a["path"].as_str().unwrap_or("Media"))))
            .cursor(Cursor::Pointer).on_press(move |s: &mut State,_: &mut Tx| s.edit(json!({"type":"ADD_CLIP","assetId":place,"trackId":if audio{"A1"}else{"V1"},"timelineStartMs":s.timeline()["playheadMs"]})));
        if let Some(pixels) = s.thumb.get(&format!("{id}-1")) {
            card = card.child(el().w_full().h(82.).pixels(pixels));
        } else {
            card = card.child(el().w_full().h(42.).center().child(icons::glyph(if audio {
                "audio"
            } else {
                "video"
            })));
        }
        card = card
            .child(label(name(a["path"].as_str().unwrap_or("Media"))))
            .child(muted(format!(
                "{} / {}",
                if audio { "AUDIO" } else { "VIDEO" },
                clock(num(&a["durationMs"]))
            )));
        let missing = arr(&s.data["missingAssets"]).iter().any(|m| m["id"] == id);
        if missing {
            let asset_id = id.clone();
            card = card.child(button(
                format!("relink-{id}"),
                "[ ! ] Locate file",
                move |s, tx| relink(s, tx, asset_id.clone()),
            ));
        }
        list = list.child(card);
    }
    col()
        .w(224.)
        .min_h(0.)
        .padding(14.)
        .gap(14.)
        .fill(color("#141414"))
        .child(label("MEDIA LIBRARY"))
        .child(muted(format!(
            "{} assets · click to place",
            arr(&s.timeline()["assets"]).len()
        )))
        .child(
            el().grow(1.)
                .min_h(0.)
                .w_full()
                .scroll(Default::default())
                .child(list),
        )
        .child(muted(
            "[ + ] Drop files anywhere\nVideo / audio / images / SRT",
        ))
        .child(button("library-import", "Browse files…", import))
}
fn viewer(s: &State) -> El {
    let t = s.timeline();
    let aspect = if t["settings"]["aspect"] == "9:16" {
        9. / 16.
    } else {
        16. / 9.
    };
    let mut image = el()
        .key("preview-image")
        .aspect_fit(aspect)
        .pixels(&s.pixels)
        .fill(color("#080808"));
    if arr(&t["assets"]).is_empty() {
        image = image.child(
            col()
                .w_full()
                .h_full()
                .center()
                .gap(14.)
                .child(
                    text("[ + ] Your first cut")
                        .font(type_::TITLE)
                        .color(color("#cccccc")),
                )
                .child(muted("Drop a video here. Trim it. Tell your story."))
                .child(primary("empty-import", "+ Import media", import)),
        );
    }
    let at = num(&t["playheadMs"]);
    for c in if s.data["compositedPreview"] == true {
        vec![]
    } else {
        arr(&t["captions"])
    } {
        if num(&c["startMs"]) <= at
            && num(&c["endMs"]) > at
            && !arr(&t["tracks"])
                .iter()
                .any(|t| t["id"] == "T1" && t["muted"] == true)
        {
            let mut layer = col()
                .pin(Some(0.), Some(0.), Some(0.), Some(0.))
                .padding(16.)
                .center_y();
            layer = match c["position"].as_str() {
                Some("top") => layer,
                Some("center") => layer.center(),
                _ => layer.justify_end(),
            };
            let style = c["style"].as_str().unwrap_or("bold-box");
            image = image.child(
                layer.child(
                    el().padding(8.)
                        .radius(4.)
                        .fill(if style == "minimal" {
                            color("#000000").alpha(0.)
                        } else {
                            color("#000000").alpha(0.75)
                        })
                        .child(text(string(&c["text"])).font(type_::BODY).color(color(
                            if style == "accent-highlight" {
                                "#f7d64e"
                            } else {
                                "#ffffff"
                            },
                        ))),
                ),
            );
        }
    }
    col()
        .grow(1.)
        .min_w(0.)
        .min_h(0.)
        .padding(18.)
        .gap(12.)
        .child(
            row()
                .w_full()
                .child(muted("PROGRAM MONITOR"))
                .child(el().grow(1.))
                .child(muted(format!(
                    "{} × {}   {} fps",
                    num(&t["settings"]["width"]),
                    num(&t["settings"]["height"]),
                    num(&t["settings"]["fps"])
                ))),
        )
        .child(el().grow(1.).min_h(0.).w_full().center().child(image))
        .child(
            row()
                .center()
                .gap(12.)
                .child(button("start", "Start", |s, _| {
                    s.send(json!({"action":"seek","timeMs":0}))
                }))
                .child(primary(
                    "play",
                    if s.data["playing"] == true {
                        "Pause"
                    } else {
                        "Play"
                    },
                    |s, _| s.send(json!({"action":"play"})),
                ))
                .child(button("step-back", "Previous frame", |s, _| {
                    s.send(json!({"action":"seek","timeMs":frame_time(s,-1.)}))
                }))
                .child(button("step-next", "Next frame", |s, _| {
                    s.send(json!({"action":"seek","timeMs":frame_time(s,1.)}))
                }))
                .child(label(clock(at)))
                .child(muted(format!("/ {}", clock(num(&t["durationMs"]))))),
        )
}
fn property(key: &str, title: &str, value: f64, step: f64, min: f64, max: f64, prop: &str) -> El {
    let p1 = prop.to_string();
    let p2 = p1.clone();
    row()
        .w_full()
        .center_y()
        .gap(6.)
        .child(muted(title).grow(1.))
        .child(button(format!("{key}-minus"), "−", move |s, _| {
            s.props(json!({p1.clone():(value-step).clamp(min,max)}))
        }))
        .child(label(format!("{value:.2}")))
        .child(button(format!("{key}-plus"), "+", move |s, _| {
            s.props(json!({p2.clone():(value+step).clamp(min,max)}))
        }))
}
fn nested_property(
    s: &State,
    group: &str,
    field: &str,
    title: &str,
    step: f64,
    min: f64,
    max: f64,
) -> El {
    let value = s.selected().map(|c| num(&c[group][field])).unwrap_or(min);
    let g1 = group.to_string();
    let g2 = g1.clone();
    let f1 = field.to_string();
    let f2 = f1.clone();
    row()
        .w_full()
        .gap(6.)
        .center_y()
        .child(muted(title).grow(1.))
        .child(button(
            format!("{group}-{field}-minus"),
            "−",
            move |s, _| {
                if let Some(c) = s.selected() {
                    let mut v = c[&g1].clone();
                    v[&f1] = json!((value - step).clamp(min, max));
                    s.props(json!({g1.clone():v}));
                }
            },
        ))
        .child(label(format!("{value:.2}")))
        .child(button(format!("{group}-{field}-plus"), "+", move |s, _| {
            if let Some(c) = s.selected() {
                let mut v = c[&g2].clone();
                v[&f2] = json!((value + step).clamp(min, max));
                s.props(json!({g2.clone():v}));
            }
        }))
}
fn volume_slider(s: &State, c: &Value) -> El {
    let volume = s
        .slider
        .as_ref()
        .filter(|(id, _)| id == &string(&c["id"]))
        .map(|(_, v)| *v)
        .unwrap_or(num(&c["volume"]));
    col()
        .gap(6.)
        .w_full()
        .child(muted(format!("VOLUME / {:.0}%", volume * 100.)))
        .child(
            el().key("volume-slider")
                .w_full()
                .h(24.)
                .cursor(Cursor::ResizeEw)
                .help("Drag to adjust volume from 0% to 200%.")
                .child(el().absolute(0., 10.).w_full().h(4.).fill(color("#333333")))
                .child(
                    el().absolute((volume / 2. * 216.) as f32, 4.)
                        .size(8., 16.)
                        .fill(color("#eeeeee")),
                )
                .on_drag(|s: &mut State, d: &mut Drag, _| {
                    let value = (d.x / d.w.max(1.) * 2.).clamp(0., 2.) as f64;
                    if d.phase == Phase::Up {
                        if !d.cancelled() {
                            s.props(json!({"volume":(value*100.).round()/100.}));
                        }
                        s.slider = None;
                    } else if let Some(c) = s.selected() {
                        s.slider = Some((string(&c["id"]), value));
                    }
                }),
        )
}
fn inspector(s: &State) -> El {
    let mut content = col().gap(12.).w_full();
    if let Some(c) = s.selected() {
        let id = string(&c["id"]);
        let delete = id.clone();
        let detect = id.clone();
        let move_id = id.clone();
        let trim_in = id.clone();
        let trim_out = id.clone();
        let title = arr(&s.timeline()["assets"])
            .iter()
            .find(|a| a["id"] == c["assetId"])
            .map(|a| name(a["path"].as_str().unwrap_or("Clip")))
            .unwrap_or_else(|| "Clip".into());
        content=content.child(label(title)).child(muted(format!("{} — {}",clock(num(&c["timelineStartMs"])),clock(num(&c["timelineStartMs"])+num(&c["durationMs"])))))
 .child(property("speed","Speed",num(&c["speed"]),0.25,0.25,4.,"speed")).child(volume_slider(s,&c))
 .child(button("normalize",if c["normalizeLufs"]==true{"✓ Loudness normalized"}else{"Normalize loudness"},|s,_|{if let Some(c)=s.selected(){s.props(json!({"normalizeLufs":c["normalizeLufs"]!=true}));}}))
 .child(row().gap(6.).child(button("zoom-out","Zoom −",|s,_|{if let Some(c)=s.selected(){let mut z=c["zoom"].clone();z["scale"]=json!((num(&z["scale"])-0.1).max(1.));z["targetScale"]=z["scale"].clone();s.props(json!({"zoom":z}));}})).child(button("zoom-in","Zoom +",|s,_|{if let Some(c)=s.selected(){let mut z=c["zoom"].clone();z["scale"]=json!((num(&z["scale"])+0.1).min(8.));z["targetScale"]=z["scale"].clone();s.props(json!({"zoom":z}));}})))
 .child(button("fade-in","Toggle 300ms fade in",|s,_|{if let Some(c)=s.selected(){s.props(json!({"transitionIn":{"type":if c["transitionIn"]["type"]=="fade"{"none"}else{"fade"},"durationMs":300}}));}}))
 .child(button("fade-out","Toggle 300ms fade out",|s,_|{if let Some(c)=s.selected(){s.props(json!({"fadeOutMs":if num(&c["fadeOutMs"])>0.{0}else{300}}));}}))
 .child(button("move-track","Move V1 ↔ V2",move|s,_|{if let Some(c)=s.selected(){s.edit(json!({"type":"MOVE_CLIP","clipId":move_id,"trackId":if c["trackId"]=="V2"{"V1"}else{"V2"},"timeMs":c["timelineStartMs"]}));}}))
 .child(button("trim-in","Trim start to playhead",move|s,_|s.edit(json!({"type":"TRIM_IN","clipId":trim_in,"timeMs":s.timeline()["playheadMs"]}))))
 .child(button("trim-out","Trim end to playhead",move|s,_|s.edit(json!({"type":"TRIM_OUT","clipId":trim_out,"timeMs":s.timeline()["playheadMs"]}))))
 .child(button("detect","Find silent sections",move|s,_|s.send(json!({"action":"detect","clipId":detect}))))
 .child(button("ripple-delete","Ripple delete",move|s,_|s.edit(json!({"type":"RIPPLE_DELETE","clipId":delete}))));
        content = content
            .child(muted("FRAMING & MOTION"))
            .child(nested_property(
                s,
                "zoom",
                "scale",
                "Start zoom",
                0.1,
                1.,
                8.,
            ))
            .child(nested_property(
                s,
                "zoom",
                "targetScale",
                "End zoom",
                0.1,
                1.,
                8.,
            ))
            .child(nested_property(s, "zoom", "x", "Focus X", 0.05, 0., 1.))
            .child(nested_property(s, "zoom", "y", "Focus Y", 0.05, 0., 1.));
        if c["trackId"] == "V2" {
            content = content
                .child(muted("OVERLAY"))
                .child(nested_property(
                    s,
                    "overlay",
                    "x",
                    "Position X",
                    0.05,
                    0.,
                    1.,
                ))
                .child(nested_property(
                    s,
                    "overlay",
                    "y",
                    "Position Y",
                    0.05,
                    0.,
                    1.,
                ))
                .child(nested_property(
                    s, "overlay", "scale", "Size", 0.05, 0.01, 1.,
                ));
        }
    } else {
        content = content.child(muted("Select a clip on the timeline\nto adjust it here."));
    }
    if !arr(&s.timeline()["silences"]).is_empty() {
        content = content
            .child(label(format!(
                "{} silent sections found",
                arr(&s.timeline()["silences"]).len()
            )))
            .child(primary("apply-cuts", "Remove silent sections", |s, _| {
                s.send(json!({"action":"apply_cuts"}))
            }));
    }
    col()
        .w(252.)
        .min_h(0.)
        .fill(color("#141414"))
        .padding(14.)
        .gap(14.)
        .child(label("INSPECTOR"))
        .child(
            el().grow(1.)
                .min_h(0.)
                .w_full()
                .scroll(Default::default())
                .child(content),
        )
        .child(button("add-caption", "Caption", |s, _| {
            s.caption_open(None)
        }))
}
fn snap_time(s: &State, id: &str, wanted: f64, length: f64) -> (f64, Option<f64>) {
    let fps = num(&s.timeline()["settings"]["fps"]).max(1.);
    let mut best = (wanted.max(0.) * fps / 1000.).round() * 1000. / fps;
    let mut mark = None;
    let mut distance = 8. * 20. / s.zoom as f64;
    if s.snap {
        let mut edges = vec![0., num(&s.timeline()["playheadMs"])];
        for c in arr(&s.timeline()["clips"]) {
            if c["id"] != id {
                let a = num(&c["timelineStartMs"]);
                edges.extend([a, a + num(&c["durationMs"])]);
            }
        }
        for c in arr(&s.timeline()["captions"]) {
            if c["id"] != id {
                edges.extend([num(&c["startMs"]), num(&c["endMs"])]);
            }
        }
        for edge in edges {
            for offset in [0., length] {
                let candidate = edge - offset;
                let d = (wanted - candidate).abs();
                if candidate >= 0. && d < distance {
                    best = candidate;
                    mark = Some(edge);
                    distance = d;
                }
            }
        }
    }
    (best.max(0.).round(), mark)
}
fn drag_clip(
    s: &mut State,
    d: &mut Drag,
    id: &str,
    mode: &str,
    original: f64,
    source: f64,
    speed: f64,
) {
    if d.phase == Phase::Down {
        if s.data["playing"] == true {
            s.send(json!({"action":"play"}));
        }
        s.send(json!({"action":"select","clipId":id}));
        s.drag = Some(id.into());
        s.drag_mode = mode.into();
        s.ghost = 0.;
        s.snap_at = None;
        s.drag_track = arr(&s.timeline()["clips"])
            .iter()
            .find(|c| c["id"] == id)
            .map(|c| string(&c["trackId"]))
            .unwrap_or_default();
        return;
    }
    let Some(c) = arr(&s.timeline()["clips"])
        .into_iter()
        .find(|c| c["id"] == id)
    else {
        return;
    };
    let length = num(&c["durationMs"]);
    let raw = d.dx as f64 / s.zoom as f64 * 20.;
    let boundary = if mode == "TRIM_OUT" {
        original + length
    } else {
        original
    };
    let (mut at, mark) = snap_time(
        s,
        id,
        boundary + raw,
        if mode == "move" { length } else { 0. },
    );
    if mode != "move" {
        let asset = arr(&s.timeline()["assets"])
            .into_iter()
            .find(|a| a["id"] == c["assetId"])
            .unwrap_or_default();
        let min = if mode == "TRIM_IN" {
            original - num(&c["sourceInMs"]) / speed
        } else {
            original + 1.
        };
        let max = if mode == "TRIM_IN" {
            original + length - 1.
        } else {
            original + (num(&asset["durationMs"]) - num(&c["sourceInMs"])) / speed
        };
        at = at.clamp(min.max(0.), max.max(min.max(0.)));
        for other in arr(&s.timeline()["clips"]) {
            if other["id"] != id && other["trackId"] == c["trackId"] {
                let start = num(&other["timelineStartMs"]);
                let end = start + num(&other["durationMs"]);
                if mode == "TRIM_IN" && end <= original {
                    at = at.max(end);
                } else if mode == "TRIM_OUT" && start >= original + length {
                    at = at.min(start);
                }
            }
        }
    } else {
        if c["trackId"] == "V1" || c["trackId"] == "V2" {
            let index = if c["trackId"] == "V2" { 0. } else { 1. };
            s.drag_track = if (index + d.dy / 56.).round().clamp(0., 1.) == 0. {
                "V2"
            } else {
                "V1"
            }
            .into();
        }
        let mut others = arr(&s.timeline()["clips"])
            .into_iter()
            .filter(|o| o["id"] != id && o["trackId"] == s.drag_track)
            .collect::<Vec<_>>();
        others.sort_by(|a, b| num(&a["timelineStartMs"]).total_cmp(&num(&b["timelineStartMs"])));
        for o in others {
            let start = num(&o["timelineStartMs"]);
            let end = start + num(&o["durationMs"]);
            if at < end && at + length > start {
                at = end;
            }
        }
    }
    s.ghost = at - boundary;
    s.snap_at = mark.filter(|_| (at - boundary - raw).abs() <= 8. * 20. / s.zoom as f64);
    if d.phase == Phase::Up {
        if !d.cancelled() && (d.dx.abs() > 3. || d.dy.abs() > 20.) {
            if mode == "move" {
                s.edit(json!({"type":"MOVE_CLIP","clipId":id,"timeMs":at,"trackId":s.drag_track,"snapMs":0}));
            } else {
                s.edit(json!({"type":mode,"clipId":id,"sourceMs":(source+s.ghost*speed).max(0.).round()}));
            }
        }
        s.drag = None;
        s.ghost = 0.;
        s.snap_at = None;
    }
}
fn scrub(s: &mut State, d: &mut Drag) {
    if d.cancelled() {
        return;
    }
    s.send(json!({"action":"seek","timeMs":(d.x as f64*20./s.zoom as f64).max(0.).round()}));
}
fn timeline(s: &State) -> El {
    let t = s.timeline();
    let scale = s.zoom / 20.;
    let span = (num(&t["durationMs"]) + 4000.).max(16000.);
    let width = (span as f32 * scale).max(900.);
    let mut lanes = col().w(width).gap(2.);
    let mut ruler = el()
        .key("ruler")
        .w(width)
        .h(28.)
        .on_drag(|s: &mut State, d: &mut Drag, _| {
            scrub(s, d);
        });
    let tick = if s.zoom < 0.6 {
        5000
    } else if s.zoom > 2. {
        500
    } else {
        2000
    };
    for ms in (0..span as usize).step_by(tick) {
        ruler = ruler.child(muted(clock(ms as f64)).absolute(ms as f32 * scale, 4.));
    }
    lanes = lanes.child(ruler);
    for (index, track) in arr(&t["tracks"]).iter().enumerate() {
        let tid = string(&track["id"]);
        let mut lane = el()
            .key(format!("lane-{tid}"))
            .w(width)
            .h(54.)
            .on_drag(|s: &mut State, d: &mut Drag, _| scrub(s, d))
            .fill(color(if index % 2 == 0 { "#151515" } else { "#1b1b1b" }));
        for c in arr(&t["clips"]).iter().filter(|c| c["trackId"] == tid) {
            let id = string(&c["id"]);
            let start = num(&c["timelineStartMs"]);
            let duration = num(&c["durationMs"]);
            let source_in = num(&c["sourceInMs"]);
            let source_out = num(&c["sourceOutMs"]);
            let speed = num(&c["speed"]);
            let dragging = s.drag.as_ref().map(|d| *d == id).unwrap_or(false);
            let shift = if dragging && s.drag_mode != "TRIM_OUT" {
                s.ghost
            } else {
                0.
            };
            let delta = if !dragging || s.drag_mode == "move" {
                0.
            } else if s.drag_mode == "TRIM_IN" {
                -s.ghost
            } else {
                s.ghost
            };
            let x = ((start + shift).max(0.) as f32 * scale).max(0.);
            let w = ((duration + delta) as f32 * scale).max(18.);
            let selected = t["selectedClipId"] == id;
            let ai = arr(&t["lastAgentBatch"]).contains(&json!(id));
            let asset = arr(&t["assets"])
                .into_iter()
                .find(|a| a["id"] == c["assetId"]);
            let title = asset
                .as_ref()
                .map(|a| name(a["path"].as_str().unwrap_or("Clip")))
                .unwrap_or(id.clone());
            let body = id.clone();
            let press = id.clone();
            let left = id.clone();
            let right = id.clone();
            let mut clip = el()
                .key(format!("clip-{id}"))
                .role("button")
                .label(format!("Clip {title}"))
                .focusable(true)
                .absolute(x, 4.)
                .size(w, 46.)
                .radius(2.)
                .clip_rounded(2.)
                .fill(color(if tid == "A1" {
                    "#292929"
                } else if tid == "V2" {
                    "#353535"
                } else {
                    "#303030"
                }))
                .border(
                    if selected { 2. } else { 1. },
                    color(if ai {
                        "#ffffff"
                    } else if selected {
                        "#eeeeee"
                    } else {
                        "#575757"
                    }),
                )
                .cursor(if dragging{Cursor::Grabbing}else{Cursor::Grab})
                .help("Drag to move. Drag the bright edges to trim. Pull up/down to change video track.")
                .on_press(move |s: &mut State, _: &mut Tx| {
                    s.send(json!({"action":"select","clipId":press}))
                })
                .on_drag(move |s: &mut State, d: &mut Drag, _| {
                    drag_clip(s, d, &body, "move", start, 0., speed)
                })
                .child(
                    label(format!("{}{}", if ai { "[AI] " } else { "" }, title)).absolute(12., 3.),
                )
                .child(
                    el().key(format!("trim-left-{id}"))
                        .absolute(0., 0.)
                        .size(10., 46.).cursor(Cursor::ResizeEw)
                        .fill(color("#eeeeee").alpha(0.5))
                        .on_drag(move |s: &mut State, d: &mut Drag, _| {
                            drag_clip(s, d, &left, "TRIM_IN", start, source_in, speed)
                        }),
                )
                .child(
                    el().key(format!("trim-right-{id}"))
                        .absolute((w - 10.).max(10.), 0.)
                        .size(10., 46.).cursor(Cursor::ResizeEw)
                        .fill(color("#eeeeee").alpha(0.5))
                        .on_drag(move |s: &mut State, d: &mut Drag, _| {
                            drag_clip(s, d, &right, "TRIM_OUT", start, source_out, speed)
                        }),
                );
            if let Some(asset) = asset {
                if tid != "A1" {
                    let count = ((w - 20.) / 58.).floor().clamp(0., 30.) as usize;
                    for i in 0..count {
                        let source =
                            source_in + (source_out - source_in) * (i as f64 + 0.5) / count as f64;
                        let sample = ((source / num(&asset["durationMs"]).max(1.) * 3.).floor()
                            as usize)
                            .min(2);
                        if let Some(pixels) =
                            s.thumb.get(&format!("{}-{sample}", string(&asset["id"])))
                        {
                            clip = clip.child(
                                el().absolute(10. + i as f32 * 58., 22.)
                                    .size(56., 22.)
                                    .pixels(pixels),
                            );
                        }
                    }
                }
                let peaks = arr(&asset["peaks"]);
                let count = ((w / 4.).floor() as usize).clamp(1, 300);
                if !peaks.is_empty() {
                    for i in 0..count {
                        let source = source_in + (source_out - source_in) * i as f64 / count as f64;
                        let index = ((source / num(&asset["durationMs"]).max(1.))
                            * peaks.len() as f64) as usize;
                        let peak =
                            peaks.get(index.min(peaks.len() - 1)).map(num).unwrap_or(0.) as f32;
                        clip = clip.child(
                            el().absolute(
                                9. + i as f32 * (w - 18.).max(1.) / count as f32,
                                43. - peak * 13.,
                            )
                            .size(2., (peak * 13.).max(1.))
                            .fill(color("#bfbfbf").alpha(0.6)),
                        );
                    }
                }
            }
            if dragging && s.drag_mode == "move" && s.drag_track != tid {
                clip = clip
                    .border(2., color("#ffffff"))
                    .child(label(format!("-> {}", s.drag_track)).absolute(10., 22.));
            }
            lane = lane.child(clip);
        }
        if tid == "T1" {
            for c in arr(&t["captions"]) {
                let cp = c.clone();
                let ai = arr(&t["lastAgentBatch"]).contains(&c["id"]);
                lane = lane.child(
                    button(
                        format!("caption-{}", string(&c["id"])),
                        format!("{}{}", if ai { "[AI] " } else { "" }, string(&c["text"])),
                        move |s, _| s.caption_open(Some(&cp)),
                    )
                    .absolute(num(&c["startMs"]) as f32 * scale, 4.)
                    .size(
                        ((num(&c["endMs"]) - num(&c["startMs"])) as f32 * scale).max(24.),
                        46.,
                    )
                    .fill(color("#393939")),
                );
            }
        }
        lanes = lanes.child(lane);
    }
    lanes = lanes.child(
        el().absolute(num(&t["playheadMs"]) as f32 * scale, 0.)
            .size(1., 252.)
            .fill(color("#ffffff")),
    );
    if let Some(at) = s.snap_at {
        lanes = lanes.child(
            el().key("snap-guide")
                .absolute(at as f32 * scale, 0.)
                .size(1., 252.)
                .fill(color("#aaaaaa")),
        );
    }
    let mut heads = col().w(100.).gap(2.).child(muted("TRACKS").h(28.));
    for track in arr(&t["tracks"]) {
        let id = string(&track["id"]);
        let mute = id.clone();
        let lock = id.clone();
        let m = track["muted"] == true;
        let l = track["locked"] == true;
        heads = heads.child(
            row()
                .h(54.)
                .gap(3.)
                .center_y()
                .child(label(id))
                .child(
                    button(
                        format!("mute-{mute}"),
                        if m { "M" } else { "♪" },
                        move |s, _| {
                            s.edit(json!({"type":"UPDATE_TRACK","trackId":mute,"muted":!m}))
                        },
                    )
                    .px(5.),
                )
                .child(
                    button(
                        format!("lock-{lock}"),
                        if l { "L" } else { "◇" },
                        move |s, _| {
                            s.edit(json!({"type":"UPDATE_TRACK","trackId":lock,"locked":!l}))
                        },
                    )
                    .px(5.),
                ),
        );
    }
    let mut tools = row()
        .gap(8.)
        .center_y()
        .child(label("TIMELINE"))
        .child(button("split", "Split at playhead", |s, _| s.split()))
        .child(button("timeline-minus", "−", |s, _| {
            s.zoom = (s.zoom / 1.4).max(0.1)
        }))
        .child(button("timeline-plus", "+", |s, _| {
            s.zoom = (s.zoom * 1.4).min(10.)
        }))
        .child(button("timeline-fit", "Fit", |s, _| {
            s.zoom = (800. / ((num(&s.timeline()["durationMs"]) + 2000.).max(16000.) / 20.)) as f32;
        }))
        .child(button(
            "snap",
            if s.snap { "Snap on" } else { "Snap off" },
            |s, _| s.snap = !s.snap,
        ))
        .child(button("delete", "Delete", |s, _| {
            if let Some(c) = s.selected() {
                s.edit(json!({"type":"DELETE_CLIP","clipId":c["id"]}));
            }
        }));
    if !arr(&t["lastAgentBatch"]).is_empty() {
        tools = tools
            .child(button("accept-agent", "Accept AI", |s, _| {
                s.edit(json!({"type":"ACCEPT_AGENT_BATCH"}))
            }))
            .child(button("reject-agent", "Undo AI batch", |s, _| {
                s.edit(json!({"type":"REJECT_AGENT_BATCH"}))
            }));
    }
    col()
        .h(318.)
        .padding(14.)
        .gap(10.)
        .fill(color("#101010"))
        .child(tools)
        .child(
            row()
                .grow(1.)
                .min_h(0.)
                .child(heads)
                .child(el().grow(1.).min_w(0.).h(254.).scroll_x().child(lanes)),
        )
}
fn field(key: &str, title: &str, value: &TextEdit, edit: fn(&mut State) -> &mut TextEdit) -> El {
    col().gap(5.).child(muted(title)).child(
        text_input(value, type_::BODY)
            .key(key)
            .label(title)
            .color(color("#eeeeee"))
            .h(38.)
            .px(10.)
            .fill(color("#111111"))
            .radius(5.)
            .on_edit(edit),
    )
}
fn overlay(s: &State) -> Option<El> {
    let approval = &s.data["approval"];
    let mut panel = col()
        .w(500.)
        .padding(24.)
        .gap(16.)
        .radius(12.)
        .fill(color("#1c1c1c"))
        .border(1., color("#444444"));
    if !approval.is_null() {
        let id = approval["id"].clone();
        let no = id.clone();
        panel = panel
            .child(
                text("Agent requests permission")
                    .font(type_::TITLE)
                    .color(color("#eeeeee")),
            )
            .child(label(string(&approval["label"])))
            .child(
                row()
                    .gap(8.)
                    .child(button("deny", "Deny", move |s, _| {
                        s.send(json!({"action":"deny","timeMs":no}))
                    }))
                    .child(primary("approve", "Approve", move |s, _| {
                        s.send(json!({"action":"approve","timeMs":id}))
                    })),
            );
    } else {
        match s.modal.as_str() {
            "caption" => {
                panel = panel
                    .child(label("CAPTION"))
                    .child(field("caption-text", "Text", &s.caption, |s| {
                        &mut s.caption
                    }))
                    .child(
                        row()
                            .gap(12.)
                            .child(field(
                                "caption-start",
                                "Start (seconds or mm:ss)",
                                &s.start,
                                |s| &mut s.start,
                            ))
                            .child(field(
                                "caption-end",
                                "End (seconds or mm:ss)",
                                &s.end,
                                |s| &mut s.end,
                            )),
                    )
                    .child(
                        row().gap(5.).children(
                            ["bold-box", "minimal", "accent-highlight"]
                                .into_iter()
                                .map(|style| {
                                    button(
                                        format!("style-{style}"),
                                        format!(
                                            "{}{}",
                                            if s.caption_style == style { "✓ " } else { "" },
                                            style
                                        ),
                                        move |s, _| s.caption_style = style.into(),
                                    )
                                }),
                        ),
                    )
                    .child(
                        row()
                            .gap(5.)
                            .children(["top", "center", "bottom"].into_iter().map(|p| {
                                button(
                                    format!("position-{p}"),
                                    format!(
                                        "{}{}",
                                        if s.caption_position == p { "✓ " } else { "" },
                                        p
                                    ),
                                    move |s, _| s.caption_position = p.into(),
                                )
                            })),
                    )
                    .child(
                        row()
                            .gap(8.)
                            .child(button("cancel", "Cancel", |s, _| s.modal.clear()))
                            .child(primary("caption-save", "Save caption", |s, _| {
                                s.caption_save()
                            })),
                    );
                if !s.caption_id.is_empty() {
                    panel = panel.child(button("caption-delete", "Delete caption", |s, _| {
                        s.edit(json!({"type":"DELETE_CAPTION","id":s.caption_id}));
                        s.modal.clear();
                    }));
                }
            }
            "export" => {
                panel=panel.child(label("EXPORT / MP4"))
                    .child(muted(s.pending_path.clone().unwrap_or_default()))
                    .child(muted("Framing"))
                    .child(row().gap(8.).children([("16:9","Landscape"),("9:16","Vertical")].into_iter().map(|(aspect,title)|button(format!("export-{aspect}"),format!("{} {title}",if s.export_aspect==aspect{"[x]"}else{"[ ]"}),move|s,_|s.export_aspect=aspect.into()))))
                    .child(muted("Encoder"))
                    .child(row().gap(8.).children([("auto","Fast / GPU"),("software","Compatible / CPU")].into_iter().map(|(preset,title)|button(format!("preset-{preset}"),format!("{} {title}",if s.export_preset==preset{"[x]"}else{"[ ]"}),move|s,_|s.export_preset=preset.into()))))
                    .child(muted("Uses project resolution and frame rate. The chosen file may be replaced."))
                    .child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal.clear())).child(primary("export-confirm","Render video",|s,_|{if let Some(p)=s.pending_path.take(){s.send(json!({"action":"export","path":p,"overwrite":true,"args":{"aspect":s.export_aspect,"preset":s.export_preset}}));}s.modal.clear();})));
            }
            "open" => {
                panel = panel
                    .child(label("Open project in another window?"))
                    .child(muted("This window and its edits stay open."))
                    .child(button("open-confirm", "Open project", |s, _| {
                        if let Some(p) = s.pending_path.take() {
                            match std::process::Command::new(std::env::current_exe().unwrap())
                                .args(["--project", &p])
                                .spawn()
                            {
                                Ok(_) => s.modal.clear(),
                                Err(e) => s.error = e.to_string(),
                            }
                        }
                    }))
                    .child(button("cancel", "Cancel", |s, _| s.modal.clear()))
            }
            "quit" => {
                panel = panel
                    .child(label("Save your changes before closing?"))
                    .child(
                        row()
                            .gap(8.)
                            .child(button("cancel", "Keep editing", |s, _| s.modal.clear()))
                            .child(button("discard", "Discard & close", |s, tx| {
                                s.send(json!({"action":"close","discard":true}));
                                tx.close_window()
                            }))
                            .child(primary("save-close", "Save & close", |s, tx| {
                                s.close_after_save = true;
                                save(s, tx);
                            })),
                    )
            }
            _ => return None,
        }
    }
    if !s.error.is_empty() {
        panel = panel.child(
            text(s.error.clone())
                .font(type_::LABEL.mono())
                .color(color("#dddddd")),
        );
    }
    Some(
        el().key("modal")
            .absolute(0., 0.)
            .w_full()
            .h_full()
            .center()
            .fill(color("#000000").alpha(0.65))
            .modal_trap()
            .child(panel),
    )
}
fn view(s: &State, _: &mut Cx<State>) -> El {
    let status = if s.error.is_empty() {
        string(&s.timeline()["status"])
    } else {
        s.error.clone()
    };
    let mut root = col()
        .key("studio")
        .w_full()
        .h_full()
        .fill(color("#0b0b0b"))
        .child(header(s))
        .child(notices(s))
        .child(
            row()
                .grow(1.)
                .min_h(0.)
                .child(library(s))
                .child(viewer(s))
                .child(inspector(s)),
        )
        .child(timeline(s))
        .child(
            row()
                .h(28.)
                .px(16.)
                .center_y()
                .child(muted(status))
                .child(el().grow(1.))
                .child(muted("KINO / LOCAL / MCP")),
        )
        .on_drop_files(|s: &mut State, paths, _| {
            for p in paths {
                s.send(json!({"action":"import","path":p.to_string_lossy()}));
            }
        });
    if let Some(o) = overlay(s) {
        root = root.child(o);
    }
    root
}
fn demo(s: &mut State) {
    s.demo = true;
    s.data = json!({"canUndo":true,"timeline":{"name":"A new perspective","settings":{"width":1920,"height":1080,"fps":30,"aspect":"16:9"},"playheadMs":2400,"durationMs":12000,"selectedClipId":"clip_1","selectedTrackId":"V1","status":"Ready","tracks":[{"id":"V2"},{"id":"V1"},{"id":"A1"},{"id":"T1"}],"assets":[{"id":"a","path":"morning-walk.mp4","kind":"video","durationMs":7000,"hasAudio":false},{"id":"b","path":"city-details.mp4","kind":"video","durationMs":3000,"hasAudio":false},{"id":"c","path":"ambient.wav","kind":"audio","durationMs":12000,"hasAudio":true}],"clips":[{"id":"clip_1","assetId":"a","trackId":"V1","timelineStartMs":0,"durationMs":7000,"sourceInMs":0,"sourceOutMs":7000,"speed":1,"volume":1,"zoom":{"scale":1}},{"id":"clip_2","assetId":"b","trackId":"V2","timelineStartMs":4000,"durationMs":3000,"sourceInMs":0,"sourceOutMs":3000,"speed":1},{"id":"clip_3","assetId":"c","trackId":"A1","timelineStartMs":0,"durationMs":12000,"sourceInMs":0,"sourceOutMs":12000,"speed":1}],"captions":[{"id":"cap_1","startMs":1000,"endMs":4500,"text":"A new perspective.","style":"bold-box","position":"bottom"}],"lastAgentBatch":["clip_2"]}});
}
fn frame_time(s: &State, delta: f64) -> f64 {
    let fps = num(&s.timeline()["settings"]["fps"]).max(1.);
    (((num(&s.timeline()["playheadMs"]) * fps / 1000.).round() + delta).max(0.) * 1000. / fps)
        .round()
}
fn on_key(s: &mut State, k: &KeyEvent, tx: &mut Tx) -> bool {
    if !s.data["approval"].is_null() {
        return false;
    }
    if !s.modal.is_empty() {
        if k.key == Key::Escape {
            s.modal.clear();
            return true;
        }
        return false;
    }
    if k.is_command('s') {
        save(s, tx);
        return true;
    }
    if k.is_command('o') {
        open(s, tx);
        return true;
    }
    if k.is_command('i') {
        import(s, tx);
        return true;
    }
    if k.is_command('z') {
        s.edit(json!({"type":if k.mods.shift{"REDO"}else{"UNDO"}}));
        return true;
    }
    match &k.key {
        Key::Text(t) if t == " " => s.send(json!({"action":"play"})),
        Key::Text(t) if t == "s" => s.split(),
        Key::Text(t) if t == "n" => s.snap = !s.snap,
        Key::Text(t) if t == "+" || t == "=" => s.zoom = (s.zoom * 1.4).min(10.),
        Key::Text(t) if t == "-" => s.zoom = (s.zoom / 1.4).max(0.1),
        Key::Text(t) if t == "c" => s.caption_open(None),
        Key::Text(t) if t == "y" => s.edit(json!({"type":"ACCEPT_AGENT_BATCH"})),
        Key::Text(t) if t == "U" => s.edit(json!({"type":"REJECT_AGENT_BATCH"})),
        Key::Left => s.send(json!({"action":"seek","timeMs":frame_time(s,-1.)})),
        Key::Right => s.send(json!({"action":"seek","timeMs":frame_time(s,1.)})),
        Key::Delete => {
            if let Some(c) = s.selected() {
                s.edit(json!({"type":"DELETE_CLIP","clipId":c["id"]}));
            }
        }
        _ => return false,
    }
    true
}
fn main() {
    let spec = AppSpec {
        min_size: Some((1000., 600.)),
        setup: Some(setup),
        poll: Some(poll),
        scenes: &[("demo", demo)],
        ..AppSpec::new("Cheese Quesadilla", (1200., 660.), State::default, view)
    };
    App::new(spec)
        .on_key_capture(on_key)
        .on_close_request(|s, _| {
            if s.data["dirty"] == true {
                s.modal = "quit".into();
                CloseResponse::Defer
            } else {
                CloseResponse::Close
            }
        })
        .on_close(|s, _| {
            s.bridge.take();
        })
        .run();
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::{Env, Runtime};
    fn runtime() -> Runtime<State> {
        let mut s = State::default();
        demo(&mut s);
        let mut rt = Runtime::new(
            s,
            view,
            (1440., 900.),
            Env {
                system_dark: true,
                scale: 1.,
            },
        );
        rt.frame(0.);
        rt
    }
    fn click(rt: &mut Runtime<State>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("missing {key}"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(1. / 60.);
    }
    #[test]
    fn controls_send_existing_engine_commands() {
        let mut rt = runtime();
        click(&mut rt, "play");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "play");
        click(&mut rt, "split");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["type"],
            "SPLIT_AT_PLAYHEAD"
        );
        click(&mut rt, "accept-agent");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["type"],
            "ACCEPT_AGENT_BATCH"
        );
    }
    #[test]
    fn timeline_mouse_tools_toggle_snap_fit_and_delete() {
        let mut rt = runtime();
        assert!(rt.state.snap);
        click(&mut rt, "snap");
        assert!(!rt.state.snap);
        click(&mut rt, "snap");
        assert!(rt.state.snap);
        rt.state.zoom = 4.;
        click(&mut rt, "timeline-fit");
        assert!(rt.state.zoom < 4.);
        click(&mut rt, "delete");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["type"],
            "DELETE_CLIP"
        );
    }
    #[test]
    fn caption_editor_validates_and_uses_shared_command() {
        let mut rt = runtime();
        click(&mut rt, "add-caption");
        assert_eq!(rt.state.modal, "caption");
        rt.state.caption = TextEdit::new("A caption");
        rt.state.end = TextEdit::new("0");
        click(&mut rt, "caption-save");
        assert!(rt.state.sent.is_empty());
        rt.state.end = TextEdit::new("4.000");
        click(&mut rt, "caption-save");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["type"],
            "ADD_CAPTION"
        );
        assert!(rt.state.modal.is_empty());
    }
    #[test]
    fn drag_commits_one_move_and_trim_uses_source_time() {
        let mut rt = runtime();
        let (x, y) = rt.find("clip-clip_1").unwrap();
        rt.pointer_down(x, y);
        rt.frame(1. / 60.);
        rt.pointer_move(x + 50., y);
        rt.frame(1. / 60.);
        rt.pointer_up(x + 50., y);
        rt.frame(1. / 60.);
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["type"],
            "MOVE_CLIP"
        );
        assert_eq!(rt.state.sent.last().unwrap()["command"]["timeMs"], 1000.);
        rt.frame(1. / 60.);
        let (x, y) = rt.find("trim-right-clip_1").unwrap();
        rt.pointer_down(x, y);
        rt.frame(1. / 60.);
        rt.pointer_move(x - 25., y);
        rt.frame(1. / 60.);
        rt.pointer_up(x - 25., y);
        rt.frame(1. / 60.);
        assert_eq!(rt.state.sent.last().unwrap()["command"]["type"], "TRIM_OUT");
        assert_eq!(rt.state.sent.last().unwrap()["command"]["sourceMs"], 6500.);
    }
    #[test]
    fn approval_is_a_modal_with_explicit_request_id() {
        let mut rt = runtime();
        rt.state.data["approval"] = json!({"id":42,"label":"Export video"});
        rt.invalidate();
        rt.frame(1. / 60.);
        click(&mut rt, "approve");
        assert_eq!(
            rt.state.sent.last().unwrap(),
            &json!({"action":"approve","timeMs":42})
        );
    }
    #[test]
    fn compact_window_keeps_all_tracks_and_export_visible() {
        let mut s = State::default();
        demo(&mut s);
        let mut rt = Runtime::new(
            s,
            view,
            (1200., 660.),
            Env {
                system_dark: true,
                scale: 1.,
            },
        );
        rt.frame(0.);
        for key in ["lane-V2", "lane-V1", "lane-A1", "lane-T1", "export"] {
            let (r, _) = rt.presented(key).unwrap();
            assert!(
                r[1] >= 0. && r[1] + r[3] <= 660.,
                "{key} outside window: {r:?}"
            );
            assert!(r[0] + r[2] <= 1200., "{key} outside width: {r:?}");
        }
    }
    #[test]
    fn frame_stepping_stays_on_fps_grid() {
        let mut s = State::default();
        demo(&mut s);
        s.data["timeline"]["settings"]["fps"] = json!(24);
        s.data["timeline"]["playheadMs"] = json!(0);
        for _ in 0..24 {
            s.data["timeline"]["playheadMs"] = json!(frame_time(&s, 1.));
        }
        assert_eq!(s.timeline()["playheadMs"], 1000.);
    }
    #[test]
    fn snapping_matches_both_edges_and_can_be_disabled() {
        let mut s = State::default();
        demo(&mut s);
        // clip_2 begins at 4000: a 1000ms clip should snap its trailing edge there.
        let (at, guide) = snap_time(&s, "clip_1", 3070., 1000.);
        assert_eq!(at, 3000.);
        assert_eq!(guide, Some(4000.));
        s.snap = false;
        let (at, guide) = snap_time(&s, "clip_1", 3070., 1000.);
        assert!(at > 3000.);
        assert!(guide.is_none());
    }
    #[test]
    fn dragging_between_video_tracks_commits_once() {
        let mut rt = runtime();
        let (x, y) = rt.find("clip-clip_1").unwrap();
        rt.pointer_down(x, y);
        rt.frame(1. / 60.);
        rt.pointer_move(x + 25., y - 56.);
        rt.frame(1. / 60.);
        rt.pointer_up(x + 25., y - 56.);
        rt.frame(1. / 60.);
        let commands = rt
            .state
            .sent
            .iter()
            .filter(|m| m["command"]["type"] == "MOVE_CLIP")
            .collect::<Vec<_>>();
        assert_eq!(commands.len(), 1);
        assert_eq!(commands[0]["command"]["trackId"], "V2");
    }
    #[test]
    fn volume_gesture_creates_one_undoable_edit() {
        let mut rt = runtime();
        let (x, y) = rt.find("volume-slider").expect("visible volume slider");
        rt.pointer_down(x, y);
        rt.frame(1. / 60.);
        rt.pointer_move(x + 20., y);
        rt.frame(1. / 60.);
        rt.pointer_up(x + 20., y);
        rt.frame(1. / 60.);
        let commands = rt
            .state
            .sent
            .iter()
            .filter(|m| m["command"]["type"] == "UPDATE_CLIP_PROPS")
            .collect::<Vec<_>>();
        assert_eq!(commands.len(), 1);
        let volume = num(&commands[0]["command"]["props"]["volume"]);
        assert!(volume > 1. && volume <= 2.);
    }
    #[test]
    fn caption_times_accept_seconds_and_timecodes() {
        assert_eq!(parse_time("1:02.250"), Some(62250));
        assert_eq!(parse_time("2.5"), Some(2500));
        assert!(parse_time("NaN").is_none());
        assert!(parse_time("-1").is_none());
        assert!(parse_time("1:99").is_none());
    }
    #[test]
    fn export_uses_the_selected_framing_and_encoder() {
        let mut rt = runtime();
        rt.state.modal = "export".into();
        rt.state.pending_path = Some("test.mp4".into());
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "export-9:16");
        click(&mut rt, "preset-software");
        click(&mut rt, "export-confirm");
        let command = rt.state.sent.last().unwrap();
        assert_eq!(command["args"]["aspect"], "9:16");
        assert_eq!(command["args"]["preset"], "software");
        assert_eq!(command["action"], "export");
    }
    #[test]
    fn recovery_and_failed_export_have_clickable_actions() {
        let mut rt = runtime();
        rt.state.data["recovery"] = json!({"savedAt":"Today"});
        rt.state.data["jobs"] =
            json!([{"action":"export_video","status":"failed","result":"Encoder failed"}]);
        rt.state.data["canRetryExport"] = json!(true);
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "recover");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "recover");
        click(&mut rt, "retry-export");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "retry_export");
    }
}
