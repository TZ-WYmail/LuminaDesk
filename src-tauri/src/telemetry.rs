use rdev::{Event, EventType, Key};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_EVENTS: usize = 8192;
const DRIFT_BASELINE_SEC: u64 = 300;
const DRIFT_RECENT_SEC: u64 = 180;

#[derive(Clone, Copy, PartialEq, Eq)]
enum EventKind {
    Key,
    Click,
    Wheel,
}

struct EventRecord {
    at: Instant,
    kind: EventKind,
}

struct RhythmSample {
    elapsed_sec: u64,
    kpm: u64,
    cpm: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub active: bool,
    pub paused: bool,
    pub elapsed_sec: u64,
    pub kpm: u64,
    pub cpm: u64,
    pub key_count: u64,
    pub typing_keys: u64,
    pub delete_count: u64,
    pub click_count: u64,
    pub wheel_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    #[serde(flatten)]
    pub snapshot: Snapshot,
    pub minutes: u64,
    pub char_estimate: u64,
    pub net_input: u64,
    pub delete_rate: f64,
    pub curve: Vec<f64>,
}

#[derive(Default)]
pub struct Telemetry {
    active: bool,
    paused: bool,
    start: Option<Instant>,
    started_ms: Option<u128>,
    paused_at: Option<Instant>,
    paused_total: Duration,
    pressed: HashSet<String>,
    events: VecDeque<EventRecord>,
    samples: VecDeque<RhythmSample>,
    last_sample_sec: Option<u64>,
    baseline_kpm_sum: u64,
    baseline_sample_count: usize,
    keys: u64,
    typing: u64,
    deletes: u64,
    clicks: u64,
    wheels: u64,
    minute_keys: HashMap<u64, u64>,
    minute_clicks: HashMap<u64, u64>,
}

