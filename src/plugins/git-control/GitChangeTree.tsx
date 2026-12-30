import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { type CSSProperties, useState } from 'react'

import type { ChangeGroupKind, ChangeTreeNode } from './gitChanges'
import styles from './GitChangeTree.module.css'
import { GitFileRow, ROW_BASE_PX, ROW_INDENT_PX } from './GitFileRow'
import { type GitChangeActions, GitItemActions } from './GitItemActions'
import type { ChangeOpeners } from './useChangeOpeners'

type Props = {
  kind: ChangeGroupKind
  nodes: readonly ChangeTreeNode[]
  disabled: boolean
  actions: GitChangeActions
  openers: ChangeOpeners
}

export function GitChangeTree(props: Props) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  return <TreeLevel {...props} depth={0} closed={closed} onToggle={toggle} />
}

function TreeLevel({
  kind,
  nodes,
  depth,
  closed,
  onToggle,
  disabled,
  actions,
  openers,
}: Props & {
  depth: number
  closed: ReadonlySet<string>
  onToggle: (path: string) => void
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.type === 'file') {
          return (
            <GitFileRow
              key={node.item.path}
              kind={kind}
              item={node.item}
              depth={depth}
              showFolder={false}
              disabled={disabled}
              actions={actions}
              openers={openers}
            />
          )
        }
        const open = !closed.has(node.path)
        return (
          <div key={node.path} role="group" aria-label={node.path}>
            <div
              className={styles.folder}
              style={
                { '--row-indent': `${ROW_BASE_PX - 16 + depth * ROW_INDENT_PX}px` } as CSSProperties
              }
              role="button"
              tabIndex={0}
              aria-expanded={open}
              aria-label={node.name}
              title={node.path}
              onClick={() => onToggle(node.path)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') onToggle(node.path)
              }}
            >
              <ChevronRight size={12} className={open ? styles.chevOpen : styles.chev} />
              {open ? (
                <FolderOpen size={13} className={styles.icon} />
              ) : (
                <Folder size={13} className={styles.icon} />
              )}
              <span className={styles.name}>{node.name}</span>
              <span className={styles.actions}>
                <GitItemActions
                  kind={kind}
                  items={node.items}
                  scope={{ folder: node.name }}
                  disabled={disabled}
                  actions={actions}
                />
              </span>
              <span className={styles.count}>{node.items.length}</span>
            </div>
            {open ? (
              <TreeLevel
                kind={kind}
                nodes={node.children}
                depth={depth + 1}
                closed={closed}
                onToggle={onToggle}
                disabled={disabled}
                actions={actions}
                openers={openers}
              />
            ) : null}
          </div>
        )
      })}
    </>
  )
}
