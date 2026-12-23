use super::*;

#[tauri::command(async)]
pub fn cloud_sync_status(app: AppHandle) -> Result<CloudSyncStatus, String> {
    Ok(status_from(&load_session(&app)?))
}

#[tauri::command]
pub async fn cloud_sync_device_start() -> Result<CloudDeviceStart, String> {
    let resp = http()
        .post(GITHUB_DEVICE_CODE_URL)
        .header("Accept", "application/json")
        .json(&json!({ "client_id": github_client_id() }))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("github returned {}", resp.status()));
    }
    let body: Value = resp.json().await.map_err(|e| format!("json parse: {e}"))?;
    let field = |name: &str| -> Result<String, String> {
        body.get(name)
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| format!("device response missing {name}"))
    };
    Ok(CloudDeviceStart {
        device_code: field("device_code")?,
        user_code: field("user_code")?,
        verification_uri: field("verification_uri")?,
        interval: body.get("interval").and_then(|v| v.as_u64()).unwrap_or(5),
        expires_in: body
            .get("expires_in")
            .and_then(|v| v.as_u64())
            .unwrap_or(900),
    })
}

async fn poll_github_token(
    device_code: &str,
    interval: u64,
    expires_in: u64,
) -> Result<String, String> {
    let mut wait = interval.max(5);
    let deadline = now_ms() + expires_in.min(900) * 1000;
    loop {
        if now_ms() > deadline {
            return Err("code_expired".to_string());
        }
        tokio::time::sleep(Duration::from_secs(wait)).await;
        let resp = http()
            .post(GITHUB_ACCESS_TOKEN_URL)
            .header("Accept", "application/json")
            .json(&json!({
                "client_id": github_client_id(),
                "device_code": device_code,
                "grant_type": DEVICE_GRANT_TYPE,
            }))
            .send()
            .await
            .map_err(|e| format!("request failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("github returned {}", resp.status()));
        }
        let body: Value = resp.json().await.map_err(|e| format!("json parse: {e}"))?;
        if let Some(token) = body.get("access_token").and_then(|v| v.as_str()) {
            return Ok(token.to_string());
        }
        match body.get("error").and_then(|v| v.as_str()) {
            Some("authorization_pending") => continue,
            Some("slow_down") => wait += 5,
            Some("access_denied") => return Err("access_denied".to_string()),
            Some("expired_token") => return Err("code_expired".to_string()),
            Some(other) => return Err(format!("github oauth error: {other}")),
            None => return Err("malformed oauth response".to_string()),
        }
    }
}

#[tauri::command]
pub async fn cloud_sync_device_finish(
    app: AppHandle,
    device_code: String,
    interval: u64,
    expires_in: u64,
) -> Result<CloudSyncStatus, String> {
    let access_token = poll_github_token(&device_code, interval, expires_in).await?;
    let resp = http()
        .post(format!("{}/v1/auth/github", server_url()))
        .json(&json!({
            "access_token": access_token,
            "device": {
                "name": device_name(),
                "platform": std::env::consts::OS,
                "appVersion": app.package_info().version.to_string(),
            },
        }))
        .send()
        .await
        .map_err(|e| format!("request failed: {e}"))?;
    let body = into_json(resp).await?;
    let token = body
        .get("token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "server response missing token".to_string())?;
    let user = body.get("user").cloned().unwrap_or(Value::Null);

    let mut session = load_session(&app)?;
    if session.token.is_some() {
        clear_session(&mut session)?;
    }
    OsSecretStore
        .set(&session.profile_id, SecretKind::CloudSyncToken, token)
        .map_err(|e| e.to_string())?;
    session.token = Some(token.to_string());
    session.cfg = CloudConfig {
        login: user_field(&user, "login"),
        name: user_field(&user, "name"),
        avatar_url: user_field(&user, "avatarUrl"),
        plan: body
            .get("plan")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        device_id: body
            .get("deviceId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    };
    save_config_at(&session.dir, &session.cfg)?;
    Ok(status_from(&session))
}

#[tauri::command]
pub async fn cloud_sync_logout(app: AppHandle) -> Result<CloudSyncStatus, String> {
    let mut session = load_session(&app)?;
    if let Some(token) = session.token.clone() {
        let _ = http()
            .delete(format!("{}/v1/devices/self", server_url()))
            .header("Authorization", format!("Bearer {token}"))
            .timeout(Duration::from_secs(5))
            .send()
            .await;
    }
    clear_session(&mut session)?;
    Ok(status_from(&session))
}

#[tauri::command]
pub async fn cloud_sync_me(app: AppHandle) -> Result<Value, String> {
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/me", server_url()));
    let resp = send(&mut session, request).await?;
    let mut body = into_json(resp).await?;
    if let Some(token) = body.get("token").and_then(|v| v.as_str()) {
        OsSecretStore
            .set(&session.profile_id, SecretKind::CloudSyncToken, token)
            .map_err(|e| e.to_string())?;
    }
    if let Some(map) = body.as_object_mut() {
        map.remove("token");
    }
    let user = body.get("user").cloned().unwrap_or(Value::Null);
    session.cfg.login = user_field(&user, "login").or(session.cfg.login.take());
    session.cfg.name = user_field(&user, "name");
    session.cfg.avatar_url = user_field(&user, "avatarUrl");
    session.cfg.plan = body
        .get("plan")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    save_config_at(&session.dir, &session.cfg)?;
    Ok(body)
}

#[tauri::command]
pub async fn cloud_sync_manifest(app: AppHandle) -> Result<Value, String> {
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/sync", server_url()));
    let resp = send(&mut session, request).await?;
    into_json(resp).await
}

#[tauri::command]
pub async fn cloud_sync_get(app: AppHandle, scope: String) -> Result<Option<Value>, String> {
    validate_scope(&scope)?;
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/sync/{scope}", server_url()));
    let resp = send(&mut session, request).await?;
    if resp.status().as_u16() == 404 {
        return Ok(None);
    }
    into_json(resp).await.map(Some)
}

#[tauri::command]
pub async fn cloud_sync_put(
    app: AppHandle,
    scope: String,
    payload: Value,
    base_version: u64,
) -> Result<CloudPutOutcome, String> {
    validate_scope(&scope)?;
    let mut session = load_session(&app)?;
    let request = http()
        .put(format!("{}/v1/sync/{scope}", server_url()))
        .header("If-Match", base_version.to_string())
        .json(&json!({ "payload": payload }));
    let resp = send(&mut session, request).await?;
    if resp.status().as_u16() == 409 {
        let remote: Value = resp.json().await.map_err(|e| format!("json parse: {e}"))?;
        return Ok(CloudPutOutcome::Conflict { remote });
    }
    let body = into_json(resp).await?;
    let version = body
        .get("version")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| "server response missing version".to_string())?;
    Ok(CloudPutOutcome::Ok { version })
}

#[tauri::command]
pub async fn cloud_sync_revisions(app: AppHandle, scope: String) -> Result<Value, String> {
    validate_scope(&scope)?;
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/sync/{scope}/revisions", server_url()));
    let resp = send(&mut session, request).await?;
    into_json(resp).await
}

#[tauri::command]
pub async fn cloud_sync_revision(
    app: AppHandle,
    scope: String,
    version: u64,
) -> Result<Value, String> {
    validate_scope(&scope)?;
    let mut session = load_session(&app)?;
    let request = http().get(format!(
        "{}/v1/sync/{scope}/revisions/{version}",
        server_url()
    ));
    let resp = send(&mut session, request).await?;
    into_json(resp).await
}

#[tauri::command]
pub async fn cloud_sync_devices(app: AppHandle) -> Result<Value, String> {
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/devices", server_url()));
    let resp = send(&mut session, request).await?;
    into_json(resp).await
}

#[tauri::command]
pub async fn cloud_sync_revoke_device(app: AppHandle, device_id: String) -> Result<(), String> {
    if device_id.is_empty()
        || !device_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("invalid_device".to_string());
    }
    let mut session = load_session(&app)?;
    let request = http().delete(format!("{}/v1/devices/{device_id}", server_url()));
    let resp = send(&mut session, request).await?;
    into_json(resp).await.map(|_| ())
}

#[tauri::command]
pub async fn cloud_sync_delete_account(app: AppHandle) -> Result<CloudSyncStatus, String> {
    let mut session = load_session(&app)?;
    let request = http().delete(format!("{}/v1/account", server_url()));
    let resp = send(&mut session, request).await?;
    into_json(resp).await?;
    clear_session(&mut session)?;
    Ok(status_from(&session))
}

#[tauri::command]
pub async fn cloud_sync_export_account(app: AppHandle, target_path: String) -> Result<(), String> {
    let mut session = load_session(&app)?;
    let request = http().get(format!("{}/v1/export", server_url()));
    let resp = send(&mut session, request).await?;
    let body = into_json(resp).await?;
    let raw = serde_json::to_string_pretty(&body).map_err(|e| e.to_string())?;
    tokio::fs::write(target_path, raw)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn cloud_billing_checkout(app: AppHandle, interval: String) -> Result<String, String> {
    let interval = if interval == "month" { "month" } else { "year" };
    let mut session = load_session(&app)?;
    let request = http()
        .post(format!("{}/v1/billing/checkout", server_url()))
        .json(&json!({ "interval": interval }));
    let resp = send(&mut session, request).await?;
    let body = into_json(resp).await?;
    body.get("url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "server response missing url".to_string())
}

#[tauri::command]
pub async fn cloud_billing_portal(app: AppHandle) -> Result<String, String> {
    let mut session = load_session(&app)?;
    let request = http().post(format!("{}/v1/billing/portal", server_url()));
    let resp = send(&mut session, request).await?;
    let body = into_json(resp).await?;
    body.get("url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "server response missing url".to_string())
}

#[tauri::command]
pub async fn cloud_billing_refresh(app: AppHandle) -> Result<Value, String> {
    let mut session = load_session(&app)?;
    let request = http().post(format!("{}/v1/billing/refresh", server_url()));
    let resp = send(&mut session, request).await?;
    let body = into_json(resp).await?;
    if let Some(plan) = body.get("plan").and_then(|v| v.as_str()) {
        session.cfg.plan = Some(plan.to_string());
        save_config_at(&session.dir, &session.cfg)?;
    }
    Ok(body)
}
