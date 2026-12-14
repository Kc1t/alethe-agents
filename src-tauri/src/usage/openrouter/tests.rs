use super::*;

const KEY: &[u8] = br#"{"data":{"label":"sk-or-v1-au7...890","usage":25.5,"usage_daily":1.5,"usage_weekly":14,"usage_monthly":25.5,"limit":100,"limit_remaining":74.5,"limit_reset":"monthly","is_free_tier":false,"is_management_key":false,"is_provisioning_key":false,"effective_budget":{"limit_usd":50,"spend_usd":32.5,"remaining_usd":17.5,"reset_interval":"weekly","resets_at":"2026-10-12T00:00:00.000Z"}}}"#;
const CREDITS: &[u8] = br#"{"data":{"total_credits":100.5,"total_usage":25.75}}"#;

fn day(date: &str) -> i64 {
    epoch_day(date).unwrap()
}

#[test]
fn key_replies_carry_spend_limit_and_budget() {
    let (key, budget) = parse_key(KEY).unwrap();
    let key = key.unwrap();
    assert_eq!(key.label, "sk-or-v1-au7...890");
    assert_eq!(key.usage_weekly, 14.0);
    assert_eq!(key.limit, Some(100.0));
    assert_eq!(key.limit_remaining, Some(74.5));
    assert_eq!(key.limit_reset.as_deref(), Some("monthly"));
    let budget = budget.unwrap();
    assert_eq!(budget.remaining_usd, 17.5);
    assert_eq!(budget.reset_interval.as_deref(), Some("weekly"));
}

