import { isWindows } from '../platform/platform'
import type { AgentType } from '../types'

export type InstallToolchain = {
  node: string | null
  npm: boolean
  winget: boolean
  scoop: boolean
  choco: boolean
  bun: boolean
  pnpm: boolean
}

export type InstallMethodId = 'native' | 'npm' | 'winget' | 'scoop' | 'choco'

/** Shell a vendor script is written for: PowerShell on Windows, a POSIX shell everywhere else. */
export type InstallShell = 'powershell' | 'posix'

export type InstallMethod = {
  id: InstallMethodId
  command: string
  requires?: keyof InstallToolchain
  /** Set on `native` scripts only; the package managers are told apart by their id. */
  shell?: InstallShell
  /**
   * CLI to probe to decide whether the install worked. Defaults to the agent's own command; a
   * toolchain install (Node) has to be verified against the toolchain instead.
   */
  verifyCommand?: string
  /** Inverts the check: the run succeeded when the CLI is gone, not when it is found. */
  verifyAbsent?: boolean
}

export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download'

export type AgentInstallCatalogEntry = {
  docsUrl: string
  methods: InstallMethod[]
}

const METHOD_ORDER: InstallMethodId[] = ['native', 'npm', 'winget', 'scoop', 'choco']

const WINDOWS_ONLY_METHODS: InstallMethodId[] = ['winget', 'scoop', 'choco']

