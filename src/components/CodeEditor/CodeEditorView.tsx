import { type ReactNode, useRef } from 'react'

import { CODE_EDITOR_ATTRIBUTE } from '../../lib/keyboard/focusTargets'
import styles from './CodeEditor.module.css'
import type { CodeEditorProps } from './codeEditor.types'
import { useCodeMirror } from './useCodeMirror'

/** The CodeMirror-backed editor. Loaded lazily through `CodeEditor` (index.tsx). */
export default function CodeEditorView(props: CodeEditorProps): ReactNode {
  const hostRef = useRef<HTMLDivElement | null>(null)
  useCodeMirror(hostRef, props)
  return (
    <div
      ref={hostRef}
      {...{ [CODE_EDITOR_ATTRIBUTE]: '' }}
      className={`${styles.root} ${props.fill ? styles.fill : ''}`}
    />
  )
}
