//! Fleet Monitor reads only the safe, installation-wide Activity view and
//! publishes only its own feed. No network or secrets.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use tilecast_package_guest::{CallError, activity, feeds, host_io};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

/// The feed the manifest declares. It has the ID of the Data Source that
/// versions before 0.3.0 wrote, which it takes over on update.
const FEED: &str = "fleet";
/// The board lists this many screens. One more record describes the fleet.
const SCREEN_LIMIT: usize = 99;
/// How long a publication stays valid. The board says it is out of date
/// after 15 minutes, and a Player stops showing it after an hour.
const VALID_SECONDS: u32 = 60 * 60;
const PAGE_LIMIT: usize = 100;
const HISTORY_PAGE_LIMIT: usize = 250;
const MAX_PAGES: usize = 20;
/// Time for all reads in one run. The host stops a job at 30 seconds.
const SCAN_BUDGET_MS: u64 = 15_000;
const HOURS: usize = 24;
const HOUR: i64 = 3600;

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
struct Page<T> {
    items: Vec<T>,
    next_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Playback {
    key: String,
    confirmed_screen_playback_ms: i64,
}

/// Confirmed playback in each of the last 24 clock hours, oldest first, in
/// seconds by screen ID. The last hour is the current one.
type History = Vec<HashMap<String, i64>>;

/// One record. The wallboard reads all of it; wallboard/model.ts has the other
/// side. A wallboard that 0.1.0 created is a table of `screen`, `reachability`,
/// `health`, `presentation` and `contact`, so every record has every field.
#[derive(Debug, Default, Serialize, PartialEq, Eq)]
struct Row {
    kind: &'static str,
    screen: String,
    state: &'static str,
    reachability: &'static str,
    health: String,
    presentation: String,
    contact: String,
    history: String,
    counts: String,
}

fn text(value: &str, max: usize) -> String {
    // Bound bytes, which also bounds characters; strip control characters.
    let cleaned: String = value.chars().filter(|c| !c.is_control()).collect();
    let mut out = String::new();
    for c in cleaned.trim().chars() {
        if out.len() + c.len_utf8() > max {
            break;
        }
        out.push(c);
    }
    out
}

fn timestamp(value: OffsetDateTime) -> String {
    value.format(&Rfc3339).expect("valid UTC clock")
}

fn last_contact(screen: &Screen) -> Option<OffsetDateTime> {
    let value = screen.last_contact_at.as_deref()?;
    let parsed = OffsetDateTime::parse(value, &Rfc3339).ok()?;
    parsed.to_offset(time::UtcOffset::UTC).replace_nanosecond(0).ok()
}

/// The order of the board, and of the numbers in `counts`.
const STATES: [&str; 4] = ["offline", "impaired", "healthy", "idle"];

fn state(screen: &Screen) -> usize {
    match screen.health.as_str() {
        "offline" => 0,
        "impaired" => 1,
        "healthy" => 2,
        _ => 3,
    }
}

fn status(screen: &Screen) -> &'static str {
    match (screen.health.as_str(), screen.health_reason.as_str()) {
        ("healthy", _) => "Playing",
        ("offline", _) => "Offline",
        (_, "never_reported") => "Never connected",
        (_, "no_player_status") => "Waiting for status",
        (_, "safe_mode") => "Safe mode",
        (_, "playback_error") => "Playback error",
        (_, "not_in_foreground") => "App not open",
        (_, "storage_pressure") => "Low storage",
        (_, "synchronization_error") => "Sync error",
        (_, "playback_not_confirmed") => "Not playing",
        (_, "playback_not_expected") => "Idle",
        ("impaired", _) => "Needs attention",
        _ => "Unknown",
    }
}

/// An open session can outlive a disconnected Player. Its name is not live
/// playback on an unreachable screen.
fn presentation(screen: &Screen) -> Option<&str> {
    if !screen.online {
        return None;
    }
    screen.current_presentation.as_ref()?.name.as_deref()
}

