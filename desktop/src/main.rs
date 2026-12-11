#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod bridge;
mod icons;
mod layers;
mod finishing;
#[allow(dead_code)]
#[path="../../vendor/kino/src/effects.rs"]
mod effects;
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
    caption_reset_position: bool,
    caption_language: String,
    hidden_jobs: Vec<u64>,
    zoom: f32,
    selection: Vec<String>,
    clip_down: Option<String>,
    caption_drag: Option<(String, f64, f64)>,
    selected_caption: String,
    layer_drag: Option<(String, Value, bool)>,
    layer_ghost: Option<Value>,
    hit_rects: HashMap<String, [f32; 4]>,
    library_drag: String,
    drag_point: [f32; 2],
    safe_areas: bool,
    project_name: TextEdit,
    project_aspect: String,
    project_fps: String,
    caption_font: TextEdit,
    caption_width: TextEdit,
    caption_query: TextEdit,
    preset_name: TextEdit,
    marker_name: TextEdit,
    marker_time: TextEdit,
    marker_id: String,
    clip_label: TextEdit,
    attribute_groups: Vec<String>,

    finishing: finishing::Draft,
    snap: bool,
    snap_at: Option<f64>,
    drag_mode: String,
    drag_track: String,
    thumb: HashMap<String, Pixels>,
    export_aspect: String,
    export_preset: String,
    export_resolution: String,
    export_fps: String,
    export_quality: String,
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
            caption_reset_position: false,
            caption_language: "auto".into(),
            hidden_jobs: vec![],
            zoom: 1.,
            selection: vec![],
            clip_down: None,
            caption_drag: None,
            selected_caption: String::new(),
            layer_drag: None,
            layer_ghost: None,
            hit_rects: HashMap::new(),
            library_drag: String::new(),
            drag_point: [0., 0.],
            safe_areas: true,
            project_name: TextEdit::new("Untitled"),
            project_aspect: "auto".into(),
            project_fps: "30".into(),
            caption_font: TextEdit::new("59"),
            caption_width: TextEdit::new("80"),
            caption_query: TextEdit::new(""),
            preset_name: TextEdit::new("My captions"),
            marker_name: TextEdit::new("Marker"),
            marker_time: TextEdit::new("0"),
            marker_id: String::new(),
            clip_label: TextEdit::new(""),
            attribute_groups: vec![
                "transform".into(),
                "animation".into(),
                "colour".into(),
                "audio".into(),
            ],
            finishing: finishing::Draft::default(),
            snap: true,
            snap_at: None,
            drag_mode: String::new(),
            drag_track: String::new(),
            thumb: HashMap::new(),
            export_aspect: "16:9".into(),
            export_preset: "auto".into(),
            export_resolution: "project".into(),
            export_fps: "project".into(),
            export_quality: "standard".into(),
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
        self.caption_reset_position = false;
        self.selected_caption = c.map(|v| string(&v["id"])).unwrap_or_default();
        self.caption_font = TextEdit::new(
            c.map(|v| layers::number(&v["fontSize"], 59.4).round().to_string())
                .unwrap_or("59".into()),
        );
        self.caption_width = TextEdit::new(
            c.map(|v| {
                (layers::number(&v["maxWidth"], 0.8) * 100.)
                    .round()
                    .to_string()
            })
            .unwrap_or("80".into()),
        );
        self.caption_position = c.map(|x| string(&x["position"])).unwrap_or("bottom".into());
        self.modal = "caption".into();
    }
    fn caption_save(&mut self) {
        match (parse_time(&self.start.text), parse_time(&self.end.text)) {
            (Some(a), Some(b)) if b > a && !self.caption.text.trim().is_empty() => {
                let Ok(font) = self.caption_font.text.parse::<f64>() else {
                    self.error = "Enter a valid font size".into();
                    return;
                };
                let Ok(width) = self.caption_width.text.parse::<f64>() else {
                    self.error = "Enter a valid text width".into();
                    return;
                };
                if !font.is_finite()
                    || !(8.0..=300.).contains(&font)
                    || !width.is_finite()
                    || !(10.0..=100.).contains(&width)
                {
                    self.error = "Use font size 8–300 and width 10–100%".into();
                    return;
                }
                let mut props = json!({"fontSize":font,"maxWidth":width/100.,"startMs":a,"endMs":b,"text":self.caption.text,"style":self.caption_style,"position":self.caption_position});
                if self.caption_reset_position {
                    let r = layers::text_rect(&props, &self.timeline()["settings"]);
                    props["x"] = json!(0.5);
                    props["y"] = json!(r.y);
                }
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
            let legacy = std::env::current_dir()
                .unwrap_or_default()
                .join("project.splice.json");
            if legacy.is_file() {
                return legacy.to_string_lossy().into();
            }
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let root = std::env::var_os("CQ_SETTINGS_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| {
                    std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
                        .join("cheese-quesadilla")
                });
            root.join("drafts")
                .join(stamp.to_string())
                .join("Untitled.splice.json")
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
    let (state, frame, error, thumbnails, open_project) = {
        let mut i = b.inbox.lock().unwrap();
        (
            i.state.take(),
            i.frame.take(),
            i.error.take(),
            std::mem::take(&mut i.thumbnails),
            i.open_project.take(),
        )
    };
    if let Some(path) = open_project {
        open_window(s, &path);
    }
    let changed = state.is_some() || frame.is_some() || error.is_some() || !thumbnails.is_empty();
    for (key, (w, h, data)) in thumbnails {
        let pixels = s.thumb.entry(key).or_insert_with(Pixels::new);
        pixels.set(w, h, data);
    }
    if let Some(v) = state {
        if let Some(ids) = v["selectedClipIds"].as_array() {
            s.selection = ids
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect();
        }
        if !s.selected_caption.is_empty()
            && !arr(&v["timeline"]["captions"])
                .iter()
                .any(|c| c["id"] == s.selected_caption)
        {
            s.selected_caption.clear();
        }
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
fn open_window(s: &mut State, path: &str) {
    if s.demo {
        s.sent.push(json!({"action":"open_window","path":path}));
        return;
    }
    match std::env::current_exe().and_then(|exe| {
        std::process::Command::new(exe)
            .args(["--project", path])
            .spawn()
    }) {
        Ok(_) => {}
        Err(e) => s.error = e.to_string(),
    }
}
fn new_project_file(_: &mut State, tx: &mut Tx) {
    tx.save_file(FileDialogOptions{title:"Create project".into(),file_name:Some("Untitled.splice.json".into()),directory:std::env::var_os("USERPROFILE").map(|p|std::path::PathBuf::from(p).join("Documents")),filters:vec![("Video project".into(),vec!["json".into()])],..Default::default()},|s:&mut State,r,_|match r{
        Ok(Some(path))=>{s.send(json!({"action":"new_project","path":path.to_string_lossy(),"name":s.project_name.text,"aspect":s.project_aspect,"fps":s.project_fps.parse::<f64>().unwrap_or(30.)}));s.modal.clear();},Err(e)=>s.error=e.to_string(),_=>{}
    });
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
fn export_estimate(s: &State) -> String {
    let settings = &s.timeline()["settings"];
    let short = s
        .export_resolution
        .parse::<f64>()
        .unwrap_or(num(&settings["width"]).min(num(&settings["height"])));
    let fps = s.export_fps.parse::<f64>().unwrap_or(num(&settings["fps"]));
    let long = (short * 16. / 9. / 2.).round() * 2.;
    let (width, height) = if s.export_aspect == "9:16" {
        (short, long)
    } else {
        (long, short)
    };
    let rate = width
        * height
        * fps
        * if s.export_quality == "high" {
            0.12
        } else if s.export_quality == "standard" {
            0.08
        } else {
            0.04
        };
    let mb = (rate + 192000.) * num(&s.timeline()["durationMs"]) / 1000. / 8. / 1000000.;
    format!(
        "{width:.0} x {height:.0} / {fps} fps / estimated {:.0}-{:.0} MB (content dependent)",
        mb * 0.5,
        mb * 1.5
    )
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
    let mut notices = col().w_full().gap(1.).shrink_by(0.);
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
    if let Some(job) = arr(&s.data["jobs"]).iter().rev().find(|j| {
        j["action"] == "export_video" && !s.hidden_jobs.contains(&j["id"].as_u64().unwrap_or(0))
    }) {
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
            } else if state == "cancelled" {
                "[ - ] Export cancelled".into()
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
        if (state == "failed" || state == "cancelled") && s.data["canRetryExport"] == true {
            banner = banner.child(button("retry-export", "Retry export", |s, _| {
                s.send(json!({"action":"retry_export"}))
            }));
        }
        if state == "running" {
            banner = banner.child(button("cancel-export", "Cancel export", |s, _| {
                s.send(json!({"action":"cancel_export"}))
            }));
        }
        if state != "running" {
            let id = job["id"].as_u64().unwrap_or(0);
            banner = banner.child(button("dismiss-export", "Dismiss", move |s, _| {
                s.hidden_jobs.push(id)
            }));
        }
        notices = notices.child(banner);
    }
    if let Some(job) = arr(&s.data["jobs"]).iter().rev().find(|j| {
        j["action"] == "auto_caption" && !s.hidden_jobs.contains(&j["id"].as_u64().unwrap_or(0))
    }) {
        let running = job["status"] == "running";
        let mut banner = row()
            .h(42.)
            .px(16.)
            .gap(10.)
            .center_y()
            .fill(color("#252525"))
            .child(label(if running {
                format!("Local captions / {:.0}%", num(&s.data["captionProgress"]))
            } else {
                format!("Captions / {}", string(&job["status"]))
            }))
            .child(muted(string(&job["result"])).grow(1.));
        if running {
            banner = banner.child(button("cancel-captions", "Cancel", |s, _| {
                s.send(json!({"action":"cancel_captions"}))
            }));
        } else {
            let id = job["id"].as_u64().unwrap_or(0);
            banner = banner.child(button("dismiss-captions", "Dismiss", move |s, _| {
                s.hidden_jobs.push(id)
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
    let mut height=0.;
    if !string(&s.data["previewError"]).is_empty()&&arr(&s.data["missingAssets"]).is_empty(){height+=43.;}
    if !s.data["recovery"].is_null(){height+=41.;}
    if !arr(&s.data["missingAssets"]).is_empty(){height+=41.;}
    for action in ["export_video","auto_caption"]{if arr(&s.data["jobs"]).iter().rev().any(|j|j["action"]==action&&!s.hidden_jobs.contains(&j["id"].as_u64().unwrap_or(0))){height+=43.;}}
    if !s.error.is_empty(){height+=45.;}
    notices.h(height).min_h(height)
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
        .child(button("project-settings", "Project", |s, _| {
            s.project_name = TextEdit::new(string(&s.timeline()["name"]));
            s.project_aspect = string(&s.timeline()["settings"]["aspect"]);
            s.project_fps = layers::number(&s.timeline()["settings"]["fps"], 30.).to_string();
            s.modal = "project".into();
        }))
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
        let dragged = id.clone();
        let mut card = col().gap(6.).padding(8.).w_full().fill(color("#202020")).radius(3.)
            .hover(color("#292929")).focusable(true).key(format!("asset-{id}")).role("button").label(format!("Place {} at playhead",name(a["path"].as_str().unwrap_or("Media"))))
            .cursor(Cursor::Pointer).on_press(move |s: &mut State,_: &mut Tx| s.edit(json!({"type":"ADD_CLIP","assetId":place,"trackId":if audio{"A1"}else{"V1"},"timelineStartMs":s.timeline()["playheadMs"]})))
            .on_drag(move|s:&mut State,d:&mut Drag,_|library_gesture(s,d,&dragged));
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
                if audio {
                    "AUDIO"
                } else if a["kind"] == "image" {
                    "IMAGE"
                } else {
                    "VIDEO"
                },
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
        .padding(10.)
        .gap(8.)
        .fill(color("#141414"))
        .child(label("MEDIA LIBRARY"))
        .child(
            row()
                .gap(6.)
                .child(button("new-project", "New", |s, _| {
                    s.project_name = TextEdit::new("Untitled");
                    s.project_aspect = "auto".into();
                    s.project_fps = "30".into();
                    s.modal = "new-project".into();
                }).px(8.))
                .child(button("recent-projects", "Recent", |s, _| {
                    s.modal = "recent".into()
                }).px(8.))
                .child(button("captions-browser","Captions",|s,_|s.modal="captions-browser".into()).px(8.)),
        )
        .child(muted(format!(
            "{} assets · drag or click",
            arr(&s.timeline()["assets"]).len()
        )))
        .child(
            el().key("media-scroll").grow(1.)
                .min_h(0.)
                .w_full()
                .scroll(Default::default())
                .child(list),
        )
        .child(if arr(&s.timeline()["assets"]).is_empty(){muted("[ + ] Drop video / audio / images / SRT")}else{el()})
        .child(if arr(&s.timeline()["assets"]).is_empty(){button("library-import", "Browse files…", import)}else{el()})
        .child(if s.data["preparingPreview"]==true||s.data["preparationStopped"]==true {button("proxy-control",if s.data["preparingPreview"]==true{"Cancel preparation"}else{"Resume preparation"},|s,_|s.send(json!({"action":if s.data["preparingPreview"]==true{"cancel_preparation"}else{"prepare_preview"}})))}else{el()})
}
fn adjust_layer(s: &mut State, field: &str, delta: f64) {
    if let Some(c) = s.selected() {
        let at = num(&s.timeline()["playheadMs"]);
        let mut pose = layers::pose(&c, at);
        let value = num(&pose[field]) + delta;
        pose[field] = json!(if field == "scale" {
            value.clamp(0.01, 8.)
        } else if field == "opacity" {
            value.clamp(0., 1.)
        } else {
            value
        });
        s.edit(layers::command(&c, at, pose, false));
    }
}
fn preview_gesture(s: &mut State, d: &mut Drag) {
    let at = num(&s.timeline()["playheadMs"]);
    let nx = d.x as f64 / d.w.max(1.) as f64;
    let ny = d.y as f64 / d.h.max(1.) as f64;
    if d.phase == Phase::Down {
        s.layer_drag = None;
        s.layer_ghost = None;
        let t = s.timeline();
        let mut hit: Option<(String, Value, layers::Rect)> = None;
        if !arr(&t["tracks"])
            .iter()
            .any(|t| t["id"] == "T1" && (t["muted"] == true || t["locked"] == true))
        {
            for c in arr(&t["captions"]).iter().rev() {
                if at < num(&c["startMs"]) || at >= num(&c["endMs"]) {
                    continue;
                }
                let r = layers::text_rect_at(c, &t["settings"], at);
                if r.contains(nx, ny, d.w as f64, d.h as f64) {
                    hit = Some((
                        string(&c["id"]),
                        json!({"kind":"text","entity":c,"pose":{"x":layers::text_rect(c,&t["settings"]).x,"y":layers::text_rect(c,&t["settings"]).y,"fontSize":layers::number(&c["fontSize"],59.4),"maxWidth":layers::number(&c["maxWidth"],0.8)}}),
                        r,
                    ));
                    break;
                }
            }
        }
        if hit.is_none() {
            'tracks: for track in arr(&t["tracks"]) {
                if track["muted"] == true
                    || track["locked"] == true
                    || track["id"] == "T1"
                    || track["kind"] == "audio"
                {
                    continue;
                }
                let mut clips = arr(&t["clips"]);
                clips.sort_by(|a, b| {
                    num(&b["timelineStartMs"]).total_cmp(&num(&a["timelineStartMs"]))
                });
                for c in clips.iter().filter(|c| c["trackId"] == track["id"]) {
                    if at < num(&c["timelineStartMs"])
                        || at >= num(&c["timelineStartMs"]) + num(&c["durationMs"])
                    {
                        continue;
                    }
                    if let Some(asset) = arr(&t["assets"]).iter().find(|a| a["id"] == c["assetId"])
                    {
                        if asset["kind"] == "audio" {
                            continue;
                        }
                        let pose = layers::pose(c, at);
                        if num(&pose["opacity"]) <= 0. {
                            continue;
                        }
                        let r = layers::rect(c, asset, &t["settings"], at, None);
                        if r.contains(nx, ny, d.w as f64, d.h as f64) {
                            hit = Some((
                                string(&c["id"]),
                                json!({"kind":"clip","entity":c,"pose":pose}),
                                r,
                            ));
                            break 'tracks;
                        }
                    }
                }
            }
        }
        if let Some((id, mut base, r)) = hit {
            let resize = ((nx - (r.x + r.w / 2.)) * d.w as f64).abs() < 18.
                && ((ny - (r.y + r.h / 2.)) * d.h as f64).abs() < 18.;
            base["rect"] = json!({"w":r.w,"h":r.h});
            s.layer_ghost = Some(base["pose"].clone());
            if base["kind"] == "text" {
                s.selected_caption = id.clone();
                s.selection.clear();
                s.send(json!({"action":"select","clipId":""}));
            } else {
                s.selected_caption.clear();
                s.selection = vec![id.clone()];
                s.send(json!({"action":"select","clipId":id,"clipIds":s.selection}));
            }
            s.layer_drag = Some((id, base, resize));
        } else {
            s.selected_caption.clear();
            s.selection.clear();
            s.send(json!({"action":"select","clipId":""}));
        }
        return;
    }
    let Some((id, base, resize)) = s.layer_drag.clone() else {
        return;
    };
    if d.phase == Phase::Up && d.cancelled() {
        s.send(json!({"action":"cancel_preview"}));
        s.layer_drag = None;
        s.layer_ghost = None;
        return;
    }
    let moved = d.dx.abs() > 2. || d.dy.abs() > 2.;
    if moved {
        let mut pose = base["pose"].clone();
        let text = base["kind"] == "text";
        if resize {
            let factor = (1.
                + 0.5
                    * (d.dx as f64 / (num(&base["rect"]["w"]) * d.w as f64).max(1.)
                        + d.dy as f64 / (num(&base["rect"]["h"]) * d.h as f64).max(1.)))
            .max(0.01);
            let field = if text { "fontSize" } else { "scale" };
            pose[field] = json!(
                (num(&base["pose"][field]) * factor)
                    .clamp(if text { 8. } else { 0.01 }, if text { 300. } else { 8. })
            );
        } else {
            let mut x = num(&base["pose"]["x"]) + d.dx as f64 / d.w.max(1.) as f64;
            let mut y = num(&base["pose"]["y"]) + d.dy as f64 / d.h.max(1.) as f64;
            if s.snap {
                if (x - 0.5).abs() * (d.w as f64) < 8. {
                    x = 0.5;
                }
                if (y - 0.5).abs() * (d.h as f64) < 8. {
                    y = 0.5;
                }
            }
            pose["x"] = json!(x.clamp(if text { 0. } else { -2. }, if text { 1. } else { 3. }));
            pose["y"] = json!(y.clamp(if text { 0. } else { -2. }, if text { 1. } else { 3. }));
        }
        let command = if text {
            json!({"type":"UPDATE_CAPTION","id":id,"props":pose})
        } else {
            layers::command(&base["entity"], at, pose.clone(), false)
        };
        s.layer_ghost = Some(pose);
        s.send(json!({"action":"preview_edit","command":command}));
    }
    if d.phase == Phase::Up {
        if moved {
            s.send(json!({"action":"commit_preview"}));
        }
        s.layer_drag = None;
        s.layer_ghost = None;
    }
}
fn library_gesture(s: &mut State, d: &mut Drag, id: &str) {
    s.drag_point = d.window_point();
    match d.phase {
        Phase::Down => s.library_drag = id.into(),
        Phase::Move => {}
        Phase::Up => {
            if !d.cancelled() && (d.dx.abs() > 5. || d.dy.abs() > 5.) {
                let point = d.window_point();
                let viewport = s.hit_rects.get("timeline-viewport").copied();
                if viewport.is_some_and(|r| {
                    point[0] >= r[0]
                        && point[0] <= r[0] + r[2]
                        && point[1] >= r[1]
                        && point[1] <= r[1] + r[3]
                }) {
                    if let Some((key, r)) = s.hit_rects.iter().find(|(key, r)| {
                        key.starts_with("lane-") && point[1] >= r[1] && point[1] <= r[1] + r[3]
                    }) {
                        let track = key.trim_start_matches("lane-").to_string();
                        let time = ((point[0] - r[0]) * 20. / s.zoom).max(0.).round();
                        s.edit(json!({"type":"ADD_CLIP","assetId":id,"trackId":track,"timelineStartMs":time}));
                    }
                }
            }
            s.library_drag.clear();
        }
    }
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
        .fill(color("#080808"))
        .cursor(Cursor::Move)
        .on_layout(|s: &mut State, r| {
            s.hit_rects.insert("preview-image".into(), r);
        })
        .on_drag(|s: &mut State, d: &mut Drag, _| preview_gesture(s, d));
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
    let bounds = s
        .hit_rects
        .get("preview-image")
        .copied()
        .unwrap_or([0., 0., 480., 270.]);
    if s.safe_areas {
        image = image.child(
            el().absolute(bounds[2] * 0.1, bounds[3] * 0.1)
                .size(bounds[2] * 0.8, bounds[3] * 0.8)
                .border(1., color("#888888").alpha(0.3)),
        );
    }
    let selected_rect = if !s.selected_caption.is_empty() {
        arr(&t["captions"])
            .iter()
            .find(|c| {
                c["id"] == s.selected_caption
                    && num(&c["startMs"]) <= num(&t["playheadMs"])
                    && num(&c["endMs"]) > num(&t["playheadMs"])
            })
            .map(|c| {
                let mut c = c.clone();
                if let Some(p) = &s.layer_ghost {
                    c["x"] = p["x"].clone();
                    c["y"] = p["y"].clone();
                }
                layers::text_rect_at(&c, &t["settings"], num(&t["playheadMs"]))
            })
    } else {
        s.selected()
            .filter(|c| {
                num(&c["timelineStartMs"]) <= num(&t["playheadMs"])
                    && num(&c["timelineStartMs"]) + num(&c["durationMs"]) > num(&t["playheadMs"])
                    && !arr(&t["tracks"]).iter().any(|track| {
                        track["id"] == c["trackId"]
                            && (track["kind"] == "audio" || track["muted"] == true)
                    })
            })
            .and_then(|c| {
                arr(&t["assets"])
                    .iter()
                    .find(|a| a["id"] == c["assetId"])
                    .map(|a| {
                        layers::rect(
                            &c,
                            a,
                            &t["settings"],
                            num(&t["playheadMs"]),
                            s.layer_ghost.as_ref(),
                        )
                    })
            })
    };
    if let Some(r) = selected_rect {
        let (w, h) = (r.w as f32 * bounds[2], r.h as f32 * bounds[3]);
        image = image.child(
            el().absolute(
                (r.x as f32 - r.w as f32 / 2.) * bounds[2],
                (r.y as f32 - r.h as f32 / 2.) * bounds[3],
            )
            .size(w, h)
            .border(1., color("#eeeeee"))
            .child(
                el().absolute(w - 7., h - 7.)
                    .size(14., 14.)
                    .fill(color("#eeeeee")),
            ),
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
                .child(muted("PREVIEW / DRAG TO POSITION"))
                .child(el().grow(1.))
                .child(button(
                    "safe-areas",
                    if s.safe_areas {
                        "Guides on"
                    } else {
                        "Guides off"
                    },
                    |s, _| s.safe_areas = !s.safe_areas,
                ))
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
    if s.data["micActive"]==true||s.data["recording"]==true{content=content.child(button("recording-controls","Recording controls",|s,_|s.modal="voiceover".into()));}
    if let Some(c) = arr(&s.timeline()["captions"])
        .into_iter()
        .find(|c| c["id"] == s.selected_caption)
    {
        let cap = c.clone();
        let id = string(&c["id"]);
        content = content
            .child(label("TEXT LAYER"))
            .child(label(string(&c["text"])))
            .child(muted("Drag the text in Preview to place it."))
            .child(button(
                "edit-selected-caption",
                "Edit text & style",
                move |s, _| s.caption_open(Some(&cap)),
            ))
            .child(button("animate-text", "Animate layer", |s,_|finishing::open_animation(s)))
            .child(button("center-caption", "Center text", move |s, _| {
                s.edit(json!({"type":"UPDATE_CAPTION","id":id,"props":{"x":0.5,"y":0.5}}))
            }));
    } else if let Some(c) = s.selected() {
        let id = string(&c["id"]);
        let delete = id.clone();
        let detect = id.clone();
        let move_id = id.clone();
        let trim_in = id.clone();
        let trim_out = id.clone();
        let title = if let Some(label) = c["label"].as_str().filter(|v| !v.is_empty()) {
            label.to_string()
        } else {
            arr(&s.timeline()["assets"])
                .iter()
                .find(|a| a["id"] == c["assetId"])
                .map(|a| name(a["path"].as_str().unwrap_or("Clip")))
                .unwrap_or_else(|| "Clip".into())
        };
        content=content.child(label(title)).child(button("animate-layer","Animate layer",|s,_|finishing::open_animation(s))).child(row().gap(6.).child(button("rename-clip","Name",|s,_|{if let Some(c)=s.selected(){s.clip_label=TextEdit::new(string(&c["label"]));s.modal="rename-clip".into();}}).px(8.).help("Rename clip"))
.child(button("colour-controls","Colour",|s,_|s.modal="colour-controls".into()).px(8.))
.child(button("motion-controls","Keyframes",|s,_|s.modal="motion-controls".into()).px(8.))).child(muted(format!("{} — {}",clock(num(&c["timelineStartMs"])),clock(num(&c["timelineStartMs"])+num(&c["durationMs"])))))
 .child(row().gap(6.).child(button("speed-ramps","Speed ramp",|s,_|s.modal="speed-ramps".into()).px(8.)).child(button("mask-key","Mask / key",|s,_|s.modal="mask-key".into()).px(8.)))
 .child(button("audio-ducking","Music ducking",|s,_|s.modal="audio-ducking".into()))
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
            .child(muted("LAYER / DRAG IN PREVIEW"))
            .child(
                row()
                    .gap(6.)
                    .child(button("fit-contain", "Fit", |s, _| {
                        s.props(json!({"fit":"contain"}))
                    }))
                    .child(button("fit-cover", "Fill", |s, _| {
                        s.props(json!({"fit":"cover"}))
                    })),
            )
            .child(
                row()
                    .gap(6.)
                    .child(button("layer-smaller", "Size -", |s, _| {
                        adjust_layer(s, "scale", -0.1)
                    }))
                    .child(button("layer-bigger", "Size +", |s, _| {
                        adjust_layer(s, "scale", 0.1)
                    })),
            )
            .child(
                row()
                    .gap(6.)
                    .child(button("rotate-left", "Rotate -", |s, _| {
                        adjust_layer(s, "rotation", -15.)
                    }))
                    .child(button("rotate-right", "Rotate +", |s, _| {
                        adjust_layer(s, "rotation", 15.)
                    })),
            )
            .child(button("center-layer", "Center layer", |s, _| {
                if let Some(c) = s.selected() {
                    let mut pose = layers::pose(&c, num(&s.timeline()["playheadMs"]));
                    pose["x"] = json!(0.5);
                    pose["y"] = json!(0.5);
                    s.edit(layers::command(
                        &c,
                        num(&s.timeline()["playheadMs"]),
                        pose,
                        false,
                    ));
                }
            }))
            .child(button("add-keyframe", "Add keyframe here", |s, _| {
                if let Some(c) = s.selected() {
                    let at = num(&s.timeline()["playheadMs"]);
                    s.edit(layers::command(&c, at, layers::pose(&c, at), true));
                }
            }));
        content=content.child(button("detach-audio","Detach audio",|s,_|{detach_audio(s)}))
            .child(property("audio-fade-in","Audio fade in (ms)",num(&c["audioFadeInMs"]),250.,0.,num(&c["durationMs"]),"audioFadeInMs"))
            .child(property("audio-fade-out","Audio fade out (ms)",num(&c["audioFadeOutMs"]),250.,0.,num(&c["durationMs"]),"audioFadeOutMs"))
            .child(button("dissolve","Dissolve from previous clip",|s,_|{if let Some(c)=s.selected(){s.edit(json!({"type":"SET_DISSOLVE","clipId":c["id"],"durationMs":if c["transitionIn"]["type"]=="dissolve"{0}else{300}}));}}))
            .child(button("clear-animation","Freeze animation here",|s,_|{if let Some(c)=s.selected(){s.props(json!({"transform":layers::pose(&c,num(&s.timeline()["playheadMs"])),"keyframes":[]}));}}))
            .child(row().gap(6.).child(button("opacity-less","Opacity -",|s,_|adjust_layer(s,"opacity",-0.1))).child(button("opacity-more","Opacity +",|s,_|adjust_layer(s,"opacity",0.1))));
        for edge in ["left", "top", "right", "bottom"] {
            let less = edge.to_string();
            let more = edge.to_string();
            content = content.child(
                row()
                    .gap(5.)
                    .child(muted(format!("Crop {edge}")).grow(1.))
                    .child(button(format!("crop-{edge}-minus"), "-", move |s, _| {
                        adjust_crop(s, &less, -0.05)
                    }))
                    .child(button(format!("crop-{edge}-plus"), "+", move |s, _| {
                        adjust_crop(s, &more, 0.05)
                    })),
            );
        }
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
        .child(
            row()
                .gap(6.)
                .child(button("add-caption", "Caption", |s, _| {
                    s.caption_open(None)
                }))
                .child(button("auto-captions", "Auto captions", |s, _| {
                    s.modal = "auto-captions".into()
                })),
        )
}
fn snap_time(s: &State, id: &str, wanted: f64, length: f64) -> (f64, Option<f64>) {
    let fps = num(&s.timeline()["settings"]["fps"]).max(1.);
    let mut best = (wanted.max(0.) * fps / 1000.).round() * 1000. / fps;
    let mut mark = None;
    let mut distance = 8. * 20. / s.zoom as f64;
    if s.snap {
        let mut edges = vec![0., num(&s.timeline()["playheadMs"])];
        edges.extend(
            arr(&s.timeline()["markers"])
                .iter()
                .map(|m| num(&m["timeMs"])),
        );
        for c in arr(&s.timeline()["clips"]) {
            if c["id"] != id
                && !(s.selection.contains(&id.to_string())
                    && s.selection.contains(&string(&c["id"])))
            {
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
fn caption_gesture(s: &mut State, d: &mut Drag, caption: &Value, mode: &str) {
    let id = string(&caption["id"]);
    let start = num(&caption["startMs"]);
    let end = num(&caption["endMs"]);
    if d.phase == Phase::Down {
        s.selected_caption = id.clone();
        s.caption_drag = Some((id, start, end));
        return;
    }
    let raw = d.dx as f64 / s.zoom as f64 * 20.;
    let (at, mark) = snap_time(
        s,
        &id,
        if mode == "end" {
            end + raw
        } else {
            start + raw
        },
        if mode == "move" { end - start } else { 0. },
    );
    let (a, b) = if mode == "start" {
        (at.min(end - 1.), end)
    } else if mode == "end" {
        (start, at.max(start + 1.))
    } else {
        (at, at + end - start)
    };
    s.caption_drag = Some((id.clone(), a, b));
    s.snap_at = mark;
    if d.phase == Phase::Up {
        if !d.cancelled() && d.dx.abs() > 3. {
            s.edit(json!({"type":"UPDATE_CAPTION","id":id,"props":{"startMs":a.round(),"endMs":b.round()}}));
        }
        s.caption_drag = None;
        s.snap_at = None;
    }
}
fn detach_audio(s: &mut State) {
    if let Some(c) = s.selected() {
        let t = s.timeline();
        let start = num(&c["timelineStartMs"]);
        let end = start + num(&c["durationMs"]);
        let tracks = arr(&t["tracks"]);
        let clips = arr(&t["clips"]);
        if let Some(track) = tracks.iter().find(|tr| {
            tr["kind"] == "audio"
                && tr["locked"] != true
                && !clips.iter().any(|o| {
                    o["trackId"] == tr["id"]
                        && num(&o["timelineStartMs"]) < end
                        && num(&o["timelineStartMs"]) + num(&o["durationMs"]) > start
                })
        }) {
            s.edit(json!({"type":"DETACH_AUDIO","clipId":c["id"],"trackId":track["id"]}));
        } else {
            let mut next = 1;
            while tracks.iter().any(|tr| tr["id"] == format!("A{next}")) {
                next += 1;
            }
            let id = format!("A{next}");
            s.edit(json!({"type":"BATCH","commands":[{"type":"ADD_TRACK","track":{"id":id,"kind":"audio","muted":false,"locked":false}},{"type":"DETACH_AUDIO","clipId":c["id"],"trackId":id}]}));
        }
    }
}
fn adjust_crop(s: &mut State, edge: &str, delta: f64) {
    if let Some(c) = s.selected() {
        let at = num(&s.timeline()["playheadMs"]);
        let mut pose = layers::pose(&c, at);
        let opposite = match edge {
            "left" => "right",
            "right" => "left",
            "top" => "bottom",
            _ => "top",
        };
        let limit = 0.95 - num(&pose["crop"][opposite]);
        pose["crop"][edge] = json!((num(&pose["crop"][edge]) + delta).clamp(0., limit.max(0.)));
        s.edit(layers::command(&c, at, pose, false));
    }
}
fn chosen_ids(s: &State) -> Vec<String> {
    if !s.selection.is_empty() {
        s.selection.clone()
    } else {
        s.selected()
            .map(|c| vec![string(&c["id"])])
            .unwrap_or_default()
    }
}
fn select_clip(s: &mut State, id: &str, shift: bool) {
    s.selected_caption.clear();
    if shift {
        if let Some(index) = s.selection.iter().position(|v| v == id) {
            s.selection.remove(index);
        } else {
            s.selection.push(id.into());
        }
    } else if !s.selection.contains(&id.to_string()) {
        s.selection = vec![id.into()];
    }
    let primary = if s.selection.contains(&id.to_string()) {
        id.into()
    } else {
        s.selection.first().cloned().unwrap_or_default()
    };
    s.send(json!({"action":"select","clipId":primary,"clipIds":s.selection}));
}
fn add_track(s: &mut State, audio: bool) {
    let prefix = if audio { 'A' } else { 'V' };
    let mut n = if audio { 1 } else { 2 };
    while arr(&s.timeline()["tracks"])
        .iter()
        .any(|t| t["id"] == format!("{prefix}{n}"))
    {
        n += 1;
    }
    s.edit(json!({"type":"ADD_TRACK","track":{"id":format!("{prefix}{n}"),"kind":if audio{"audio"}else{"overlay"},"muted":false,"locked":false}}));
    s.modal.clear();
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
        s.clip_down = Some(id.into());
        select_clip(s, id, mode == "move" && d.press_mods().shift);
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
        if s.selection.len() < 2 {
            let tracks = arr(&s.timeline()["tracks"])
                .into_iter()
                .filter(|t| {
                    t["kind"] == "video"
                        || t["kind"] == "overlay"
                        || string(&t["id"]).starts_with('V')
                })
                .collect::<Vec<_>>();
            if let Some(index) = tracks.iter().position(|t| t["id"] == c["trackId"]) {
                let target = ((index as f32 + d.dy / 56.).round() as i32)
                    .clamp(0, tracks.len() as i32 - 1) as usize;
                s.drag_track = string(&tracks[target]["id"]);
            }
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
    if mode == "move" && s.selection.len() > 1 {
        let clips = arr(&s.timeline()["clips"]);
        let selected = clips
            .iter()
            .filter(|c| s.selection.contains(&string(&c["id"])))
            .collect::<Vec<_>>();
        let earliest = selected
            .iter()
            .map(|c| num(&c["timelineStartMs"]))
            .fold(f64::INFINITY, f64::min);
        let mut delta = (at - original).max(-earliest);
        for _ in 0..=clips.len() {
            let mut wanted = delta;
            for c in &selected {
                for o in clips.iter().filter(|o| {
                    !s.selection.contains(&string(&o["id"])) && o["trackId"] == c["trackId"]
                }) {
                    let start = num(&c["timelineStartMs"]) + delta;
                    let end = start + num(&c["durationMs"]);
                    let other = num(&o["timelineStartMs"]);
                    let other_end = other + num(&o["durationMs"]);
                    if start < other_end && end > other {
                        wanted = wanted.max(other_end - num(&c["timelineStartMs"]));
                    }
                }
            }
            if wanted == delta {
                break;
            }
            delta = wanted;
        }
        at = original + delta;
    }
    s.ghost = at - boundary;
    s.snap_at = mark.filter(|_| (at - boundary - raw).abs() <= 8. * 20. / s.zoom as f64);
    if d.phase == Phase::Up {
        if !d.cancelled() && (d.dx.abs() > 3. || d.dy.abs() > 20.) {
            if mode == "move" {
                if s.selection.len() > 1 {
                    s.edit(json!({"type":"MOVE_CLIPS","clipIds":s.selection,"deltaMs":s.ghost.round()}));
                } else {
                    s.edit(json!({"type":"MOVE_CLIP","clipId":id,"timeMs":at,"trackId":s.drag_track,"snapMs":0}));
                }
            } else {
                s.edit(json!({"type":mode,"clipId":id,"sourceMs":(source+s.ghost*speed).max(0.).round()}));
            }
        }
        if d.cancelled() || d.dx.abs() > 3. || d.dy.abs() > 20. {
            s.clip_down = None;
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
    let last_marker = arr(&t["markers"])
        .iter()
        .map(|m| num(&m["timeMs"]))
        .fold(0., f64::max);
    let span = (num(&t["durationMs"]).max(last_marker) + 4000.).max(16000.);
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
    for m in arr(&t["markers"]) {
        let at = num(&m["timeMs"]);
        let title = string(&m["label"]);
        ruler = ruler.child(
            button(format!("marker-{}", string(&m["id"])), "", move |s, _| {
                s.send(json!({"action":"seek","timeMs":at}))
            })
            .help(title)
            .absolute(at as f32 * scale - 5., 15.)
            .size(10., 12.)
            .px(0.)
            .child(icons::glyph("marker")),
        );
    }
    lanes = lanes.child(ruler);
    for (index, track) in arr(&t["tracks"]).iter().enumerate() {
        let tid = string(&track["id"]);
        let watch = tid.clone();
        let mut lane = el()
            .key(format!("lane-{tid}"))
            .on_layout(move |s: &mut State, r| {
                s.hit_rects.insert(format!("lane-{watch}"), r);
            })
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
            let dragging = s
                .drag
                .as_ref()
                .map(|d| *d == id || (s.drag_mode == "move" && s.selection.contains(&id)))
                .unwrap_or(false);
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
            let selected =
                s.selection.contains(&id) || (s.selection.is_empty() && t["selectedClipId"] == id);
            let ai = arr(&t["lastAgentBatch"]).contains(&json!(id));
            let asset = arr(&t["assets"])
                .into_iter()
                .find(|a| a["id"] == c["assetId"]);
            let title = if let Some(label) = c["label"].as_str().filter(|v| !v.is_empty()) {
                label.to_string()
            } else {
                asset
                    .as_ref()
                    .map(|a| name(a["path"].as_str().unwrap_or("Clip")))
                    .unwrap_or(id.clone())
            };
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
                    if s.clip_down.as_ref()==Some(&press){s.clip_down=None;}else{select_clip(s,&press,false);}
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
            if !c["audioDetached"].as_bool().unwrap_or(false)
                && arr(&t["assets"])
                    .iter()
                    .any(|a| a["id"] == c["assetId"] && a["hasAudio"] == true)
            {
                for (field, key, x0) in [
                    ("audioFadeInMs", format!("audio-fade-in-{id}"), true),
                    ("audioFadeOutMs", format!("audio-fade-out-{id}"), false),
                ] {
                    let original_fade = num(&c[field]);
                    let value = s
                        .slider
                        .as_ref()
                        .filter(|(name, _)| name == &key)
                        .map(|(_, v)| *v)
                        .unwrap_or(num(&c[field]))
                        .min(duration);
                    let width = (value as f32 * scale).min((w - 20.).max(0.));
                    let x = if x0 { 10. + width } else { w - 10. - width };
                    let clip_id = id.clone();
                    for bar in 0..10 {
                        let fraction = bar as f32 / 10.;
                        let bx = if x0 {
                            10. + width * fraction
                        } else {
                            w - 10. - width * fraction
                        };
                        clip = clip.child(
                            el().absolute(bx, 28.)
                                .size((width / 10.).max(1.), (1. - fraction) * 16.)
                                .fill(color("#eeeeee").alpha(0.18)),
                        );
                    }
                    clip=clip.child(el().key(key.clone()).absolute(x-5.,32.).size(10.,12.).fill(color("#cccccc")).cursor(Cursor::ResizeEw).help(if x0{"Drag audio fade in"}else{"Drag audio fade out"})
                        .on_drag(move|s:&mut State,d:&mut Drag,_|{let delta=d.dx as f64/s.zoom as f64*20.*if x0{1.}else{-1.};let v=(original_fade+delta).clamp(0.,duration).round();if d.phase==Phase::Up{if !d.cancelled(){s.edit(json!({"type":"UPDATE_CLIP_PROPS","clipId":clip_id,"props":{field:v}}));}s.slider=None;}else{s.slider=Some((key.clone(),v));}}));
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
                let moving = c.clone();
                let left = c.clone();
                let right = c.clone();
                let id = string(&c["id"]);
                let (start, end) = s
                    .caption_drag
                    .as_ref()
                    .filter(|(drag, _, _)| drag == &id)
                    .map(|(_, a, b)| (*a, *b))
                    .unwrap_or((num(&c["startMs"]), num(&c["endMs"])));
                let w = ((end - start) as f32 * scale).max(24.);
                let ai = arr(&t["lastAgentBatch"]).contains(&c["id"]);
                lane = lane.child(
                    button(
                        format!("caption-{}", string(&c["id"])),
                        format!("{}{}", if ai { "[AI] " } else { "" }, string(&c["text"])),
                        move |s, _| s.caption_open(Some(&cp)),
                    )
                    .on_drag(move |s: &mut State, d: &mut Drag, _| {
                        caption_gesture(s, d, &moving, "move")
                    })
                    .absolute(start as f32 * scale, 4.)
                    .size(w, 46.)
                    .fill(color("#393939"))
                    .border(
                        if s.selected_caption == id { 2. } else { 0. },
                        color("#cccccc"),
                    )
                    .child(
                        el().absolute(0., 0.)
                            .size(7., 46.)
                            .cursor(Cursor::ResizeEw)
                            .on_drag(move |s: &mut State, d: &mut Drag, _| {
                                caption_gesture(s, d, &left, "start")
                            }),
                    )
                    .child(
                        el().absolute(w - 7., 0.)
                            .size(7., 46.)
                            .cursor(Cursor::ResizeEw)
                            .on_drag(move |s: &mut State, d: &mut Drag, _| {
                                caption_gesture(s, d, &right, "end")
                            }),
                    ),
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
    tools = tools
        .child(button("edit-menu", "Edit", |s, _| {
            s.modal = "edit-menu".into()
        }))
        .child(button("layers-menu", "Layers", |s, _| {
            s.modal = "layers-menu".into()
        }));
    if !arr(&t["lastAgentBatch"]).is_empty() || t["hasAgentBatch"] == true {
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
            row().grow(1.).min_h(0.).child(heads).child(
                el().grow(1.)
                    .min_w(0.)
                    .h(28. + arr(&t["tracks"]).len() as f32 * 56.)
                    .scroll_x()
                    .on_layout(|s: &mut State, r| {
                        s.hit_rects.insert("timeline-viewport".into(), r);
                    })
                    .child(lanes),
            ),
        )
}

fn add_marker(s: &mut State) {
    let t = s.timeline();
    let mut n = 1;
    while arr(&t["markers"])
        .iter()
        .any(|m| m["id"] == format!("marker_{n}"))
    {
        n += 1;
    }
    s.edit(json!({"type":"UPSERT_MARKER","marker":{"id":format!("marker_{n}"),"timeMs":t["playheadMs"].as_f64().unwrap_or(0.).round(),"label":format!("Marker {n}")}}));
}
fn export_captions(_: &mut State, tx: &mut Tx, format: &'static str) {
    tx.save_file(FileDialogOptions{title:"Export captions".into(),file_name:Some(format!("captions.{format}")),filters:vec![(format.to_uppercase(),vec![format.into()])],..Default::default()},move|s:&mut State,result,_|match result {Ok(Some(path))=>s.send(json!({"action":"export_captions","path":path.to_string_lossy(),"format":format,"overwrite":true})),Err(e)=>s.error=e.to_string(),_=>{}});
}
fn caption_style_values(s: &State) -> Result<Value, String> {
    let font = s
        .caption_font
        .text
        .parse::<f64>()
        .map_err(|_| "Enter a font size from 8 to 300".to_string())?;
    let width = s
        .caption_width
        .text
        .parse::<f64>()
        .map_err(|_| "Enter a width from 10 to 100 percent".to_string())?;
    if !font.is_finite()
        || !(8.0..=300.).contains(&font)
        || !width.is_finite()
        || !(10.0..=100.).contains(&width)
    {
        return Err("Use font size 8–300 and width 10–100%".into());
    }
    let mut props = json!({"style":s.caption_style,"position":s.caption_position,"fontSize":font,"maxWidth":width/100.});
    if !s.caption_reset_position {
        if let Some(c) = arr(&s.timeline()["captions"])
            .iter()
            .find(|c| c["id"] == s.caption_id)
        {
            for name in ["x", "y", "animation"] {
                if c[name].is_number() || (name=="animation" && c[name].is_object()) {
                    props[name] = c[name].clone();
                }
            }
        }
    }
    Ok(props)
}
fn grade(s: &State) -> Value {
    let mut c = s
        .selected()
        .map(|c| c["colour"].clone())
        .unwrap_or(Value::Null);
    if !c.is_object() {
        c = json!({"brightness":0.,"contrast":1.,"saturation":1.});
    }
    c
}
fn colour_row(s: &State, key: &'static str, title: &str, step: f64, min: f64, max: f64) -> El {
    let value = num(&grade(s)[key]);
    row()
        .w_full()
        .gap(8.)
        .center_y()
        .child(label(title).grow(1.))
        .child(button(format!("colour-{key}-minus"), "-", move |s, _| {
            let mut g = grade(s);
            g[key] = json!(((num(&g[key]) - step).max(min) * 100.).round() / 100.);
            s.props(json!({"colour":g}));
        }))
        .child(label(format!("{value:.2}")))
        .child(button(format!("colour-{key}-plus"), "+", move |s, _| {
            let mut g = grade(s);
            g[key] = json!(((num(&g[key]) + step).min(max) * 100.).round() / 100.);
            s.props(json!({"colour":g}));
        }))
}
fn motion_keys(s: &State) -> Vec<Value> {
    s.selected()
        .map(|c| arr(&c["keyframes"]))
        .unwrap_or_default()
}
fn motion_index(s: &State, keys: &[Value]) -> usize {
    let elapsed = num(&s.timeline()["playheadMs"])
        - s.selected()
            .map(|c| num(&c["timelineStartMs"]))
            .unwrap_or(0.);
    keys.iter()
        .rposition(|k| num(&k["timeMs"]) <= elapsed)
        .unwrap_or(0)
}
fn set_easing(s: &mut State, kind: &str) {
    if let Some(c) = s.selected() {
        let mut keys = arr(&c["keyframes"]);
        if keys.is_empty() {
            let mut a = layers::pose(&c, num(&c["timelineStartMs"]));
            a["timeMs"] = json!(0);
            let mut b = a.clone();
            b["timeMs"] = c["durationMs"].clone();
            keys = vec![a, b];
        }
        let index = motion_index(s, &keys);
        keys[index]["easing"] = json!(kind);
        if let Some(o) = keys[index].as_object_mut() {
            o.remove("easingRange");
        }
        s.props(json!({"keyframes":keys}));
    }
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
                    .gap(10.)
                    .padding(20.)
                    .max_h(580.)
                    .scroll(Default::default());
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
                        row()
                            .gap(12.)
                            .child(field("caption-font", "Font size", &s.caption_font, |s| {
                                &mut s.caption_font
                            }))
                            .child(field("caption-width", "Width (%)", &s.caption_width, |s| {
                                &mut s.caption_width
                            })),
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
                                    move |s, _| {
                                        s.caption_position = p.into();
                                        s.caption_reset_position = true;
                                    },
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
                panel=panel.child(button("style-all-captions","Apply this appearance to all captions",|s,_|match caption_style_values(s){Ok(props)=>s.edit(json!({"type":"STYLE_CAPTIONS","props":props})),Err(e)=>s.error=e}))
                    .child(field("caption-preset-name","Preset name",&s.preset_name,|s|&mut s.preset_name))
                    .child(button("save-caption-preset","Save appearance preset",|s,_|match caption_style_values(s){Ok(props)=>s.send(json!({"action":"save_caption_preset","name":s.preset_name.text,"appearance":props})),Err(e)=>s.error=e}));
            }

            "captions-browser" => {
                panel = panel
                    .w(700.)
                    .padding(16.)
                    .gap(10.)
                    .max_h(580.)
                    .scroll(Default::default())
                    .child(label("CAPTIONS / SEARCH & EXPORT"))
                    .child(field(
                        "caption-search",
                        "Search words or a phrase",
                        &s.caption_query,
                        |s| &mut s.caption_query,
                    ));
                let query = s.caption_query.text.trim().to_lowercase();
                let mut captions = arr(&s.timeline()["captions"])
                    .into_iter()
                    .filter(|c| {
                        query.is_empty() || string(&c["text"]).to_lowercase().contains(&query)
                    })
                    .collect::<Vec<_>>();
                captions.sort_by(|a, b| num(&a["startMs"]).total_cmp(&num(&b["startMs"])));
                panel = panel.child(muted(format!(
                    "{} matches · click to jump; exports include all captions",
                    captions.len()
                )));
                let mut results = col().gap(5.).w_full();
                for c in captions.iter().take(80) {
                    let at = num(&c["startMs"]);
                    let id = string(&c["id"]);
                    let edit = c.clone();
                    let preview = string(&c["text"]).chars().take(66).collect::<String>();
                    results = results.child(
                        row()
                            .gap(6.)
                            .child(
                                button(
                                    format!("caption-jump-{id}"),
                                    format!("{}  {preview}", clock(at)),
                                    move |s, _| {
                                        s.selected_caption = id.clone();
                                        s.send(json!({"action":"select","clipId":""}));
                                        s.send(json!({"action":"seek","timeMs":at}));
                                        s.modal.clear();
                                    },
                                )
                                .grow(1.)
                                .min_w(0.),
                            )
                            .child(button(
                                format!("caption-edit-{}", string(&c["id"])),
                                "Edit",
                                move |s, _| {
                                    s.send(json!({"action":"seek","timeMs":at}));
                                    s.caption_open(Some(&edit));
                                },
                            )),
                    );
                }
                if captions.is_empty() {
                    results = results.child(muted(
                        "No matching captions. Generate captions or add text first.",
                    ));
                }
                if captions.len() > 80 {
                    results =
                        results.child(muted("Showing 80 matches. Refine your search for more."));
                }
                panel = panel.child(
                    el().h(220.)
                        .w_full()
                        .scroll(Default::default())
                        .child(results),
                );
                let presets = arr(&s.data["captionPresets"]);
                if !presets.is_empty() {
                    panel = panel.child(label("SAVED APPEARANCES"));
                    for preset in presets {
                        let name = string(&preset["name"]);
                        let title = name.clone();
                        panel = panel.child(button(
                            format!("preset-{name}"),
                            format!("Apply {title} to all captions"),
                            move |s, _| {
                                s.send(json!({"action":"apply_caption_preset","name":name}))
                            },
                        ));
                    }
                }
                panel = panel.child(
                    row()
                        .gap(8.)
                        .child(
                            button("export-srt", "Export SRT", |s, tx| {
                                export_captions(s, tx, "srt")
                            })
                            .disabled(arr(&s.timeline()["captions"]).is_empty()),
                        )
                        .child(
                            button("export-vtt", "VTT", |s, tx| export_captions(s, tx, "vtt"))
                                .disabled(arr(&s.timeline()["captions"]).is_empty()),
                        )
                        .child(
                            button("export-transcript", "Text", |s, tx| {
                                export_captions(s, tx, "txt")
                            })
                            .disabled(arr(&s.timeline()["captions"]).is_empty()),
                        )
                        .child(button("close-caption-browser", "Close", |s, _| {
                            s.modal.clear()
                        })),
                );
            }
            "paste-attributes" => {
                panel = panel.child(label("PASTE ATTRIBUTES")).child(muted(
                    "Apply to selected clips. Animation stretches to fit each clip.",
                ));
                for (key, title) in [
                    ("transform", "Position, size, crop and zoom"),
                    ("animation", "Transform keyframes and easing"),
                    ("colour", "Brightness, contrast and saturation"),
                    ("audio", "Volume, normalization and audio fades"),
                ] {
                    panel = panel.child(button(
                        format!("attribute-{key}"),
                        format!(
                            "{} {title}",
                            if s.attribute_groups.contains(&key.to_string()) {
                                "[x]"
                            } else {
                                "[ ]"
                            }
                        ),
                        move |s, _| {
                            if s.attribute_groups.contains(&key.to_string()) {
                                s.attribute_groups.retain(|v| v != key);
                            } else {
                                s.attribute_groups.push(key.into());
                            }
                        },
                    ));
                }
                if s.data["hasAttributes"] != true {
                    panel = panel.child(muted("Select a source clip and Copy attributes first."));
                }
                panel=panel.child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal.clear())).child(primary("apply-attributes","Apply to selection",|s,_|{s.send(json!({"action":"paste_attributes","clipIds":chosen_ids(s),"groups":s.attribute_groups}));s.modal.clear();}).disabled(s.data["hasAttributes"]!=true||s.attribute_groups.is_empty()||chosen_ids(s).is_empty())));
            }
            "layer-animation"|"speed-ramps"|"mask-key"|"audio-ducking"|"voiceover" => {panel=finishing::panel(s,panel);}
            "colour-controls" => {
                panel=panel.child(label("COLOUR" )).child(muted("Adjust the selected clip. Changes appear in preview and export."))
                    .child(colour_row(s,"brightness","Brightness",0.05,-1.,1.)).child(colour_row(s,"contrast","Contrast",0.1,0.,3.)).child(colour_row(s,"saturation","Saturation",0.1,0.,3.))
                    .child(row().gap(8.).child(button("reset-colour","Reset colour",|s,_|s.props(json!({"colour":{"brightness":0.,"contrast":1.,"saturation":1.}})))).child(button("cancel","Done",|s,_|s.modal.clear())));
            }
            "motion-controls" => {
                let keys = motion_keys(s);
                let index = motion_index(s, &keys);
                let current = keys.get(index);
                let kind = current
                    .and_then(|k| k["easing"].as_str())
                    .unwrap_or("linear");
                panel = panel.child(label("KEYFRAMES")).child(muted(format!(
                    "{} keyframes · easing applies after the current keyframe",
                    keys.len()
                )));
                if let Some(key) = current {
                    panel = panel.child(muted(format!(
                        "Current: {} relative to clip",
                        clock(num(&key["timeMs"]))
                    )));
                }
                for (key, title) in [
                    ("linear", "Linear"),
                    ("ease-in", "Ease in"),
                    ("ease-out", "Ease out"),
                    ("ease-in-out", "Ease in / out"),
                ] {
                    panel = panel.child(button(
                        format!("easing-{key}"),
                        format!("{} {title}", if kind == key { "[x]" } else { "[ ]" }),
                        move |s, _| set_easing(s, key),
                    ));
                }
                panel = panel.child(
                    row()
                        .gap(8.)
                        .child(button("previous-keyframe", "Previous", |s, _| {
                            if let Some(c) = s.selected() {
                                let at =
                                    num(&s.timeline()["playheadMs"]) - num(&c["timelineStartMs"]);
                                let key = arr(&c["keyframes"])
                                    .into_iter()
                                    .rev()
                                    .find(|k| num(&k["timeMs"]) < at);
                                let time = num(&c["timelineStartMs"])
                                    + key.map(|k| num(&k["timeMs"])).unwrap_or(0.);
                                s.send(json!({"action":"seek","timeMs":time}));
                            }
                        }))
                        .child(button("next-keyframe", "Next", |s, _| {
                            if let Some(c) = s.selected() {
                                let at =
                                    num(&s.timeline()["playheadMs"]) - num(&c["timelineStartMs"]);
                                let key = arr(&c["keyframes"])
                                    .into_iter()
                                    .find(|k| num(&k["timeMs"]) > at);
                                let time = num(&c["timelineStartMs"])
                                    + key
                                        .map(|k| num(&k["timeMs"]))
                                        .unwrap_or(num(&c["durationMs"]));
                                s.send(json!({"action":"seek","timeMs":time}));
                            }
                        })),
                );
                panel = panel.child(
                    row()
                        .gap(8.)
                        .child(
                            button("delete-keyframe", "Delete current keyframe", |s, _| {
                                let mut keys = motion_keys(s);
                                if !keys.is_empty() {
                                    let i = motion_index(s, &keys);
                                    keys.remove(i);
                                    s.props(json!({"keyframes":keys}));
                                }
                            })
                            .disabled(keys.is_empty()),
                        )
                        .child(button("cancel", "Done", |s, _| s.modal.clear())),
                );
            }
            "rename-clip" => {
                panel = panel
                    .child(label("CLIP LABEL"))
                    .child(field(
                        "clip-label",
                        "Display name (source file stays unchanged)",
                        &s.clip_label,
                        |s| &mut s.clip_label,
                    ))
                    .child(
                        row()
                            .gap(8.)
                            .child(button("cancel", "Cancel", |s, _| s.modal.clear()))
                            .child(primary("save-clip-label", "Save label", |s, _| {
                                if s.clip_label.text.len() > 120 {
                                    s.error = "Keep labels within 120 characters".into();
                                    return;
                                }
                                s.props(json!({"label":s.clip_label.text.trim()}));
                                s.modal.clear();
                            })),
                    );
            }
            "markers" => {
                panel = panel
                    .gap(10.)
                    .max_h(560.)
                    .scroll(Default::default())
                    .child(label("TIMELINE MARKERS"))
                    .child(muted(
                        "Press M to mark the playhead. Markers also attract snapping.",
                    ))
                    .child(button("add-marker", "Add marker here / M", |s, _| {
                        add_marker(s)
                    }));
                for m in arr(&s.timeline()["markers"]) {
                    let at = num(&m["timeMs"]);
                    let edit = m.clone();
                    let id = string(&m["id"]);
                    panel = panel.child(
                        row()
                            .gap(6.)
                            .child(
                                button(
                                    format!("jump-marker-{id}"),
                                    format!("{} {}", clock(at), string(&m["label"])),
                                    move |s, _| s.send(json!({"action":"seek","timeMs":at})),
                                )
                                .grow(1.)
                                .min_w(0.),
                            )
                            .child(button(format!("edit-marker-{id}"), "Edit", move |s, _| {
                                s.marker_id = string(&edit["id"]);
                                s.marker_name = TextEdit::new(string(&edit["label"]));
                                s.marker_time =
                                    TextEdit::new(format!("{:.3}", num(&edit["timeMs"]) / 1000.));
                                s.modal = "edit-marker".into();
                            }))
                            .child(button(
                                format!("delete-marker-{id}"),
                                "Delete",
                                move |s, _| s.edit(json!({"type":"DELETE_MARKER","id":id})),
                            )),
                    );
                }
                panel = panel.child(button("cancel", "Close", |s, _| s.modal.clear()));
            }
            "edit-marker" => {
                panel=panel.child(label("EDIT MARKER" )).child(field("marker-label","Label",&s.marker_name,|s|&mut s.marker_name)).child(field("marker-time","Time (seconds or mm:ss)",&s.marker_time,|s|&mut s.marker_time)).child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal="markers".into())).child(primary("save-marker","Save",|s,_|{if let Some(at)=parse_time(&s.marker_time.text){if !s.marker_name.text.trim().is_empty()&&s.marker_name.text.len()<=120{s.edit(json!({"type":"UPSERT_MARKER","marker":{"id":s.marker_id,"timeMs":at,"label":s.marker_name.text.trim()}}));s.modal="markers".into();return;}}s.error="Use a label and valid marker time".into();})));
            }
            "auto-captions" => {
                panel=panel.child(label("AUTOMATIC CAPTIONS"))
                    .child(muted("Add editable captions to the selected clip. Speech stays on this computer."))
                    .child(muted("Spoken language"));
                for choices in [
                    [
                        ("auto", "Auto"),
                        ("en", "English"),
                        ("hi", "Hindi"),
                        ("es", "Spanish"),
                    ],
                    [
                        ("fr", "French"),
                        ("de", "German"),
                        ("ja", "Japanese"),
                        ("zh", "Chinese"),
                    ],
                ] {
                    panel = panel.child(row().gap(5.).children(choices.into_iter().map(
                        |(value, title)| {
                            button(
                                format!("caption-language-{value}"),
                                format!(
                                    "{} {title}",
                                    if s.caption_language == value { "*" } else { "" }
                                ),
                                move |s, _| s.caption_language = value.into(),
                            )
                            .px(8.)
                        },
                    )));
                }
                if s.data["captionModelReady"] != true {
                    panel = panel.child(muted(
                        "Local caption model missing. Install the full Windows package.",
                    ));
                }
                panel=panel.child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal.clear())).child(primary("generate-captions","Generate captions",|s,_|{s.send(json!({"action":"auto_caption","clipId":s.timeline()["selectedClipId"],"args":{"language":s.caption_language}}));s.modal.clear();}).disabled(s.data["captionModelReady"]!=true||s.selected().is_none())));
            }
            "edit-menu" => {
                panel = panel
                    .gap(8.).max_h(560.).scroll(Default::default())
                    .child(label("CLIP ACTIONS"))
                    .child(button("open-captions-browser","Search captions / export subtitles",|s,_|s.modal="captions-browser".into()))
                    .child(button("open-markers","Markers / M",|s,_|s.modal="markers".into()))
                    .child(button("copy-attributes","Copy attributes / Ctrl+Shift+C",|s,_|{s.send(json!({"action":"copy_attributes","clipId":s.timeline()["selectedClipId"]}));s.modal.clear();}))
                    .child(button("paste-attributes","Paste attributes / Ctrl+Shift+V",|s,_|s.modal="paste-attributes".into()))
                    .child(button("copy-clips", "Copy / Ctrl+C", |s, _| {
                        s.send(json!({"action":"copy","clipIds":chosen_ids(s)}));
                        s.modal.clear();
                    }))
                    .child(button(
                        "paste-clips",
                        "Paste at playhead / Ctrl+V",
                        |s, _| {
                            s.send(json!({"action":"paste"}));
                            s.modal.clear();
                        },
                    ))
                    .child(button("duplicate-clips", "Duplicate / Ctrl+D", |s, _| {
                        s.edit(json!({"type":"DUPLICATE_CLIPS","clipIds":chosen_ids(s)}));
                        s.modal.clear();
                    }))
                    .child(button("select-all-clips", "Select all / Ctrl+A", |s, _| {
                        s.selection = arr(&s.timeline()["clips"])
                            .iter()
                            .map(|c| string(&c["id"]))
                            .collect();
                        let primary = s.selection.first().cloned().unwrap_or_default();
                        s.send(json!({"action":"select","clipId":primary,"clipIds":s.selection}));
                        s.modal.clear();
                    }))
                    .child(button("cancel", "Close", |s, _| s.modal.clear()));
            }
            "layers-menu" => {
                panel = panel
                    .gap(8.)
                    .max_h(540.)
                    .scroll(Default::default())
                    .child(label("LAYERS & TRACKS"))
                    .child(
                        row()
                            .gap(8.)
                            .child(button("new-video-track", "+ Video layer", |s, _| {
                                add_track(s, false)
                            }))
                            .child(button("new-audio-track", "+ Audio track", |s, _| {
                                add_track(s, true)
                            })),
                    );
                let at = num(&s.timeline()["playheadMs"]);
                for c in arr(&s.timeline()["clips"]) {
                    if at >= num(&c["timelineStartMs"])
                        && at < num(&c["timelineStartMs"]) + num(&c["durationMs"])
                    {
                        let id = string(&c["id"]);
                        let title = arr(&s.timeline()["assets"])
                            .iter()
                            .find(|a| a["id"] == c["assetId"])
                            .map(|a| name(a["path"].as_str().unwrap_or("Clip")))
                            .unwrap_or(id.clone());
                        panel = panel.child(button(
                            format!("choose-{id}"),
                            format!("{} / {title}", string(&c["trackId"])),
                            move |s, _| {
                                select_clip(s, &id, false);
                                s.modal.clear();
                            },
                        ));
                    }
                }
                for c in arr(&s.timeline()["captions"]) {
                    if at >= num(&c["startMs"]) && at < num(&c["endMs"]) {
                        let id = string(&c["id"]);
                        panel = panel.child(button(
                            format!("choose-{id}"),
                            format!("Text / {}", string(&c["text"])),
                            move |s, _| {
                                s.selected_caption = id.clone();
                                s.modal.clear();
                            },
                        ));
                    }
                }
                panel = panel.child(button("cancel", "Close", |s, _| s.modal.clear()));
            }
            "new-project" | "project" => {
                let creating = s.modal == "new-project";
                panel=panel.child(label(if creating{"NEW PROJECT"}else{"PROJECT SETTINGS"}))
                    .child(field("project-name","Project name",&s.project_name,|s|&mut s.project_name))
                    .child(row().gap(6.).children([("auto","Match first video"),("16:9","Landscape"),("9:16","Portrait")].into_iter().map(|(aspect,title)|button(format!("canvas-{aspect}"),format!("{} {title}",if s.project_aspect==aspect{"[x]"}else{"[ ]"}),move|s,_|s.project_aspect=aspect.into()))))
                    .child(row().gap(6.).children(["24","25","29.97","30","60"].into_iter().map(|fps|button(format!("project-fps-{fps}"),format!("{} {fps}fps",if s.project_fps==fps{"*"}else{""}),move|s,_|s.project_fps=fps.into()))))
                    .child(muted(if creating{"Your current project stays open."}else{"Layers keep their proportions when the canvas changes."}))
                    .child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal.clear())).child(primary("project-confirm",if creating{"Choose location & create"}else{"Apply settings"},move|s,tx|{
                        if creating{new_project_file(s,tx);}else{
                            let portrait=s.project_aspect=="9:16";let fps=s.project_fps.parse::<f64>().unwrap_or(30.);
                            s.edit(json!({"type":"UPDATE_PROJECT","name":s.project_name.text,"settings":{"aspect":if portrait{"9:16"}else{"16:9"},"width":if portrait{1080}else{1920},"height":if portrait{1920}else{1080},"fps":fps,"autoAspect":s.project_aspect=="auto"}}));s.modal.clear();
                        }
                    })));
            }
            "recent" => {
                panel = panel.child(label("RECENT PROJECTS"));
                let projects = arr(&s.data["recentProjects"]);
                if projects.is_empty() {
                    panel = panel.child(muted("Saved projects will appear here."));
                }
                for project in projects {
                    let path = string(&project["path"]);
                    panel = panel.child(button(
                        format!("recent-{path}"),
                        string(&project["name"]),
                        move |s, _| {
                            open_window(s, &path);
                            s.modal.clear();
                        },
                    ));
                }
                panel = panel.child(button("cancel", "Close", |s, _| s.modal.clear()));
            }
            "export" => {
                panel=panel.gap(8.).padding(16.).w(560.).max_h(580.).scroll(Default::default()).child(label("EXPORT / MP4"))
                    .child(muted(s.pending_path.clone().unwrap_or_default()))
                    .child(muted("Framing"))
                    .child(row().gap(8.).children([("16:9","Landscape"),("9:16","Vertical")].into_iter().map(|(aspect,title)|button(format!("export-{aspect}"),format!("{} {title}",if s.export_aspect==aspect{"[x]"}else{"[ ]"}),move|s,_|s.export_aspect=aspect.into()))))
                    .child(muted("Resolution"))
                    .child(row().gap(5.).children(["project","720","1080","2160"].into_iter().map(|value|button(format!("export-resolution-{value}"),format!("{} {}",if s.export_resolution==value{"[x]"}else{"[ ]"},if value=="project"{"Project"}else{value}),move|s,_|s.export_resolution=value.into()).px(8.))))
                    .child(muted("Frame rate"))
                    .child(row().gap(5.).children(["project","24","29.97","30","60"].into_iter().map(|value|button(format!("export-fps-{value}"),format!("{} {}",if s.export_fps==value{"*"}else{""},value),move|s,_|s.export_fps=value.into()).px(8.))))
                    .child(muted("Quality"))
                    .child(row().gap(5.).children([("small","Smaller file"),("standard","Standard"),("high","High")].into_iter().map(|(value,title)|button(format!("export-quality-{value}"),format!("{} {title}",if s.export_quality==value{"[x]"}else{"[ ]"}),move|s,_|s.export_quality=value.into()).px(8.))))
                    .child(muted("Encoder"))
                    .child(row().gap(8.).children([("auto","Fast / GPU"),("software","Compatible / CPU")].into_iter().map(|(preset,title)|button(format!("preset-{preset}"),format!("{} {title}",if s.export_preset==preset{"[x]"}else{"[ ]"}),move|s,_|s.export_preset=preset.into()))))
                    .child(muted(export_estimate(s))).child(muted("The chosen output file may be replaced."))
                    .child(row().gap(8.).child(button("cancel","Cancel",|s,_|s.modal.clear())).child(primary("export-confirm","Render video",|s,_|{if let Some(p)=s.pending_path.take(){let mut args=json!({"aspect":s.export_aspect,"preset":s.export_preset,"quality":s.export_quality});
                                if let Ok(value)=s.export_resolution.parse::<u32>(){args["resolution"]=json!(value);}if let Ok(value)=s.export_fps.parse::<f64>(){args["fps"]=json!(value);}
                                s.send(json!({"action":"export","path":p,"overwrite":true,"args":args}));}s.modal.clear();})));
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
                .child(if s.data["micActive"]==true||s.data["recording"]==true{button("global-stop-recording","[REC] Stop microphone",|s,_|s.send(json!({"action":"stop_recording"})))}else{button("voiceover","Record voiceover",|s,_|{s.send(json!({"action":"audio_devices"}));s.modal="voiceover".into();}).h(24.)}),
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
    if k.is_command('c') && k.mods.shift {
        s.send(json!({"action":"copy_attributes","clipId":s.timeline()["selectedClipId"]}));
        return true;
    }
    if k.is_command('v') && k.mods.shift {
        s.modal = "paste-attributes".into();
        return true;
    }
    if k.is_command('c') {
        s.send(json!({"action":"copy","clipIds":chosen_ids(s)}));
        return true;
    }
    if k.is_command('v') {
        s.send(json!({"action":"paste"}));
        return true;
    }
    if k.is_command('d') {
        s.edit(json!({"type":"DUPLICATE_CLIPS","clipIds":chosen_ids(s)}));
        return true;
    }
    if k.is_command('a') {
        s.selection = arr(&s.timeline()["clips"])
            .iter()
            .map(|c| string(&c["id"]))
            .collect();
        s.send(json!({"action":"select","clipId":s.selection.first().cloned().unwrap_or_default(),"clipIds":s.selection}));
        return true;
    }
    if k.is_command('n') {
        s.project_name = TextEdit::new("Untitled");
        s.project_aspect = "auto".into();
        s.modal = "new-project".into();
        return true;
    }
    if k.is_command('f') {
        s.modal = "captions-browser".into();
        return true;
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
        Key::Text(t) if t == "m" => add_marker(s),
        Key::Text(t) if t == "n" => s.snap = !s.snap,
        Key::Text(t) if t == "+" || t == "=" => s.zoom = (s.zoom * 1.4).min(10.),
        Key::Text(t) if t == "-" => s.zoom = (s.zoom / 1.4).max(0.1),
        Key::Text(t) if t == "c" => s.caption_open(None),
        Key::Text(t) if t == "y" => s.edit(json!({"type":"ACCEPT_AGENT_BATCH"})),
        Key::Text(t) if t == "U" => s.edit(json!({"type":"REJECT_AGENT_BATCH"})),
        Key::Left => s.send(json!({"action":"seek","timeMs":frame_time(s,-1.)})),
        Key::Right => s.send(json!({"action":"seek","timeMs":frame_time(s,1.)})),
        Key::Delete => {
            if !s.selected_caption.is_empty() {
                s.edit(json!({"type":"DELETE_CAPTION","id":s.selected_caption}));
                s.selected_caption.clear();
            } else {
                s.edit(json!({"type":"DELETE_CLIPS","clipIds":chosen_ids(s)}));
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
    fn preview_drag_moves_picture_and_text_and_resize_uses_live_transactions() {
        let mut rt = runtime();
        rt.frame(0.);
        let (r, _) = rt.presented("preview-image").unwrap();
        let (x, y) = (r[0] + r[2] * 0.5, r[1] + r[3] * 0.5);
        rt.pointer_down(x, y);
        rt.frame(0.);
        rt.pointer_move(x + 50., y - 20.);
        rt.frame(0.);
        rt.pointer_up(x + 50., y - 20.);
        rt.frame(0.);
        assert_eq!(rt.state.sent.last().unwrap()["action"], "commit_preview");
        let edit = rt
            .state
            .sent
            .iter()
            .rev()
            .find(|m| m["action"] == "preview_edit")
            .unwrap();
        assert_eq!(edit["command"]["type"], "UPDATE_CLIP_PROPS");
        assert!(num(&edit["command"]["props"]["transform"]["x"]) > 0.5);
        let (r, _) = rt.presented("preview-image").unwrap();
        let rect = layers::text_rect(
            &rt.state.timeline()["captions"][0],
            &rt.state.timeline()["settings"],
        );
        let (x, y) = (r[0] + r[2] * rect.x as f32, r[1] + r[3] * rect.y as f32);
        rt.pointer_down(x, y);
        rt.frame(0.);
        rt.pointer_move(x - 35., y - 25.);
        rt.frame(0.);
        rt.pointer_up(x - 35., y - 25.);
        rt.frame(0.);
        let edit = rt
            .state
            .sent
            .iter()
            .rev()
            .find(|m| m["action"] == "preview_edit")
            .unwrap();
        assert_eq!(edit["command"]["type"], "UPDATE_CAPTION");
        assert!(num(&edit["command"]["props"]["x"]) < 0.5);
    }
    #[test]
    fn media_can_be_dragged_onto_a_specific_timeline_track() {
        let mut rt = runtime();
        rt.frame(0.);
        let (x, y) = rt.find("asset-a").unwrap();
        let (lane, _) = rt.presented("lane-V2").unwrap();
        let point = (lane[0] + 100., lane[1] + 25.);
        rt.pointer_down(x, y);
        rt.frame(0.);
        rt.pointer_move(point.0, point.1);
        rt.frame(0.);
        rt.pointer_up(point.0, point.1);
        rt.frame(0.);
        let commands = rt
            .state
            .sent
            .iter()
            .filter(|m| m["command"]["type"] == "ADD_CLIP")
            .collect::<Vec<_>>();
        assert_eq!(commands.len(), 1);
        assert_eq!(commands[0]["command"]["trackId"], "V2");
        assert_eq!(commands[0]["command"]["timelineStartMs"], 2000.);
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
        for key in ["colour-controls", "motion-controls", "rename-clip"] {
            let (r, _) = rt.presented(key).unwrap();
            assert!(
                r[0] >= 948. && r[0] + r[2] <= 1200. && r[1] + r[3] <= 314.,
                "Primary inspector control hidden: {key} {r:?}"
            );
        }
        let (browser, _) = rt.presented("captions-browser").unwrap();
        assert!(
            browser[0] >= 0. && browser[0] + browser[2] <= 224.,
            "Caption browser control exceeds library: {browser:?}"
        );
        let (media, _) = rt.presented("media-scroll").unwrap();
        assert!(
            media[3] >= 68.,
            "Media library collapsed in compact window: {media:?}"
        );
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
    fn audio_fade_drag_commits_one_edit_without_accumulating_pointer_delta() {
        let mut rt = runtime();
        rt.state.data["timeline"]["assets"][0]["hasAudio"] = json!(true);
        rt.invalidate();
        rt.frame(0.);
        let (x, y) = rt.find("audio-fade-in-clip_1").unwrap();
        rt.pointer_down(x, y);
        rt.frame(0.);
        rt.pointer_move(x + 10., y);
        rt.frame(0.);
        rt.pointer_move(x + 20., y);
        rt.frame(0.);
        rt.pointer_up(x + 20., y);
        rt.frame(0.);
        let edits = rt
            .state
            .sent
            .iter()
            .filter(|m| m["command"]["props"]["audioFadeInMs"].is_number())
            .collect::<Vec<_>>();
        assert_eq!(edits.len(), 1);
        assert_eq!(edits[0]["command"]["props"]["audioFadeInMs"], 400.);
    }
    #[test]
    fn captions_drag_on_timeline_without_opening_editor() {
        let mut rt = runtime();
        rt.state.snap = false;
        let (x, y) = rt.find("caption-cap_1").unwrap();
        rt.pointer_down(x, y);
        rt.frame(0.);
        rt.pointer_move(x + 50., y);
        rt.frame(0.);
        rt.pointer_up(x + 50., y);
        rt.frame(0.);
        let m = rt.state.sent.last().unwrap();
        assert_eq!(m["command"]["type"], "UPDATE_CAPTION");
        assert_eq!(m["command"]["props"]["startMs"], 2000.);
        assert!(rt.state.modal.is_empty());
    }
    #[test]
    fn project_settings_and_local_caption_language_are_sent_to_the_core() {
        let mut rt = runtime();
        rt.state.modal = "project".into();
        rt.state.project_name = TextEdit::new("Portrait movie");
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "canvas-9:16");
        click(&mut rt, "project-fps-24");
        click(&mut rt, "project-confirm");
        let m = rt.state.sent.last().unwrap();
        assert_eq!(m["command"]["settings"]["height"], 1920);
        assert_eq!(m["command"]["settings"]["fps"], 24.);
        rt.state.modal = "auto-captions".into();
        rt.state.data["captionModelReady"] = json!(true);
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "caption-language-hi");
        click(&mut rt, "generate-captions");
        assert_eq!(rt.state.sent.last().unwrap()["args"]["language"], "hi");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "auto_caption");
    }

    #[test]
    fn caption_browser_search_seeks_to_the_matched_caption() {
        let mut rt = runtime();
        click(&mut rt, "captions-browser");
        rt.state.caption_query = TextEdit::new("PERSPECTIVE");
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "caption-jump-cap_1");
        assert_eq!(rt.state.sent.last().unwrap()["timeMs"], 1000.);
        assert_eq!(rt.state.selected_caption, "cap_1");
        assert!(rt.state.modal.is_empty());
    }
    #[test]
    fn selective_paste_uses_the_selected_groups_and_clips() {
        let mut rt = runtime();
        rt.state.data["hasAttributes"] = json!(true);
        rt.state.modal = "paste-attributes".into();
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "attribute-audio");
        click(&mut rt, "apply-attributes");
        let m = rt.state.sent.last().unwrap();
        assert_eq!(m["action"], "paste_attributes");
        assert!(!m["groups"].as_array().unwrap().contains(&json!("audio")));
        assert!(m["clipIds"].as_array().unwrap().contains(&json!("clip_1")));
    }
    #[test]
    fn colour_controls_reset_and_adjust_shared_clip_properties() {
        let mut rt = runtime();
        rt.state.modal = "colour-controls".into();
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "colour-brightness-plus");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["props"]["colour"]["brightness"],
            0.05
        );
        click(&mut rt, "reset-colour");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["props"]["colour"]["saturation"],
            1.
        );
    }
    #[test]
    fn keyframe_easing_uses_the_same_curve_in_hit_testing_and_commands() {
        let mut rt = runtime();
        let mut first = layers::pose(&rt.state.timeline()["clips"][0], 0.);
        first["x"] = json!(0.2);
        first["timeMs"] = json!(0);
        first["easing"] = json!("ease-in");
        let mut last = first.clone();
        last["x"] = json!(0.8);
        last["timeMs"] = json!(7000);
        rt.state.data["timeline"]["clips"][0]["keyframes"] = json!([first, last]);
        let p = layers::pose(&rt.state.timeline()["clips"][0], 1750.);
        assert!((num(&p["x"]) - 0.2375).abs() < 1e-8);
        rt.state.modal = "motion-controls".into();
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "easing-ease-out");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["props"]["keyframes"][0]["easing"],
            "ease-out"
        );
    }
    #[test]
    fn timeline_markers_snap_seek_and_new_markers_capture_the_playhead() {
        let mut rt = runtime();
        rt.state.modal = "markers".into();
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "add-marker");
        let m = rt.state.sent.last().unwrap();
        assert_eq!(m["command"]["type"], "UPSERT_MARKER");
        assert_eq!(m["command"]["marker"]["timeMs"], 2400.);
        rt.state.data["timeline"]["markers"] = json!([{"id":"beat","timeMs":1500,"label":"Beat"}]);
        rt.state.modal.clear();
        rt.invalidate();
        rt.frame(0.);
        assert_eq!(snap_time(&rt.state, "none", 1520., 0.).0, 1500.);
        click(&mut rt, "marker-beat");
        assert_eq!(rt.state.sent.last().unwrap()["timeMs"], 1500.);
    }
    #[test]
    fn bulk_caption_appearance_and_clip_label_controls_preserve_content() {
        let mut rt = runtime();
        let cap = rt.state.timeline()["captions"][0].clone();
        rt.state.caption_open(Some(&cap));
        rt.state.caption_font = TextEdit::new("72");
        let props = caption_style_values(&rt.state).unwrap();
        assert_eq!(props["fontSize"], 72.);
        assert!(props["text"].is_null());
        assert!(props["startMs"].is_null());
        rt.state.modal = "rename-clip".into();
        rt.state.clip_label = TextEdit::new("Opening shot");
        rt.invalidate();
        rt.frame(0.);
        click(&mut rt, "save-clip-label");
        assert_eq!(
            rt.state.sent.last().unwrap()["command"]["props"]["label"],
            "Opening shot"
        );
        assert_eq!(rt.state.timeline()["assets"][0]["path"], "morning-walk.mp4");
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
        rt.frame(1.);
        click(&mut rt, "recover");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "recover");
        rt.frame(1.);
        click(&mut rt, "retry-export");
        assert_eq!(rt.state.sent.last().unwrap()["action"], "retry_export");
    }
    #[test]
    fn layer_animation_picker_preserves_keys_and_targets_text_or_picture(){
        let mut rt=runtime();click(&mut rt,"animate-layer");click(&mut rt,"anim-soft-pop");click(&mut rt,"animation-exit");click(&mut rt,"anim-fade");click(&mut rt,"apply-animation");let c=&rt.state.sent.last().unwrap()["command"];assert_eq!(c["type"],"UPDATE_CLIP_PROPS");assert_eq!(c["props"]["animation"]["enter"],"soft-pop");assert!(c["props"]["keyframes"].is_null());
        rt.state.selected_caption="cap_1".into();rt.invalidate();rt.frame(0.);click(&mut rt,"animate-text");click(&mut rt,"anim-rise");click(&mut rt,"apply-animation");assert_eq!(rt.state.sent.last().unwrap()["command"]["id"],"cap_1");
    }
    #[test]
    fn ramp_mask_key_and_ducking_controls_send_core_effects(){
        let mut rt=runtime();rt.state.modal="speed-ramps".into();rt.invalidate();rt.frame(0.);click(&mut rt,"ramp-montage");assert_eq!(rt.state.sent.last().unwrap()["command"]["type"],"SET_SPEED_RAMP");
        rt.state.modal="mask-key".into();rt.invalidate();rt.frame(0.);click(&mut rt,"mask-ellipse");assert_eq!(rt.state.sent.last().unwrap()["command"]["props"]["mask"]["kind"],"ellipse");click(&mut rt,"green-key");assert_eq!(rt.state.sent.last().unwrap()["command"]["props"]["chromaKey"]["color"],"#00ff00");
        rt.state.modal="audio-ducking".into();rt.invalidate();rt.frame(0.);click(&mut rt,"duck-A1");assert_eq!(rt.state.sent.last().unwrap()["command"]["props"]["ducking"]["trackId"],"A1");
    }
    #[test]
    fn microphone_needs_explicit_record_and_has_visible_stop(){
        let mut rt=runtime();rt.state.data["audioDevices"]=json!([{"id":"synthetic","name":"Test device"}]);rt.state.modal="voiceover".into();rt.invalidate();rt.frame(0.);click(&mut rt,"device-synthetic");assert!(!rt.state.sent.iter().any(|v|v["action"]=="start_recording"));click(&mut rt,"begin-recording");assert_eq!(rt.state.sent.last().unwrap()["action"],"start_recording");rt.state.data["micActive"]=json!(true);rt.invalidate();rt.frame(0.);click(&mut rt,"global-stop-recording");assert_eq!(rt.state.sent.last().unwrap()["action"],"stop_recording");
    }

}
