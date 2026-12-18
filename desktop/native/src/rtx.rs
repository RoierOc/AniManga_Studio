//! Motor exclusivo de cine RTX: D3D11 en una ventana hija debajo del WebView2.
use libmpv2::Mpv;
use windows::core::w;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::*;
use std::time::{Duration, Instant};
use crate::player::mpv_command_args as command;

pub struct Snapshot {
    pub path: String,
    pub source: (i64, i64),
    pub pos: f64,
    pub paused: bool,
    props: Vec<(&'static str, String)>,
    sidecars: Vec<String>,
    selected_external: Option<String>,
}

fn sidecars(mpv: &Mpv) -> Vec<(i64, String)> {
    (0..mpv.get_property::<i64>("track-list/count").unwrap_or(0)).filter_map(|i| {
        let path = mpv.get_property::<String>(&format!("track-list/{i}/external-filename")).ok()?;
        let kind = mpv.get_property::<String>(&format!("track-list/{i}/type")).ok()?;
        if kind != "sub" || path.is_empty() { return None; }
        Some((mpv.get_property::<i64>(&format!("track-list/{i}/id")).ok()?, path))
    }).collect()
}

impl Snapshot {
    pub fn capture(mpv: &Mpv) -> Result<Self, String> {
        let path = mpv.get_property::<String>("path").map_err(|_| "El vídeo aún no está preparado")?;
        let pos = mpv.get_property::<f64>("time-pos").map_err(|_| "El vídeo aún no está preparado")?;
        let source = (mpv.get_property("video-params/w").unwrap_or(0), mpv.get_property("video-params/h").unwrap_or(0));
        let props = ["volume-max", "volume", "speed", "aid", "sid", "sub-delay", "sub-scale", "sub-pos",
            "sub-font", "sub-font-size", "sub-bold", "sub-outline-size", "sub-border-size", "sub-shadow-offset",
            "sub-ass-override", "sub-ass-style-overrides", "gamma", "brightness", "contrast", "saturation", "hue"]
            .into_iter().filter_map(|name| mpv.get_property::<String>(name).ok().map(|value| (name, value))).collect();
        let sid = mpv.get_property::<i64>("sid").unwrap_or(0);
        let external = sidecars(mpv);
        let selected_external = external.iter().find(|(id,_)| *id == sid).map(|(_,p)| p.clone());
        Ok(Self { path, source, pos, paused: mpv.get_property("pause").unwrap_or(false), props,
            sidecars: external.into_iter().map(|(_,p)| p).collect(), selected_external })
    }

