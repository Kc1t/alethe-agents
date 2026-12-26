//! Skills that ship inside Alethe and their install state in each agent's store.

use std::fs;
use std::path::{Path, PathBuf};

use super::managed::{
    bundled_relative_path, managed_file_target, remove_empty_managed_parents, remove_managed,
    sidecar_files, sidecar_version, write_managed,
};
use super::{
    display_path, is_link, parse_frontmatter, split_frontmatter, BundledSkillAgent,
    BundledSkillEntry, ALETHE_SIDECAR, SKILL_FILE,
};

pub(super) struct BundledSkill {
    pub(super) name: &'static str,
    pub(super) version: u32,
    repository: &'static str,
    /// Earlier names; installing removes an Alethe-managed copy under any of them.
    pub(super) legacy_names: &'static [&'static str],
    pub(super) agents: &'static [&'static str],
    pub(super) files: &'static [BundledSkillFile],
}

pub(super) struct BundledSkillFile {
    pub(super) path: &'static str,
    pub(super) content: &'static str,
}

impl BundledSkill {
    pub(super) fn entrypoint(&self) -> &'static str {
        self.files
            .iter()
            .find(|file| file.path == SKILL_FILE)
            .map(|file| file.content)
            .expect("a bundled skill must contain SKILL.md")
    }
}

/// Official skills; `npm run skill:sync` rewrites the version and the file list.
pub(super) const BUNDLED_SKILLS: [BundledSkill; 1] = [BundledSkill {
    name: "alethe",
    version: 24,
    repository: "https://github.com/Kc1t/alethe-orchestrate-skill",
    legacy_names: &["alethe-orchestrate"],
    agents: &["claude", "codex"],
    files: &[
        // skill:sync files begin
        BundledSkillFile {
            path: SKILL_FILE,
            content: include_str!("../../../assets/skills/alethe/SKILL.md"),
        },
        BundledSkillFile {
            path: "assets/brands/antigravity-official.svg",
            content: include_str!(
                "../../../assets/skills/alethe/assets/brands/antigravity-official.svg"
            ),
        },
        BundledSkillFile {
            path: "assets/brands/claude-official.png.b64",
            content: include_str!(
                "../../../assets/skills/alethe/assets/brands/claude-official.png.b64"
            ),
        },
        BundledSkillFile {
            path: "assets/brands/kimi-official.png.b64",
            content: include_str!(
                "../../../assets/skills/alethe/assets/brands/kimi-official.png.b64"
            ),
        },
        BundledSkillFile {
            path: "assets/brands/openai-official-white.svg",
            content: include_str!(
                "../../../assets/skills/alethe/assets/brands/openai-official-white.svg"
            ),
        },
        BundledSkillFile {
            path: "assets/brands/router9-official.svg",
            content: include_str!(
                "../../../assets/skills/alethe/assets/brands/router9-official.svg"
            ),
        },
        BundledSkillFile {
            path: "assets/editor.html",
            content: include_str!("../../../assets/skills/alethe/assets/editor.html"),
        },
        BundledSkillFile {
            path: "assets/report.html",
            content: include_str!("../../../assets/skills/alethe/assets/report.html"),
        },
        BundledSkillFile {
            path: "playbooks.yaml",
            content: include_str!("../../../assets/skills/alethe/playbooks.yaml"),
        },
        BundledSkillFile {
            path: "prices.json",
            content: include_str!("../../../assets/skills/alethe/prices.json"),
        },
        BundledSkillFile {
            path: "references/briefs.md",
            content: include_str!("../../../assets/skills/alethe/references/briefs.md"),
        },
        BundledSkillFile {
            path: "references/diagram.md",
            content: include_str!("../../../assets/skills/alethe/references/diagram.md"),
        },
        BundledSkillFile {
            path: "references/manual.md",
            content: include_str!("../../../assets/skills/alethe/references/manual.md"),
        },
        BundledSkillFile {
            path: "references/onboarding.md",
            content: include_str!("../../../assets/skills/alethe/references/onboarding.md"),
        },
        BundledSkillFile {
            path: "references/operations.md",
            content: include_str!("../../../assets/skills/alethe/references/operations.md"),
        },
        BundledSkillFile {
            path: "references/playbooks.md",
            content: include_str!("../../../assets/skills/alethe/references/playbooks.md"),
        },
        BundledSkillFile {
            path: "references/providers.md",
            content: include_str!("../../../assets/skills/alethe/references/providers.md"),
        },
        BundledSkillFile {
            path: "references/routing.md",
            content: include_str!("../../../assets/skills/alethe/references/routing.md"),
        },
        BundledSkillFile {
            path: "schemas/plan.schema.json",
            content: include_str!("../../../assets/skills/alethe/schemas/plan.schema.json"),
        },
        BundledSkillFile {
            path: "scripts/diagram.py",
            content: include_str!("../../../assets/skills/alethe/scripts/diagram.py"),
        },
        BundledSkillFile {
            path: "scripts/hook.py",
            content: include_str!("../../../assets/skills/alethe/scripts/hook.py"),
        },
        BundledSkillFile {
            path: "scripts/orchestrate.py",
            content: include_str!("../../../assets/skills/alethe/scripts/orchestrate.py"),
        },
        // skill:sync files end
    ],
}];

