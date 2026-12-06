use gdk_pixbuf::Pixbuf;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdaptiveTheme {
    pub tone: String, // "dark" | "light"
    pub source_label: String,
    pub fingerprint: String,
    pub mean_luma: f64,
    pub p85_luma: f64,
    pub busyness: f64,
    pub dominant_rgb: [u8; 3],
    pub base_rgb: [u8; 3],
    pub surface_rgb: [u8; 3],
    pub accent_hex: String,
    pub accent_rgb: String,
    pub accent_glow: String,
    pub widget_alpha: f64,
    pub timer_alpha: f64,
    pub main_alpha: f64,
}

impl Default for AdaptiveTheme {
    fn default() -> Self {
        compute_from_stats(0.14, 0.22, 0.22, (20, 34, 46), true, "默认深色琉璃")
    }
}

pub fn sample_desktop_theme() -> AdaptiveTheme {
    let prefer_dark = read_gsetting("org.gnome.desktop.interface", "color-scheme")
        .map(|val| val.contains("prefer-dark"))
        .unwrap_or(true);

    let picture_options = read_gsetting("org.gnome.desktop.background", "picture-options")
        .unwrap_or_else(|| "zoom".into());

    if picture_options == "none" {
        if let Some(hex) = read_gsetting("org.gnome.desktop.background", "primary-color") {
            if let Some((r, g, b)) = parse_hex_color(&hex) {
                let luma = rel_luma(r, g, b);
                return compute_from_stats(
                    luma,
                    luma,
                    0.04,
                    (r, g, b),
                    prefer_dark,
                    "纯色桌面背景",
                );
            }
        }
    }

    let uri = if prefer_dark {
        read_gsetting("org.gnome.desktop.background", "picture-uri-dark")
            .filter(|value| !value.is_empty())
            .or_else(|| read_gsetting("org.gnome.desktop.background", "picture-uri"))
    } else {
        read_gsetting("org.gnome.desktop.background", "picture-uri")
            .filter(|value| !value.is_empty())
            .or_else(|| read_gsetting("org.gnome.desktop.background", "picture-uri-dark"))
    };

    if let Some(uri) = uri {
        if let Some(path) = parse_file_uri(&uri) {
            if let Some(theme) = analyze_wallpaper_file(&path, prefer_dark) {
                return theme;
            }
        }
    }

    if let Some(hex) = read_gsetting("org.gnome.desktop.background", "primary-color") {
        if let Some((r, g, b)) = parse_hex_color(&hex) {
            let luma = rel_luma(r, g, b);
            return compute_from_stats(luma, luma, 0.08, (r, g, b), prefer_dark, "桌面主色");
        }
    }

    if prefer_dark {
        AdaptiveTheme::default()
    } else {
        compute_from_stats(0.84, 0.90, 0.12, (226, 234, 244), false, "默认浅色磨砂")
    }
}

pub fn wallpaper_fingerprint() -> String {
    let scheme = read_gsetting("org.gnome.desktop.interface", "color-scheme").unwrap_or_default();
    let uri = read_gsetting("org.gnome.desktop.background", "picture-uri").unwrap_or_default();
    let uri_dark =
        read_gsetting("org.gnome.desktop.background", "picture-uri-dark").unwrap_or_default();
    let opts = read_gsetting("org.gnome.desktop.background", "picture-options").unwrap_or_default();
    let primary = read_gsetting("org.gnome.desktop.background", "primary-color").unwrap_or_default();
    let active_uri = if scheme.contains("prefer-dark") && !uri_dark.is_empty() {
        &uri_dark
    } else {
        &uri
    };
    let mtime = parse_file_uri(active_uri)
        .and_then(|p| std::fs::metadata(p).ok())
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{scheme}|{uri}|{uri_dark}|{opts}|{primary}|{mtime}")
}

fn read_gsetting(schema: &str, key: &str) -> Option<String> {
    let output = Command::new("gsettings")
        .args(["get", schema, key])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Some(text.trim_matches('\'').to_string())
}

