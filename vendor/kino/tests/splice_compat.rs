use kino::{dag, schema::Timeline};
#[test]
fn rounded_boundaries_cover_anchors_and_fade_out_are_evaluated() {
    let t:Timeline=serde_json::from_value(serde_json::json!({"schemaVersion":1,"canvas":{"width":320,"height":180,"fps":30},"assets":[{"id":"a","kind":"svg","svgMarkup":"<svg xmlns='http://www.w3.org/2000/svg'/>"}],"tracks":[{"id":"V1","kind":"video"}],"clips":[{"id":"c","trackId":"V1","assetId":"a","timelineStartMs":0,"sourceInMs":0,"sourceOutMs":1000,"speed":3,"durationMs":333,"fadeOutMs":100,"viewport":{"width":1,"height":1,"anchorX":0.2,"anchorY":0.8}}]})).unwrap();
    t.ensure_valid().unwrap();
    assert_eq!(t.duration_ms(), 333);
    let p = dag::evaluate(&t, 332);
    assert_eq!(p.layers.len(), 1);
    assert!((p.layers[0].opacity - 0.01).abs() < 1e-6);
    assert_eq!(p.layers[0].viewport.as_ref().unwrap().anchor_x, 0.2);
    assert!(dag::evaluate(&t, 333).layers.is_empty());
}
