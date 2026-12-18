//! Prueba aislada de la ruta RTX sobre la render API actual. No modifica el reproductor.
use super::gl_addr;
use libmpv2::{Mpv, render::{RenderContext, RenderParam, RenderParamApiType, OpenGLInitParams}};
use windows::core::w;
use windows::Win32::Graphics::OpenGL::*;
use windows::Win32::Graphics::Gdi::{GetDC, ReleaseDC};
use windows::Win32::UI::WindowsAndMessaging::*;

#[test]
#[ignore = "Prueba Windows: crea un contexto GL oculto y procesa vídeo sintético sin audio"]
fn rtx_on_current_opengl_context() {
    unsafe {
        let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("RTX probe"),
            WS_OVERLAPPEDWINDOW, 0, 0, 8, 8, None, None, None, None).unwrap();
        let dc = GetDC(hwnd);
        let pfd = PIXELFORMATDESCRIPTOR {
            nSize: std::mem::size_of::<PIXELFORMATDESCRIPTOR>() as u16,
            nVersion: 1, dwFlags: PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER,
            iPixelType: PFD_TYPE_RGBA, cColorBits: 32, cDepthBits: 24, cStencilBits: 8,
            iLayerType: PFD_MAIN_PLANE.0 as u8, ..Default::default()
        };
        SetPixelFormat(dc, ChoosePixelFormat(dc, &pfd), &pfd).unwrap();
        let gl = wglCreateContext(dc).unwrap();
        wglMakeCurrent(dc, gl).unwrap();
        let log = std::env::temp_dir().join(format!("animanga-rtx-probe-{}.log", std::process::id()));
        let mut mpv = Mpv::with_initializer(|init| {
            for (name, value) in [("vo", "libmpv"), ("ao", "null"), ("hwdec", "auto-safe"),
                ("pause", "yes"), ("msg-level", "all=v")] { init.set_property(name, value)?; }
            init.set_property("log-file", log.to_string_lossy().as_ref())?;
            Ok(())
        }).unwrap();
        let render = RenderContext::new(mpv.ctx.as_mut(), vec![
            RenderParam::ApiType(RenderParamApiType::OpenGl),
            RenderParam::InitParams(OpenGLInitParams { get_proc_address: gl_addr, ctx: () }),
        ]).unwrap();
        let vf = mpv.set_property("vf", "d3d11vpp=scale=2:scaling-mode=nvidia");
        println!("RTX filter setup: {vf:?}");
        mpv.command("loadfile", &["av://lavfi:testsrc2=size=320x180:rate=24:duration=0.2"]).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(700));
        println!("Filtered width: {:?}", mpv.get_property::<i64>("video-out-params/w"));
        drop(render);
        drop(mpv);
        wglMakeCurrent(None, None).unwrap();
        wglDeleteContext(gl).unwrap();
        ReleaseDC(hwnd, dc);
        DestroyWindow(hwnd).unwrap();
        let contents = std::fs::read_to_string(&log).unwrap();
        for line in contents.lines().filter(|line| line.contains("d3d11") || line.contains("NVIDIA RTX") || line.contains("Failed")) {
            println!("{line}");
        }
        println!("Diagnostic log: {}", log.display());
    }
}

