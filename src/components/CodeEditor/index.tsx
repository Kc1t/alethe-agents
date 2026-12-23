import { lazy, type ReactNode, Suspense } from 'react'

import styles from './CodeEditor.module.css'
import type { CodeEditorProps } from './codeEditor.types'

export type { CodeEditorProps } from './codeEditor.types'

/** CodeMirror and its grammars stay out of the main bundle until a file is shown. */
const CodeEditorView = lazy(() => import('./CodeEditorView'))

/** A code editor with syntax highlighting and line numbers; read-only when `readOnly`. */
export function CodeEditor(props: CodeEditorProps): ReactNode {
  return (
    <Suspense
      fallback={
        <pre className={`${styles.fallback} ${props.fill ? styles.fill : ''}`}>{props.value}</pre>
      }
    >
      <CodeEditorView {...props} />
    </Suspense>
  )
}
