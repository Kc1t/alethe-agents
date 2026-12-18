#!/usr/bin/env node
/**
 * Triggers the "Release" workflow (builds the Windows and Linux installers + GitHub Release) via gh CLI.
 *
 * Does NOT change the version: publishes from the branch's current HEAD on the remote, using the
 * version in src-tauri/tauri.conf.json. Run `npm run release` first so the bump is already on the
 * remote.
 *
 * Usage:
 *   npm run release:publish            # triggers on the current branch
 *   npm run release:publish -- main    # triggers on a specific ref
 *
 * Requires an authenticated gh CLI (https://cli.github.com/ · gh auth login).
 */
import { execFileSync } from 'node:child_process'

// No shell: cmd.exe stops searching PATH at a malformed entry (e.g. a stray quote), libuv does not.
function sh(file, args) {
  return execFileSync(file, args, { stdio: 'pipe', encoding: 'utf8', windowsHide: true }).trim()
}
function fail(msg) {
  console.error(`\n✗ ${msg}\n`)
  process.exit(1)
}

const args = process.argv.slice(2)
const flag = args.find((a) => a.startsWith('-'))
if (flag) fail(`Unknown option "${flag}". Usage: npm run release:publish [-- <ref>]`)

try {
  sh('gh', ['--version'])
} catch {
  fail('gh CLI not found. Install it from https://cli.github.com/ and run: gh auth login')
}
try {
  sh('gh', ['auth', 'status'])
} catch {
  fail('gh is not authenticated. Run: gh auth login')
}

const ref = args[0] ?? sh('git', ['rev-parse', '--abbrev-ref', 'HEAD'])

console.log(`\n  Triggering the "Release" workflow on ref "${ref}"...\n`)
execFileSync('gh', ['workflow', 'run', 'release.yml', '--ref', ref], {
  stdio: 'inherit',
  windowsHide: true,
})
console.log('\n✓ Triggered. Follow it in: Actions → Release')
console.log('  or from the terminal:  gh run watch\n')
