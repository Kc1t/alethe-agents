//! What kind of computer this is, for the phone's icon (`ComputerInfo.kind`, contract 2.1). On
//! Windows and Linux the SMBIOS chassis type tells it (both expose the same table); on Linux an
//! explicit `CHASSIS=` in `/etc/machine-info` or a device tree's chassis type comes first. On
//! macOS the model name tells it, and for the "MacNN,N" names of recent models a built-in battery
//! does. Anything unclear stays unknown, which phones show as a generic computer.

use alethe_proto::model::ComputerKind;

/// Reads the machine type: a few small reads, no process. Call it once and keep the answer.
pub(crate) fn computer_kind() -> Option<ComputerKind> {
    platform::read()
}

/// The SMBIOS chassis type (DSP0134 7.4.1), cut to the obvious cases like systemd's hostnamed.
/// The high bit flags a chassis lock.
#[cfg(any(windows, target_os = "linux", test))]
fn from_chassis(chassis: u8) -> Option<ComputerKind> {
    match chassis & 0x7f {
        // Desktop, low profile desktop, mini tower, tower, all in one, mini PC, stick PC.
        0x03 | 0x04 | 0x06 | 0x07 | 0x0d | 0x23 | 0x24 => Some(ComputerKind::Desktop),
        // Portable, laptop, notebook, sub notebook, convertible, detachable.
        0x08 | 0x09 | 0x0a | 0x0e | 0x1f | 0x20 => Some(ComputerKind::Laptop),
        // Main server chassis, rack mount chassis, blade, blade enclosure.
        0x11 | 0x17 | 0x1c | 0x1d => Some(ComputerKind::Server),
        _ => None,
    }
}

/// A chassis named as systemd names it (`/etc/machine-info`, device trees).
#[cfg(any(target_os = "linux", test))]
fn from_name(name: &str) -> Option<ComputerKind> {
    match name.trim().trim_end_matches('\0') {
        "desktop" => Some(ComputerKind::Desktop),
        "laptop" | "convertible" => Some(ComputerKind::Laptop),
        "server" => Some(ComputerKind::Server),
        _ => None,
    }
}

/// The `CHASSIS=` an administrator set in `/etc/machine-info`, if any.
#[cfg(any(target_os = "linux", test))]
fn machine_info_chassis(text: &str) -> Option<&str> {
    text.lines().find_map(|line| {
        let value = line.trim().strip_prefix("CHASSIS=")?;
        Some(value.trim_matches(|c| c == '"' || c == '\''))
    })
}

/// The chassis type in a raw SMBIOS table as Windows returns it (`RawSMBIOSData`: an 8-byte
/// header whose last 4 bytes give the table length, then the structures). The System Enclosure
/// structure (type 3) holds it at offset 5.
#[cfg(any(windows, test))]
fn smbios_chassis(raw: &[u8]) -> Option<u8> {
    const HEADER_BYTES: usize = 8;
    const STRUCTURE_HEADER_BYTES: usize = 4;
    const ENCLOSURE: u8 = 3;
    const END_OF_TABLE: u8 = 127;
    const CHASSIS_OFFSET: usize = 5;
    let length = u32::from_le_bytes(raw.get(4..HEADER_BYTES)?.try_into().ok()?) as usize;
    let table = raw.get(HEADER_BYTES..)?;
    let table = &table[..length.min(table.len())];
    let mut at = 0;
    while at + STRUCTURE_HEADER_BYTES <= table.len() {
        let kind = table[at];
        let formatted = usize::from(table[at + 1]);
        if formatted < STRUCTURE_HEADER_BYTES {
            return None;
        }
        if kind == ENCLOSURE {
            return (formatted > CHASSIS_OFFSET)
                .then(|| table.get(at + CHASSIS_OFFSET).copied())
                .flatten();
        }
        if kind == END_OF_TABLE {
            return None;
        }
        // The formatted part is followed by its strings, which end with two zero bytes.
        let strings = at + formatted;
        let end = table
            .get(strings..)?
            .windows(2)
            .position(|pair| pair == [0, 0])?;
        at = strings + end + 2;
    }
    None
}