#[test]
#[ignore = "Prueba Windows: ruta D3D11 oculta con vídeo sintético, sin audio"]
fn rtx_on_d3d11_context() {
    unsafe {
        let hwnd = CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!("RTX D3D probe"),
            WS_OVERLAPPEDWINDOW, 0, 0, 8, 8, None, None, None, None).unwrap();
        let log = std::env::temp_dir().join(format!("animanga-rtx-d3d11-{}.log", std::process::id()));
        let mpv = Mpv::with_initializer(|init| {
            for (name, value) in [("vo", "gpu"), ("gpu-api", "d3d11"), ("ao", "null"),
                ("hwdec", "auto-safe"), ("pause", "yes"), ("msg-level", "all=v"),
                ("vf", "d3d11vpp=scale=2:scaling-mode=nvidia")] { init.set_property(name, value)?; }
            init.set_property("wid", hwnd.0 as i64)?;
            init.set_property("log-file", log.to_string_lossy().as_ref())?;
            Ok(())
        }).unwrap();
        mpv.command("loadfile", &["av://lavfi:testsrc2=size=320x180:rate=24:duration=0.2"]).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(3);
        let width = loop {
            let width = mpv.get_property::<i64>("video-out-params/w");
            if width.is_ok() || std::time::Instant::now() >= until { break width; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        println!("D3D11 filtered width: {width:?}");
        drop(mpv);
        DestroyWindow(hwnd).unwrap();
        let contents = std::fs::read_to_string(&log).unwrap();
        for line in contents.lines().filter(|line| line.contains("d3d11vpp") || line.contains("NVIDIA RTX") || line.contains("Failed")) {
            println!("{line}");
        }
        println!("Diagnostic log: {}", log.display());
        assert_eq!(width.unwrap(), 640);
        assert!(contents.contains("NVIDIA RTX Super Resolution enabled"));
    }
}

#[test]
#[ignore = "Integración Windows RTX con fixture sintético, ventana/composición ocultas"]
fn player_rtx_roundtrip_and_fallback() {
    use windows::core::Interface;
    use windows::Win32::Graphics::Direct3D::*;
    use windows::Win32::Graphics::Direct3D11::*;
    use windows::Win32::Graphics::DirectComposition::*;
    use windows::Win32::Graphics::Dxgi::IDXGIDevice;
    use windows::Win32::System::Com::*;
    use std::time::{Instant, Duration};
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
        let hwnd = CreateWindowExW(WS_EX_NOREDIRECTIONBITMAP,w!("STATIC"),w!("RTX integration"),
            WS_OVERLAPPEDWINDOW,0,0,640,360,None,None,None,None).unwrap();
        {
            let mut device = None;
            let mut context = None;
            D3D11CreateDevice(None,D3D_DRIVER_TYPE_HARDWARE,None,D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&[D3D_FEATURE_LEVEL_11_0]),D3D11_SDK_VERSION,Some(&mut device),None,Some(&mut context)).unwrap();
            let device = device.unwrap(); let context = context.unwrap();
            let dxgi: IDXGIDevice = device.cast().unwrap();
            let dcomp: IDCompositionDevice = DCompositionCreateDevice(&dxgi).unwrap();
            let visual = dcomp.CreateVisual().unwrap();
            let target = dcomp.CreateTargetForHwnd(hwnd,true).unwrap();
            target.SetRoot(&visual).unwrap(); dcomp.Commit().unwrap();
            let mut player = super::Player::new(hwnd,&device,&context,&visual,&dcomp,640,360).unwrap();
            let fixture = std::env::var("ANIMANGA_RTX_FIXTURE").expect("fixture requerido");
            player.load(&fixture,0.0); player.set_pause(true);
            let until = Instant::now()+Duration::from_secs(4);
            while player.time_pos().is_none() {
                player.render(); assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            }
            player.set_volume(37.0); player.set_track("aid","2"); player.set_prop("sub-delay","0.45");
            player.request_rtx("roundtrip".into());
            let until = Instant::now()+Duration::from_secs(5);
            let events = loop {
                player.render(); let events = player.profile_events();
                if !events.is_empty() { break events; }
                assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            };
            assert!(events[0].contains(r#""tier":"live_rtx""#), "{events:?}");
            assert!(events[0].contains(r#""error":null"#), "{events:?}");
            assert_eq!(player.engine().get_property::<i64>("aid").unwrap(),2);
            assert!(player.paused());
            player.seek_absolute(1.0);
            let until = Instant::now()+Duration::from_secs(3);
            while player.time_pos().unwrap_or(0.0)<0.9 {
                player.render(); assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            }
            player.set_shaders("off").unwrap();
            assert!(player.rtx.borrow().is_none());
            let until = Instant::now()+Duration::from_secs(3);
            while player.time_pos().unwrap_or(0.0)<0.9 {
                player.render(); assert!(Instant::now()<until); std::thread::sleep(Duration::from_millis(20));
            }
            assert!(player.paused());
            assert!((player.engine().get_property::<f64>("volume").unwrap()-37.0).abs()<0.01);
            player.resize(160,90);
            player.request_rtx("no-upscale".into()); player.render();
            let events = player.profile_events();
            assert!(events.iter().any(|e| e.contains("no necesita ampliarse")), "{events:?}");
            assert!(player.rtx.borrow().is_none());
            player.stop();
            assert!(player.is_idle());
            drop(player);
        }
        DestroyWindow(hwnd).unwrap(); CoUninitialize();
    }
}