    pub fn restore(&self, mpv: &Mpv, seek: bool) -> Result<(), String> {
        for path in &self.sidecars {
            let code = if let Some((id,_)) = sidecars(mpv).iter().find(|(_,p)| p == path) {
                command(mpv, &["sub-reload", &id.to_string()])
            } else { command(mpv, &["sub-add", path, "auto"]) };
            if code < 0 { return Err("No se pudo restaurar un subtítulo externo al cambiar de motor".into()); }
        }
        for (name,value) in &self.props { let _ = mpv.set_property(name, value.as_str()); }
        if let Some(path) = &self.selected_external {
            if let Some((id,_)) = sidecars(mpv).iter().find(|(_,p)| p == path) {
                mpv.set_property("sid", *id).map_err(|_| "No se pudo seleccionar el subtítulo externo")?;
            } else { return Err("El motor no confirmó el subtítulo externo".into()); }
        }
        if seek && command(mpv, &["seek", &self.pos.to_string(), "absolute+exact"]) < 0 {
            return Err("No se pudo recuperar la posición del vídeo".into());
        }
        mpv.set_property("pause", self.paused).map_err(|_| "No se pudo recuperar la pausa")?;
        Ok(())
    }
}

pub struct Renderer {
    mpv: Option<Mpv>,
    hwnd: HWND,
    pub snapshot: Snapshot,
    started: Instant,
    pub ready: bool,
}

impl Renderer {
    pub fn new(parent: HWND, viewport: (u32,u32), snapshot: Snapshot) -> Result<Self, String> {
        let scale = scale_for(snapshot.source, viewport)?;
        unsafe {
            let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("AniManga RTX"),
                WS_CHILD | WS_DISABLED, 0, 0, viewport.0 as i32, viewport.1 as i32,
                parent, None, None, None).map_err(|_| "No se pudo crear la superficie RTX")?;
            let built = Mpv::with_initializer(|init| {
                for (name,value) in [("vo","gpu"), ("gpu-api","d3d11"), ("hwdec","auto-safe"),
                    ("pause","yes"), ("keep-open","yes"), ("sub-auto","no"), ("osc","no"),
                    ("input-default-bindings","no"), ("input-vo-keyboard","no"), ("cursor-autohide","no"),
                    ("target-colorspace-hint","yes"), ("scale","ewa_lanczossharp"),
                    ("msg-level","all=warn,d3d11vpp=v")] { init.set_property(name,value)?; }
                init.set_property("wid", hwnd.0 as i64)?;
                init.set_property("start", snapshot.pos.to_string().as_str())?;
                init.set_property("vf", format!("@animanga_rtx:d3d11vpp=scale={scale:.6}:scaling-mode=nvidia").as_str())?;
                Ok(())
            });
            let mpv = match built {
                Ok(mpv) => mpv,
                Err(error) => {
                    eprintln!("[rtx] inicialización: {error:?}");
                    let _ = DestroyWindow(hwnd); return Err("No se pudo iniciar RTX VSR con Direct3D11".into());
                }
            };
            if command(&mpv, &["loadfile", &snapshot.path, "replace"]) < 0 {
                drop(mpv); let _ = DestroyWindow(hwnd); return Err("RTX no pudo abrir el vídeo".into());
            }
            Ok(Self { mpv: Some(mpv), hwnd, snapshot, started: Instant::now(), ready: false })
        }
    }

    pub fn mpv(&self) -> &Mpv { self.mpv.as_ref().unwrap() }

    pub fn poll(&mut self) -> Result<bool, String> {
        if self.ready { return Ok(true); }
        let width = self.mpv().get_property::<i64>("video-out-params/w").unwrap_or(0);
        if width > self.snapshot.source.0 && self.mpv().get_property::<f64>("time-pos").is_ok() {
            self.snapshot.restore(self.mpv(), false)?;
            self.ready = true;
            return Ok(true);
        }
        if self.started.elapsed() > Duration::from_secs(8) {
            return Err("RTX VSR no confirmó el escalado; se restauró el perfil anterior".into());
        }
        Ok(false)
    }

    pub fn show(&self) { unsafe { let _ = ShowWindow(self.hwnd, SW_SHOWNOACTIVATE); } }

    pub fn resize(&mut self, viewport: (u32,u32)) -> Result<(),String> {
        let scale = scale_for(self.snapshot.source, viewport)?;
        let snapshot = Snapshot::capture(self.mpv())?;
        unsafe { SetWindowPos(self.hwnd, None, 0,0,viewport.0 as i32,viewport.1 as i32,SWP_NOACTIVATE|SWP_NOZORDER)
            .map_err(|_| "No se pudo redimensionar RTX")?; }
        if command(self.mpv(), &["vf", "add", &format!("@animanga_rtx:d3d11vpp=scale={scale:.6}:scaling-mode=nvidia")]) < 0 {
            return Err("No se pudo ajustar el escalado RTX".into());
        }
        self.snapshot = snapshot;
        self.started = Instant::now();
        self.ready = false;
        Ok(())
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        self.mpv.take();
        unsafe { let _ = DestroyWindow(self.hwnd); }
    }
}

