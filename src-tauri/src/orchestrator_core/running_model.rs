//! Which model an OpenCode worker is on right now. `opencode run` does not print it, and a free
//! model that runs out is replaced mid-task, so Alethe's bridge plugin writes it to a file.

use super::*;

/// Read by `assets/opencode-plugins/alethe-bridge.js`.
pub const MODEL_FILE_ENV: &str = "ALETHE_MODEL_FILE";
const CHECK_EVERY: Duration = Duration::from_secs(1);

#[derive(serde::Deserialize)]
struct RunningModel {
    name: String,
}

/// A path of its own for each process, so a stopped run cannot speak for the next one.
pub(super) fn model_file(job_id: &str, run: u64) -> PathBuf {
    std::env::temp_dir().join(format!(
        "alethe-model-{}-{job_id}-{run}.json",
        std::process::id()
    ))
}

fn read_model(path: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    Some(serde_json::from_str::<RunningModel>(&text).ok()?.name)
}

impl Core {
    /// Follows the file until the run ends, then removes it.
    pub(super) fn follow_model(&self, job_id: &str, run: u64, path: PathBuf) {
        let core = self.clone();
        let job_id = job_id.to_string();
        thread::spawn(move || {
            loop {
                let running = guard(&core.inner)
                    .jobs
                    .get(&job_id)
                    .is_some_and(|job| job.run == run && job.child.is_some());
                if let Some(name) = read_model(&path) {
                    core.set_running_model(&job_id, run, name);
                }
                if !running {
                    break;
                }
                thread::sleep(CHECK_EVERY);
            }
            let _ = std::fs::remove_file(&path);
        });
    }

    pub(super) fn set_running_model(&self, job_id: &str, run: u64, name: String) {
        let mut inner = guard(&self.inner);
        let job = inner.jobs.get_mut(job_id).filter(|job| job.run == run);
        let Some(job) = job.filter(|job| job.running_model.as_ref() != Some(&name)) else {
            return;
        };
        let replaced = job.running_model.replace(name.clone()).is_some();
        self.notify(&inner);
        drop(inner);
        if replaced {
            self.activity.note(job_id, &format!("Now on {name}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::restart_tests::finished_job;
    use super::*;

    fn core_with_worker(run: u64) -> Core {
        let core = Core::default();
        let mut job = finished_job(None, "never", None);
        job.agent = "opencode".into();
        job.run = run;
        guard(&core.inner).jobs.insert(job.id.clone(), job);
        core
    }

    fn worker(core: &Core) -> (String, Option<String>) {
        let inner = guard(&core.inner);
        let job = inner.jobs.values().next().expect("one worker");
        (job.id.clone(), job.running_model.clone())
    }

    #[test]
    fn the_file_of_the_bridge_names_the_model() {
        let path = model_file("w-test-read", 1);
        std::fs::write(
            &path,
            r#"{"id":"opencode/hy4-flash-free","name":"Hy4.1 Flash Free"}"#,
        )
        .expect("write");
        assert_eq!(read_model(&path).as_deref(), Some("Hy4.1 Flash Free"));
        std::fs::write(&path, "half a fi").expect("write");
        assert_eq!(read_model(&path), None);
        std::fs::remove_file(&path).expect("remove");
        assert_eq!(read_model(&path), None);
    }

    #[test]
    fn a_stopped_run_does_not_speak_for_the_next_one() {
        let core = core_with_worker(2);
        let (id, _) = worker(&core);
        assert_ne!(model_file(&id, 1), model_file(&id, 2));
        core.set_running_model(&id, 1, "Old".into());
        assert_eq!(worker(&core).1, None);
        core.set_running_model(&id, 2, "New".into());
        assert_eq!(worker(&core).1.as_deref(), Some("New"));
    }

    #[test]
    fn only_a_replaced_model_is_noted_in_the_activity() {
        let core = core_with_worker(1);
        let (id, _) = worker(&core);
        core.set_running_model(&id, 1, "DeepSeek".into());
        assert_eq!(core.activity.snapshot(&id)["items"], json!([]));
        core.set_running_model(&id, 1, "Hy4".into());
        core.set_running_model(&id, 1, "Hy4".into());
        let items = core.activity.snapshot(&id);
        assert_eq!(items["items"].as_array().map(Vec::len), Some(1));
        assert_eq!(items["items"][0]["text"], "Now on Hy4");
    }

    #[test]
    fn the_running_model_reaches_the_board_and_survives_a_restart() {
        let core = core_with_worker(1);
        let (id, _) = worker(&core);
        core.set_running_model(&id, 1, "Hy4".into());
        let inner = guard(&core.inner);
        let record = inner.jobs[&id].record();
        assert_eq!(record["runningModel"], "Hy4");
        let restored = Job::from_record(&record).expect("restored");
        assert_eq!(restored.running_model.as_deref(), Some("Hy4"));
    }
}