/// A folder Alethe did not create, or a link into another store, is a conflict: installing
/// must never overwrite a skill the user put there or write through a link.
fn bundled_state(dir: &Path, version: u32) -> &'static str {
    if fs::symlink_metadata(dir).is_err() {
        return "available";
    }
    if is_link(dir) {
        return "conflict";
    }
    // An empty folder is what an interrupted first install leaves behind.
    if fs::read_dir(dir)
        .map(|mut entries| entries.next().is_none())
        .unwrap_or(false)
    {
        return "available";
    }
    match sidecar_version(dir) {
        None => "conflict",
        Some(installed) if installed < version => "update",
        Some(_) => "installed",
    }
}

fn bundled_agent(
    skill: &BundledSkill,
    agent: &str,
    root_of: &dyn Fn(&str) -> Option<PathBuf>,
) -> BundledSkillAgent {
    let dir = root_of(agent).map(|root| root.join(skill.name));
    BundledSkillAgent {
        agent: agent.to_string(),
        state: dir
            .as_deref()
            .map(|dir| bundled_state(dir, skill.version))
            .unwrap_or("available")
            .to_string(),
        path: dir.as_deref().map(display_path),
        error: None,
    }
}

pub(super) fn catalog_inner(root_of: &dyn Fn(&str) -> Option<PathBuf>) -> Vec<BundledSkillEntry> {
    BUNDLED_SKILLS
        .iter()
        .map(|skill| {
            let (front, body) = split_frontmatter(skill.entrypoint());
            BundledSkillEntry {
                name: skill.name.to_string(),
                description: parse_frontmatter(&front)
                    .get("description")
                    .cloned()
                    .unwrap_or_default(),
                version: skill.version,
                repository: skill.repository.to_string(),
                body,
                agents: skill
                    .agents
                    .iter()
                    .map(|agent| bundled_agent(skill, agent, root_of))
                    .collect(),
            }
        })
        .collect()
}

fn find_bundled<'a>(name: &str, agents: &[String]) -> Result<&'a BundledSkill, String> {
    let skill = BUNDLED_SKILLS
        .iter()
        .find(|skill| skill.name == name)
        .ok_or_else(|| "not_found".to_string())?;
    if let Some(unknown) = agents
        .iter()
        .find(|agent| !skill.agents.contains(&agent.as_str()))
    {
        return Err(format!("unknown_agent:{unknown}"));
    }
    Ok(skill)
}

fn install_into(skill: &BundledSkill, dir: &Path) -> Result<(), String> {
    let files = skill
        .files
        .iter()
        .map(|file| bundled_relative_path(file.path).map(|path| (file, path)))
        .collect::<Result<Vec<_>, _>>()?;
    let managed: Vec<&str> = skill.files.iter().map(|file| file.path).collect();
    let stale = sidecar_files(dir)
        .into_iter()
        .filter(|path| !managed.contains(&path.as_str()))
        .filter_map(|path| bundled_relative_path(&path).ok())
        .collect::<Vec<_>>();
    fs::create_dir_all(dir).map_err(|error| format!("mkdir_failed:{error}"))?;
    let targets = files
        .into_iter()
        .map(|(file, relative)| {
            managed_file_target(dir, &relative, true).map(|target| (file, target))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let stale_targets = stale
        .into_iter()
        .map(|relative| managed_file_target(dir, &relative, false))
        .collect::<Result<Vec<_>, _>>()?;
    for (file, target) in targets {
        write_managed(&target, file.content)?;
    }
    for target in stale_targets {
        if target.is_file() {
            fs::remove_file(&target).map_err(|error| format!("remove_failed:{error}"))?;
            remove_empty_managed_parents(target.parent(), dir);
        }
    }
    write_managed(
        &dir.join(ALETHE_SIDECAR),
        &serde_json::json!({ "version": skill.version, "files": managed }).to_string(),
    )
}

/// Conflicts, newer copies and per-agent failures are reported on that agent, not as an error.
pub(super) fn install_bundled_inner(
    name: &str,
    agents: &[String],
    root_of: &dyn Fn(&str) -> Option<PathBuf>,
) -> Result<Vec<BundledSkillAgent>, String> {
    let skill = find_bundled(name, agents)?;
    let mut out = Vec::new();
    for agent in agents {
        let result = root_of(agent)
            .ok_or_else(|| "unknown_agent".to_string())
            .and_then(|root| {
                let dir = root.join(skill.name);
                if matches!(bundled_state(&dir, skill.version), "available" | "update") {
                    install_into(skill, &dir)?;
                }
                if bundled_state(&dir, skill.version) == "installed" {
                    for legacy in skill.legacy_names {
                        remove_managed(&root.join(legacy))?;
                    }
                }
                Ok(())
            });
        let mut entry = bundled_agent(skill, agent, root_of);
        entry.error = result.err();
        out.push(entry);
    }
    Ok(out)
}

/// A folder the user made is left untouched and reported as a conflict.
pub(super) fn remove_bundled_inner(
    name: &str,
    agents: &[String],
    root_of: &dyn Fn(&str) -> Option<PathBuf>,
) -> Result<Vec<BundledSkillAgent>, String> {
    let skill = find_bundled(name, agents)?;
    let mut out = Vec::new();
    for agent in agents {
        let result = root_of(agent)
            .ok_or_else(|| "unknown_agent".to_string())
            .and_then(|root| remove_managed(&root.join(skill.name)));
        let mut entry = bundled_agent(skill, agent, root_of);
        entry.error = result.err();
        out.push(entry);
    }
    Ok(out)
}
