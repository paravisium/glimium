//! Communication USB-C Série avec une clé matérielle Klenium (ESP32-C3).
//! Protocole JSON ligne-par-ligne (115200 bauds, 8N1 raw) :
//!   → {"cmd":"info"}
//!   ← {"ok":true,"proto":"klenium-v1","id":"<16hex>","fw":"1.0.0"}
//!   → {"cmd":"challenge","salt":"<64hex>"}
//!   ← {"ok":true,"status":"touch"}
//!   ← {"ok":true,"id":"<16hex>","response":"<64hex>"}

use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KleniumInfo {
    pub port: String,
    pub id: String,
    pub fw: String,
    pub proto: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KleniumChallengeResult {
    pub id: String,
    pub response: String,
}

#[derive(Debug, Deserialize)]
struct WireReply {
    ok: Option<bool>,
    proto: Option<String>,
    id: Option<String>,
    fw: Option<String>,
    status: Option<String>,
    response: Option<String>,
    error: Option<String>,
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::fs::{self, OpenOptions};
    use std::io::{Read, Write};
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::io::AsRawFd;
    use std::process::Command;

    pub fn candidate_ports() -> Vec<String> {
        let mut out = Vec::new();
        if let Ok(entries) = fs::read_dir("/dev") {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if name.starts_with("ttyACM") || name.starts_with("ttyUSB") {
                    out.push(format!("/dev/{name}"));
                }
            }
        }
        out.sort();
        out
    }

    fn configure_port(path: &str) {
        let _ = Command::new("stty")
            .args(["-F", path, "115200", "cs8", "-cstopb", "-parenb", "raw", "-echo", "-hupcl"])
            .status();
    }

    pub fn exchange(path: &str, cmd_line: &str, timeout: Duration, expect_response: bool) -> Result<WireReply, String> {
        configure_port(path);
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(0x800 | 0x100) // O_NONBLOCK | O_NOCTTY
            .open(path)
            .map_err(|e| format!("ouverture {path}: {e}"))?;

        let _ = file.as_raw_fd();
        // Vide d'éventuels octets résiduels (ex. logs de boot)
        let mut drain = [0u8; 512];
        let drain_start = Instant::now();
        while drain_start.elapsed() < Duration::from_millis(80) {
            match file.read(&mut drain) {
                Ok(n) if n > 0 => continue,
                _ => std::thread::sleep(Duration::from_millis(10)),
            }
        }

        file.write_all(cmd_line.as_bytes())
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.flush())
            .map_err(|e| format!("écriture {path}: {e}"))?;

        let start = Instant::now();
        let mut buf = String::new();
        let mut chunk = [0u8; 256];

        while start.elapsed() < timeout {
            match file.read(&mut chunk) {
                Ok(n) if n > 0 => {
                    buf.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    while let Some(pos) = buf.find('\n') {
                        let raw_line = buf[..pos].trim().to_string();
                        buf.drain(..=pos);
                        // Extrait le JSON même si un log de boot précède `{`
                        let json_part = match raw_line.find('{') {
                            Some(i) => &raw_line[i..],
                            None => continue,
                        };
                        if let Ok(reply) = serde_json::from_str::<WireReply>(json_part) {
                            if expect_response && reply.status.as_deref() == Some("touch") {
                                // L'ESP32 attend l'appui physique sur BOOT : on continue à lire
                                continue;
                            }
                            return Ok(reply);
                        }
                    }
                }
                _ => std::thread::sleep(Duration::from_millis(20)),
            }
        }
        Err("délai dépassé".into())
    }
}

#[cfg(not(target_os = "linux"))]
mod platform {
    use super::*;

    pub fn candidate_ports() -> Vec<String> {
        Vec::new()
    }

    pub fn exchange(_path: &str, _cmd_line: &str, _timeout: Duration, _expect_response: bool) -> Result<WireReply, String> {
        Err("USB Série Klenium non pris en charge sur cette plateforme (utilise Web Serial ou BLE)".into())
    }
}

pub fn probe_blocking() -> Option<KleniumInfo> {
    for port in platform::candidate_ports() {
        if let Ok(reply) = platform::exchange(&port, r#"{"cmd":"info"}"#, Duration::from_millis(1200), false) {
            if reply.ok == Some(true) && reply.proto.as_deref() == Some("klenium-v1") {
                if let Some(id) = reply.id {
                    if is_hex(&id, 16) {
                        return Some(KleniumInfo {
                            port,
                            id,
                            fw: reply.fw.unwrap_or_else(|| "1.0.0".into()),
                            proto: "klenium-v1".into(),
                        });
                    }
                }
            }
        }
    }
    None
}

pub fn challenge_blocking(salt: &str) -> Result<KleniumChallengeResult, String> {
    let clean = salt.trim().to_ascii_lowercase();
    if !is_hex(&clean, 64) {
        return Err("salt invalide".into());
    }
    let info = probe_blocking().ok_or_else(|| "Aucune clé Klenium détectée en USB-C".to_string())?;
    let cmd = format!(r#"{{"cmd":"challenge","salt":"{clean}"}}"#);
    let reply = platform::exchange(&info.port, &cmd, Duration::from_secs(18), true)?;
    if reply.ok != Some(true) {
        let err = reply.error.unwrap_or_else(|| "refusé".into());
        return Err(if err == "timeout" {
            "Temps écoulé : appuie sur le bouton de ta clé Klenium".into()
        } else {
            err
        });
    }
    let id = reply.id.unwrap_or(info.id);
    let response = reply.response.ok_or_else(|| "réponse incomplète".to_string())?;
    if !is_hex(&id, 16) || !is_hex(&response, 64) {
        return Err("réponse invalide".into());
    }
    Ok(KleniumChallengeResult { id, response })
}