#[test]
fn a_key_without_limit_or_budget_reads_as_none() {
    let (key, budget) =
        parse_key(br#"{"data":{"label":"x","usage":3,"limit":null,"limit_remaining":null,"effective_budget":null}}"#)
            .unwrap();
    let key = key.unwrap();
    assert_eq!(key.limit, None);
    assert_eq!(key.limit_remaining, None);
    assert!(budget.is_none());
    assert!(parse_key(b"not json").is_none());
}

#[test]
fn management_keys_have_no_key_usage() {
    let (key, _) =
        parse_key(br#"{"data":{"label":"m","is_management_key":true,"usage":0}}"#).unwrap();
    assert!(key.is_none());
    let (key, _) = parse_key(br#"{"data":{"label":"m","is_provisioning_key":true}}"#).unwrap();
    assert!(key.is_none());
}

#[test]
fn credits_give_the_balance() {
    let account = parse_credits(CREDITS).unwrap();
    assert_eq!(account.remaining, 74.75);
    assert!((account.used_percent - 25.62).abs() < 0.01);
    let spent = parse_credits(br#"{"data":{"total_credits":10,"total_usage":12}}"#).unwrap();
    assert_eq!(spent.remaining, 0.0);
    assert_eq!(spent.used_percent, 100.0);
    assert!(parse_credits(br#"{"data":{}}"#).is_none());
}

#[test]
fn activity_sums_days_week_and_models() {
    let today = day("2026-10-16");
    let body = br#"{"data":[
            {"date":"2026-10-15","model":"a/x","usage":1.0,"requests":2},
            {"date":"2026-10-15","model":"b/y","usage":3.0,"requests":1},
            {"date":"2026-10-09","model":"a/x","usage":0.5,"requests":4},
            {"date":"2026-10-08","model":"c/z","usage":2.0,"requests":1},
            {"date":"2026-10-16","model":"c/z","usage":9.0,"requests":1}
        ]}"#;
    let activity = parse_activity(body, today).unwrap();
    // 10-09..10-15 is the window; 10-08 is outside and today is not completed.
    assert_eq!(activity.spend_7d, 4.5);
    assert_eq!(activity.spend_30d, 15.5);
    assert_eq!(activity.requests_30d, 9);
    assert_eq!(activity.daily.first().unwrap().date, "2026-10-08");
    assert_eq!(activity.daily[2].usage, 4.0);
    let order: Vec<&str> = activity
        .top_models
        .iter()
        .map(|m| m.model.as_str())
        .collect();
    assert_eq!(order, ["c/z", "b/y", "a/x"]);
    assert_eq!(activity.top_models[2].requests, 6);
}

#[test]
fn top_models_are_capped() {
    let rows: Vec<String> = (0..8)
        .map(|i| format!(r#"{{"date":"2026-10-15","model":"m{i}","usage":{i},"requests":1}}"#))
        .collect();
    let body = format!(r#"{{"data":[{}]}}"#, rows.join(","));
    let activity = parse_activity(body.as_bytes(), day("2026-10-16")).unwrap();
    assert_eq!(activity.top_models.len(), TOP_MODELS);
    assert_eq!(activity.top_models[0].model, "m7");
}

#[test]
fn the_headline_is_the_cap_with_least_left() {
    let account = parse_credits(CREDITS).unwrap();
    let (key, budget) = parse_key(KEY).unwrap();
    let line = headline(Some(&account), key.as_ref(), budget.as_ref()).unwrap();
    assert_eq!(line.source, "budget");
    assert_eq!(line.remaining_usd, 17.5);
    assert_eq!(line.used_percent, 65.0);
    let line = headline(Some(&account), key.as_ref(), None).unwrap();
    assert_eq!(line.source, "key");
    let line = headline(Some(&account), None, None).unwrap();
    assert_eq!(line.source, "account");
    assert!(headline(None, None, None).is_none());
}

#[test]
fn burn_and_days_left_follow_the_week() {
    let (key, budget) = parse_key(KEY).unwrap();
    assert_eq!(daily_burn(None, key.as_ref()), Some(2.0));
    let usage = assemble(true, false, Some(Ok(KEY.to_vec())), None, None, 0);
    assert_eq!(usage.daily_burn_usd, Some(2.0));
    assert_eq!(usage.days_left, Some(17.5 / 2.0));
    assert_eq!(budget.unwrap().limit_usd, 50.0);
    let idle = OpenRouterActivity {
        spend_7d: 0.0,
        spend_30d: 1.0,
        requests_30d: 1,
        daily: vec![],
        top_models: vec![],
    };
    // Activity, when present, wins over the key even when it shows no spend.
    assert_eq!(daily_burn(Some(&idle), key.as_ref()), None);
}

#[test]
fn status_reflects_keys_and_replies() {
    assert_eq!(assemble(false, false, None, None, None, 0).status, "no_key");
    let failed = assemble(
        true,
        true,
        Some(Err(CloudError::of(CloudErrorKind::Auth))),
        Some(Err(CloudError::of(CloudErrorKind::Timeout))),
        Some(Err(CloudError::of(CloudErrorKind::Other))),
        0,
    );
    assert_eq!(failed.status, "unavailable");
    assert_eq!(failed.key_error, Some("auth"));
    assert_eq!(failed.management_error, Some("network"));
    let ready = assemble(
        false,
        true,
        None,
        Some(Ok(CREDITS.to_vec())),
        Some(Ok(br#"{"data":[]}"#.to_vec())),
        0,
    );
    assert_eq!(ready.status, "ready");
    assert_eq!(ready.headline.unwrap().source, "account");
    assert_eq!(ready.days_left, None);
}

#[test]
fn the_reading_serializes_in_snake_case() {
    let usage = assemble(true, false, Some(Ok(KEY.to_vec())), None, None, 0);
    let value = serde_json::to_value(&usage).unwrap();
    for field in [
        "status",
        "has_api_key",
        "has_management_key",
        "key_error",
        "management_error",
        "account",
        "key",
        "budget",
        "activity",
        "headline",
        "daily_burn_usd",
        "days_left",
    ] {
        assert!(value.get(field).is_some(), "missing {field}");
    }
    assert_eq!(value["key"]["limit_remaining"], 74.5);
    assert!(value["account"].is_null());
}