/// A Mac's model name (`hw.model`) and whether it has a built-in battery.
#[cfg(any(target_os = "macos", test))]
fn from_mac_model(model: &str, battery: bool) -> Option<ComputerKind> {
    if model.starts_with("MacBook") {
        return Some(ComputerKind::Laptop);
    }
    if ["iMac", "Macmini", "MacPro"]
        .iter()
        .any(|prefix| model.starts_with(prefix))
    {
        return Some(ComputerKind::Desktop);
    }
    if model.starts_with("Xserve") {
        return Some(ComputerKind::Server);
    }
    // Since 2022 every new model is "MacNN,N", laptops and desktops alike. Every Mac laptop has a
    // battery and no Mac desktop does. Other names (a virtual Mac, say) stay unknown.
    let generic = model
        .strip_prefix("Mac")
        .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()));
    generic.then_some(if battery {
        ComputerKind::Laptop
    } else {
        ComputerKind::Desktop
    })
}

#[cfg(target_os = "linux")]
mod platform {
    use alethe_proto::model::ComputerKind;

    const MACHINE_INFO: &str = "/etc/machine-info";
    const DEVICE_TREE_CHASSIS: &str = "/sys/firmware/devicetree/base/chassis-type";
    const DMI_CHASSIS: &str = "/sys/class/dmi/id/chassis_type";

    pub(super) fn read() -> Option<ComputerKind> {
        if let Ok(text) = std::fs::read_to_string(MACHINE_INFO) {
            if let Some(name) = super::machine_info_chassis(&text) {
                return super::from_name(name);
            }
        }
        if let Ok(name) = std::fs::read_to_string(DEVICE_TREE_CHASSIS) {
            return super::from_name(&name);
        }
        let chassis = std::fs::read_to_string(DMI_CHASSIS).ok()?;
        super::from_chassis(chassis.trim().parse().ok()?)
    }
}

#[cfg(windows)]
mod platform {
    use alethe_proto::model::ComputerKind;
    use windows_sys::Win32::System::SystemInformation::{GetSystemFirmwareTable, RSMB};

    pub(super) fn read() -> Option<ComputerKind> {
        // SAFETY: a null buffer of size 0 only asks for the size of the table.
        let size = unsafe { GetSystemFirmwareTable(RSMB, 0, std::ptr::null_mut(), 0) };
        if size == 0 {
            return None;
        }
        let mut table = vec![0u8; size as usize];
        // SAFETY: `table` holds `size` writable bytes.
        let written = unsafe { GetSystemFirmwareTable(RSMB, 0, table.as_mut_ptr(), size) };
        if written == 0 || written > size {
            return None;
        }
        table.truncate(written as usize);
        super::from_chassis(super::smbios_chassis(&table)?)
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::ffi::{c_char, c_void, CStr};

    use alethe_proto::model::ComputerKind;

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOServiceMatching(name: *const c_char) -> *mut c_void;
        fn IOServiceGetMatchingService(main_port: u32, matching: *mut c_void) -> u32;
        fn IOObjectRelease(object: u32) -> i32;
    }

    pub(super) fn read() -> Option<ComputerKind> {
        super::from_mac_model(&hw_model()?, has_battery())
    }

