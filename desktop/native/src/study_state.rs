use std::fmt::Write;

#[derive(Default)]
pub struct PhraseState {
    end: Option<(f64, bool)>,
}

impl PhraseState {
    pub fn arm(&mut self, start: f64, end: f64, pause: bool) -> bool {
        self.cancel();
        if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
            return false;
        }
        self.end = Some((end, pause));
        true
    }

    pub fn cancel(&mut self) { self.end = None; }

    pub fn advance(&mut self, pos: f64) -> Option<bool> {
        if let Some((end, pause)) = self.end {
            if pos.is_finite() && pos >= end {
                self.cancel();
                return Some(pause);
            }
        }
        None
    }
}

/// Todas las cadenas de IPC se serializan, incluso títulos y nombres de pistas.
pub fn json_string(value: &str) -> String {
    let mut out = String::from("\"");
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            ch if ch < ' ' => { let _ = write!(out, "\\u{:04x}", ch as u32); }
            ch => out.push(ch),
        }
    }
    out.push('"');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_intervals_never_arm_a_pause() {
        let mut state = PhraseState::default();
        for (start, end) in [(0.0, 0.0), (-1.0, 2.0), (2.0, 1.0), (f64::NAN, 3.0)] {
            assert!(!state.arm(start, end, true));
            assert_eq!(state.advance(10.0), None);
        }
    }

    #[test]
    fn ends_once_and_cancels_after_manual_seek() {
        let mut state = PhraseState::default();
        assert!(state.arm(10.0, 12.0, true));
        assert_eq!(state.advance(11.9), None);
        assert_eq!(state.advance(12.0), Some(true));
        assert_eq!(state.advance(13.0), None);
        assert!(state.arm(10.0, 12.0, true));
        state.cancel();
        assert_eq!(state.advance(13.0), None);
    }

    #[test]
    fn json_strings_cannot_inject_an_event() {
        assert_eq!(json_string("a\"\\\n\t\u{1}"), "\"a\\\"\\\\\\n\\t\\u0001\"");
        assert_eq!(json_string("日本語"), "\"日本語\"");
    }
}
