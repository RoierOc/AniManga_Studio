// Nits reported by DXGI may be zero when the panel has no usable profile.
#[derive(Clone, Copy, Default)]
pub struct Settings {
    pub original: bool,
    pub expand: bool,
    pub peak: u32,
}

impl Settings {
    pub fn target(self, panel: f32) -> u32 {
        if self.original { return 0; }
        if (250..=10000).contains(&self.peak) { return self.peak; }
        if (250.0..=10000.0).contains(&panel) { panel.round() as u32 } else { 0 }
    }

    pub fn expand_sdr(self, panel: f32, hdr: bool, gamma: &str) -> bool {
        self.expand && !hdr && self.target(panel) >= 400 &&
            matches!(gamma, "bt.1886" | "bt.709" | "srgb" | "gamma2.2" | "gamma2.4")
    }
}

#[test]
fn limits_and_transfer_functions() {
    let mut s = Settings { expand: true, ..Default::default() };
    assert_eq!(s.target(1036.9), 1037);
    assert_eq!(s.target(f32::NAN), 0);
    assert!(!s.expand_sdr(300., false, "srgb"));
    assert!(!s.expand_sdr(1000., true, "pq"));
    assert!(!s.expand_sdr(1000., false, ""));
    assert!(s.expand_sdr(1000., false, "bt.1886"));
    s.peak = 600;
    assert_eq!(s.target(1037.), 600);
    s.original = true;
    assert_eq!(s.target(1037.), 0);
    assert!(!s.expand_sdr(1037., false, "bt.709"));
}
