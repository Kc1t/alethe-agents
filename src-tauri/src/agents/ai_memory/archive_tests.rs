use super::archive::{extract_tar_gz_bounded, is_archive_root};
use super::*;

// Release archives start with a root directory entry.
#[test]
fn an_archive_that_starts_with_its_own_root_unpacks() {
    let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
        Vec::new(),
        flate2::Compression::default(),
    ));
    let mut dir = tar::Header::new_gnu();
    dir.set_entry_type(tar::EntryType::Directory);
    dir.set_mode(0o755);
    dir.set_size(0);
    builder
        .append_data(&mut dir, "./", std::io::empty())
        .unwrap();
    let body = b"#!/bin/sh\n";
    let mut file = tar::Header::new_gnu();
    file.set_mode(0o755);
    file.set_size(body.len() as u64);
    builder
        .append_data(&mut file, "./ai-memory", &body[..])
        .unwrap();
    let bytes = builder.into_inner().unwrap().finish().unwrap();

    let destination = std::env::temp_dir().join(format!("alethe-ai-memory-{}", nanoid::nanoid!(8)));
    extract_tar_gz(&bytes, &destination).expect("the root entry is skipped, not refused");
    assert_eq!(std::fs::read(destination.join("ai-memory")).unwrap(), body);
    let _ = std::fs::remove_dir_all(&destination);
}

#[test]
fn only_root_names_count_as_the_archive_root() {
    assert!(is_archive_root("./"));
    assert!(is_archive_root("."));
    assert!(!is_archive_root("./hooks/"));
    assert!(!is_archive_root("ai-memory"));
}

