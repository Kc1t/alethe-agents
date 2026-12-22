//! Who put which agent to work, what became of it, and what each agent reported. Kept in memory and
//! shared by every copy of `WorkspaceControl`. Nothing here waits or calls the app.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::outcome::{AgentReport, Outcome};

const NOTICES_PER_HOUR: usize = 20;
const HOUR: Duration = Duration::from_secs(3600);

/// What the planner has not read yet about one agent.
#[derive(Clone, Debug)]
pub(super) struct News {
    pub outcome: Outcome,
    /// The project it works in, as a notice names it.
    pub place: String,
    /// What the other computer answered, for an agent that works there.
    pub detail: Option<Value>,
}

/// One planner waiting for one terminal.
#[derive(Clone, Debug)]
pub(super) struct Follow {
    /// Tells it from the one that a newer message to the same terminal replaces it with.
    pub id: u64,
    pub planner: String,
    pub terminal: String,
    pub computer: Option<String>,
    pub since: Instant,
    pub has_worked: bool,
    pub calm_since: Option<Instant>,
    pub news: Option<News>,
    pub is_announced: bool,
    /// The planner already knows that this agent waits for the person.
    pub is_waiting_for_person: bool,
}

/// Failures in a row before a computer counts as out of reach.
const FAILURES_OF_AN_OUTAGE: u32 = 5;

/// The follows one question to a linked computer is about: their ids and terminals.
pub(super) type Asked = Vec<(u64, String)>;

#[derive(Default)]
pub(super) struct Followed {
    follows: Vec<Follow>,
    reports: HashMap<String, AgentReport>,
    last_id: u64,
    /// Linked computers with a question on its way.
    asking: HashSet<String>,
    next_question: HashMap<String, Instant>,
    /// Since when, and how many times in a row.
    failing: HashMap<String, (Instant, u32)>,
    /// Since when each planner with news has had nothing to do.
    pub calm_planners: HashMap<String, Instant>,
    notices: HashMap<String, Vec<Instant>>,
    /// Whether the loop that follows them runs.
    pub is_watched: bool,
}

impl Followed {
    /// Whether there is still something to find out, or to tell.
    pub fn is_waiting(&self) -> bool {
        self.follows
            .iter()
            .any(|follow| follow.news.is_none() || !follow.is_announced)
    }

    pub fn forget_all(&mut self) {
        self.follows.clear();
        self.calm_planners.clear();
    }

    /// Replaces what the planner was still waiting for there.
    pub fn follow(
        &mut self,
        planner: &str,
        terminal: &str,
        computer: Option<&str>,
        has_worked: bool,
    ) {
        self.remove(planner, terminal);
        if let Some(computer) = computer {
            // Nobody asked it anything for a while, so an old failure says nothing about now.
            let is_asked = self
                .unread()
                .any(|open| open.computer.as_deref() == Some(computer));
            if !is_asked {
                self.failing.remove(computer);
                self.next_question.remove(computer);
            }
        }
        self.last_id += 1;
        self.follows.push(Follow {
            id: self.last_id,
            planner: planner.to_string(),
            terminal: terminal.to_string(),
            computer: computer.map(ToOwned::to_owned),
            since: Instant::now(),
            has_worked,
            calm_since: None,
            news: None,
            is_announced: false,
            is_waiting_for_person: false,
        });
    }

    pub fn remove(&mut self, planner: &str, terminal: &str) {
        self.follows
            .retain(|follow| follow.planner != planner || follow.terminal != terminal);
    }

    pub fn forget(&mut self, planner: &str) {
        self.follows.retain(|follow| follow.planner != planner);
        self.calm_planners.remove(planner);
        self.notices.remove(planner);
    }

    /// Changes a follow that is still there and has no news.
    pub fn update(&mut self, id: u64, change: impl FnOnce(&mut Follow)) {
        let found = self.follows.iter_mut().find(|follow| follow.id == id);
        if let Some(follow) = found.filter(|follow| follow.news.is_none()) {
            change(follow);
        }
    }