fn parse_file_uri(uri: &str) -> Option<PathBuf> {
    let trimmed = uri.trim();
    let raw = if let Some(rest) = trimmed.strip_prefix("file://") {
        rest
    } else if trimmed.starts_with('/') {
        trimmed
    } else {
        return None;
    };
    let decoded = percent_decode(raw);
    let path = PathBuf::from(decoded);
    if path.exists() {
        Some(path)
    } else {
        None
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_hex_color(input: &str) -> Option<(u8, u8, u8)> {
    let hex = input.trim().trim_start_matches('#');
    if hex.len() == 6 {
        let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
        let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
        let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
        return Some((r, g, b));
    }
    if hex.len() == 12 {
        let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
        let g = u8::from_str_radix(&hex[4..6], 16).ok()?;
        let b = u8::from_str_radix(&hex[8..10], 16).ok()?;
        return Some((r, g, b));
    }
    None
}

pub fn analyze_wallpaper_file(path: &Path, prefer_dark: bool) -> Option<AdaptiveTheme> {
    let pixbuf = Pixbuf::from_file_at_scale(path, 96, 60, false).ok()?;
    let width = pixbuf.width() as usize;
    let height = pixbuf.height() as usize;
    let channels = pixbuf.n_channels() as usize;
    let stride = pixbuf.rowstride() as usize;
    if width < 4 || height < 4 || channels < 3 {
        return None;
    }
    let bytes = pixbuf.read_pixel_bytes();
    let data = bytes.as_ref();

    // Sample primarily the right-side widget region (x: 62%..98%, y: 4%..72%)
    // blended with a light whole-screen sample for global harmony.
    let rx0 = (width as f64 * 0.62) as usize;
    let rx1 = ((width as f64 * 0.98) as usize).max(rx0 + 1);
    let ry0 = (height as f64 * 0.04) as usize;
    let ry1 = ((height as f64 * 0.72) as usize).max(ry0 + 1);

    let mut region_lumas = Vec::with_capacity((rx1 - rx0) * (ry1 - ry0));
    let mut edge_sum = 0.0f64;
    let mut edge_count = 0usize;

    let mut hue_weights = [0.0f64; 24];
    let mut hue_r = [0.0f64; 24];
    let mut hue_g = [0.0f64; 24];
    let mut hue_b = [0.0f64; 24];

    let mut total_r = 0.0f64;
    let mut total_g = 0.0f64;
    let mut total_b = 0.0f64;
    let mut total_weight = 0.0f64;

    let pixel_at = |x: usize, y: usize| -> (u8, u8, u8) {
        let off = y * stride + x * channels;
        (data[off], data[off + 1], data[off + 2])
    };

    for y in 0..height {
        for x in 0..width {
            let (r, g, b) = pixel_at(x, y);
            let in_right = x >= rx0 && x < rx1 && y >= ry0 && y < ry1;
            let weight_loc = if in_right { 2.4 } else { 0.45 };

            let luma = rel_luma(r, g, b);
            if in_right {
                region_lumas.push(luma);
                if x + 1 < rx1 {
                    let (nr, ng, nb) = pixel_at(x + 1, y);
                    edge_sum += (luma - rel_luma(nr, ng, nb)).abs();
                    edge_count += 1;
                }
                if y + 1 < ry1 {
                    let (dr, dg, db) = pixel_at(x, y + 1);
                    edge_sum += (luma - rel_luma(dr, dg, db)).abs();
                    edge_count += 1;
                }
            }

            let (h, s, _l) = rgb_to_hsl(r, g, b);
            let chroma_weight = weight_loc * (0.2 + s * 2.6);
            total_r += r as f64 * weight_loc;
            total_g += g as f64 * weight_loc;
            total_b += b as f64 * weight_loc;
            total_weight += weight_loc;

            if s >= 0.09 {
                let bucket = (((h / 360.0) * 24.0).floor() as usize).min(23);
                hue_weights[bucket] += chroma_weight;
                hue_r[bucket] += r as f64 * chroma_weight;
                hue_g[bucket] += g as f64 * chroma_weight;
                hue_b[bucket] += b as f64 * chroma_weight;
            }
        }
    }

    if region_lumas.is_empty() {
        return None;
    }

    let mean_luma = region_lumas.iter().sum::<f64>() / region_lumas.len() as f64;
    let variance = region_lumas
        .iter()
        .map(|l| (l - mean_luma).powi(2))
        .sum::<f64>()
        / region_lumas.len() as f64;
    let luma_std = variance.sqrt();
    let edge_mean = if edge_count > 0 {
        edge_sum / edge_count as f64
    } else {
        0.0
    };

    region_lumas.sort_by(|a, b| a.total_cmp(b));
    let p85_idx = ((region_lumas.len() as f64 * 0.85) as usize).min(region_lumas.len() - 1);
    let p85_luma = region_lumas[p85_idx];

    let busyness = (luma_std * 2.2 + edge_mean * 3.8).clamp(0.0, 1.0);

    // Pick smoothed dominant hue bucket.
    let mut best_bucket = 0usize;
    let mut best_score = 0.0f64;
    for b in 0..24 {
        let prev = (b + 23) % 24;
        let next = (b + 1) % 24;
        let score = hue_weights[b] + 0.45 * (hue_weights[prev] + hue_weights[next]);
        if score > best_score {
            best_score = score;
            best_bucket = b;
        }
    }

    let dom_rgb = if best_score > total_weight * 0.06 && hue_weights[best_bucket] > 0.0 {
        let w = hue_weights[best_bucket];
        (
            (hue_r[best_bucket] / w).round().clamp(0.0, 255.0) as u8,
            (hue_g[best_bucket] / w).round().clamp(0.0, 255.0) as u8,
            (hue_b[best_bucket] / w).round().clamp(0.0, 255.0) as u8,
        )
    } else {
        (
            (total_r / total_weight.max(1.0)).round().clamp(0.0, 255.0) as u8,
            (total_g / total_weight.max(1.0)).round().clamp(0.0, 255.0) as u8,
            (total_b / total_weight.max(1.0)).round().clamp(0.0, 255.0) as u8,
        )
    };

    let source_label = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.chars().take(24).collect::<String>())
        .unwrap_or_else(|| "桌面壁纸".into());

    Some(compute_from_stats(
        mean_luma,
        p85_luma,
        busyness,
        dom_rgb,
        prefer_dark,
        &source_label,
    ))
}

fn compute_from_stats(
    mean_luma: f64,
    p85_luma: f64,
    busyness: f64,
    dom_rgb: (u8, u8, u8),
    _prefer_dark: bool,
    source_label: &str,
) -> AdaptiveTheme {
    let effective_luma = mean_luma * 0.72 + p85_luma * 0.28;
    let is_light = effective_luma >= 0.46;

    let (dom_h, dom_s, _dom_l) = rgb_to_hsl(dom_rgb.0, dom_rgb.1, dom_rgb.2);
    let has_chroma = dom_s >= 0.09;
    let hue = if has_chroma { dom_h } else { 196.0 };

    // Base glass tint derives directly from the desktop's dominant hue so the card blends naturally.
    let (base_rgb, surface_rgb) = if is_light {
        let tint_sat = if has_chroma {
            (dom_s * 0.35).clamp(0.10, 0.28)
        } else {
            0.08
        };
        let base = hsl_to_rgb(hue, tint_sat, 0.94);
        let surf = hsl_to_rgb(hue, tint_sat * 0.85, 0.88);
        (base, surf)
    } else {
        let tint_sat = if has_chroma {
            (dom_s * 0.55).clamp(0.18, 0.44)
        } else {
            0.22
        };
        let base = hsl_to_rgb(hue, tint_sat, 0.13);
        let surf = hsl_to_rgb(hue, tint_sat * 0.9, 0.08);
        (base, surf)
    };

    // Smart adaptive opacity:
    // - Higher busyness (stars, foliage, patterns) -> higher frost opacity so background noise won't blur text.
    // - Mid-tone backgrounds (near 0.45) -> higher opacity for crisp text separation.
    // - Timer (always-on-top over arbitrary app windows) gets an extra legibility cushion.
    let mid_proximity = (1.0 - ((effective_luma - 0.45).abs() * 2.2)).clamp(0.0, 1.0);
    let widget_alpha = if is_light {
        (0.72 + busyness * 0.14 + mid_proximity * 0.04).clamp(0.70, 0.88)
    } else {
        (0.64 + busyness * 0.16 + mid_proximity * 0.06).clamp(0.62, 0.82)
    };
    let timer_alpha = (widget_alpha + 0.08).clamp(0.72, 0.90);
    let main_alpha = (widget_alpha + 0.14).clamp(0.80, 0.93);

    // Harmonized readable accent color: bright pastel glow on dark glass, deep saturated ink on light glass.
    let accent_tup = if !has_chroma {
        if is_light {
            (13, 118, 138)
        } else {
            (159, 232, 242)
        }
    } else if is_light {
        hsl_to_rgb(hue, (dom_s * 1.15).clamp(0.55, 0.82), 0.36)
    } else {
        hsl_to_rgb(hue, (dom_s * 1.10).clamp(0.58, 0.86), 0.76)
    };

    let accent_hex = format!(
        "#{:02x}{:02x}{:02x}",
        accent_tup.0, accent_tup.1, accent_tup.2
    );
    let accent_rgb = format!("{}, {}, {}", accent_tup.0, accent_tup.1, accent_tup.2);
    let accent_glow = if is_light {
        format!("rgba({}, 0.28)", accent_rgb)
    } else {
        format!("rgba({}, 0.44)", accent_rgb)
    };

    AdaptiveTheme {
        tone: if is_light { "light".into() } else { "dark".into() },
        source_label: source_label.to_string(),
        fingerprint: String::new(),
        mean_luma: (mean_luma * 1000.0).round() / 1000.0,
        p85_luma: (p85_luma * 1000.0).round() / 1000.0,
        busyness: (busyness * 1000.0).round() / 1000.0,
        dominant_rgb: [dom_rgb.0, dom_rgb.1, dom_rgb.2],
        base_rgb: [base_rgb.0, base_rgb.1, base_rgb.2],
        surface_rgb: [surface_rgb.0, surface_rgb.1, surface_rgb.2],
        accent_hex,
        accent_rgb,
        accent_glow,
        widget_alpha: (widget_alpha * 1000.0).round() / 1000.0,
        timer_alpha: (timer_alpha * 1000.0).round() / 1000.0,
        main_alpha: (main_alpha * 1000.0).round() / 1000.0,
    }
}

fn rel_luma(r: u8, g: u8, b: u8) -> f64 {
    0.2126 * (r as f64 / 255.0) + 0.7152 * (g as f64 / 255.0) + 0.0722 * (b as f64 / 255.0)
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let rf = r as f64 / 255.0;
    let gf = g as f64 / 255.0;
    let bf = b as f64 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let l = (max + min) * 0.5;
    if (max - min).abs() < 1e-6 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let mut h = if (max - rf).abs() < 1e-6 {
        (gf - bf) / d + if gf < bf { 6.0 } else { 0.0 }
    } else if (max - gf).abs() < 1e-6 {
        (bf - rf) / d + 2.0
    } else {
        (rf - gf) / d + 4.0
    };
    h *= 60.0;
    (h, s, l)
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> (u8, u8, u8) {
    if s <= 1e-6 {
        let v = (l * 255.0).round().clamp(0.0, 255.0) as u8;
        return (v, v, v);
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let hk = (h % 360.0) / 360.0;
    let hue_to_rgb = |mut t: f64| -> f64 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    let r = (hue_to_rgb(hk + 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8;
    let g = (hue_to_rgb(hk) * 255.0).round().clamp(0.0, 255.0) as u8;
    let b = (hue_to_rgb(hk - 1.0 / 3.0) * 255.0).round().clamp(0.0, 255.0) as u8;
    (r, g, b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_real_wallpapers() {
        let cases = [
            ("/usr/share/backgrounds/mizuno-as-Winter_Grand_Triangle.jpg", true, "dark"),
            ("/usr/share/backgrounds/Resolute_Raccoon_Wallpaper_Light_3840x2160.png", false, "light"),
            ("/usr/share/backgrounds/Resolute_Raccoon_Wallpaper_Dimmed_3840x2160.png", true, "dark"),
            // Both right-side regions are deep teal / deep plum even in Ubuntu Light variants,
            // so adaptive dark glass preserves text contrast better than forced white frost.
            ("/usr/share/backgrounds/cnusr25-Simple_Raccoon_Light.png", false, "dark"),
            ("/usr/share/backgrounds/ezspain-Ubuntu_Coffee_Mug_Light.png", false, "dark"),
            ("/usr/share/backgrounds/ezspain-Ubuntu_Coffee_Mug_Dark.png", true, "dark"),
        ];
        for (path_str, prefer_dark, expected_tone) in cases {
            let path = Path::new(path_str);
            if path.exists() {
                let theme = analyze_wallpaper_file(path, prefer_dark).expect("wallpaper");
                println!("{path_str} => {theme:?}");
                assert_eq!(theme.tone, expected_tone);
                assert!(theme.widget_alpha >= 0.62 && theme.widget_alpha <= 0.88);
                assert!(theme.timer_alpha >= 0.72 && theme.timer_alpha <= 0.90);
            }
        }
    }

    #[test]
    fn compute_from_stats_light_dark_and_busyness() {
        let calm_dark = compute_from_stats(0.15, 0.20, 0.05, (28, 42, 92), true, "calm-dark");
        let busy_dark = compute_from_stats(0.15, 0.20, 0.85, (28, 42, 92), true, "busy-dark");
        let mid_tone = compute_from_stats(0.45, 0.45, 0.15, (112, 118, 128), false, "mid-tone");
        let warm_light = compute_from_stats(0.80, 0.88, 0.10, (240, 200, 150), false, "warm-light");

        assert_eq!(calm_dark.tone, "dark");
        assert_eq!(busy_dark.tone, "dark");
        assert!(busy_dark.widget_alpha > calm_dark.widget_alpha);
        assert!(busy_dark.timer_alpha > busy_dark.widget_alpha);
        assert!(busy_dark.main_alpha > busy_dark.timer_alpha);

        assert_eq!(mid_tone.tone, "dark");
        assert!(mid_tone.widget_alpha > calm_dark.widget_alpha);

        assert_eq!(warm_light.tone, "light");
        assert!(warm_light.base_rgb[0] >= warm_light.base_rgb[2]);
        assert!(warm_light.widget_alpha >= 0.70 && warm_light.widget_alpha <= 0.88);
    }
}
