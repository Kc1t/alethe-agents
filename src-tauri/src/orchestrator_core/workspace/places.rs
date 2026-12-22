//! Projects, grids and their descriptions, and the folders behind them.

use std::path::Path;

use serde_json::{json, Map, Value};

use super::*;

pub(super) const DESCRIPTION_CHARACTERS: usize = 2_000;

impl WorkspaceControl {
    pub(super) fn folders(&self) -> Result<Folders, String> {
        let home = self
            .host
            .home()
            .ok_or_else(|| "the home folder of this computer is not known".to_string())?;
        let workspace = self.host.workspace(Detail::Activity)?;
        let projects = workspace
            .projects
            .iter()
            .map(|project| project.folder.as_str());
        Ok(Folders::new(&home, projects))
    }

    pub(super) fn open_project(&self, arguments: &Arguments) -> Result<Value, String> {
        let asked = required_text(arguments, "folder")?;
        let description = optional_description(arguments)?;
        let folders = self.folders()?;
        let folder = if is_set(arguments, "create") {
            folders.create(&asked)?.0
        } else {
            folders::normalized(&folders.existing(&asked)?.to_string_lossy())
        };
        if !folders.may_be_project(Path::new(&folder)) {
            return Err("open a project folder, not the home folder or one above it".to_string());
        }
        let known: Vec<String> = self
            .host
            .workspace(Detail::Activity)?
            .projects
            .into_iter()
            .map(|project| project.id)
            .collect();
        let project = self
            .host
            .open_project(&folder, text(arguments, "name").as_deref())?;
        if let Some(description) = description {
            self.host.describe(&project, None, &description)?;
        }
        Ok(json!({ "projectId": project, "created": !known.contains(&project) }))
    }

    pub(super) fn open_grid(&self, arguments: &Arguments) -> Result<Value, String> {
        let workspace = self.host.workspace(Detail::Activity)?;
        let project = self.project(&workspace, &required_text(arguments, "project")?)?;
        let name = required_text(arguments, "name")?;
        let description = optional_description(arguments)?;
        let known = project.grid(&name).map(|grid| grid.id.clone());
        let created = known.is_none();
        let grid = match known {
            Some(grid) => grid,
            None => self.host.open_grid(&project.id, &name)?,
        };
        if let Some(description) = description {
            self.host.describe(&project.id, Some(&grid), &description)?;
        }
        Ok(json!({ "projectId": project.id, "gridId": grid, "created": created }))
    }

    pub(super) fn describe(&self, arguments: &Arguments) -> Result<Value, String> {
        // An empty text is an answer here: it clears the description.
        let description = arguments
            .get("description")
            .and_then(Value::as_str)
            .map(str::trim)
            .ok_or_else(|| "missing description".to_string())?;
        check_length(description)?;
        let workspace = self.host.workspace(Detail::Activity)?;
        let project = self.project(&workspace, &required_text(arguments, "project")?)?;
        let grid = match text(arguments, "grid") {
            Some(reference) => Some(project.required_grid(&reference)?.id.clone()),
            None => None,
        };
        self.host
            .describe(&project.id, grid.as_deref(), description)?;

        let updated = self.host.workspace(Detail::Activity)?;
        let updated = self.project(&updated, &project.id)?;
        let mut reply = Map::new();
        reply.insert("projectId".into(), json!(project.id));
        match grid {
            Some(id) => {
                reply.insert("gridId".into(), json!(id));
                if let Some(grid) = updated.grids.iter().find(|grid| grid.id == id) {
                    grid.add_description_to(&mut reply);
                }
            }
            None => updated.add_description_to(&mut reply),
        }
        Ok(Value::Object(reply))
    }

    pub(super) fn create_folder(&self, arguments: &Arguments) -> Result<Value, String> {
        let (folder, created) = self
            .folders()?
            .create(&required_text(arguments, "folder")?)?;
        Ok(json!({ "folder": folder, "created": created }))
    }

    pub(super) fn read_file(&self, arguments: &Arguments) -> Result<Value, String> {
        self.folders()?.read(
            &required_text(arguments, "file")?,
            whole_number(arguments, "line"),
            whole_number(arguments, "lines"),
        )
    }
}

fn optional_description(arguments: &Arguments) -> Result<Option<String>, String> {
    let description = text(arguments, "description");
    if let Some(description) = &description {
        check_length(description)?;
    }
    Ok(description)
}

fn check_length(description: &str) -> Result<(), String> {
    if description.chars().count() > DESCRIPTION_CHARACTERS {
        return Err(format!(
            "a description takes at most {DESCRIPTION_CHARACTERS} characters"
        ));
    }
    Ok(())
}