/// A screen that is low on storage or cannot sync still plays.
fn playing(screen: &Screen) -> bool {
    match screen.health.as_str() {
        "healthy" => true,
        "impaired" => {
            matches!(screen.health_reason.as_str(), "storage_pressure" | "synchronization_error")
                && presentation(screen).is_some()
        }
        _ => false,
    }
}

fn first_hour(checked: OffsetDateTime) -> i64 {
    (checked.unix_timestamp().div_euclid(HOUR) - (HOURS as i64 - 1)) * HOUR
}

/// Seconds of confirmed playback for one screen in each hour.
fn played(screen: &Screen, history: &History, checked: OffsetDateTime) -> Vec<i64> {
    let first = first_hour(checked);
    // Activity counts a session that never ended up to now. A screen that is
    // offline played nothing after it was last heard from.
    let until = if state(screen) == 0 { last_contact(screen).map(OffsetDateTime::unix_timestamp) } else { None };
    (0..HOURS)
        .map(|hour| {
            let start = first + hour as i64 * HOUR;
            let most = until.map_or(HOUR, |until| (until - start).clamp(0, HOUR));
            history[hour].get(&screen.screen_id).copied().unwrap_or(0).clamp(0, most)
        })
        .collect()
}

/// The average number of screens playing in each hour.
fn average(played: &[Vec<i64>], checked: OffsetDateTime) -> String {
    let current = (checked.unix_timestamp().rem_euclid(HOUR)).max(60);
    let averages: Vec<String> = (0..HOURS)
        .map(|hour| {
            let seconds: i64 = played.iter().map(|hours| hours[hour]).sum();
            let length = if hour == HOURS - 1 { current } else { HOUR };
            // One decimal place.
            let tenths = ((seconds * 10 + length / 2) / length).min(played.len() as i64 * 10);
            if tenths % 10 == 0 { (tenths / 10).to_string() } else { format!("{}.{}", tenths / 10, tenths % 10) }
        })
        .collect();
    averages.join(" ")
}

fn rows(mut screens: Vec<Screen>, complete: bool, history: Option<&History>, checked: OffsetDateTime) -> Vec<Row> {
    // Cursor pages may overlap if the fleet changes while a job is running.
    // Deduplicate by host ID, but never publish the IDs to the wallboard.
    let mut seen = HashSet::new();
    screens.retain(|s| seen.insert(s.screen_id.clone()));
    screens.sort_by_cached_key(|s| (state(s), s.screen_name.to_lowercase(), s.screen_id.clone()));
    let total = screens.len();
    let now_playing = screens.iter().filter(|s| playing(s)).count();
    let mut counts = [0; STATES.len()];
    for screen in &screens {
        counts[state(screen)] += 1;
    }
    let played: Option<Vec<Vec<i64>>> =
        history.map(|history| screens.iter().map(|s| played(s, history, checked)).collect());

    let mut result = vec![Row {
        kind: "fleet",
        screen: "All screens".into(),
        state: if complete { "ok" } else { "partial" },
        health: format!("{now_playing} of {total} playing"),
        contact: timestamp(checked),
        history: played.as_deref().map(|p| average(p, checked)).unwrap_or_default(),
        counts: format!("{} {} {} {} {now_playing}", counts[0], counts[1], counts[2], counts[3]),
        ..Row::default()
    }];
    for (index, screen) in screens.iter().take(SCREEN_LIMIT).enumerate() {
        let name = text(&screen.screen_name, 60);
        let row = Row {
            kind: "screen",
            screen: if name.is_empty() { "Unnamed screen".into() } else { name },
            state: STATES[state(screen)],
            reachability: match (screen.online, screen.health_reason.as_str()) {
                (true, _) => "Online",
                (false, "never_reported") => "Never reported",
                (false, _) => "Not reachable",
            },
            health: status(screen).into(),
            presentation: presentation(screen).map(|name| text(name, 60)).unwrap_or_default(),
            contact: last_contact(screen).map(timestamp).unwrap_or_default(),
            history: played.as_ref().map(|p| digits(&p[index])).unwrap_or_default(),
            ..Row::default()
        };
        result.push(row);
    }
    result
}