#[test]
fn a_tarball_unpacks_and_refuses_an_entry_that_escapes() {
    use std::io::Write;

    fn tar_gz(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for (name, body) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, name, *body).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap()
    }

    fn create_evil_tar_gz() -> Vec<u8> {
        let mut tar_bytes = Vec::new();
        let mut header = [0u8; 512];

        // Filename: ../escaped (null-terminated)
        let name = b"../escaped\0";
        header[..name.len()].copy_from_slice(name);

        // File mode: 0000644 (octal for regular file, rw-r--r--)
        "0000644\0"
            .as_bytes()
            .iter()
            .enumerate()
            .for_each(|(i, &b)| header[100 + i] = b);

        // Owner's UID: 0
        "0000000\0"
            .as_bytes()
            .iter()
            .enumerate()
            .for_each(|(i, &b)| header[108 + i] = b);

        // Group GID: 0
        "0000000\0"
            .as_bytes()
            .iter()
            .enumerate()
            .for_each(|(i, &b)| header[116 + i] = b);

        // File size: 4 (in octal: 000000000004)
        "000000000004"
            .as_bytes()
            .iter()
            .enumerate()
            .for_each(|(i, &b)| header[124 + i] = b);

        // Modification time (use a fixed value: 1234567890 in octal)
        "12345677720"
            .as_bytes()
            .iter()
            .enumerate()
            .for_each(|(i, &b)| header[136 + i] = b);

        // Checksum field (start at offset 148, 8 bytes, filled with spaces during calc)
        // Type flag (offset 156): '0' for regular file
        header[156] = b'0';

        // Calculate checksum (sum of all bytes, treating checksum field as spaces)
        let mut checksum = 0u32;
        for (i, &byte) in header.iter().enumerate() {
            if (148..156).contains(&i) {
                checksum += b' ' as u32;
            } else {
                checksum += byte as u32;
            }
        }

        // Write checksum field in octal with trailing space and null
        let checksum_str = format!("{:06o} ", checksum);
        checksum_str
            .as_bytes()
            .iter()
            .take(8)
            .enumerate()
            .for_each(|(i, &b)| header[148 + i] = b);

        tar_bytes.extend_from_slice(&header);
        tar_bytes.extend_from_slice(b"nope");

        // Pad to 512-byte boundary
        while tar_bytes.len() % 512 != 0 {
            tar_bytes.push(0);
        }

        // Two zero blocks to mark end of archive
        tar_bytes.extend_from_slice(&[0; 1024]);

        // Gzip compress
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&tar_bytes).unwrap();
        gz.finish().unwrap()
    }

    let dir = std::env::temp_dir().join(format!("alethe-aimem-tar-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);

    extract_tar_gz(&tar_gz(&[("ai-memory", b"binary")]), &dir).expect("a plain tarball unpacks");
    assert!(dir.join("ai-memory").is_file());

    let evil = create_evil_tar_gz();
    let err = extract_tar_gz(&evil, &dir).unwrap_err();
    assert!(err.contains("escaping_entry"), "path check fired: {err}");
    assert!(!dir.parent().unwrap().join("escaped").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_tarball_with_too_many_entries_is_refused() {
    use std::io::Write;

    fn tar_gz(count: usize) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for i in 0..count {
            let name = format!("file{i}");
            let mut header = tar::Header::new_gnu();
            header.set_size(1);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, &name, &b"x"[..]).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap()
    }

    let dir = std::env::temp_dir().join(format!("alethe-aimem-tar-many-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);

    // Create an archive with 5 entries, but test with a limit of 3
    let tarball = tar_gz(5);
    let err = extract_tar_gz_bounded(&tarball, &dir, 3, MAX_UNPACKED_BYTES).unwrap_err();
    assert_eq!(err, "tar_too_many_entries", "entry cap is enforced: {err}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_tarball_exceeding_unpacked_bytes_is_refused() {
    use std::io::Write;

    fn tar_gz(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for (name, body) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, name, *body).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap()
    }

    let dir = std::env::temp_dir().join(format!("alethe-aimem-tar-size-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);

    // Create an archive with 100 bytes of data, but test with a limit of 50 bytes
    let tarball = tar_gz(&[("file1", &[0u8; 100])]);
    let err = extract_tar_gz_bounded(&tarball, &dir, MAX_ENTRIES, 50).unwrap_err();
    assert_eq!(
        err, "tar_too_large",
        "unpacked bytes cap is enforced: {err}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_plugin_extraction_path_is_unchanged() {
    // Verify that extract_zip still rejects archives exceeding the plugin cap,
    // and that the plugin download limit is untouched.
    use crate::plugins::package::{
        extract_zip, MAX_DOWNLOAD_BYTES as PLUGIN_MAX_DL, MAX_ENTRIES as PLUGIN_MAX_ENTRIES,
        MAX_UNPACKED_BYTES as PLUGIN_MAX_UP,
    };

    let dir = std::env::temp_dir().join(format!("alethe-plugin-cap-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);

    // Create a zip that's over the plugin unpacked limit
    let mut buffer = Vec::new();
    {
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut buffer));
        let options: zip::write::SimpleFileOptions = Default::default();
        use std::io::Write;
        writer.start_file("file.bin", options).unwrap();
        // Write more than PLUGIN_MAX_UP bytes
        writer
            .write_all(&vec![0u8; (PLUGIN_MAX_UP + 1) as usize])
            .unwrap();
        writer.finish().unwrap();
    }

    let result = extract_zip(&buffer, &dir);
    assert!(result.is_err(), "plugin cap still enforced");

    // Verify the plugin constants are what we expect
    assert_eq!(
        PLUGIN_MAX_DL,
        8 * 1024 * 1024,
        "plugin download limit unchanged"
    );
    assert_eq!(
        PLUGIN_MAX_UP,
        32 * 1024 * 1024,
        "plugin unpacked limit unchanged"
    );
    assert_eq!(PLUGIN_MAX_ENTRIES, 2_000, "plugin entry limit unchanged");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_failed_extraction_leaves_nothing_behind() {
    use std::io::Write;

    fn tar_gz(count: usize) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for i in 0..count {
            let name = format!("file{i}");
            let mut header = tar::Header::new_gnu();
            header.set_size(1);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, &name, &b"x"[..]).unwrap();
        }
        let raw = tar.into_inner().unwrap();
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&raw).unwrap();
        gz.finish().unwrap()
    }

    let dir = std::env::temp_dir().join(format!(
        "alethe-aimem-install-cleanup-{}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);

    // 5 entries against a cap of 3: the entry-count check trips partway through, after the
    // destination directory (and possibly some of its entries) already exist on disk.
    let tarball = tar_gz(5);
    let extraction = extract_tar_gz_bounded(&tarball, &dir, 3, MAX_UNPACKED_BYTES);
    assert!(extraction.is_err(), "the cap should have tripped");
    assert!(
        dir.exists(),
        "the failed extraction itself still leaves the partial dir behind"
    );

    let outcome = cleanup_on_extract_failure(&dir, extraction);
    assert!(
        outcome.is_err(),
        "the error is still propagated, not swallowed"
    );
    assert!(
        !dir.exists(),
        "install's cleanup removes what the failed extraction left behind"
    );
}