    pub fn of<'a>(
        &'a self,
        planner: &'a str,
        among: Option<&'a [String]>,
    ) -> impl Iterator<Item = &'a Follow> {
        self.follows.iter().filter(move |follow| {
            follow.planner == planner && among.is_none_or(|ids| ids.contains(&follow.terminal))
        })
    }

    /// The ones nothing is known about yet.
    pub fn unread(&self) -> impl Iterator<Item = &Follow> {
        self.follows.iter().filter(|follow| follow.news.is_none())
    }

    /// Hands over what is new. That ends the follow, except while the agent waits for the person:
    /// how it ends is still to come.
    pub fn take_news(&mut self, planner: &str, among: Option<&[String]>) -> Vec<Follow> {
        let taken: Vec<Follow> = self
            .of(planner, among)
            .filter(|follow| follow.news.is_some())
            .cloned()
            .collect();
        self.follows.retain_mut(|follow| {
            if !taken.iter().any(|known| known.id == follow.id) {
                return true;
            }
            let told = follow.news.take().map(|news| news.outcome);
            follow.is_announced = false;
            follow.is_waiting_for_person = true;
            told == Some(Outcome::NeedsPerson)
        });
        taken
    }

    /// They never reached the planner, so they are news again.
    pub fn give_back(&mut self, told: Vec<Follow>) {
        for follow in told {
            let open = self
                .follows
                .iter_mut()
                .find(|open| open.planner == follow.planner && open.terminal == follow.terminal);
            match open {
                Some(open) if open.id == follow.id && open.news.is_none() => {
                    open.news = follow.news;
                    open.is_waiting_for_person = false;
                }
                // The planner put it to work again since.
                Some(_) => {}
                None => self.follows.push(Follow {
                    is_announced: false,
                    ..follow
                }),
            }
        }
    }

    /// Planners with news they were not told about.
    pub fn untold_planners(&self) -> Vec<String> {
        let mut planners: Vec<String> = self
            .follows
            .iter()
            .filter(|follow| follow.news.is_some() && !follow.is_announced)
            .map(|follow| follow.planner.clone())
            .collect();
        planners.sort();
        planners.dedup();
        planners
    }

    /// The news a notice is about to tell, already counted as told. `None` over the hourly limit.
    pub fn start_notice(&mut self, planner: &str) -> Option<Vec<Follow>> {
        let recent = self.notices.entry(planner.to_string()).or_default();
        recent.retain(|at| at.elapsed() < HOUR);
        if recent.len() >= NOTICES_PER_HOUR {
            return None;
        }
        let mut told = Vec::new();
        for follow in &mut self.follows {
            if follow.planner == planner && follow.news.is_some() && !follow.is_announced {
                follow.is_announced = true;
                told.push(follow.clone());
            }
        }
        if told.is_empty() {
            return None;
        }
        recent.push(Instant::now());
        self.calm_planners.remove(planner);
        Some(told)
    }

    /// The notice could not be typed, so it is still to be told.
    pub fn undo_notice(&mut self, told: &[Follow]) {
        for follow in &mut self.follows {
            if told.iter().any(|known| known.id == follow.id) {
                follow.is_announced = false;
            }
        }
    }

    pub fn report(&self, terminal: &str) -> Option<&AgentReport> {
        self.reports.get(terminal)
    }

    pub fn write_report(&mut self, terminal: &str, report: AgentReport) {
        self.reports.insert(terminal.to_string(), report);
    }

    /// Drops the report a new message made old, unless the agent wrote another one since.
    pub fn drop_report(&mut self, terminal: &str, old: Option<&AgentReport>) {
        if self.reports.get(terminal) == old {
            self.reports.remove(terminal);
        }
    }

    /// The linked computers to ask now, each with what to ask about. They count as being asked
    /// until `answered` or `failed`.
    pub fn start_questions(&mut self) -> Vec<(String, Asked)> {
        let now = Instant::now();
        let mut due: BTreeMap<String, Asked> = BTreeMap::new();
        for follow in self.unread() {
            let Some(computer) = &follow.computer else {
                continue;
            };
            let is_paused = self
                .next_question
                .get(computer)
                .is_some_and(|until| *until > now);
            if !is_paused && !self.asking.contains(computer) {
                let asked = due.entry(computer.clone()).or_default();
                asked.push((follow.id, follow.terminal.clone()));
            }
        }
        self.asking.extend(due.keys().cloned());
        due.into_iter().collect()
    }

    /// `pause` is how long to leave that computer alone.
    pub fn answered(&mut self, computer: &str, pause: Duration) {
        self.asking.remove(computer);
        self.failing.remove(computer);
        self.pause(computer, pause);
    }

    /// Whether it has been out of reach for `outage`. The time this computer slept passes on some
    /// systems, so it takes a few failures too.
    pub fn failed(&mut self, computer: &str, pause: Duration, outage: Duration) -> bool {
        self.asking.remove(computer);
        self.pause(computer, pause);
        let (since, times) = self
            .failing
            .entry(computer.to_string())
            .or_insert_with(|| (Instant::now(), 0));
        *times += 1;
        *times >= FAILURES_OF_AN_OUTAGE && since.elapsed() >= outage
    }

    fn pause(&mut self, computer: &str, pause: Duration) {
        self.next_question
            .insert(computer.to_string(), Instant::now() + pause);
    }
}
