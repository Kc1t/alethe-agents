//! Child processes: the process tree, resources, health probes, crash watch and the task scheduler.

pub(crate) mod child_env;
pub(crate) mod crash_watch;
pub(crate) mod health_probe;
pub(crate) mod leftovers;
pub(crate) mod resource_manager;
pub(crate) mod resources;
pub(crate) mod scheduler;
pub(crate) mod supervisor;
pub(crate) mod tree;
