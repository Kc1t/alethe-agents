import type { PullRequestSummary } from '../../lib/tauri'

/** Initial prompt for the Branch Reviewer — agent-facing (appears in its own
 *  terminal, not in the Alethe UI), so it lives outside i18n, same as
 *  conflictPrompt() in mergeStore. Doesn't implement/fix anything on its
 *  own — only evaluates and responds to the user in its own terminal. */
export function reviewPrompt(branch: string, target: string): string {
  return (
    `Review the changes on branch "${branch}" before it is merged into "${target}". ` +
    `Run \`git diff ${target}...HEAD\` in this directory to see the full diff. ` +
    'Point out real problems (bugs, broken contracts, missing error handling, ' +
    'inconsistencies with the rest of the code). Do not implement or fix anything on your own; ' +
    'only evaluate and explain. The user may reply here in the terminal with requested changes; ' +
    'when you think everything is fine, say so explicitly.'
  )
}

/** Agent-facing prompt for the PR reviewer (shown in its terminal, not in the
 *  Alethe UI) — out of i18n scope, same convention as reviewPrompt() above.
 *  Never commits, pushes, merges, or comments on GitHub by itself. */
export function pullRequestReviewPrompt(
  branch: string,
  target: string,
  pr: PullRequestSummary,
): string {
  return (
    `Review Pull Request #${pr.number}: "${pr.title}". ` +
    `The local branch is "${branch}" and the target is "${target}"; the remote SHA under review is ${pr.headSha}. ` +
    `Use git diff ${target}...HEAD and inspect the changed files. ` +
    'Look for bugs, security risks, broken contracts, missing tests and compatibility problems. ' +
    'Do not commit, push, merge or comment on GitHub. Only report objective findings, severity and recommendations.'
  )
}
