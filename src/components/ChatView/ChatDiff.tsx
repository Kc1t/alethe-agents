import { ExternalLink } from 'lucide-react'

import { diffStats } from '../../lib/chat/chatDiff'
import { useT } from '../../lib/i18n'
import type { ChatFileDiff } from '../../lib/types'
import styles from './ChatDiff.module.css'
import { openChatFile, openFileInVscode, relativePath, useChatFileHost } from './chatPaths'

function lineClass(line: string): string {
  if (line.startsWith('+')) return styles.added
  if (line.startsWith('-')) return styles.removed
  return styles.context
}

export function ChatDiff({ diffs, cwd }: { diffs: ChatFileDiff[]; cwd: string }) {
  const t = useT()
  const host = useChatFileHost()
  return (
    <div className={styles.diffs}>
      {diffs.map((diff) => {
        const stats = diffStats([diff])
        return (
          <div key={diff.path} className={styles.file}>
            <div className={styles.fileHead}>
              <button
                type="button"
                className={styles.path}
                onClick={(event) => openChatFile(diff.path, cwd, host, event)}
                title={t('chatMode.tool.openInAppHint')}
              >
                {relativePath(diff.path, cwd)}
              </button>
              <button
                type="button"
                className={styles.vscode}
                onClick={() => openFileInVscode(diff.path, cwd)}
                title={t('ui.terminal.openInVscode')}
                aria-label={t('ui.terminal.openInVscode')}
              >
                <ExternalLink size={11} />
              </button>
              <span className={styles.plus}>+{stats.added}</span>
              <span className={styles.minus}>−{stats.removed}</span>
            </div>
            {diff.hunks.length > 0 ? (
              <div className={styles.body}>
                {diff.hunks.map((hunk, index) => {
                  let oldLine = hunk.oldStart
                  let newLine = hunk.newStart
                  return (
                    <div key={index} className={styles.hunk}>
                      {hunk.lines.map((line, lineIndex) => {
                        const removed = line.startsWith('-')
                        const added = line.startsWith('+')
                        const number = removed ? oldLine : newLine
                        if (!added) oldLine++
                        if (!removed) newLine++
                        return (
                          <div key={lineIndex} className={`${styles.line} ${lineClass(line)}`}>
                            <span className={styles.num}>{number}</span>
                            <span className={styles.sign}>{line[0] === ' ' ? '' : line[0]}</span>
                            <span className={styles.code}>{line.slice(1)}</span>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
