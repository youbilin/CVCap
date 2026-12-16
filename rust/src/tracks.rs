use crate::{CvcapManifest, CVCAP_SCHEMA};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const CVCAP_SCHEMA_V2: &str = "clickvideo.cvcap/2";

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SourceSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTrack {
    pub id: String,
    pub kind: String,
    pub role: String,
    pub path: Option<String>,
    pub status: String,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct TrackReport {
    pub id: &'static str,
    pub status: &'static str,
    pub issue: Option<&'static str>,
    pub at_ms: Option<u64>,
}

fn local(path: &str) -> bool {
    !path.chars().any(|c| c < ' ' || "\\:%?#".contains(c))
        && path
            .split('/')
            .all(|s| !s.is_empty() && !s.ends_with(['.', ' ']))
}

impl CvcapManifest {
    fn primary_tracks(&self) -> Vec<MediaTrack> {
        let t = &self.tracks;
        [
            (
                "screen",
                "video",
                "screen",
                t.screen_stream.as_ref().or(t.screen_mkv.as_ref()),
            ),
            ("mic", "audio", "microphone", t.mic_audio.as_ref()),
            ("system", "audio", "system", t.system_audio.as_ref()),
            ("camera", "video", "camera", t.camera.as_ref()),
        ]
        .into_iter()
        .map(|(id, kind, role, path)| MediaTrack {
            id: id.into(),
            kind: kind.into(),
            role: role.into(),
            path: path.cloned(),
            status: if path.is_some() {
                "recorded"
            } else {
                "unknown"
            }
            .into(),
            duration_ms: if path.is_some() {
                self.video.duration_ms
            } else {
                0
            },
            issue: None,
            at_ms: None,
        })
        .collect()
    }

    pub fn list_media_tracks(&self) -> Vec<MediaTrack> {
        if self.schema == CVCAP_SCHEMA_V2 {
            self.media_tracks.clone().unwrap_or_default()
        } else {
            self.primary_tracks()
        }
    }

    pub fn enable_v2(
        &mut self,
        source: Option<SourceSize>,
        reports: Vec<TrackReport>,
    ) -> Result<(), String> {
        let mut rows = self.primary_tracks();
        for report in reports {
            let t = rows
                .iter_mut()
                .find(|t| t.id == report.id)
                .ok_or("Unknown recording track")?;
            t.status = report.status.into();
            t.issue = report.issue.map(String::from);
            t.at_ms = report.at_ms.map(|ms| ms.min(self.video.duration_ms));
        }
        self.media_tracks = Some(rows);
        self.schema = CVCAP_SCHEMA_V2.into();
        self.time_base = Some("1/1000".into());
        self.source_size = source;
        self.validate_tracks()
    }

    pub fn validate_tracks(&self) -> Result<(), String> {
        if self.schema == CVCAP_SCHEMA {
            return Ok(());
        }
        if self.schema != CVCAP_SCHEMA_V2 || self.time_base.as_deref() != Some("1/1000") {
            return Err("Unsupported manifest schema or timeBase".into());
        }
        if self
            .source_size
            .is_some_and(|s| s.width.min(s.height) == 0 || s.width.max(s.height) > 16384)
        {
            return Err("Invalid sourceSize".into());
        }
        let t = &self.tracks;
        for rel in [
            &t.screen_stream,
            &t.screen_mkv,
            &t.frames_index,
            &t.cursor,
            &t.events,
            &t.edit,
        ]
        .into_iter()
        .flatten()
        {
            if !local(rel) {
                return Err("Invalid package path".into());
            }
        }
        let primary = self.primary_tracks();
        let mut ids = HashSet::new();
        let mut paths = HashSet::new();
        for row in self.media_tracks.as_ref().ok_or("Missing mediaTracks")? {
            if !(1..=64).contains(&row.id.len())
                || !row
                    .id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
                || !ids.insert(row.id.as_str())
            {
                return Err("Invalid or duplicate track id".into());
            }
            if let Some(alias) = primary.iter().find(|p| p.id == row.id) {
                if row.kind != alias.kind || row.role != alias.role || row.path != alias.path {
                    return Err(format!("Track alias mismatch: {}", row.id));
                }
            } else if row.kind != "audio"
                || !matches!(
                    row.role.as_str(),
                    "microphone" | "system" | "application" | "narration"
                )
            {
                return Err("Unsupported additional media track".into());
            }
            let saved = matches!(row.status.as_str(), "recorded" | "silent" | "interrupted");
            if (!saved
                && !matches!(
                    row.status.as_str(),
                    "unknown" | "disabled" | "failed" | "no-data"
                ))
                || (row.id == "screen" && !saved)
                || row.path.is_some() != saved
                || row
                    .path
                    .as_ref()
                    .is_some_and(|p| !local(p) || !paths.insert(p.to_lowercase()))
                || row.duration_ms != if saved { self.video.duration_ms } else { 0 }
                || row.issue.as_ref().is_some_and(String::is_empty)
                || row.at_ms.is_some_and(|ms| ms > self.video.duration_ms)
            {
                return Err(format!("Invalid media track: {}", row.id));
            }
        }
        if primary.iter().any(|p| !ids.contains(p.id.as_str())) {
            return Err("Missing primary track".into());
        }
        Ok(())
    }
}