impl Telemetry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn active(&self) -> bool {
        self.active
    }

    pub fn paused(&self) -> bool {
        self.paused
    }

    pub fn started_ms(&self) -> Option<u128> {
        self.started_ms
    }

    pub fn start(&mut self) -> Snapshot {
        self.keys = 0;
        self.typing = 0;
        self.deletes = 0;
        self.clicks = 0;
        self.wheels = 0;
        self.events.clear();
        self.samples.clear();
        self.last_sample_sec = None;
        self.baseline_kpm_sum = 0;
        self.baseline_sample_count = 0;
        self.minute_keys.clear();
        self.minute_clicks.clear();
        self.pressed.clear();
        self.paused_total = Duration::ZERO;
        self.paused_at = None;
        self.paused = false;
        self.start = Some(Instant::now());
        self.started_ms = Some(
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
        );
        self.active = true;
        self.snapshot()
    }

    pub fn pause(&mut self) -> Snapshot {
        if self.active && !self.paused {
            self.paused = true;
            self.paused_at = Some(Instant::now());
        }
        self.snapshot()
    }

    pub fn resume(&mut self) -> Snapshot {
        if self.active && self.paused {
            if let Some(at) = self.paused_at.take() {
                self.paused_total += at.elapsed();
            }
            self.paused = false;
        }
        self.snapshot()
    }

    pub fn stop(&mut self) -> Summary {
        let summary = self.build_summary();
        self.active = false;
        self.paused = false;
        self.start = None;
        self.paused_at = None;
        self.samples.clear();
        self.last_sample_sec = None;
        summary
    }

    pub fn handle(&mut self, event: Event) {
        if !self.active || self.paused {
            return;
        }
        match event.event_type {
            EventType::KeyPress(key) => {
                if is_modifier(&key) {
                    return;
                }
                let id = format!("{key:?}");
                if !self.pressed.insert(id) {
                    return;
                }
                self.keys += 1;
                self.push(EventKind::Key);
                let minute = self.minute_index();
                *self.minute_keys.entry(minute).or_insert(0) += 1;
                if is_delete(&key) {
                    self.deletes += 1;
                } else if !is_navigation(&key) {
                    self.typing += 1;
                }
            }
            EventType::KeyRelease(key) => {
                self.pressed.remove(&format!("{key:?}"));
            }
            EventType::ButtonPress(_) => {
                self.clicks += 1;
                self.push(EventKind::Click);
                let minute = self.minute_index();
                *self.minute_clicks.entry(minute).or_insert(0) += 1;
            }
            EventType::Wheel { .. } => {
                self.wheels += 1;
                self.push(EventKind::Wheel);
            }
            _ => {}
        }
    }

    pub fn record_sample(&mut self) {
        if !self.active || self.paused {
            return;
        }
        let snapshot = self.snapshot();
        self.record_rhythm_sample(snapshot.elapsed_sec, snapshot.kpm, snapshot.cpm);
    }

    fn record_rhythm_sample(&mut self, elapsed_sec: u64, kpm: u64, cpm: u64) {
        if self.last_sample_sec == Some(elapsed_sec) {
            return;
        }
        self.last_sample_sec = Some(elapsed_sec);
        if elapsed_sec <= DRIFT_BASELINE_SEC {
            self.baseline_kpm_sum += kpm;
            self.baseline_sample_count += 1;
        }
        let recent_start = elapsed_sec.saturating_sub(DRIFT_RECENT_SEC);
        while self.samples.front().is_some_and(|sample| sample.elapsed_sec < recent_start) {
            self.samples.pop_front();
        }
        self.samples.push_back(RhythmSample { elapsed_sec, kpm, cpm });
    }

    pub fn check_drift(&self) -> bool {
        self.active && !self.paused && self.has_drift_at(self.elapsed_sec())
    }

    fn has_drift_at(&self, elapsed_sec: u64) -> bool {
        if elapsed_sec < DRIFT_BASELINE_SEC || self.baseline_sample_count < 30 {
            return false;
        }
        let recent_start = elapsed_sec.saturating_sub(DRIFT_RECENT_SEC);
        let mut recent_kpm_sum = 0u64;
        let mut recent_cpm_sum = 0u64;
        let mut recent_count = 0usize;
        for sample in self.samples.iter().rev() {
            if sample.elapsed_sec < recent_start {
                break;
            }
            recent_kpm_sum += sample.kpm;
            recent_cpm_sum += sample.cpm;
            recent_count += 1;
        }
        if recent_count < 60 {
            return false;
        }
        let baseline = self.baseline_kpm_sum as f64 / self.baseline_sample_count as f64;
        let recent_kpm = recent_kpm_sum as f64 / recent_count as f64;
        let recent_cpm = recent_cpm_sum as f64 / recent_count as f64;

        baseline >= 25.0 && recent_kpm < baseline * 0.25 && recent_cpm < 3.0
    }

    fn push(&mut self, kind: EventKind) {
        self.events.push_back(EventRecord {
            at: Instant::now(),
            kind,
        });
        if self.events.len() > MAX_EVENTS {
            self.events.pop_front();
        }
    }

    fn minute_index(&self) -> u64 {
        self.elapsed_sec() / 60
    }

    pub fn elapsed_sec(&self) -> u64 {
        let Some(start) = self.start else {
            return 0;
        };
        let end = self.paused_at.unwrap_or_else(Instant::now);
        end.saturating_duration_since(start)
            .saturating_sub(self.paused_total)
            .as_secs()
    }

    pub fn snapshot(&self) -> Snapshot {
        if !self.active {
            return Snapshot {
                active: false,
                paused: false,
                elapsed_sec: 0,
                kpm: 0,
                cpm: 0,
                key_count: self.keys,
                typing_keys: self.typing,
                delete_count: self.deletes,
                click_count: self.clicks,
                wheel_count: self.wheels,
            };
        }
        let cutoff = Instant::now().checked_sub(Duration::from_secs(60));
        let mut keys = 0u64;
        let mut clicks = 0u64;
        let mut wheels = 0u64;
        for event in self.events.iter().rev() {
            if let Some(cutoff) = cutoff {
                if event.at < cutoff {
                    break;
                }
            }
            match event.kind {
                EventKind::Key => keys += 1,
                EventKind::Click => clicks += 1,
                EventKind::Wheel => wheels += 1,
            }
        }
        Snapshot {
            active: true,
            paused: self.paused,
            elapsed_sec: self.elapsed_sec(),
            kpm: keys,
            cpm: clicks + (wheels as f64 * 0.5).round() as u64,
            key_count: self.keys,
            typing_keys: self.typing,
            delete_count: self.deletes,
            click_count: self.clicks,
            wheel_count: self.wheels,
        }
    }

    pub fn build_summary(&self) -> Summary {
        let mut snapshot = self.snapshot();
        let effective_minutes = (snapshot.elapsed_sec.max(60) as f64) / 60.0;
        snapshot.kpm = (self.keys as f64 / effective_minutes).round() as u64;
        snapshot.cpm =
            ((self.clicks as f64 + self.wheels as f64 * 0.5) / effective_minutes).round() as u64;

        let char_estimate = (self.typing as f64 / 2.5).round() as u64;
        let net_input = char_estimate.saturating_sub(self.deletes);
        let delete_rate = self.deletes as f64 / (char_estimate + self.deletes).max(1) as f64;
        Summary {
            minutes: ((snapshot.elapsed_sec as f64 / 60.0).round() as u64).max(1),
            char_estimate,
            net_input,
            delete_rate: (delete_rate * 1000.0).round() / 1000.0,
            curve: self.curve(),
            snapshot,
        }
    }

    pub fn curve(&self) -> Vec<f64> {
        let minutes = ((self.elapsed_sec() as f64 / 60.0).ceil() as usize).max(1);
        let mut values: Vec<f64> = (0..minutes)
            .map(|minute| *self.minute_keys.get(&(minute as u64)).unwrap_or(&0) as f64)
            .collect();
        if values.len() > 24 {
            let bucket = values.len() as f64 / 24.0;
            values = (0..24)
                .map(|index| {
                    let start = (index as f64 * bucket).floor() as usize;
                    let end = (((index + 1) as f64 * bucket).floor() as usize).max(start + 1);
                    let slice = &values[start..end.min(values.len())];
                    slice.iter().sum::<f64>() / slice.len().max(1) as f64
                })
                .collect();
        }
        while values.len() < 8 {
            values.push(0.0);
        }
        let max = values.iter().fold(1.0f64, |acc, value| acc.max(*value));
        values
            .into_iter()
            .map(|value| ((value / max) * 1000.0).round() / 1000.0)
            .collect()
    }
}

