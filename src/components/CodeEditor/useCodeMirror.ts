import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { type MutableRefObject, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'

import { CODE_EDITOR_SAVE_KEY, CODE_EDITOR_TAB_SIZE } from './codeEditor.constants'
import { codeHighlightStyle } from './codeEditor.highlight'
import { codeLanguageForPath, loadCodeLanguage } from './codeEditor.languages'
import type { CodeEditorProps } from './codeEditor.types'

type Callbacks = Pick<CodeEditorProps, 'onChange' | 'onSave'>

function editingExtensions(callbacks: MutableRefObject<Callbacks>): Extension[] {
  return [
    history(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    indentOnInput(),
    keymap.of([
      {
        key: CODE_EDITOR_SAVE_KEY,
        preventDefault: true,
        run: () => {
          callbacks.current.onSave?.()
          return true
        },
      },
      indentWithTab,
      ...defaultKeymap,
      ...historyKeymap,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString())
    }),
  ]
}

/**
 * Mounts a CodeMirror view in `hostRef` and keeps it in step with the props: a new `value` from
 * outside replaces the document, and the file's grammar loads lazily once the view is up.
 */
export function useCodeMirror(
  hostRef: RefObject<HTMLDivElement | null>,
  {
    value,
    path,
    ariaLabel,
    readOnly = false,
    autoFocus = false,
    onChange,
    onSave,
  }: CodeEditorProps,
): void {
  const viewRef = useRef<EditorView | null>(null)
  const valueRef = useRef(value)
  const callbacks = useRef<Callbacks>({ onChange, onSave })

  useLayoutEffect(() => {
    callbacks.current = { onChange, onSave }
    valueRef.current = value
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const language = new Compartment()
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          lineNumbers(),
          highlightSpecialChars(),
          drawSelection(),
          bracketMatching(),
          highlightSelectionMatches(),
          syntaxHighlighting(codeHighlightStyle),
          EditorState.tabSize.of(CODE_EDITOR_TAB_SIZE),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
          language.of([]),
          readOnly ? [] : editingExtensions(callbacks),
        ],
      }),
    })
    viewRef.current = view
    if (autoFocus && !readOnly) view.focus()
    let disposed = false
    loadCodeLanguage(codeLanguageForPath(path))
      .then((extension) => {
        if (!disposed) view.dispatch({ effects: language.reconfigure(extension) })
      })
      .catch((error: unknown) => console.warn('[code-editor] grammar failed to load', error))
    return () => {
      disposed = true
      viewRef.current = null
      view.destroy()
    }
  }, [hostRef, path, ariaLabel, readOnly, autoFocus])

  useEffect(() => {
    const view = viewRef.current
    if (!view || view.state.doc.toString() === value) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  }, [value])
}