// Commands are fixed literals, never user input: they are handed straight to a
// shell PTY. Verified against each vendor's official install documentation.
// The install log is read-only, so a command must never stop on a prompt: winget asks to accept
// its source agreements on first use, choco asks before running a package script, and the Codex shell
// script offers to start Codex. The package id stays last because the uninstall command is derived
// from it.
export const AGENT_INSTALL_CATALOG: Partial<Record<AgentType, AgentInstallCatalogEntry>> = {
  claude: {
    docsUrl: 'https://code.claude.com/docs/en/setup',
    methods: [
      { id: 'native', shell: 'powershell', command: 'irm https://claude.ai/install.ps1 | iex' },
      { id: 'native', shell: 'posix', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
      {
        id: 'winget',
        command:
          'winget install --accept-source-agreements --accept-package-agreements Anthropic.ClaudeCode',
        requires: 'winget',
      },
      { id: 'npm', command: 'npm install -g @anthropic-ai/claude-code', requires: 'npm' },
    ],
  },
  codex: {
    docsUrl: 'https://github.com/openai/codex',
    methods: [
      {
        id: 'native',
        shell: 'powershell',
        command: 'irm https://chatgpt.com/codex/install.ps1 | iex',
      },
      {
        id: 'native',
        shell: 'posix',
        command: 'curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh',
      },
      { id: 'npm', command: 'npm install -g @openai/codex', requires: 'npm' },
    ],
  },
  copilot: {
    docsUrl: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/cli-getting-started',
    methods: [
      {
        id: 'winget',
        command:
          'winget install --accept-source-agreements --accept-package-agreements GitHub.Copilot',
        requires: 'winget',
      },
      { id: 'npm', command: 'npm install -g @github/copilot', requires: 'npm' },
    ],
  },
  cursor: {
    docsUrl: 'https://cursor.com/docs/cli/installation',
    methods: [
      {
        id: 'native',
        shell: 'powershell',
        command: "irm 'https://cursor.com/install?win32=true' | iex",
      },
      { id: 'native', shell: 'posix', command: 'curl -fsSL https://cursor.com/install | bash' },
    ],
  },
  antigravity: {
    docsUrl: 'https://antigravity.google/docs/cli/install',
    methods: [
      {
        id: 'native',
        shell: 'powershell',
        command: 'irm https://antigravity.google/cli/install.ps1 | iex',
      },
      {
        id: 'native',
        shell: 'posix',
        command: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
      },
    ],
  },
  mimo: {
    docsUrl: 'https://github.com/XiaomiMiMo/MiMo-Code',
    methods: [
      {
        id: 'native',
        shell: 'powershell',
        command: 'irm https://mimo.xiaomi.com/install.ps1 | iex',
      },
      {
        id: 'native',
        shell: 'posix',
        command: 'curl -fsSL https://mimo.xiaomi.com/install | bash',
      },
      { id: 'npm', command: 'npm install -g @mimo-ai/cli', requires: 'npm' },
    ],
  },
  freebuff: {
    docsUrl: 'https://freebuff.com',
    methods: [{ id: 'npm', command: 'npm install -g freebuff', requires: 'npm' }],
  },
  opencode: {
    docsUrl: 'https://opencode.ai/docs/',
    methods: [
      { id: 'npm', command: 'npm install -g opencode-ai', requires: 'npm' },
      { id: 'scoop', command: 'scoop install opencode', requires: 'scoop' },
      { id: 'choco', command: 'choco install -y opencode', requires: 'choco' },
    ],
  },
  kiro: {
    docsUrl: 'https://kiro.dev/cli/',
    methods: [
      {
        id: 'native',
        shell: 'powershell',
        command: "irm 'https://cli.kiro.dev/install.ps1' | iex",
      },
      { id: 'native', shell: 'posix', command: 'curl -fsSL https://cli.kiro.dev/install | bash' },
    ],
  },
  kimi: {
    docsUrl: 'https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started.html',
    methods: [{ id: 'npm', command: 'npm install -g @moonshot-ai/kimi-code', requires: 'npm' }],
  },
  grok: {
    docsUrl: 'https://docs.x.ai/build/overview',
    methods: [
      { id: 'native', shell: 'powershell', command: 'irm https://x.ai/cli/install.ps1 | iex' },
      { id: 'native', shell: 'posix', command: 'curl -fsSL https://x.ai/cli/install.sh | bash' },
      { id: 'npm', command: 'npm install -g @xai-official/grok', requires: 'npm' },
    ],
  },
  codewhale: {
    docsUrl: 'https://codewhale.net/en',
    methods: [{ id: 'npm', command: 'npm install -g codewhale', requires: 'npm' }],
  },
}

export function installDocsUrl(agent: AgentType): string | undefined {
  return AGENT_INSTALL_CATALOG[agent]?.docsUrl
}

function runsOnThisSystem(method: InstallMethod): boolean {
  if (method.shell === 'posix') return !isWindows()
  if (method.shell === 'powershell' || WINDOWS_ONLY_METHODS.includes(method.id)) return isWindows()
  return true
}

/**
 * Methods that will actually work on this machine, best first. A method without
 * `requires` needs nothing beyond the shell it is written for.
 */
export function installMethodsFor(
  agent: AgentType,
  toolchain: InstallToolchain | null,
): InstallMethod[] {
  const entry = AGENT_INSTALL_CATALOG[agent]
  if (!entry) return []
  return entry.methods
    .filter((method) => {
      if (!runsOnThisSystem(method)) return false
      if (!method.requires) return true
      if (!toolchain) return false
      return Boolean(toolchain[method.requires])
    })
    .sort((a, b) => METHOD_ORDER.indexOf(a.id) - METHOD_ORDER.indexOf(b.id))
}

// Official package identifiers for the Node.js LTS line, in the same order of preference used for
// agents: a real package manager first, and the download page as the always-available fallback.
const NODE_INSTALL_METHODS: InstallMethod[] = [
  {
    id: 'winget',
    command:
      'winget install --accept-source-agreements --accept-package-agreements OpenJS.NodeJS.LTS',
    requires: 'winget',
    verifyCommand: 'npm',
  },
  { id: 'scoop', command: 'scoop install nodejs-lts', requires: 'scoop', verifyCommand: 'npm' },
  { id: 'choco', command: 'choco install -y nodejs-lts', requires: 'choco', verifyCommand: 'npm' },
]

/**
 * True when the agent would be installable here if Node were present: it has installers, but every
 * one of them needs npm and npm is missing. Agents with a native installer never qualify.
 */
export function needsNodeToolchain(agent: AgentType, toolchain: InstallToolchain | null): boolean {
  const entry = AGENT_INSTALL_CATALOG[agent]
  if (!entry || entry.methods.length === 0) return false
  if (installMethodsFor(agent, toolchain).length > 0) return false
  return entry.methods.some((method) => method.requires === 'npm')
}

/** Node installers that work on this machine, best first. Empty means "send them to the website". */
export function nodeInstallMethods(toolchain: InstallToolchain | null): InstallMethod[] {
  if (!toolchain) return []
  return NODE_INSTALL_METHODS.filter(
    (method) =>
      runsOnThisSystem(method) && (method.requires ? Boolean(toolchain[method.requires]) : true),
  )
}

/** Methods offered inside a WSL distro. Vendor scripts are left out; only plain commands run there. */
export function wslInstallMethodsFor(agent: AgentType): InstallMethod[] {
  const methods = AGENT_INSTALL_CATALOG[agent]?.methods ?? []
  return methods.filter(
    (method) => method.id !== 'native' && !WINDOWS_ONLY_METHODS.includes(method.id),
  )
}

// Every documented install command ends in the package or package id, so the uninstall counterpart
// is derived from it rather than duplicated in the catalog.
const UNINSTALL_TEMPLATE: Partial<Record<InstallMethodId, (target: string) => string>> = {
  npm: (target) => `npm uninstall -g ${target}`,
  winget: (target) => `winget uninstall --accept-source-agreements ${target}`,
  scoop: (target) => `scoop uninstall ${target}`,
  choco: (target) => `choco uninstall ${target} -y`,
}

/**
 * How this agent can be removed on this machine, best first. `native` installers are skipped: none
 * of the vendors documents an uninstall for their install script, and guessing would delete the
 * wrong thing. An empty list means "we cannot remove it for you".
 */
export function uninstallMethodsFor(
  agent: AgentType,
  toolchain: InstallToolchain | null,
): InstallMethod[] {
  return installMethodsFor(agent, toolchain).flatMap((method) => {
    const template = UNINSTALL_TEMPLATE[method.id]
    if (!template) return []
    const target = method.command.trim().split(/\s+/).pop()
    if (!target) return []
    return [{ ...method, command: template(target), verifyAbsent: true }]
  })
}

/**
 * The line the install PTY runs as its command, so the shell ends with the installer and the caller
 * can trust `pty://exit`. It is NOT typed into an interactive shell: a pasted `exit` depends on the
 * person's shell profile behaving, and when it does not the run never reports back and the install
 * appears to hang forever. On Windows the exit code has to be forwarded explicitly, or PowerShell
 * reports success for an installer that failed.
 */
export function installCommandLine(command: string): string {
  return isWindows() ? `${command}; exit $LASTEXITCODE` : command
}

/**
 * Environment for the hidden installer shell. Node ships `npm.ps1` next to `npm.cmd` and PowerShell
 * picks the script, which the default `Restricted` policy of a fresh Windows refuses to run.
 * PowerShell reads its process-scope policy from this variable; it only reaches this shell, and
 * policies set through Group Policy still win.
 */
export const INSTALL_SHELL_ENV = { PSExecutionPolicyPreference: 'RemoteSigned' }

/** Line handed to the shell PTY: run the installer, then close the shell. */
export function installShellLine(command: string): string {
  return `${command}; exit\r`
}

const ANSI_PATTERN =
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x00-\x08\x0b\x0c\x0e-\x1f]/g

/** Installer output is raw PTY bytes; strip the escape sequences before rendering it as text. */
export function stripInstallLogAnsi(log: string): string {
  return log.replace(ANSI_PATTERN, '')
}

const SHELL_SYNTAX = /[|&;<>$`(){}'"\n\\]/

export function installArgv(command: string): { program: string; args: string[] } | null {
  if (SHELL_SYNTAX.test(command)) return null
  const tokens = command.trim().split(/\s+/)
  const [program, ...args] = tokens
  if (!program) return null
  return { program, args }
}
