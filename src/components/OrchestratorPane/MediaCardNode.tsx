import { convertFileSrc } from '@tauri-apps/api/core'
import { useState } from 'react'

import type { GraphNode } from '../../lib/orchestrator/orchestratorGraph'
import type { MediaItem } from '../../lib/orchestrator/orchestratorMedia'
import { basename } from '../../lib/platform/paths'
import { Modal } from '../ui/Modal'
import styles from './MediaCardNode.module.css'
import type { BindNode } from './orchestratorPane.types'

type MediaCardNodeProps = {
  node: GraphNode
  item: MediaItem
  bind: BindNode
}

export function MediaCardNode({ node, item, bind }: MediaCardNodeProps) {
  const [open, setOpen] = useState(false)
  const src = item.kind === 'image-local' ? convertFileSrc(item.value) : item.value

  return (
    <article
      ref={(element) => bind(node.id, element)}
      className={styles.media}
      style={{ left: node.x, top: node.y, width: node.width }}
    >
      <button
        type="button"
        className={styles.mediaCard}
        title={item.value}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen(true)}
      >
        <img className={styles.mediaCardImage} src={src} alt="" loading="lazy" />
        <span className={styles.mediaCaption}>{basename(item.value)}</span>
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={basename(item.value)} width={720}>
          <div className={styles.mediaPreviewBody}>
            <img className={styles.mediaPreviewImage} src={src} alt="" />
            <div className={styles.mediaPreviewPath} title={item.value}>
              {item.value}
            </div>
          </div>
        </Modal>
      )}
    </article>
  )
}