fn is_modifier(key: &Key) -> bool {
    matches!(
        key,
        Key::ShiftLeft
            | Key::ShiftRight
            | Key::ControlLeft
            | Key::ControlRight
            | Key::Alt
            | Key::AltGr
            | Key::MetaLeft
            | Key::MetaRight
            | Key::CapsLock
            | Key::NumLock
            | Key::ScrollLock
    )
}

fn is_delete(key: &Key) -> bool {
    matches!(key, Key::Backspace | Key::Delete)
}

fn is_navigation(key: &Key) -> bool {
    matches!(
        key,
        Key::Escape
            | Key::Tab
            | Key::Return
            | Key::Home
            | Key::End
            | Key::PageUp
            | Key::PageDown
            | Key::Insert
            | Key::LeftArrow
            | Key::RightArrow
            | Key::UpArrow
            | Key::DownArrow
            | Key::F1
            | Key::F2
            | Key::F3
            | Key::F4
            | Key::F5
            | Key::F6
            | Key::F7
            | Key::F8
            | Key::F9
            | Key::F10
            | Key::F11
            | Key::F12
    )
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_focus_uses_first_five_minutes_after_they_leave_the_recent_window() {
        for minutes in [45, 60, 90] {
            let end = minutes * 60;
            let mut telemetry = Telemetry::new();
            for elapsed in 0..=end {
                let kpm = if elapsed < end - DRIFT_RECENT_SEC { 80 } else { 2 };
                telemetry.record_rhythm_sample(elapsed, kpm, 0);
            }
            assert_eq!(telemetry.baseline_sample_count, 301);
            assert_eq!(telemetry.samples.len(), 181);
            assert!(telemetry.has_drift_at(end), "missing drift after {minutes} minutes");
        }
    }

    #[test]
    fn sustained_input_and_sparse_recent_samples_do_not_trigger_drift() {
        let mut telemetry = Telemetry::new();
        for elapsed in 0..=90 * 60 {
            telemetry.record_rhythm_sample(elapsed, 80, 0);
        }
        assert!(!telemetry.has_drift_at(90 * 60));
        telemetry.record_rhythm_sample(100 * 60, 0, 0);
        assert!(!telemetry.has_drift_at(100 * 60));
    }

    #[test]
    fn fresh_session_resets_baseline_and_paused_samples_do_not_count() {
        let mut telemetry = Telemetry::new();
        telemetry.start();
        telemetry.record_rhythm_sample(0, 80, 0);
        telemetry.record_rhythm_sample(0, 80, 0);
        assert_eq!(telemetry.baseline_sample_count, 1);
        telemetry.pause();
        telemetry.record_sample();
        assert_eq!(telemetry.baseline_sample_count, 1);
        assert!(!telemetry.check_drift());
        telemetry.stop();
        telemetry.start();
        assert_eq!(telemetry.baseline_sample_count, 0);
        assert_eq!(telemetry.baseline_kpm_sum, 0);
        assert!(telemetry.samples.is_empty());
    }
}