    /// `hw.model`, such as "MacBookPro18,3" or "Mac14,2".
    fn hw_model() -> Option<String> {
        let name = c"hw.model";
        let mut size: libc::size_t = 0;
        // SAFETY: a null buffer only asks for the size of the value.
        let asked = unsafe {
            libc::sysctlbyname(
                name.as_ptr(),
                std::ptr::null_mut(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if asked != 0 || size == 0 {
            return None;
        }
        let mut value = vec![0u8; size];
        // SAFETY: `value` holds `size` writable bytes, and `size` says so.
        let read = unsafe {
            libc::sysctlbyname(
                name.as_ptr(),
                value.as_mut_ptr().cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if read != 0 {
            return None;
        }
        value.truncate(size);
        let model = CStr::from_bytes_until_nul(&value).ok()?.to_str().ok()?;
        Some(model.to_owned())
    }

    /// Whether the I/O registry lists a built-in battery.
    fn has_battery() -> bool {
        // SAFETY: the name is a C string. IOServiceMatching returns a dictionary (or null) that
        // IOServiceGetMatchingService takes over, and the service it finds is released here.
        unsafe {
            let matching = IOServiceMatching(c"AppleSmartBattery".as_ptr());
            if matching.is_null() {
                return false;
            }
            let service = IOServiceGetMatchingService(0, matching);
            if service == 0 {
                return false;
            }
            IOObjectRelease(service);
            true
        }
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
mod platform {
    pub(super) fn read() -> Option<alethe_proto::model::ComputerKind> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A raw SMBIOS table as Windows returns it, from `(type, formatted part, strings)` structures.
    fn table(structures: &[(u8, Vec<u8>, &[&str])]) -> Vec<u8> {
        let mut body = Vec::new();
        for (index, (kind, formatted, strings)) in structures.iter().enumerate() {
            body.push(*kind);
            body.push((formatted.len() + 4) as u8);
            body.extend_from_slice(&(index as u16).to_le_bytes());
            body.extend_from_slice(formatted);
            for text in *strings {
                body.extend_from_slice(text.as_bytes());
                body.push(0);
            }
            if strings.is_empty() {
                body.push(0);
            }
            body.push(0);
        }
        let mut raw = vec![0, 3, 4, 0];
        raw.extend_from_slice(&(body.len() as u32).to_le_bytes());
        raw.extend_from_slice(&body);
        raw
    }

    fn enclosure(chassis: u8) -> Vec<u8> {
        // Manufacturer string, type, version string, serial string, asset tag string, and the
        // states of SMBIOS 2.1.
        vec![1, chassis, 2, 3, 0, 3, 3, 3, 2]
    }

    #[test]
    fn the_smbios_enclosure_gives_the_chassis_after_other_structures() {
        let raw = table(&[
            (
                0,
                vec![1, 2, 0, 0xf0, 3, 0, 0, 0],
                &["Vendor", "1.0", "2026"],
            ),
            (1, vec![1, 2, 3, 4], &[]),
            (3, enclosure(0x0a), &["Maker", "Serial"]),
            (127, vec![], &[]),
        ]);
        assert_eq!(smbios_chassis(&raw), Some(0x0a));
        assert_eq!(
            smbios_chassis(&raw).and_then(from_chassis),
            Some(ComputerKind::Laptop)
        );
        let locked = table(&[(3, enclosure(0x83), &[])]);
        assert_eq!(
            smbios_chassis(&locked).and_then(from_chassis),
            Some(ComputerKind::Desktop)
        );
    }

    #[test]
    fn a_table_without_an_enclosure_or_cut_short_says_nothing() {
        let none = table(&[(1, vec![1, 2, 3, 4], &["Board"]), (127, vec![], &[])]);
        assert_eq!(smbios_chassis(&none), None);
        let raw = table(&[
            (0, vec![1, 2, 0, 0xf0], &["Vendor"]),
            (3, enclosure(9), &[]),
        ]);
        assert_eq!(smbios_chassis(&raw[..raw.len() - 12]), None);
        assert_eq!(smbios_chassis(&[0, 3]), None);
    }

    #[test]
    fn chassis_types_map_only_the_obvious_cases() {
        assert_eq!(from_chassis(3), Some(ComputerKind::Desktop));
        assert_eq!(from_chassis(0x0d), Some(ComputerKind::Desktop));
        assert_eq!(from_chassis(9), Some(ComputerKind::Laptop));
        assert_eq!(from_chassis(0x1f), Some(ComputerKind::Laptop));
        assert_eq!(from_chassis(0x17), Some(ComputerKind::Server));
        // Other, unknown, tablet, embedded PC.
        for chassis in [1, 2, 0x1e, 0x22] {
            assert_eq!(from_chassis(chassis), None);
        }
    }

    #[test]
    fn linux_names_and_machine_info_override() {
        let info = "PRETTY_HOSTNAME=\"Build box\"\nCHASSIS=server\n";
        assert_eq!(machine_info_chassis(info), Some("server"));
        assert_eq!(from_name("server"), Some(ComputerKind::Server));
        assert_eq!(from_name("laptop\0"), Some(ComputerKind::Laptop));
        assert_eq!(from_name("vm"), None);
        assert_eq!(machine_info_chassis("PRETTY_HOSTNAME=x\n"), None);
    }

    #[test]
    fn mac_models_and_the_battery_tell_laptops_from_desktops() {
        assert_eq!(
            from_mac_model("MacBookPro18,3", false),
            Some(ComputerKind::Laptop)
        );
        assert_eq!(
            from_mac_model("Macmini9,1", false),
            Some(ComputerKind::Desktop)
        );
        assert_eq!(
            from_mac_model("iMac21,1", false),
            Some(ComputerKind::Desktop)
        );
        assert_eq!(from_mac_model("Mac14,2", true), Some(ComputerKind::Laptop));
        assert_eq!(
            from_mac_model("Mac13,1", false),
            Some(ComputerKind::Desktop)
        );
        assert_eq!(from_mac_model("VirtualMac2,1", false), None);
    }
}
