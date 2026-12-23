use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::super::folders::{without_case, Folders};
use super::*;

/// `home/shop` is the open project; `outside` is next to the home folder.
struct Disk {
    root: PathBuf,
}

impl Disk {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "alethe-folders-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(root.join("home/shop/src")).expect("project");
        fs::create_dir_all(root.join("outside/open")).expect("outside");
        fs::write(root.join("home/shop/readme.md"), "one\ntwo\nthree\n").expect("file");
        fs::write(root.join("outside/secret.txt"), "no").expect("file");
        Self { root }
    }

    fn path(&self, inner: &str) -> String {
        self.root.join(inner).to_string_lossy().into_owned()
    }

    fn folders(&self) -> Folders {
        let project = self.path("home/shop");
        Folders::new(&self.root.join("home"), [project.as_str()].into_iter())
    }

    fn write(&self, inner: &str, text: impl AsRef<[u8]>) {
        let path = self.root.join(inner);
        fs::create_dir_all(path.parent().expect("parent")).expect("parent");
        fs::write(path, text).expect("file");
    }
}

impl Drop for Disk {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

const OUTSIDE: &str = "only files inside a project open in Alethe can be read";
const CREDENTIALS: &str = "that file may hold credentials, so it is not read";
const NOT_HERE: &str = "folders can only be created in the home folder, in a project or beside one";

#[test]
fn lists_folders_first_and_leaves_hidden_ones_out() {
    let disk = Disk::new();
    disk.write("home/shop/.env", "x");
    disk.write("home/shop/.git/config", "x");
    disk.write("home/shop/Alpha.txt", "12345");
    disk.write("home/shop/zoo/file", "x");
    let answer = disk
        .folders()
        .list(Some("~/shop"))
        .expect("the project's folder");
    assert_eq!(
        answer["entries"],
        json!([
            { "name": "src", "kind": "folder" },
            { "name": "zoo", "kind": "folder" },
            { "name": "Alpha.txt", "kind": "file", "bytes": 5 },
            { "name": "readme.md", "kind": "file", "bytes": 14 }
        ])
    );
    assert!(answer.get("truncated").is_none());
    let home = disk.folders().list(None).expect("home");
    assert_eq!(
        home["entries"],
        json!([{ "name": "shop", "kind": "folder" }])
    );
    assert!(disk
        .folders()
        .list(Some(&disk.path("nowhere")))
        .expect_err("missing")
        .starts_with("there is no folder at "));
}

#[test]
fn a_long_list_is_cut_and_says_so() {
    let disk = Disk::new();
    for index in 0..301 {
        disk.write(&format!("home/many/{index:03}"), "");
    }
    let answer = disk.folders().list(Some("~/many")).expect("list");
    assert_eq!(answer["entries"].as_array().map(Vec::len), Some(300));
    assert_eq!(answer["truncated"], true);
}

#[test]
fn reads_a_file_in_pieces() {
    let disk = Disk::new();
    let folders = disk.folders();
    let file = disk.path("home/shop/readme.md");
    let answer = folders.read(&file, None, None).expect("whole file");
    assert_eq!(answer["text"], "one\ntwo\nthree\n");
    assert_eq!(answer["line"], 1);
    assert_eq!(answer["totalLines"], 4);
    assert!(answer.get("nextLine").is_none());

    let answer = folders.read(&file, Some(2), Some(1)).expect("one line");
    assert_eq!(answer["text"], "two");
    assert_eq!(answer["nextLine"], 3);

    disk.write("home/shop/long.txt", "a".repeat(300 * 1024) + "\nend");
    let answer = folders
        .read(&disk.path("home/shop/long.txt"), None, None)
        .expect("a long line");
    assert_eq!(answer["text"].as_str().map(str::len), Some(50 * 1024));
    assert_eq!(answer["nextLine"], 2);

    disk.write("home/shop/wide.txt", ("b".repeat(1_023) + "\n").repeat(400));
    let answer = folders
        .read(&disk.path("home/shop/wide.txt"), None, None)
        .expect("many lines");
    assert_eq!(answer["nextLine"], 201);
}

#[test]
fn reads_only_inside_a_project() {
    let disk = Disk::new();
    let folders = disk.folders();
    for path in [
        disk.path("outside/secret.txt"),
        disk.path("home/shop/../../outside/secret.txt"),
        disk.path("home/shop-other/file"),
        "~/notes.txt".to_string(),
    ] {
        assert_eq!(
            folders.read(&path, None, None),
            Err(OUTSIDE.to_string()),
            "{path}"
        );
    }
    assert_eq!(
        folders.read("readme.md", None, None),
        Err("pass an absolute path, not readme.md".to_string())
    );
}

#[cfg(unix)]
#[test]
fn a_link_does_not_lead_out_of_the_project() {
    use std::os::unix::fs::symlink;
    let disk = Disk::new();
    disk.write("home/shop/.env", "KEY=1");
    symlink(disk.path("outside"), disk.path("home/shop/out")).expect("link");
    symlink(
        disk.path("home/shop/.env"),
        disk.path("home/shop/harmless.txt"),
    )
    .expect("link");
    let folders = disk.folders();
    let read = |inner: &str| folders.read(&disk.path(inner), None, None);
    assert_eq!(read("home/shop/out/secret.txt"), Err(OUTSIDE.to_string()));
    assert_eq!(read("home/shop/harmless.txt"), Err(CREDENTIALS.to_string()));

    symlink(disk.path("outside"), disk.path("home/out")).expect("link");
    let refused = folders.create(&disk.path("home/out/new"));
    assert_eq!(refused, Err(NOT_HERE.to_string()));
    assert!(!disk.root.join("outside/new").exists());
}

#[test]
fn never_reads_what_usually_holds_credentials() {
    let disk = Disk::new();
    let folders = disk.folders();
    for name in [
        ".env",
        ".ENV.local",
        "server.pem",
        "Server.KEY",
        "cert.p12",
        "cert.pfx",
        "id_rsa",
        "id_ed25519.pub",
        "id_ecdsa_work",
        ".npmrc",
        ".netrc",
        ".git-credentials",
        ".ssh/config",
        ".aws/credentials",
        ".gnupg/ring",
    ] {
        disk.write(&format!("home/shop/{name}"), "secret");
        assert_eq!(
            folders.read(&disk.path(&format!("home/shop/{name}")), None, None),
            Err(CREDENTIALS.to_string()),
            "{name}"
        );
    }
}

#[test]
fn refuses_what_is_not_text_or_is_too_big() {
    let disk = Disk::new();
    let folders = disk.folders();
    disk.write("home/shop/image", [0xff, 0xd8, 0xff]);
    disk.write("home/shop/big", vec![b'a'; 2 * 1024 * 1024 + 1]);
    let read = |inner: &str| folders.read(&disk.path(inner), None, None);
    assert_eq!(
        read("home/shop/image"),
        Err("that file is not text".to_string())
    );
    assert_eq!(
        read("home/shop/big"),
        Err("that file is over 2 MB".to_string())
    );
    assert!(read("home/shop/src")
        .expect_err("a folder")
        .starts_with("there is no file at "));
}

#[test]
fn creates_folders_only_near_the_persons_work() {
    let disk = Disk::new();
    let project = disk.path("outside/open");
    let folders = Folders::new(&disk.root.join("home"), [project.as_str()].into_iter());
    for inner in ["home/a/b", "outside/open/c", "outside/beside"] {
        let (made, is_new) = folders.create(&disk.path(inner)).expect("created");
        assert!(is_new && disk.root.join(inner).is_dir());
        // The same path both times, or the folder would become two projects.
        assert_eq!(folders.create(&disk.path(inner)), Ok((made, false)));
    }
    for inner in ["elsewhere", "home/../elsewhere"] {
        assert_eq!(folders.create(&disk.path(inner)), Err(NOT_HERE.to_string()));
    }
    for inner in ["home/.config", "home/new/.hidden/x"] {
        assert_eq!(
            folders.create(&disk.path(inner)),
            Err("a folder name cannot start with a dot".to_string())
        );
    }
    assert!(folders
        .create(&disk.path("outside/secret.txt"))
        .expect_err("a file")
        .starts_with("there is a file at "));
}

#[test]
fn case_tells_folders_apart_only_inside_wsl() {
    assert_eq!(without_case(r"C:\Work\Shop"), r"c:\work\shop");
    assert_eq!(without_case(r"\\NAS\Work\Shop"), r"\\nas\work\shop");
    assert_eq!(
        without_case(r"\\WSL.localhost\Ubuntu\home\me\Shop"),
        r"\\wsl.localhost\ubuntu\home\me\Shop"
    );
    assert_eq!(without_case(r"\\wsl$\Ubuntu"), r"\\wsl$\ubuntu");
}

#[cfg(windows)]
mod windows {
    use super::super::super::folders::{expand_home, normalized, same_path};
    use std::path::Path;

