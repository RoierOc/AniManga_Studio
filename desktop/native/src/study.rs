//! Cliente mpv dedicado a estudio. Nunca sondea propiedades desde el render.
use std::collections::VecDeque;
use std::ffi::{CStr, CString};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use libmpv2_sys as mp;
use crate::study_state::{json_string, PhraseState};

pub const TIMER_STUDY: usize = 3;
const PROPS: &[&str] = &[
    "sid", "secondary-sid", "sub-delay", "secondary-sub-delay", "sub-scale",
    "secondary-sub-scale", "sub-pos", "secondary-sub-pos", "sub-visibility",
    "secondary-sub-visibility",
];

pub enum Command {
    AddTrack(String),
    Configure(Vec<(&'static str, String)>),
    Play { start: f64, end: f64, pause_at_end: bool },
    Cancel,
    Pause(bool),
    Stop,
}

pub struct StudyWorker {
    pub session: String,
    tx: mpsc::Sender<Command>,
    events: Arc<Mutex<VecDeque<String>>>,
    join: Option<JoinHandle<()>>,
}

impl StudyWorker {
    /// El cliente nace en el hilo propietario. El worker es su único usuario
    /// y lo destruye antes de liberar el Mpv principal.
    pub fn start(parent: *mut mp::mpv_handle, session: String) -> Option<Self> {
        if session.is_empty() || session.len() > 128 { return None; }
        let client = unsafe { mp::mpv_create_client(parent, c"animanga-study".as_ptr()) };
        if client.is_null() { return None; }
        let addr = client as usize;
        let (tx, rx) = mpsc::channel();
        let events = Arc::new(Mutex::new(VecDeque::new()));
        let output = events.clone();
        let name = session.clone();
        let join = thread::spawn(move || run(addr as *mut mp::mpv_handle, name, rx, output));
        Some(Self { session, tx, events, join: Some(join) })
    }

    pub fn send(&self, cmd: Command) { let _ = self.tx.send(cmd); }
    pub fn drain(&self) -> Vec<String> {
        self.events.lock().unwrap_or_else(|e| e.into_inner()).drain(..).collect()
    }
}

impl Drop for StudyWorker {
    fn drop(&mut self) {
        self.send(Command::Stop);
        // El bucle espera como máximo 30 ms por eventos, nunca desde p.render().
        if let Some(join) = self.join.take() { let _ = join.join(); }
    }
}

fn get(ctx: *mut mp::mpv_handle, key: &str) -> Option<String> {
    let key = CString::new(key).ok()?;
    let ptr = unsafe { mp::mpv_get_property_string(ctx, key.as_ptr()) };
    if ptr.is_null() { return None; }
    let value = unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() };
    unsafe { mp::mpv_free(ptr.cast()); }
    Some(value)
}

fn set(ctx: *mut mp::mpv_handle, key: &str, val: &str) -> bool {
    let (Ok(key), Ok(val)) = (CString::new(key), CString::new(val)) else { return false; };
    unsafe { mp::mpv_set_property_string(ctx, key.as_ptr(), val.as_ptr()) >= 0 }
}

fn command(ctx: *mut mp::mpv_handle, args: &[&str]) -> bool {
    let Ok(args) = args.iter().map(|a| CString::new(*a)).collect::<Result<Vec<_>, _>>() else { return false; };
    let mut ptrs: Vec<_> = args.iter().map(|a| a.as_ptr()).collect();
    ptrs.push(std::ptr::null());
    unsafe { mp::mpv_command(ctx, ptrs.as_mut_ptr()) >= 0 }
}

fn restore(ctx: *mut mp::mpv_handle, props: &[(&str, String)]) {
    // mpv no permite la misma pista en ambos roles. Liberar la secundaria
    // antes de recuperar sid evita que un intercambio deje la principal en "no".
    if props.iter().any(|(key, _)| *key == "sid" || *key == "secondary-sid") {
        set(ctx, "secondary-sid", "no");
    }
    for (key, value) in props { set(ctx, key, value); }
}

fn emit(events: &Arc<Mutex<VecDeque<String>>>, session: &str, event: &str, payload: &str) {
    let value = format!("{{\"event\":{},\"session\":{}{payload}}}", json_string(event), json_string(session));
    let mut queue = events.lock().unwrap_or_else(|e| e.into_inner());
    // ponytail: cola acotada; los mensajes pos son sustituibles, errores/ready no.
    if event == "study_position" {
        queue.retain(|item| !item.starts_with("{\"event\":\"study_position\""));
    }
    if queue.len() >= 64 { queue.pop_front(); }
    queue.push_back(value);
}

fn error(events: &Arc<Mutex<VecDeque<String>>>, session: &str, text: &str) {
    emit(events, session, "study_error", &format!(",\"error\":{}", json_string(text)));
}

fn ready(ctx: *mut mp::mpv_handle, session: &str, events: &Arc<Mutex<VecDeque<String>>>) {
    let count = get(ctx, "track-list/count").and_then(|s| s.parse::<usize>().ok()).unwrap_or(0).min(256);
    let mut tracks = Vec::new();
    for i in 0..count {
        let key = |k: &str| format!("track-list/{i}/{k}");
        if get(ctx, &key("type")).as_deref() != Some("sub") { continue; }
        let id = get(ctx, &key("id")).and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
        let index = get(ctx, &key("ff-index")).and_then(|s| s.parse::<u32>().ok());
        let external = get(ctx, &key("external")).as_deref() == Some("yes");
        let text = |k: &str| json_string(&get(ctx, &key(k)).unwrap_or_default());
        let idx = index.map(|n| n.to_string()).unwrap_or_else(|| "null".into());
        tracks.push(format!("{{\"id\":{id},\"type\":\"sub\",\"src_id\":{idx},\"ff_index\":{idx},\"external\":{external},\"external_filename\":{},\"lang\":{},\"title\":{},\"codec\":{}}}", text("external-filename"), text("lang"), text("title"), text("codec")));
    }
    let caps = [
        ("secondary_sid", "secondary-sid"), ("secondary_visibility", "secondary-sub-visibility"),
        ("secondary_pos", "secondary-sub-pos"), ("secondary_scale", "secondary-sub-scale"),
        ("secondary_delay", "secondary-sub-delay"),
    ].iter().map(|(name, prop)| format!("{}:{}", json_string(name), get(ctx, prop).is_some())).collect::<Vec<_>>().join(",");
    emit(events, session, "study_ready", &format!(",\"tracks\":[{}],\"capabilities\":{{{caps}}}", tracks.join(",")));
}

fn run(ctx: *mut mp::mpv_handle, session: String, rx: mpsc::Receiver<Command>, events: Arc<Mutex<VecDeque<String>>>) {
    let snapshot: Vec<_> = PROPS.iter().filter_map(|key| get(ctx, key).map(|val| (*key, val))).collect();
    unsafe {
        mp::mpv_observe_property(ctx, 1, c"time-pos".as_ptr(), mp::mpv_format_MPV_FORMAT_DOUBLE);
        mp::mpv_observe_property(ctx, 2, c"pause".as_ptr(), mp::mpv_format_MPV_FORMAT_FLAG);
    }
    ready(ctx, &session, &events);
    let mut phrase = PhraseState::default();
    let mut paused = get(ctx, "pause").as_deref() == Some("yes");
    let mut pos = 0.0;
    let mut last_emit = Instant::now();
    let mut internal_seek = false;
    let mut arming: Option<(f64, f64, bool)> = None;
    'worker: loop {
        while let Ok(cmd) = rx.try_recv() {
            match cmd {
                Command::AddTrack(path) => {
                    let normalize = |p: &str| p.replace('\\', "/").to_lowercase();
                    let count = get(ctx, "track-list/count").and_then(|s| s.parse::<usize>().ok()).unwrap_or(0).min(256);
                    let existing = (0..count).find_map(|i| {
                        if get(ctx, &format!("track-list/{i}/type")).as_deref() != Some("sub") { return None; }
                        let filename = get(ctx, &format!("track-list/{i}/external-filename"))?;
                        if normalize(&filename) == normalize(&path) { get(ctx, &format!("track-list/{i}/id")) } else { None }
                    });
                    let loaded = if let Some(id) = existing { command(ctx, &["sub-reload", &id]) }
                                 else { command(ctx, &["sub-add", &path, "auto"]) };
                    if loaded {
                        ready(ctx, &session, &events);
                    } else {
                        emit(&events, &session, "study_track_error", ",\"error\":\"No se pudo cargar la pista externa\"");
                    }
                }
                Command::Stop => break 'worker,
                Command::Cancel => { phrase.cancel(); arming = None; internal_seek = false; }
                Command::Pause(value) => {
                    phrase.cancel(); arming = None; internal_seek = false;
                    set(ctx, "pause", if value { "yes" } else { "no" });
                    paused = value;
                }
                Command::Configure(props) => {
                    if props.iter().any(|(key, _)| matches!(*key, "sid" | "sub-delay")) {
                        phrase.cancel(); arming = None;
                    }
                    let mut before: Vec<_> = props.iter().filter_map(|(k, _)| get(ctx, k).map(|v| (*k, v))).collect();
                    if props.iter().any(|(k, _)| *k == "sid") && !before.iter().any(|(k, _)| *k == "secondary-sid") {
                        if let Some(value) = get(ctx, "secondary-sid") { before.push(("secondary-sid", value)); }
                    }
                    let mut ok = props.iter().all(|(key, _)| PROPS.contains(key) && get(ctx, key).is_some());
                    for (key, value) in &props {
                        if (*key == "sid" || *key == "secondary-sid") && value != "no" {
                            let count = get(ctx, "track-list/count").and_then(|s| s.parse::<usize>().ok()).unwrap_or(0).min(256);
                            ok &= (0..count).any(|i| {
                                get(ctx, &format!("track-list/{i}/type")).as_deref() == Some("sub")
                                    && get(ctx, &format!("track-list/{i}/id")).as_ref() == Some(value)
                            });
                        }
                    }
                    if ok {
                        if props.iter().any(|(key, _)| *key == "sid") { set(ctx, "secondary-sid", "no"); }
                        for (key, value) in &props { if !set(ctx, key, value) { ok = false; break; } }
                        if !props.iter().any(|(key, _)| *key == "secondary-sid") {
                            if let Some((_, value)) = before.iter().find(|(key, _)| *key == "secondary-sid") {
                                set(ctx, "secondary-sid", value);
                            }
                        }
                    }
                    if !ok {
                        restore(ctx, &before);
                        error(&events, &session, "Esta versión de mpv no pudo aplicar la configuración de estudio");
                    }
                }
                Command::Play { start, end, pause_at_end } => {
                    phrase.cancel(); arming = None;
                    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
                        error(&events, &session, "El intervalo de la frase no es válido"); continue;
                    }
                    // No evaluar pos viejo mientras el seek está pendiente: armar tras RESTART.
                    if command(ctx, &["seek", &start.to_string(), "absolute+exact"]) {
                        internal_seek = true;
                        arming = Some((start, end, pause_at_end));
                        set(ctx, "pause", "no");
                    } else { error(&events, &session, "No se pudo reproducir la frase"); }
                }
            }
        }
        let event = unsafe { &*mp::mpv_wait_event(ctx, 0.03) };
        match event.event_id {
            mp::mpv_event_id_MPV_EVENT_SHUTDOWN | mp::mpv_event_id_MPV_EVENT_END_FILE => {
                phrase.cancel(); arming = None;
            }
            mp::mpv_event_id_MPV_EVENT_SEEK => {
                if !internal_seek { phrase.cancel(); arming = None; }
            }
            mp::mpv_event_id_MPV_EVENT_PLAYBACK_RESTART => {
                internal_seek = false;
                if let Some((start, end, pause)) = arming.take() {
                    // RESTART puede preceder al siguiente evento time-pos; no usar el
                    // tiempo del seek anterior para terminar inmediatamente la frase.
                    pos = get(ctx, "time-pos").and_then(|s| s.parse::<f64>().ok()).unwrap_or(start);
                    phrase.arm(start, end, pause);
                }
            }
            mp::mpv_event_id_MPV_EVENT_PROPERTY_CHANGE if !event.data.is_null() => {
                let prop = unsafe { &*(event.data as *const mp::mpv_event_property) };
                if !prop.data.is_null() {
                    if event.reply_userdata == 1 && prop.format == mp::mpv_format_MPV_FORMAT_DOUBLE {
                        pos = unsafe { *(prop.data as *const f64) };
                    } else if event.reply_userdata == 2 && prop.format == mp::mpv_format_MPV_FORMAT_FLAG {
                        paused = unsafe { *(prop.data as *const i32) } != 0;
                        if paused { phrase.cancel(); arming = None; }
                    }
                }
            }
            _ => {}
        }
        if let Some(pause) = phrase.advance(pos) {
            if pause { set(ctx, "pause", "yes"); paused = true; }
            emit(&events, &session, "study_phrase_end", "");
        }
        if pos.is_finite() && last_emit.elapsed() >= Duration::from_millis(100) {
            emit(&events, &session, "study_position", &format!(",\"pos\":{pos},\"paused\":{paused}"));
            last_emit = Instant::now();
        }
    }
    restore(ctx, &snapshot);
    unsafe { mp::mpv_destroy(ctx); }
}

