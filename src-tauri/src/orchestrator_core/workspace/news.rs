//! Finding out how the followed agents are doing, here and on the linked computers, and telling the
//! planners that ended their turn. Runs only while somebody follows an agent.

use std::sync::TryLockError;
use std::thread;
use std::time::Instant;

use serde_json::{json, Value};

use super::followed::{Asked, News};
use super::outcome::{notice, one_line, Outcome};
use super::*;

/// How long a linked computer may take to answer that nothing happened.
const REMOTE_WAIT_MS: u64 = 15_000;
const PAUSE_AFTER_NOTHING_NEW: Duration = Duration::from_secs(15);
const PAUSE_AFTER_FAILURE: Duration = Duration::from_secs(30);

impl WorkspaceControl {
    /// Follows the agents in the background until there is nothing left to find out or to tell.
    pub(super) fn keep_following(&self) {
        {
            let mut followed = self.followed();
            if followed.is_watched || !followed.is_waiting() {
                return;
            }
            followed.is_watched = true;
        }
        let control = self.clone();
        thread::spawn(move || loop {
            control.refresh_news();
            control.wake_planners();
            thread::sleep(control.pace.follow);
            let mut followed = control.followed();
            if !followed.is_waiting() {
                followed.is_watched = false;
                return;
            }
        });
    }

    /// The person turned the tools off. The loop ends by itself.
    pub(super) fn stop_following(&self) {
        self.followed().forget_all();
    }

    pub(super) fn refresh_news(&self) {
        // One look serves every planner: a second one at the same time would only repeat it.
        let _refreshing = match self.refreshing.try_lock() {
            Ok(refreshing) => refreshing,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => return,
        };
        let here: Vec<_> = {
            let followed = self.followed();
            let here = followed.unread().filter(|f| f.computer.is_none());
            here.cloned().collect()
        };
        if !here.is_empty() {
            // A window that does not answer may be reloading. That says nothing about the agents.
            if let Ok(workspace) = self.look(Detail::Activity) {
                for follow in &here {
                    self.check(&workspace, follow);
                }
            }
        }
        if self.computers.is_none() {
            return;
        }
        let questions = self.followed().start_questions();
        for (computer, asked) in questions {
            let control = self.clone();
            // Each in a thread of its own: an answer can take as long as the wait it asks for.
            thread::spawn(move || control.ask_computer(&computer, &asked));
        }
    }

    /// Types a notice for every planner with news, once it has had nothing to do for a moment.
    pub(super) fn wake_planners(&self) {
        let planners = self.followed().untold_planners();
        if planners.is_empty() {
            return;
        }
        let Ok(workspace) = self.look(Detail::Activity) else {
            return;
        };
        for planner in planners {
            let is_free = match workspace.terminal(&planner) {
                Ok(terminal) => Some(terminal.takes_a_notice()),
                Err(_) => match self.host.chat(&planner) {
                    Ok(chat) => chat.map(|chat| chat.is_free),
                    Err(_) => continue,
                },
            };
            let mut followed = self.followed();
            match is_free {
                None => followed.forget(&planner),
                Some(false) => {
                    followed.calm_planners.remove(&planner);
                }
                Some(true) => {
                    let calm = followed.calm_planners.entry(planner.clone());
                    let is_settled =
                        calm.or_insert_with(Instant::now).elapsed() >= self.pace.settle;
                    drop(followed);
                    if is_settled {
                        self.wake(&planner);
                    }
                }
            }
        }
    }

    fn wake(&self, planner: &str) {
        let Some(told) = self.followed().start_notice(planner) else {
            return;
        };
        let text = notice(told.iter().filter_map(|follow| {
            let news = follow.news.as_ref()?;
            Some((news.place.as_str(), follow.terminal.as_str(), news.outcome))
        }));
        if !self.host.wake(planner, &text) {
            self.followed().undo_notice(&told);
        }
    }

    fn ask_computer(&self, computer: &str, asked: &Asked) {
        let Some(computers) = &self.computers else {
            return;
        };
        let mut ids: Vec<&str> = asked
            .iter()
            .map(|(_, terminal)| terminal.as_str())
            .collect();
        ids.sort_unstable();
        ids.dedup();
        let mut arguments = Arguments::new();
        arguments.insert("terminalIds".into(), json!(ids));
        arguments.insert("timeoutMs".into(), json!(REMOTE_WAIT_MS));
        match computers.call(computer, WAIT_TOOL, &arguments) {
            Ok((name, reply)) => {
                let pause = if self.learn(&name, &reply, asked) {
                    Duration::ZERO
                } else {
                    PAUSE_AFTER_NOTHING_NEW
                };
                self.followed().answered(computer, pause);
            }
            Err(_) => {
                let mut followed = self.followed();
                if followed.failed(computer, PAUSE_AFTER_FAILURE).elapsed() < self.pace.outage {
                    return;
                }
                for (id, terminal) in asked {
                    followed.update(*id, |follow| {
                        follow.news = Some(News {
                            outcome: Outcome::Unreachable,
                            place: one_line(computer),
                            detail: Some(json!({
                                "terminalId": terminal,
                                "outcome": Outcome::Unreachable.as_str(),
                                "computer": computer
                            })),
                        });
                    });
                }
            }
        }
    }

    /// Whether the answer says something this side did not know, or that they all still work.
    pub(super) fn learn(&self, name: &str, reply: &Value, asked: &Asked) -> bool {
        let listed = |key: &str| reply[key].as_array().cloned().unwrap_or_default();
        let mut followed = self.followed();
        let follows = |item: &Value| -> Vec<u64> {
            let terminal = item["terminalId"].as_str();
            let about = asked.iter().filter(|(_, id)| terminal == Some(id));
            about.map(|(follow, _)| *follow).collect()
        };
        for item in listed("working") {
            for id in follows(&item) {
                followed.update(id, |follow| follow.is_waiting_for_person = false);
            }
        }
        let news = listed("news");
        let mut is_new = news.is_empty();
        for mut item in news {
            let Some(outcome) = item["outcome"].as_str().and_then(Outcome::named) else {
                continue;
            };
            let computer = one_line(name);
            let place = match item["project"].as_str() {
                Some(project) => format!("{} on {computer}", one_line(project)),
                None => computer,
            };
            let about = follows(&item);
            if let Some(object) = item.as_object_mut() {
                object.insert("computer".into(), json!(name));
            }
            for id in about {
                followed.update(id, |follow| {
                    if outcome == Outcome::NeedsPerson && follow.is_waiting_for_person {
                        return;
                    }
                    follow.news = Some(News {
                        outcome,
                        place: place.clone(),
                        detail: Some(item.clone()),
                    });
                    is_new = true;
                });
            }
        }
        is_new
    }
}