    use super::*;

    #[test]
    fn reaches_only_network_computers_that_already_hold_a_project() {
        let shared = [r"\\127.0.0.1\no-such-share\shop"];
        let folders = Folders::new(Path::new(r"C:\Users\me"), shared.into_iter());
        for known in [
            r"C:\Work\Shop",
            r"\\?\C:\Work\Shop",
            r"\\127.0.0.1\no-such-share\other",
            r"\\wsl.localhost\Ubuntu\home\me",
            r"\\WSL$\Ubuntu\home\me",
        ] {
            assert!(folders.absolute(known).is_ok(), "{known}");
        }
        for unknown in [
            r"\\203.0.113.7\share",
            "//203.0.113.7/share",
            r"\\?\UNC\203.0.113.7\share",
            r"\\203.0.113.7@SSL\DavWWWRoot",
            r"\\.\pipe\anything",
            r"\\?\GLOBALROOT\Device\anything",
        ] {
            assert!(folders.absolute(unknown).is_err(), "{unknown}");
        }
    }

    #[test]
    fn one_folder_written_in_several_ways_is_the_same() {
        for (one, other) in [
            (r"C:\Work\Shop", "c:/work/shop/"),
            (r"C:\Work\Shop", r"\\?\C:\Work\Shop"),
            (r"C:\Work\Shop", r"C:\Work\Other\..\.\Shop"),
            (r"\\nas\work\shop", r"\\?\UNC\NAS\Work\Shop"),
        ] {
            assert!(same_path(&normalized(one), &normalized(other)), "{other}");
        }
        assert!(!same_path(r"C:\Work\Shop", r"D:\Work\Shop"));
        assert!(!same_path(
            r"\\wsl.localhost\Ubuntu\home\me\shop",
            r"\\wsl.localhost\Ubuntu\home\me\Shop"
        ));
    }

