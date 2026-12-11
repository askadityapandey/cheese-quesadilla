use super::*;
use serde::{Deserialize, Serialize};
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Workspace {
    pub library: f32,
    pub inspector: f32,
    pub timeline: f32,
    pub show_library: bool,
    pub show_inspector: bool,
}
impl Default for Workspace {
    fn default() -> Self {
        Self {
            library: 224.,
            inspector: 252.,
            timeline: 318.,
            show_library: true,
            show_inspector: true,
        }
    }
}
fn path() -> std::path::PathBuf {
    std::env::var_os("CQ_SETTINGS_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
                .join("cheese-quesadilla")
        })
        .join("workspace.json")
}
pub fn load() -> Workspace {
    read_from(&path())
}
fn read_from(path: &std::path::Path) -> Workspace {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Workspace>(&bytes).ok())
        .filter(|v| {
            v.library.is_finite()
                && v.inspector.is_finite()
                && v.timeline.is_finite()
                && (180.0..=900.).contains(&v.library)
                && (220.0..=900.).contains(&v.inspector)
                && (140.0..=2000.).contains(&v.timeline)
        })
        .unwrap_or_default()
}
pub fn save(s: &mut State) {
    if s.demo {
        return;
    }
    let result = write_to(&s.workspace, &path());
    if let Err(e) = result {
        s.error = format!("Could not save workspace: {e}");
    }
}
fn write_to(value: &Workspace, p: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(p.parent().unwrap())?;
    let temp = p.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&temp, serde_json::to_vec(value)?)?;
    std::fs::rename(temp, p)
}
pub fn sizes(s: &State) -> (f32, f32, f32) {
    let r = s
        .hit_rects
        .get("workspace-body")
        .copied()
        .unwrap_or([0., 0., 1200., 566.]);
    let right = if s.workspace.show_inspector {
        s.workspace.inspector.clamp(220., (r[2] - 512.).max(220.))
    } else {
        0.
    };
    let left = if s.workspace.show_library {
        s.workspace
            .library
            .clamp(180., (r[2] - right - 332.).max(180.))
    } else {
        0.
    };
    let bottom = s.workspace.timeline.clamp(140., (r[3] - 156.).max(140.));
    (left, right, bottom)
}
fn resize(s: &mut State, d: &mut Drag, key: &str) {
    if d.phase == Phase::Down {
        let value = match key {
            "library" => sizes(s).0,
            "inspector" => sizes(s).1,
            _ => sizes(s).2,
        };
        s.workspace_drag = Some((key.into(), value));
    }
    let Some((_, start)) = s.workspace_drag.clone() else {
        return;
    };
    let value = start
        + match key {
            "library" => d.dx,
            "inspector" => -d.dx,
            _ => -d.dy,
        };
    match key {
        "library" => s.workspace.library = value.clamp(180., 900.),
        "inspector" => s.workspace.inspector = value.clamp(220., 900.),
        _ => s.workspace.timeline = value.clamp(140., 2000.),
    }
    if d.phase == Phase::Up {
        if d.cancelled() {
            match key {
                "library" => s.workspace.library = start,
                "inspector" => s.workspace.inspector = start,
                _ => s.workspace.timeline = start,
            }
        } else {
            let (l, r, b) = sizes(s);
            if s.workspace.show_library {
                s.workspace.library = l;
            }
            if s.workspace.show_inspector {
                s.workspace.inspector = r;
            }
            s.workspace.timeline = b;
            save(s);
        }
        s.workspace_drag = None;
    }
}
pub fn divider(key: &'static str, horizontal: bool) -> El {
    let e = el()
        .key(format!("resize-{key}"))
        .fill(color("#262626"))
        .hover(color("#888888"))
        .help("Drag to resize workspace panels")
        .cursor(if horizontal {
            Cursor::ResizeNs
        } else {
            Cursor::ResizeEw
        })
        .on_drag(move |s: &mut State, d: &mut Drag, _| resize(s, d, key));
    if horizontal {
        e.h(6.).min_h(6.).w_full()
    } else {
        e.w(6.).min_w(6.).h_full()
    }
}
pub fn body(s: &State) -> El {
    let mut top = row().grow(1.).min_h(0.);
    if s.workspace.show_library {
        top = top.child(library(s)).child(divider("library", false));
    }
    top = top.child(viewer(s));
    if s.workspace.show_inspector {
        top = top.child(divider("inspector", false)).child(inspector(s));
    }
    col()
        .key("workspace-body")
        .grow(1.)
        .min_h(0.)
        .w_full()
        .on_layout(|s: &mut State, r| {
            s.hit_rects.insert("workspace-body".into(), r);
        })
        .child(top)
        .child(divider("timeline", true))
        .child(timeline(s))
}
pub fn panel(s: &State, p: El) -> El {
    p.child(label("WORKSPACE")).child(muted("Drag the dividers beside Preview or above Timeline.\nYour layout is remembered between launches."))
.child(button("toggle-library",if s.workspace.show_library{"[x] Media library"}else{"[ ] Media library"},|s,_|{s.workspace.show_library=!s.workspace.show_library;save(s);})).child(button("toggle-inspector",if s.workspace.show_inspector{"[x] Inspector"}else{"[ ] Inspector"},|s,_|{s.workspace.show_inspector=!s.workspace.show_inspector;save(s);}))
.child(row().gap(8.).child(button("workspace-editing","Editing / reset",|s,_|{s.workspace=Workspace::default();save(s);})).child(button("workspace-preview","Big preview",|s,_|{s.workspace.show_library=false;s.workspace.show_inspector=false;s.workspace.timeline=180.;save(s);})).child(button("workspace-timeline","Big timeline",|s,_|{s.workspace.show_library=false;s.workspace.show_inspector=false;s.workspace.timeline=s.hit_rects.get("workspace-body").map(|r|r[3]*0.7).unwrap_or(400.);save(s);})))
.child(button("cancel","Done",|s,_|s.modal.clear()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn saved_workspace_round_trips_and_corrupt_settings_recover() {
        let dir = std::env::temp_dir().join(format!(
            "cq-workspace-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = dir.join("workspace.json");
        let mut v = Workspace::default();
        v.library = 310.;
        write_to(&v, &path).unwrap();
        assert_eq!(read_from(&path).library, 310.);
        v.timeline = 400.;
        write_to(&v, &path).unwrap();
        assert_eq!(read_from(&path).timeline, 400.);
        std::fs::write(&path, b"corrupt").unwrap();
        assert_eq!(read_from(&path).library, 224.);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
