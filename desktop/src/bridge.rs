use base64::{Engine, engine::general_purpose::STANDARD};
use rune::Waker;
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
};

#[derive(Default)]
pub struct Inbox {
    pub state: Option<Value>,
    pub frame: Option<(u32, u32, Vec<u8>)>,
    pub error: Option<String>,
    pub open_project: Option<String>,
    pub thumbnails: std::collections::HashMap<String, (u32, u32, Vec<u8>)>,
}
pub struct Bridge {
    child: Child,
    input: ChildStdin,
    pub inbox: Arc<Mutex<Inbox>>,
    id: u64,
}
impl Bridge {
    pub fn start(project: &str, wake: Waker) -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let sibling = exe.parent().unwrap().join("splice-engine.exe");
        let engine = sibling;
        #[cfg(debug_assertions)]
        let engine = if engine.exists() {
            engine
        } else {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist/splice-engine.exe")
        };
        if !engine.exists() {
            return Err("Missing splice-engine.exe. Run npm run build:desktop first.".into());
        }
        let mut cmd = Command::new(engine);
        cmd.args(["--desktop-backend", project])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        let input = child.stdin.take().unwrap();
        let output = child.stdout.take().unwrap();
        let inbox = Arc::new(Mutex::new(Inbox::default()));
        let feed = inbox.clone();
        thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                let Ok(line) = line else { break };
                let Ok(v) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let mut inbox = feed.lock().unwrap();
                match v["type"].as_str().unwrap_or("") {
                    "state" => inbox.state = Some(v),
                    "open_project" => inbox.open_project = v["path"].as_str().map(str::to_string),
                    "frame" | "thumbnail" => {
                        if let (Some(w), Some(h), Some(raw)) = (
                            v["width"].as_u64(),
                            v["height"].as_u64(),
                            v["rgba"].as_str(),
                        ) {
                            if w <= 4096 && h <= 4096 {
                                if let Ok(data) = STANDARD.decode(raw) {
                                    if data.len() == w as usize * h as usize * 4 {
                                        if v["type"] == "thumbnail" {
                                            if let Some(key) = v["key"].as_str() {
                                                inbox
                                                    .thumbnails
                                                    .insert(key.into(), (w as u32, h as u32, data));
                                            }
                                        } else {
                                            inbox.frame = Some((w as u32, h as u32, data));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    "response" if v["ok"] == false => {
                        inbox.error = Some(v["error"].as_str().unwrap_or("Engine error").into())
                    }
                    _ => {}
                }
                drop(inbox);
                wake();
            }
            feed.lock().unwrap().error =
                Some("Editing engine stopped. Reopen the project to reconnect.".into());
            wake();
        });
        Ok(Self {
            child,
            input,
            inbox,
            id: 0,
        })
    }
    pub fn send(&mut self, mut v: Value) -> Result<(), String> {
        self.id += 1;
        v["id"] = json!(self.id);
        writeln!(self.input, "{v}")
            .and_then(|_| self.input.flush())
            .map_err(|e| e.to_string())
    }
}
impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.send(json!({"action":"close"}));
        for _ in 0..20 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(std::time::Duration::from_millis(10));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