    #[test]
    fn the_home_folder_and_relative_paths() {
        let home = Path::new(r"C:\Users\me");
        assert_eq!(expand_home(r"~\shop", Some(home)), r"C:\Users\me\shop");
        assert_eq!(expand_home("~/shop", Some(home)), r"C:\Users\me/shop");
        let disk = Disk::new();
        // On the current drive or in its current folder, whatever those are right now.
        for path in [r"\shop", r"C:shop", "/shop"] {
            assert!(disk.folders().list(Some(path)).is_err(), "{path}");
        }
    }

    #[test]
    fn reads_the_same_file_whatever_its_case_and_never_a_hidden_stream() {
        let disk = Disk::new();
        disk.write("home/shop/server.pem", "secret");
        let folders = disk.folders();
        let shouted = disk.path(r"home\shop\readme.md").to_uppercase();
        assert!(folders.read(&shouted, None, None).is_ok());
        for name in ["server.pem::$DATA", "server.pem.", "SERVER.PEM "] {
            let file = disk.path(&format!(r"home\shop\{name}"));
            assert!(folders.read(&file, None, None).is_err(), "{name}");
        }
    }
}

#[test]
fn the_home_folder_and_those_above_it_are_no_project() {
    let disk = Disk::new();
    let home = disk.root.join("home");
    let folders = disk.folders();
    assert!(!folders.may_be_project(&home));
    assert!(!folders.may_be_project(&disk.root));
    assert!(folders.may_be_project(&home.join("shop")));
    assert!(folders.may_be_project(&disk.root.join("other")));
    // Someone who already works there keeps working there.
    let known = home.to_string_lossy().into_owned();
    let folders = Folders::new(&home, [known.as_str()].into_iter());
    assert!(folders.may_be_project(&home));
}
