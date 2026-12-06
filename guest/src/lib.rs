//! Fleet Monitor uses only the safe, installation-wide Activity snapshot
//! and the package's own managed presentation. No network or secrets.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tilecast_package_guest::{CallError, activity, host_io, managed};
use time::{Duration, OffsetDateTime, format_description::well_known::Rfc3339};

const DATA_SOURCE: &str = "gbyo.fleet-monitor.fleet";
const ROW_LIMIT: usize = 12; // Summary plus eleven screens.
const PAGE_LIMIT: usize = 100;
const MAX_PAGES: usize = 20;
const SCAN_BUDGET_MS: u64 = 15_000;

#[unsafe(no_mangle)]
pub extern "C" fn run_job(in_ptr: u32, in_len: u32) -> i32 {
    // SAFETY: the host supplies the input buffer for the duration of the call.
    let job = unsafe { std::slice::from_raw_parts(in_ptr as *const u8, in_len as usize) }.to_vec();
    if job != b"refresh" {
        return -1;
    }
    match refresh() {
        Ok(()) => 0,
        Err(_) => -1,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn handle_ui_request(_: u32, _: u32, _: u32, _: u32) -> i32 {
    -1
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Screen {
    screen_id: String,
    screen_name: String,
    health: String,
    health_reason: String,
    online: bool,
    last_contact_at: Option<String>,
    current_presentation: Option<Session>,
}

#[derive(Debug, Deserialize)]
struct Session {
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    items: Vec<Screen>,
    next_cursor: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
struct Row {
    screen: String,
    reachability: String,
    health: String,
    presentation: String,
    contact: String,
}

fn text(value: &str, max: usize) -> String {
    // Bound both Unicode scalar count and bytes; strip control characters.
    let cleaned: String = value.chars().filter(|c| !c.is_control()).collect();
    let mut out = String::new();
    for c in cleaned.trim().chars() {
        if out.len() + c.len_utf8() > max {
            break;
        }
        out.push(c);
    }
    if out.is_empty() { "—".into() } else { out }
}

fn timestamp(value: OffsetDateTime) -> String {
    value.format(&Rfc3339).expect("valid UTC clock")
}

fn contact_at(value: Option<&str>) -> String {
    value
        .and_then(|s| OffsetDateTime::parse(s, &Rfc3339).ok())
        .map(|t| timestamp(t.to_offset(time::UtcOffset::UTC).replace_nanosecond(0).expect("valid nanoseconds")))
        .unwrap_or_else(|| "—".into())
}

fn health_label(screen: &Screen) -> String {
    let state = match screen.health.as_str() {
        "healthy" => "Healthy",
        "impaired" => "Impaired",
        "offline" => "Offline",
        "unmeasured" => "Unmeasured",
        _ => "Unknown",
    };
    let reason = match screen.health_reason.as_str() {
        "playing" => "playback confirmed",
        "never_reported" => "never reported",
        "heartbeat_grace_exceeded" => "heartbeat overdue",
        "no_player_status" => "no Player status",
        "safe_mode" => "safe mode",
        "playback_error" => "playback error",
        "not_in_foreground" => "not in foreground",
        "storage_pressure" => "storage pressure",
        "synchronization_error" => "synchronization error",
        "playback_not_expected" => "no playback expected",
        "playback_not_confirmed" => "playback not confirmed",
        _ => "reason unavailable",
    };
    format!("{state} · {reason}")
}

fn priority(screen: &Screen) -> u8 {
    match screen.health.as_str() {
        "offline" => 0,
        "impaired" => 1,
        "healthy" => 3,
        _ => 2,
    }
}

fn screen_row(screen: &Screen) -> Row {
    // An open presentation session can outlive a disconnected Player. Never
    // represent its name as live playback on an unreachable screen.
    let presentation = if !screen.online {
        "—".into()
    } else {
        screen
            .current_presentation
            .as_ref()
            .and_then(|p| p.name.as_deref())
            .map(|name| text(name, 100))
            .unwrap_or_else(|| "Not reported".into())
    };
    Row {
        screen: text(&screen.screen_name, 80),
        reachability: if screen.online {
            "Online".into()
        } else if screen.health_reason == "never_reported" {
            "Never reported".into()
        } else {
            "Not reachable".into()
        },
        health: health_label(screen),
        presentation,
        contact: contact_at(screen.last_contact_at.as_deref()),
    }
}

fn rows(mut screens: Vec<Screen>, complete: bool, checked: OffsetDateTime) -> Vec<Row> {
    // Cursor pages may overlap if the fleet changes while a job is running.
    // Deduplicate by host ID, but never publish the IDs to the wallboard.
    let mut seen = std::collections::HashSet::new();
    screens.retain(|s| seen.insert(s.screen_id.clone()));
    let total = screens.len();
    let online = screens.iter().filter(|s| s.online).count();
    let healthy = screens.iter().filter(|s| s.health == "healthy").count();
    let impaired = screens.iter().filter(|s| s.health == "impaired").count();
    let offline = screens.iter().filter(|s| s.health == "offline").count();
    let other = total - healthy - impaired - offline;
    screens.sort_by(|a, b| {
        (priority(a), a.screen_name.to_lowercase(), &a.screen_id).cmp(&(
            priority(b),
            b.screen_name.to_lowercase(),
            &b.screen_id,
        ))
    });
    let shown = total.min(ROW_LIMIT - 1);
    let mut result = vec![Row {
        screen: if !complete {
            format!("Partial scan: {total} screens")
        } else if total == 0 {
            "No eligible screens".into()
        } else {
            format!("Fleet: {total} screens")
        },
        reachability: format!("{online} online / {} unreachable", total - online),
        health: format!("{healthy} healthy / {impaired} impaired / {offline} offline / {other} unmeasured or unknown"),
        presentation: if complete {
            format!("Showing {shown} of {total}")
        } else {
            format!("Showing {shown} of {total} scanned; more exist")
        },
        contact: format!("Checked {}", timestamp(checked)),
    }];
    result.extend(screens.iter().take(shown).map(screen_row));
    result
}

fn scan<F, N>(mut read: F, mut now: N) -> Result<(Vec<Screen>, bool), CallError>
where
    F: FnMut(&Value) -> Result<Page, CallError>,
    N: FnMut() -> u64,
{
    let started = now();
    let mut screens = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        if now().saturating_sub(started) >= SCAN_BUDGET_MS {
            break;
        }
        let input = match &cursor {
            Some(c) => json!({"limit": PAGE_LIMIT, "cursor": c}),
            None => json!({"limit": PAGE_LIMIT}),
        };
        let page = read(&input)?;
        screens.extend(page.items);
        match page.next_cursor.filter(|c| !c.is_empty()) {
            None => return Ok((screens, true)),
            Some(c) if cursor.as_ref() == Some(&c) => return Err(CallError::Envelope),
            Some(c) => cursor = Some(c),
        }
    }
    Ok((screens, false))
}

fn refresh() -> Result<(), CallError> {
    let result = scan(
        |input| {
            let value = activity::call(activity::SCREENS_CURRENT, input)?;
            serde_json::from_value(value).map_err(|_| CallError::Envelope)
        },
        host_io::wall_now_ms,
    );
    let checked =
        OffsetDateTime::from_unix_timestamp((host_io::wall_now_ms() / 1000) as i64).map_err(|_| CallError::Envelope)?;
    match result {
        Ok((screens, complete)) => publish(&rows(screens, complete, checked), checked),
        Err(error) => {
            // If the read failed but the managed writer is still available,
            // replace the old snapshot with a clearly unavailable state.
            // Still return the read failure so the host records the failed job.
            let _ = publish(
                &[Row {
                    screen: "Fleet status unavailable".into(),
                    reachability: "Unknown".into(),
                    health: "Unknown — activity read failed".into(),
                    presentation: "No current snapshot".into(),
                    contact: format!("Checked {}", timestamp(checked)),
                }],
                checked,
            );
            Err(error)
        }
    }
}

fn widget() -> Value {
    json!({
        "heading": "Fleet Monitor",
        "showHeader": true,
        "maximumRows": ROW_LIMIT,
        "density": "compact",
        "alternatingRows": true,
        "emptyText": "Fleet status unavailable — waiting for a fresh snapshot.",
        "columns": [
            {"field": "screen", "label": "Screen", "align": "left"},
            {"field": "reachability", "label": "Reachability", "align": "left"},
            {"field": "health", "label": "Playback health", "align": "left"},
            {"field": "presentation", "label": "Reported presentation", "align": "left"},
            {"field": "contact", "label": "Last contact (UTC)", "align": "left"}
        ]
    })
}

fn publish(rows: &[Row], checked: OffsetDateTime) -> Result<(), CallError> {
    let configuration = json!({"records": rows}).to_string();
    let expires = timestamp(checked + Duration::minutes(15));
    match managed::update_data(&managed::UpdateDataInput {
        configuration: configuration.clone(),
        cached_payload: configuration.clone(),
        cache_category: "fleet_monitor".into(),
        cache_expires_at: expires.clone(),
    }) {
        Ok(_) => Ok(()),
        Err(CallError::Domain(error)) if error.code == "conflict" => managed::ensure(&managed::EnsureInput {
            name: "Fleet Monitor".into(),
            description:
                "Installation-wide fleet reachability and playback health; assign only to trusted operations displays."
                    .into(),
            data_source_provider: DATA_SOURCE.into(),
            data_source_configuration: configuration.clone(),
            cached_payload: configuration,
            cache_category: "fleet_monitor".into(),
            cache_expires_at: expires,
            widget_provider: "table".into(),
            widget_configuration: widget().to_string(),
        })
        .map(|_| ()),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(id: &str, name: &str, health: &str, reason: &str, online: bool) -> Screen {
        serde_json::from_value(json!({
            "screenId": id, "screenName": name, "health": health,
            "healthReason": reason, "online": online,
            "lastContactAt": "2026-12-06T05:00:00Z",
            "currentPresentation": {"name": "Lobby announcement"},
            "privateField": "never publish this"
        }))
        .unwrap()
    }

    #[test]
    fn host_health_is_not_inferred_from_connectivity() {
        let rows = rows(
            vec![
                screen("1", "Lobby", "healthy", "playing", true),
                screen("2", "Hall", "offline", "heartbeat_grace_exceeded", false),
                screen("3", "Cafe", "impaired", "playback_error", true),
                screen("4", "Office", "unmeasured", "playback_not_expected", true),
                screen("5", "New", "unmeasured", "never_reported", false),
            ],
            true,
            OffsetDateTime::UNIX_EPOCH,
        );
        assert_eq!(rows[0].reachability, "3 online / 2 unreachable");
        assert_eq!(rows[1].screen, "Hall");
        assert_eq!(rows[1].presentation, "—");
        assert_eq!(rows[2].health, "Impaired · playback error");
        assert_eq!(rows[3].reachability, "Never reported");
        assert_eq!(rows[4].health, "Unmeasured · no playback expected");
        assert_eq!(rows[5].presentation, "Lobby announcement");
        assert!(rows[0].contact.starts_with("Checked "));
        assert!(!serde_json::to_string(&rows).unwrap().contains("privateField"));
    }

    #[test]
    fn summaries_remain_honest_when_truncated_or_empty() {
        let screens =
            (0..30).map(|i| screen(&i.to_string(), &format!("Screen {i}"), "healthy", "playing", true)).collect();
        let partial = rows(screens, false, OffsetDateTime::UNIX_EPOCH);
        assert_eq!(partial.len(), ROW_LIMIT);
        assert_eq!(partial[0].screen, "Partial scan: 30 screens");
        assert!(partial[0].presentation.contains("more exist"));
        let empty = rows(vec![], true, OffsetDateTime::UNIX_EPOCH);
        assert_eq!(empty[0].screen, "No eligible screens");
        assert_eq!(empty.len(), 1);
    }

    #[test]
    fn follows_opaque_cursors_and_propagates_failure() {
        let mut calls = 0;
        let result = scan(
            |input| {
                calls += 1;
                if calls == 1 {
                    assert_eq!(input, &json!({"limit": PAGE_LIMIT}));
                    Ok(Page {
                        items: vec![screen("1", "A", "healthy", "playing", true)],
                        next_cursor: Some("opaque".into()),
                    })
                } else {
                    assert_eq!(input["cursor"], "opaque");
                    Ok(Page {
                        items: vec![screen("2", "B", "offline", "heartbeat_grace_exceeded", false)],
                        next_cursor: None,
                    })
                }
            },
            || 0,
        )
        .unwrap();
        assert_eq!(result.0.len(), 2);
        assert!(result.1);
        assert!(scan(|_| Err(CallError::Envelope), || 0).is_err());
    }

    #[test]
    fn scan_is_bounded_and_duplicate_ids_do_not_inflate_counts() {
        let mut calls = 0;
        let (screens, complete) = scan(
            |_| {
                calls += 1;
                Ok(Page {
                    items: vec![screen("1", "A", "unknown", "unknown", false)],
                    next_cursor: Some(calls.to_string()),
                })
            },
            || 0,
        )
        .unwrap();
        assert_eq!(calls, MAX_PAGES);
        assert!(!complete);
        assert_eq!(rows(screens, complete, OffsetDateTime::UNIX_EPOCH)[0].screen, "Partial scan: 1 screens");
    }

    #[test]
    fn text_and_timestamps_are_safe_and_bounded() {
        assert_eq!(text(" hi\n\u{0}there ", 80), "hithere");
        assert!(text(&"😀".repeat(80), 80).len() <= 80);
        assert_eq!(contact_at(Some("2026-12-06T00:00:00-05:00")), "2026-12-06T05:00:00Z");
        assert_eq!(contact_at(Some("bad")), "—");
        assert_eq!(text(" ", 80), "—");
    }
}