pub fn scale_for(source: (i64, i64), viewport: (u32, u32)) -> Result<f64, String> {
    if source.0 <= 0 || source.1 <= 0 || viewport.0 == 0 || viewport.1 == 0 {
        return Err("El vídeo todavía no confirmó su resolución".into());
    }
    let scale = (viewport.0 as f64 / source.0 as f64)
        .min(viewport.1 as f64 / source.1 as f64).min(2.0);
    if scale <= 1.01 { return Err("RTX VSR no se aplica: el vídeo no necesita ampliarse en esta ventana".into()); }
    Ok(scale)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn escala_respeta_origen_destino_y_limite() {
        assert_eq!(scale_for((1920,1080),(3840,2160)).unwrap(), 2.0);
        assert_eq!(scale_for((1920,1080),(2560,1440)).unwrap(), 4.0/3.0);
        assert_eq!(scale_for((640,360),(3840,2160)).unwrap(), 2.0);
        assert!(scale_for((3840,2160),(3840,2160)).is_err());
        assert!(scale_for((1920,1080),(1280,720)).is_err());
        assert!(scale_for((0,0),(3840,2160)).is_err());
    }

    #[test]
    #[ignore = "Requiere Windows RTX y ANIMANGA_RTX_FIXTURE sintético con dos audios y subtítulos"]
    fn renderer_conserva_estado_y_restaura_el_motor_anterior() {
        unsafe {
            let parent = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("RTX fixture"),
                WS_OVERLAPPEDWINDOW,0,0,640,360,None,None,None,None).unwrap();
            let source = Mpv::with_initializer(|init| {
                for (name,value) in [("vo","null"),("ao","null"),("pause","yes"),("sub-auto","no")] {
                    init.set_property(name,value)?;
                }
                Ok(())
            }).unwrap();
            let path = std::env::var("ANIMANGA_RTX_FIXTURE").expect("fixture sintético obligatorio");
            assert!(command(&source,&["loadfile",&path,"replace"]) >= 0);
            let until = Instant::now()+Duration::from_secs(3);
            while source.get_property::<f64>("time-pos").is_err() {
                assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            }
            source.set_property("aid",2i64).unwrap();
            let subtitle_path = std::env::temp_dir().join(format!("animanga-rtx-sub-{}.srt",std::process::id()));
            std::fs::write(&subtitle_path,"1\n00:00:00,000 --> 00:00:02,900\nSynthetic external subtitle\n").unwrap();
            assert!(command(&source,&["sub-add",subtitle_path.to_string_lossy().as_ref(),"select"])>=0);
            source.set_property("sid",2i64).unwrap();
            source.set_property("sub-delay",0.45f64).unwrap();
            source.set_property("sub-scale",1.2f64).unwrap();
            source.set_property("volume",37f64).unwrap();
            source.set_property("speed",1.25f64).unwrap();
            let snapshot = Snapshot::capture(&source).unwrap();
            let mut renderer = Renderer::new(parent,(640,360),snapshot).unwrap();
            let until = Instant::now()+Duration::from_secs(4);
            while !renderer.poll().unwrap() {
                assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            }
            renderer.show();
            let mpv = renderer.mpv();
            assert_eq!(mpv.get_property::<i64>("video-out-params/w").unwrap(),640);
            assert_eq!(mpv.get_property::<i64>("aid").unwrap(),2);
            assert_eq!(mpv.get_property::<i64>("sid").unwrap(),2);
            assert_eq!(sidecars(mpv).len(),1);
            assert!((mpv.get_property::<f64>("sub-delay").unwrap()-0.45).abs()<0.001);
            assert!((mpv.get_property::<f64>("volume").unwrap()-37.0).abs()<0.01);
            assert!((mpv.get_property::<f64>("speed").unwrap()-1.25).abs()<0.001);
            assert!(mpv.get_property::<bool>("pause").unwrap());
            let restored = Snapshot::capture(mpv).unwrap();
            drop(renderer);
            restored.restore(&source,true).unwrap();
            assert_eq!(source.get_property::<i64>("aid").unwrap(),2);
            assert!((source.get_property::<f64>("sub-delay").unwrap()-0.45).abs()<0.001);
            drop(source);
            std::fs::remove_file(subtitle_path).unwrap();
            DestroyWindow(parent).unwrap();
        }
    }
}