/// One digit for each hour: ninths of the hour, rounded, and never zero for an
/// hour with playback.
fn digits(played: &[i64]) -> String {
    played
        .iter()
        .map(|&seconds| {
            let ninths = (seconds * 9 + HOUR / 2) / HOUR;
            char::from(b'0' + if seconds > 0 { ninths.clamp(1, 9) as u8 } else { 0 })
        })
        .collect()
}

fn scan<F, N>(mut read: F, mut now: N, started: u64) -> Result<(Vec<Screen>, bool), CallError>
where
    F: FnMut(&Value) -> Result<Page<Screen>, CallError>,
    N: FnMut() -> u64,
{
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

/// Reads the last 24 hours of proof of play. It is all or nothing: a history
/// with missing hours would show an outage that never happened.
fn read_history<F, N>(mut read: F, mut now: N, started: u64, checked: OffsetDateTime) -> Option<History>
where
    F: FnMut(&Value) -> Result<Page<Playback>, CallError>,
    N: FnMut() -> u64,
{
    let first = first_hour(checked);
    let mut history = History::with_capacity(HOURS);
    for hour in 0..HOURS as i64 {
        let from = first + hour * HOUR;
        // The range cannot be empty, even at the start of an hour.
        let to = (from + HOUR).min(checked.unix_timestamp()).max(from + 1);
        let at = |seconds| OffsetDateTime::from_unix_timestamp(seconds).ok().map(timestamp);
        let mut input = json!({
            "dimension": "screen", "limit": HISTORY_PAGE_LIMIT, "from": at(from)?, "to": at(to)?
        });
        let mut seconds = HashMap::new();
        let mut finished = false;
        for _ in 0..MAX_PAGES {
            if now().saturating_sub(started) >= SCAN_BUDGET_MS {
                return None;
            }
            let page = read(&input).ok()?;
            seconds.extend(page.items.into_iter().map(|p| (p.key, p.confirmed_screen_playback_ms / 1000)));
            match page.next_cursor.filter(|c| !c.is_empty()) {
                None => {
                    finished = true;
                    break;
                }
                Some(cursor) => input["cursor"] = cursor.into(),
            }
        }
        if !finished {
            return None;
        }
        history.push(seconds);
    }
    Some(history)
}

fn read<T: for<'de> Deserialize<'de>>(operation: &str, input: &Value) -> Result<Page<T>, CallError> {
    let value = activity::call(operation, input)?;
    serde_json::from_value(value).map_err(|_| CallError::Envelope)
}

fn refresh() -> Result<(), CallError> {
    // Read the revision before the data, so that a slow run never replaces
    // the publication of a newer one.
    let replaces = feeds::revision(FEED)?;
    let started = host_io::wall_now_ms();
    let checked = OffsetDateTime::from_unix_timestamp((started / 1000) as i64).map_err(|_| CallError::Envelope)?;
    match scan(|input| read(activity::SCREENS_CURRENT, input), host_io::wall_now_ms, started) {
        Ok((screens, complete)) => {
            let history =
                read_history(|input| read(activity::PROOF_SUMMARY, input), host_io::wall_now_ms, started, checked);
            publish(replaces, &rows(screens, complete, history.as_ref(), checked))
        }
        Err(error) => {
            // Replace the old snapshot with a clearly unavailable state, and
            // still return the read failure so the host records the failed job.
            let _ = publish(
                replaces,
                &[Row {
                    kind: "fleet",
                    screen: "All screens".into(),
                    state: "unavailable",
                    health: "Unavailable".into(),
                    contact: timestamp(checked),
                    ..Row::default()
                }],
            );
            Err(error)
        }
    }
}

/// The feed records of the rows. The fleet is "fleet" and each screen is its
/// place on the board, so no record names a screen ID.
fn records(rows: &[Row]) -> Vec<feeds::Record> {
    let mut screen = 0;
    rows.iter()
        .map(|row| {
            let id = if row.kind == "fleet" {
                "fleet".to_string()
            } else {
                screen += 1;
                format!("screen-{screen:02}")
            };
            let mut record = feeds::Record::new(id);
            if let Ok(Value::Object(values)) = serde_json::to_value(row) {
                record.values = values;
            }
            record
        })
        .collect()
}

/// Publishes every row. A publication that another run preceded answers a
/// conflict; the next refresh publishes again.
fn publish(replaces: i64, rows: &[Row]) -> Result<(), CallError> {
    match feeds::publish_replacing(FEED, replaces, &records(rows), VALID_SECONDS) {
        Err(CallError::Domain(error)) if error.code == feeds::CONFLICT => Ok(()),
        other => other.map(|_| ()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOON: &str = "2026-12-06T12:30:00Z";

    fn noon() -> OffsetDateTime {
        OffsetDateTime::parse(NOON, &Rfc3339).unwrap()
    }

    fn screen(id: &str, name: &str, health: &str, reason: &str, online: bool) -> Screen {
        serde_json::from_value(json!({
            "screenId": id, "screenName": name, "health": health,
            "healthReason": reason, "online": online,
            "lastContactAt": "2026-12-06T10:15:00Z",
            "currentPresentation": {"name": "Lobby announcement"},
            "privateField": "never publish this"
        }))
        .unwrap()
    }

    fn history(id: &str, seconds: i64) -> History {
        (0..HOURS).map(|_| HashMap::from([(id.to_string(), seconds)])).collect()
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
                screen("6", "Desk", "impaired", "storage_pressure", true),
            ],
            true,
            None,
            noon(),
        );
        assert_eq!(rows[0].counts, "1 2 1 2 2");
        assert_eq!(rows[0].contact, NOON);
        let shown: Vec<_> = rows[1..]
            .iter()
            .map(|r| (r.screen.as_str(), r.state, r.health.as_str(), r.presentation.as_str()))
            .collect();
        assert_eq!(
            shown,
            [
                ("Hall", "offline", "Offline", ""),
                ("Cafe", "impaired", "Playback error", "Lobby announcement"),
                ("Desk", "impaired", "Low storage", "Lobby announcement"),
                ("Lobby", "healthy", "Playing", "Lobby announcement"),
                ("New", "idle", "Never connected", ""),
                ("Office", "idle", "Idle", "Lobby announcement"),
            ]
        );
        let reachability: Vec<_> = rows[1..].iter().map(|r| r.reachability).collect();
        assert_eq!(reachability, ["Not reachable", "Online", "Online", "Online", "Never reported", "Online"]);
        assert!(!serde_json::to_string(&rows).unwrap().contains("privateField"));
    }

    #[test]
    fn large_fleets_stay_inside_one_publication() {
        let fleet = |name: &str, count: usize| -> Vec<Screen> {
            (0..count).map(|i| screen(&i.to_string(), name, "healthy", "playing", true)).collect()
        };
        let many = rows(fleet("North Hall display", 500), false, Some(&history("1", 3600)), noon());
        assert_eq!(many.len(), SCREEN_LIMIT + 1);
        assert_eq!(many[0].state, "partial");
        assert_eq!(many[0].counts, "0 0 500 0 500");
        // Names that JSON escapes still list every screen the board shows.
        let worst = rows(fleet(&"\"".repeat(80), 500), true, Some(&history("1", 3600)), noon());
        assert_eq!(worst.len(), SCREEN_LIMIT + 1);
        let input = serde_json::to_string(&json!({"records": records(&worst)})).unwrap();
        assert!(input.len() <= feeds::MAX_PUBLISH_BYTES / 4);
    }

    #[test]
    fn record_ids_are_places_on_the_board() {
        let screens =
            vec![screen("private-1", "A", "healthy", "playing", true), screen("private-2", "B", "offline", "", false)];
        let published = records(&rows(screens, true, None, noon()));
        let ids: Vec<&str> = published.iter().map(|record| record.id.as_str()).collect();
        assert_eq!(ids, ["fleet", "screen-01", "screen-02"]);
        assert_eq!(published[1].values["screen"], "B");
        assert_eq!(published[1].values.len(), 9);
        assert!(!serde_json::to_string(&published).unwrap().contains("private-"));
    }

    #[test]
    fn history_has_one_value_for_each_hour() {
        let screens = vec![screen("1", "A", "healthy", "playing", true), screen("2", "B", "healthy", "playing", true)];
        let rows = rows(screens, true, Some(&history("1", 1800)), noon());
        // Half of each whole hour, and all of the half hour so far.
        assert_eq!(rows[0].history, format!("{}1", "0.5 ".repeat(23)));
        assert_eq!(rows[1].history, "5".repeat(24));
        assert_eq!(rows[2].history, "0".repeat(24));
    }

    #[test]
    fn offline_screens_play_nothing_after_last_contact() {
        // Last heard from at 10:15. The axis ends in the hour from 12:00.
        let offline = screen("1", "A", "offline", "heartbeat_grace_exceeded", false);
        let played = played(&offline, &history("1", 3600), noon());
        assert_eq!(played[20], 3600);
        assert_eq!(played[21], 900);
        assert_eq!(played[22..], [0, 0]);
    }

    #[test]
    fn a_short_play_is_visible() {
        assert_eq!(digits(&[0, 1, 399, 400, 1800, 3400, 3600]), "0111599");
    }

    #[test]
    fn history_is_all_or_nothing() {
        let page = || Page { items: vec![], next_cursor: None };
        let mut ranges = vec![];
        let complete = read_history(
            |input: &Value| {
                ranges.push((input["from"].as_str().unwrap().to_string(), input["to"].as_str().unwrap().to_string()));
                Ok(page())
            },
            || 0,
            0,
            noon(),
        );
        assert_eq!(complete.unwrap().len(), HOURS);
        assert_eq!(ranges[0], ("2026-12-05T13:00:00Z".into(), "2026-12-05T14:00:00Z".into()));
        assert_eq!(ranges[23], ("2026-12-06T12:00:00Z".into(), NOON.into()));

        assert!(read_history(|_| Err(CallError::Envelope), || 0, 0, noon()).is_none());
        let mut clock = 0;
        let slow = read_history(
            |_| Ok(page()),
            || {
                clock += 1000;
                clock
            },
            0,
            noon(),
        );
        assert!(slow.is_none());
        // A cursor that never ends.
        let endless = read_history(|_| Ok(Page { items: vec![], next_cursor: Some("more".into()) }), || 0, 0, noon());
        assert!(endless.is_none());
        // The start of an hour still has a range.
        let hour = noon().replace_minute(0).unwrap();
        assert!(
            read_history(
                |input| {
                    assert_ne!(input["from"], input["to"]);
                    Ok(page())
                },
                || 0,
                0,
                hour
            )
            .is_some()
        );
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
            0,
        )
        .unwrap();
        assert_eq!(result.0.len(), 2);
        assert!(result.1);
        assert!(scan(|_| Err(CallError::Envelope), || 0, 0).is_err());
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
            0,
        )
        .unwrap();
        assert_eq!(calls, MAX_PAGES);
        assert!(!complete);
        assert_eq!(rows(screens, complete, None, noon())[0].counts, "0 0 0 1 0");
    }

    #[test]
    fn text_and_timestamps_are_safe_and_bounded() {
        assert_eq!(text(" hi\n\u{0}there ", 80), "hithere");
        assert!(text(&"😀".repeat(80), 80).len() <= 80);
        let mut named = screen("1", " ", "healthy", "playing", true);
        named.last_contact_at = Some("2026-12-06T00:00:00-05:00".into());
        assert_eq!(last_contact(&named).map(timestamp).unwrap(), "2026-12-06T05:00:00Z");
        named.last_contact_at = Some("bad".into());
        assert!(last_contact(&named).is_none());
        assert_eq!(rows(vec![named], true, None, noon())[1].screen, "Unnamed screen");
    }
}
