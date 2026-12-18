use super::*;

impl RemoteHub {
    pub(crate) fn pair(
        &self,
        provided: &str,
        name: String,
        address: String,
    ) -> Result<(usize, String), &'static str> {
        if self.pairing_remaining() == 0 {
            return Err("Pairing window is closed");
        }
        let expected = self
            .pairing_token
            .lock()
            .map_err(|_| "Pairing unavailable")?
            .clone();
        if !tokens_equal(provided, &expected) {
            return Err("Invalid pairing token");
        }
        self.prune_expired();
        let mut sessions = self.sessions.lock().map_err(|_| "Pairing unavailable")?;
        if sessions.len() >= self.max_devices.load(Ordering::Relaxed) {
            return Err("Maximum remote devices reached");
        }
        let lifetime = self.session_expiry_secs.load(Ordering::Relaxed);
        let id = self.next_session_id.fetch_add(1, Ordering::Relaxed);
        let token = nanoid::nanoid!(40);
        let now = SystemTime::now();
        sessions.push(RemoteSession {
            id,
            token: token.clone(),
            name,
            address,
            connected_at: now,
            expires_at: Instant::now() + Duration::from_secs(lifetime),
            expires_at_unix: now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
                + lifetime,
            subscription: None,
            sender: None,
        });
        drop(sessions);
        self.close_pairing_window();
        self.touch_activity();
        Ok((id, token))
    }

    /// Marks "a device is actually using this" — the idle auto-disable
    /// timer only starts counting once this stops being refreshed.
    pub(crate) fn touch_activity(&self) {
        self.last_active_unix.store(unix_now(), Ordering::Relaxed);
    }

    /// True once no device has been connected for `threshold_secs` straight
    /// (0 disables the check). Pure logic lives in `idle_expired` below so
    /// it's testable without spinning up real atomics/threads.
    pub(crate) fn is_idle(&self, threshold_secs: u64) -> bool {
        self.connected_device_count() == 0
            && idle_expired(
                unix_now(),
                self.last_active_unix.load(Ordering::Relaxed),
                threshold_secs,
            )
    }

    /// Per-session send throttle for `/api/message`, independent of the
    /// auth-failure rate limiter above: bounds how fast a *successfully*
    /// paired device can fire prompts, so a stolen/leaked session token
    /// can't hammer an agent or shell at machine speed.
    pub(crate) fn allow_message(&self, session_id: usize) -> bool {
        let Ok(mut rates) = self.message_rate.lock() else {
            return true;
        };
        let now = Instant::now();
        rates.retain(|_, rate| now.duration_since(rate.window_start) <= MESSAGE_RATE_WINDOW);
        let entry = rates.entry(session_id).or_insert(MessageRate {
            count: 0,
            window_start: now,
        });
        if now.duration_since(entry.window_start) > MESSAGE_RATE_WINDOW {
            entry.count = 0;
            entry.window_start = now;
        }
        entry.count += 1;
        entry.count <= MESSAGE_RATE_LIMIT
    }

    pub(crate) fn session_id_for(&self, token: &str) -> Option<usize> {
        if token.is_empty() {
            return None;
        }
        self.prune_expired();
        let sessions = self.sessions.lock().ok()?;
        sessions
            .iter()
            .find(|session| tokens_equal(token, &session.token))
            .map(|session| session.id)
    }

    pub(crate) fn attach_sender(&self, id: usize, sender: mpsc::SyncSender<String>) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.iter_mut().find(|session| session.id == id) {
                session.sender = Some(sender);
            }
        }
    }

    pub(crate) fn detach_sender(&self, id: usize) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.iter_mut().find(|session| session.id == id) {
                session.sender = None;
                session.subscription = None;
            }
        }
    }

    pub(crate) fn set_subscription(&self, id: usize, pty_id: Option<String>) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.iter_mut().find(|session| session.id == id) {
                session.subscription = pty_id;
            }
        }
    }

    pub(crate) fn session_alive(&self, id: usize) -> bool {
        self.sessions
            .lock()
            .map(|sessions| {
                sessions
                    .iter()
                    .any(|session| session.id == id && session.expires_at > Instant::now())
            })
            .unwrap_or(false)
    }

    pub(crate) fn device_name(&self, id: usize) -> String {
        self.sessions
            .lock()
            .ok()
            .and_then(|sessions| {
                sessions
                    .iter()
                    .find(|session| session.id == id)
                    .map(|session| session.name.clone())
            })
            .unwrap_or_else(|| "Remote device".into())
    }

    pub(crate) fn rename_device(&self, id: usize, name: String) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.iter_mut().find(|session| session.id == id) {
                session.name = name;
            }
        }
    }

    pub(crate) fn publish<F>(&self, pty_id: &str, payload: F)
    where
        F: FnOnce() -> Value,
    {
        let mut sessions = match self.sessions.lock() {
            Ok(sessions) => sessions,
            Err(_) => return,
        };
        let now = Instant::now();
        let has_subscriber = sessions.iter().any(|session| {
            session.expires_at > now
                && session.sender.is_some()
                && session.subscription.as_deref() == Some(pty_id)
        });
        if !has_subscriber {
            return;
        }
        let message = payload().to_string();
        for session in sessions.iter_mut() {
            if session.expires_at <= now || session.subscription.as_deref() != Some(pty_id) {
                continue;
            }
            let delivered = session
                .sender
                .as_ref()
                .map(|sender| sender.try_send(message.clone()).is_ok())
                .unwrap_or(true);
            if !delivered {
                session.sender = None;
            }
        }
    }

    pub(crate) fn revoke_all(&self) {
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.clear();
        }
    }

    pub(crate) fn revoke_device(&self, id: usize) {
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.retain(|session| session.id != id);
        }
    }

    pub(crate) fn auth_blocked(&self, address: &str) -> bool {
        let Some(ip) = peer_ip(address) else {
            return false;
        };
        self.failures.lock().is_ok_and(|failures| {
            failures
                .get(&ip)
                .and_then(|entry| entry.locked_until)
                .is_some_and(|until| until > Instant::now())
        })
    }

    pub(crate) fn record_auth_failure(&self, address: &str) {
        let Some(ip) = peer_ip(address) else {
            return;
        };
        let Ok(mut failures) = self.failures.lock() else {
            return;
        };
        let now = Instant::now();
        failures.retain(|_, entry| {
            entry.locked_until.is_some_and(|until| until > now)
                || now.duration_since(entry.window_start) <= AUTH_FAILURE_WINDOW
        });
        let entry = failures.entry(ip).or_insert(AuthFailures {
            count: 0,
            window_start: now,
            locked_until: None,
        });
        if now.duration_since(entry.window_start) > AUTH_FAILURE_WINDOW {
            entry.count = 0;
            entry.window_start = now;
            entry.locked_until = None;
        }
        entry.count += 1;
        if entry.count >= AUTH_FAILURE_LIMIT {
            entry.locked_until = Some(now + AUTH_LOCKOUT);
            eprintln!("[remote] too many failed pairing attempts from {ip}, blocked for 5 minutes");
        }
    }

    pub(crate) fn clear_auth_failures(&self, address: &str) {
        if let Some(ip) = peer_ip(address) {
            if let Ok(mut failures) = self.failures.lock() {
                failures.remove(&ip);
            }
        }
    }
}
