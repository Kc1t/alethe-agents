//! A process's private memory, read from the operating system where it reports one.

pub(crate) fn process_private_commit_bytes(pid: u32, fallback: u64) -> u64 {
    #[cfg(windows)]
    {
        use std::mem::size_of;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::ProcessStatus::{
            K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
        };
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
        };

        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, pid);
            if process.is_null() {
                return fallback;
            }
            let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
            counters.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
            let ok = K32GetProcessMemoryInfo(
                process,
                (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX)
                    .cast::<PROCESS_MEMORY_COUNTERS>(),
                counters.cb,
            );
            let _ = CloseHandle(process);
            if ok != 0 {
                return counters.PrivateUsage as u64;
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        // Private memory from smaps_rollup instead of the raw sysinfo RSS.
        if let Ok(content) = std::fs::read_to_string(format!("/proc/{pid}/smaps_rollup")) {
            let mut private_kb = 0_u64;
            let mut found = false;
            for line in content.lines() {
                let value = line
                    .strip_prefix("Private_Clean:")
                    .or_else(|| line.strip_prefix("Private_Dirty:"));
                if let Some(rest) = value {
                    if let Some(kb) = rest
                        .trim()
                        .split_whitespace()
                        .next()
                        .and_then(|v| v.parse::<u64>().ok())
                    {
                        private_kb += kb;
                        found = true;
                    }
                }
            }
            if found {
                return private_kb * 1024;
            }
        }
    }
    fallback
}
