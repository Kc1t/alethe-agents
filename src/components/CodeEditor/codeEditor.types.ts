export type CodeLanguageId =
  | 'plain'
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'jsx'
  | 'json'
  | 'css'
  | 'html'
  | 'markdown'
  | 'rust'
  | 'python'
  | 'yaml'
  | 'toml'
  | 'shell'
  | 'properties'

export type CodeEditorProps = {
  /** The text shown; an outside change (a reload) replaces the document. */
  value: string
  /** The file's path; picks the syntax language. */
  path: string
  /** Accessible name of the editing surface. */
  ariaLabel: string
  /** A highlighted, selectable view that cannot be edited. */
  readOnly?: boolean
  /** Grow to fill the parent and scroll inside; otherwise size to the content. */
  fill?: boolean
  autoFocus?: boolean
  onChange?: (value: string) => void
  /** Ctrl+S (Cmd+S) while the editor has focus. */
  onSave?: () => void
}