#[cfg(test)]
mod integration_tests {
    use super::*;

    #[test]
    #[ignore = "Necesita ANIMANGA_STUDY_FIXTURE y libmpv Windows; vídeo sintético, vo/ao=null"]
    fn native_session_selects_replays_and_restores_real_properties() {
        let fixture = std::env::var("ANIMANGA_STUDY_FIXTURE").expect("fixture requerida");
        let ctx = unsafe { mp::mpv_create() };
        assert!(!ctx.is_null());
        for (key, value) in [("vo", "null"), ("ao", "null"), ("pause", "yes"), ("keep-open", "yes"), ("hwdec", "no")] {
            unsafe {
                assert!(mp::mpv_set_option_string(ctx, CString::new(key).unwrap().as_ptr(), CString::new(value).unwrap().as_ptr()) >= 0);
            }
        }
        unsafe { assert!(mp::mpv_initialize(ctx) >= 0); }
        assert!(command(ctx, &["loadfile", &fixture, "replace"]));
        let until = Instant::now() + Duration::from_secs(5);
        while get(ctx, "track-list/count").and_then(|s| s.parse::<usize>().ok()).unwrap_or(0) < 4 {
            assert!(Instant::now() < until, "las pistas no cargaron");
            thread::sleep(Duration::from_millis(20));
        }
        assert!(set(ctx, "sid", "1"));
        assert!(set(ctx, "sub-delay", "0.4"));
        let worker = StudyWorker::start(ctx, "synthetic".into()).unwrap();
        let until = Instant::now() + Duration::from_secs(3);
        let ready = loop {
            if let Some(event) = worker.drain().into_iter().find(|e| e.contains("study_ready")) { break event; }
            assert!(Instant::now() < until, "no hubo ready");
            thread::sleep(Duration::from_millis(20));
        };
        assert!(ready.contains("\"lang\":\"eng\""), "{ready}");
        assert!(ready.contains("\"lang\":\"jpn\""), "{ready}");
        assert!(ready.contains("\"ff_index\":1"), "{ready}");
        println!("Capacidades reales: {ready}");
        for capability in ["secondary_sid", "secondary_visibility", "secondary_pos", "secondary_delay"] {
            assert!(ready.contains(&format!("\"{capability}\":true")), "{ready}");
        }
        let original_secondary_delay = get(ctx, "secondary-sub-delay").unwrap();
        let original_secondary_visibility = get(ctx, "secondary-sub-visibility").unwrap();
        worker.send(Command::Configure(vec![("sid", "2".into()), ("sub-delay", "-0.2".into()),
            ("secondary-sid", "1".into()), ("secondary-sub-delay", "0.7".into()),
            ("secondary-sub-visibility", "no".into())]));
        let until = Instant::now() + Duration::from_secs(3);
        while get(ctx, "sid").as_deref() != Some("2") {
            assert!(Instant::now() < until, "configurar no cambió la pista");
            thread::sleep(Duration::from_millis(20));
        }
        let until = Instant::now() + Duration::from_secs(3);
        while get(ctx, "secondary-sub-visibility").as_deref() != Some("no") {
            assert!(Instant::now() < until, "no se ocultó la ayuda");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(get(ctx, "secondary-sid").as_deref(), Some("1"));
        assert_eq!(get(ctx, "sub-delay").unwrap().parse::<f64>().unwrap(), -0.2);
        assert_eq!(get(ctx, "secondary-sub-delay").unwrap().parse::<f64>().unwrap(), 0.7);
        worker.send(Command::Play { start: 0.5, end: 1.1, pause_at_end: true });
        worker.send(Command::Configure(vec![("secondary-sub-visibility", "yes".into())]));
        let until = Instant::now() + Duration::from_secs(4);
        loop {
            if worker.drain().iter().any(|e| e.contains("study_phrase_end")) { break; }
            assert!(Instant::now() < until, "no terminó la frase");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(get(ctx, "pause").as_deref(), Some("yes"));
        let pos = get(ctx, "time-pos").unwrap().parse::<f64>().unwrap();
        assert!((1.1..1.35).contains(&pos), "pausa fuera del límite: {pos}");
        worker.send(Command::Play { start: 2.0, end: 3.0, pause_at_end: true });
        worker.send(Command::Pause(true));
        worker.send(Command::Configure(vec![("sub-pos", "65".into())]));
        let until = Instant::now() + Duration::from_secs(3);
        while get(ctx, "sub-pos").and_then(|value| value.parse::<f64>().ok()) != Some(65.0) {
            assert!(Instant::now() < until, "no se procesó la pausa serializada");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(get(ctx, "pause").as_deref(), Some("yes"), "Play anterior no deshace pausa manual");
        let sidecar = std::env::temp_dir().join(format!("animanga-study-{}.ja.srt", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::write(&sidecar, "1\n00:00:01,000 --> 00:00:03,000\nこんにちは\n").unwrap();
        worker.send(Command::AddTrack(sidecar.to_string_lossy().into_owned()));
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            if worker.drain().iter().any(|e| e.contains("study_ready") && e.contains("external_filename") && e.contains("animanga-study-")) { break; }
            assert!(Instant::now() < until, "no se confirmó la pista externa añadida");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(get(ctx, "sid").as_deref(), Some("2")); // sub-add auto no cambia la pista principal
        let track_count = get(ctx, "track-list/count").unwrap();
        worker.send(Command::AddTrack(sidecar.to_string_lossy().into_owned()));
        let until = Instant::now() + Duration::from_secs(3);
        loop {
            if worker.drain().iter().any(|e| e.contains("study_ready") && e.contains("animanga-study-")) { break; }
            assert!(Instant::now() < until, "no se confirmó recarga de pista externa");
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(get(ctx, "track-list/count").unwrap(), track_count, "no duplicar pistas al descargarlas de nuevo");
        let original_visibility = get(ctx, "sub-visibility").unwrap();
        worker.send(Command::Configure(vec![("sub-visibility", "no".into())]));
        let until = Instant::now() + Duration::from_secs(3);
        while get(ctx, "sub-visibility").as_deref() != Some("no") {
            assert!(Instant::now() < until, "no se ocultó el subtítulo nativo duplicado");
            thread::sleep(Duration::from_millis(20));
        }
        drop(worker);
        assert_eq!(get(ctx, "sub-visibility").unwrap(), original_visibility);
        assert_eq!(get(ctx, "sid").as_deref(), Some("1"));
        assert_eq!(get(ctx, "sub-delay").unwrap().parse::<f64>().unwrap(), 0.4);
        assert_eq!(get(ctx, "secondary-sub-delay").unwrap(), original_secondary_delay);
        assert_eq!(get(ctx, "secondary-sub-visibility").unwrap(), original_secondary_visibility);
        assert_eq!(get(ctx, "pause").as_deref(), Some("yes"), "salir no reanuda");
        unsafe { mp::mpv_terminate_destroy(ctx); }
        std::fs::remove_file(sidecar).unwrap();
    }
}
