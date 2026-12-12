# Windows build and installer

Read this when you build the Windows installer or debug a Windows toolchain problem.

**Building the installer (MSI/NSIS)** requires the MSVC environment (`vcvars64`):

```powershell
cmd /c '"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >NUL && npm run tauri build'
```

The folder depends on the Build Tools version: `2022\BuildTools` for Visual Studio 2022,
`18\BuildTools` for Visual Studio 2026. `vswhere -products * -property installationPath` (in
`C:\Program Files (x86)\Microsoft Visual Studio\Installer`) prints the installed one.

When returning the path of a generated installer, always report the **full absolute path on the
PC** (for example, `D:\project\src-tauri\target\release\bundle\nsis\Alethe_setup.exe`), never just
the path relative to the repository.

**Toolchain gotchas**

- The Rust toolchain on `C:` can be corrupted by Windows Defender; prefer building from `D:`.
- Defender may quarantine dev builds (`Trojan:Win32/Bearfoos.A!ml`, a false positive). Add an
  exclusion for `src-tauri/target`.
