use super::{Core, Inner, Job};

const SETTLED_JOB_LIMIT: usize = 200;
const JOBS_KEEPING_DIFF: usize = 32;
const DIFF_LIMIT_BYTES: usize = 512 * 1024;
const DIFF_TRUNCATED_NOTE: &str = "\n[diff truncated]\n";

pub(super) fn cap_diff(diff: &str) -> String {
    if diff.len() <= DIFF_LIMIT_BYTES {
        return diff.to_string();
    }
    let mut end = DIFF_LIMIT_BYTES;
    while !diff.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}{DIFF_TRUNCATED_NOTE}", &diff[..end])
}

impl Core {
    pub(super) fn evict_settled_jobs(&self, inner: &mut Inner) {
        let evicted = inner.evict_settled_jobs();
        if !evicted.is_empty() {
            self.activity.forget(&evicted);
            self.notify(inner);
        }
    }
}

impl Inner {
    pub(super) fn forget_jobs(&mut self, ids: &[String]) {
        for id in ids {
            if let Some(mut job) = self.jobs.remove(id) {
                job.teardown();
            }
        }
        self.order.retain(|id| self.jobs.contains_key(id));
        self.queue.retain(|id| self.jobs.contains_key(id));
        self.deliveries
            .retain(|delivery| self.jobs.contains_key(&delivery.job_id));
    }

    pub(super) fn evict_settled_jobs(&mut self) -> Vec<String> {
        let settled: Vec<String> = self
            .order
            .iter()
            .filter(|id| self.jobs.get(*id).is_some_and(|job| self.evictable(job)))
            .cloned()
            .collect();
        let keep_diff_from = settled.len().saturating_sub(JOBS_KEEPING_DIFF);
        for id in &settled[..keep_diff_from] {
            if let Some(job) = self.jobs.get_mut(id) {
                job.diff = None;
            }
        }
        let evicted = settled[..settled.len().saturating_sub(SETTLED_JOB_LIMIT)].to_vec();
        self.forget_jobs(&evicted);
        evicted
    }

    fn evictable(&self, job: &Job) -> bool {
        job.settled()
            && job.stdin.is_none()
            && !self
                .deliveries
                .iter()
                .any(|delivery| delivery.job_id == job.id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_long_diff_is_cut_on_a_character_boundary() {
        let diff = "é".repeat(DIFF_LIMIT_BYTES);
        let capped = cap_diff(&diff);
        assert!(capped.ends_with(DIFF_TRUNCATED_NOTE));
        assert!(capped.len() <= DIFF_LIMIT_BYTES + DIFF_TRUNCATED_NOTE.len());
    }

    #[test]
    fn a_short_diff_is_kept_whole() {
        assert_eq!(cap_diff("+one line"), "+one line");
    }
}
