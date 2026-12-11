use serde_json::{Value, json};
pub fn number(v: &Value, default: f64) -> f64 {
    v.as_f64().unwrap_or(default)
}
pub fn pose(clip: &Value, at: f64) -> Value {
    let overlay = clip["trackId"] != "V1";
    let size = if overlay {
        number(&clip["overlay"]["scale"], 0.35)
    } else {
        1.
    };
    let base = if clip["transform"].is_object() {
        clip["transform"].clone()
    } else {
        json!({"x":if overlay{number(&clip["overlay"]["x"],0.05)+size/2.}else{0.5},"y":if overlay{number(&clip["overlay"]["y"],0.05)+size/2.}else{0.5},"scale":size,"rotation":0,"opacity":1,"crop":{"left":0,"top":0,"right":0,"bottom":0}})
    };
    let Some(keys) = clip["keyframes"].as_array().filter(|k| !k.is_empty()) else {
        return base;
    };
    let elapsed = at - number(&clip["timelineStartMs"], 0.);
    let left = keys
        .iter()
        .rev()
        .find(|k| number(&k["timeMs"], 0.) <= elapsed)
        .unwrap_or(&keys[0]);
    let right = keys
        .iter()
        .find(|k| number(&k["timeMs"], 0.) > elapsed)
        .unwrap_or(keys.last().unwrap());
    let t = ((elapsed - number(&left["timeMs"], 0.))
        / (number(&right["timeMs"], 0.) - number(&left["timeMs"], 0.)).max(1.))
    .clamp(0., 1.);
    let t = eased_fraction(left, t);
    let mut p = base;
    for key in ["x", "y", "scale", "rotation", "opacity"] {
        let a = number(&left[key], number(&p[key], 0.));
        p[key] = json!(a + (number(&right[key], a) - a) * t);
    }
    for key in ["left", "top", "right", "bottom"] {
        let a = number(&left["crop"][key], 0.);
        p["crop"][key] = json!(a + (number(&right["crop"][key], a) - a) * t);
    }
    p
}
fn ease(kind: &str, t: f64) -> f64 {
    match kind {
        "ease-in" => t * t,
        "ease-out" => 1. - (1. - t) * (1. - t),
        "ease-in-out" => {
            if t < 0.5 {
                2. * t * t
            } else {
                1. - (-2. * t + 2.).powi(2) / 2.
            }
        }
        _ => t,
    }
}
fn eased_fraction(key: &Value, t: f64) -> f64 {
    let a = number(&key["easingRange"][0], 0.);
    let b = number(&key["easingRange"][1], 1.);
    let kind = key["easing"].as_str().unwrap_or("linear");
    let lo = ease(kind, a);
    let hi = ease(kind, b);
    (ease(kind, a + (b - a) * t) - lo) / (hi - lo).max(1e-12)
}
pub fn command(clip: &Value, at: f64, pose: Value, force_key: bool) -> Value {
    let mut props = json!({"transform":pose});
    if force_key || clip["keyframes"].as_array().is_some_and(|k| !k.is_empty()) {
        let time = (at - number(&clip["timelineStartMs"], 0.))
            .clamp(0., number(&clip["durationMs"], 1.))
            .round();
        let mut keys = clip["keyframes"].as_array().cloned().unwrap_or_default();
        let existing = keys
            .iter()
            .find(|k| number(&k["timeMs"], 0.) == time)
            .cloned();
        keys.retain(|k| number(&k["timeMs"], 0.) != time);
        let mut key = props["transform"].clone();
        key["timeMs"] = json!(time);
        if let Some(old) = existing {
            for name in ["easing", "easingRange"] {
                if !old[name].is_null() {
                    key[name] = old[name].clone();
                }
            }
        }
        keys.push(key);
        keys.sort_by(|a, b| number(&a["timeMs"], 0.).total_cmp(&number(&b["timeMs"], 0.)));
        props["keyframes"] = json!(keys);
    }
    json!({"type":"UPDATE_CLIP_PROPS","clipId":clip["id"],"props":props})
}
#[derive(Clone, Copy, Debug)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub rotation: f64,
}
impl Rect {
    pub fn contains(self, x: f64, y: f64, width: f64, height: f64) -> bool {
        let r = self.rotation.to_radians();
        let dx = (x - self.x) * width;
        let dy = (y - self.y) * height;
        (dx * r.cos() + dy * r.sin()).abs() <= self.w * width / 2.
            && (-dx * r.sin() + dy * r.cos()).abs() <= self.h * height / 2.
    }
}
pub fn rect(
    clip: &Value,
    asset: &Value,
    settings: &Value,
    at: f64,
    override_pose: Option<&Value>,
) -> Rect {
    let pose = override_pose.cloned().unwrap_or_else(|| pose(clip, at));
    let cw = number(&settings["width"], 1920.);
    let ch = number(&settings["height"], 1080.);
    let crop = &pose["crop"];
    let aspect = number(&asset["width"], cw)
        * (1. - number(&crop["left"], 0.) - number(&crop["right"], 0.))
        / (number(&asset["height"], ch)
            * (1. - number(&crop["top"], 0.) - number(&crop["bottom"], 0.)));
    let contain = clip["fit"] == "contain" || (clip["fit"].is_null() && aspect < 1. && cw > ch);
    let motion=layer_animation(clip,at-number(&clip["timelineStartMs"],0.),number(&clip["durationMs"],1.));
    let scale = number(&pose["scale"], 1.)*motion.scale;
    let (w, h) = if contain {
        (
            (cw.min(ch * aspect) / cw) * scale,
            (ch.min(cw / aspect) / ch) * scale,
        )
    } else {
        (scale, scale)
    };
    Rect {
        x: number(&pose["x"], 0.5)+motion.x,
        y: number(&pose["y"], 0.5)+motion.y,
        w,
        h,
        rotation: number(&pose["rotation"], 0.),
    }
}
pub fn text_rect(caption: &Value, settings: &Value) -> Rect {
    let width = number(&settings["width"], 1920.);
    let height = number(&settings["height"], 1080.);
    let size = number(&caption["fontSize"], 59.4) * height / 1080.;
    let max_width = number(&caption["maxWidth"], 0.8);
    let letters = caption["text"]
        .as_str()
        .unwrap_or("")
        .chars()
        .count()
        .max(1) as f64;
    let lines = (letters * size * 0.55 / (max_width * width)).ceil().max(1.);
    let h = (lines * size * 1.3 / height).min(1.);
    let y = number(
        &caption["y"],
        match caption["position"].as_str() {
            Some("top") => 0.1 + h / 2.,
            Some("center") => 0.5,
            _ => 0.9 - h / 2.,
        },
    );
    Rect {
        x: number(&caption["x"], 0.5),
        y,
        w: (letters * size * 0.55 / width).min(max_width).max(0.05),
        h,
        rotation: 0.,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn portrait_is_contained_and_hit_testing_respects_letterboxes() {
        let settings = json!({"width":1920,"height":1080});
        let clip = json!({"trackId":"V1","fit":"contain"});
        let r = rect(
            &clip,
            &json!({"width":1080,"height":1920}),
            &settings,
            0.,
            None,
        );
        assert!((r.w - 0.3164).abs() < 0.001);
        assert_eq!(r.h, 1.);
        assert!(r.contains(0.5, 0.5, 1920., 1080.));
        assert!(!r.contains(0.1, 0.5, 1920., 1080.));
    }
    #[test]
    fn keyframe_pose_interpolates_and_editing_adds_one_key() {
        let c = json!({"id":"a","trackId":"V1","timelineStartMs":0,"durationMs":2000,"keyframes":[{"timeMs":0,"x":0.2,"y":0.5,"scale":1,"rotation":0,"opacity":1,"crop":{}},{"timeMs":2000,"x":0.8,"y":0.5,"scale":2,"rotation":90,"opacity":1,"crop":{}}]});
        let p = pose(&c, 1000.);
        assert_eq!(p["x"], 0.5);
        assert_eq!(p["rotation"], 45.);
        let cmd = command(&c, 1000., p, false);
        assert_eq!(cmd["props"]["keyframes"].as_array().unwrap().len(), 3);
    }
}

fn layer_animation(c:&Value,at:f64,length:f64)->super::effects::AnimationPose{let a=serde_json::from_value::<super::effects::Animation>(c["animation"].clone()).ok();super::effects::animation(a.as_ref(),at.max(0.) as u64,length as u64)}
pub fn text_rect_at(c:&Value,settings:&Value,at:f64)->Rect{let mut r=text_rect(c,settings);let m=layer_animation(c,at-number(&c["startMs"],0.),number(&c["endMs"],1.)-number(&c["startMs"],0.));r.x+=m.x;r.y+=m.y;r.w*=m.scale;r.h*=m.scale;r}
