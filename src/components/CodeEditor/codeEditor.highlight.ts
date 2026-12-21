/** Syntax token → CSS module class. Colors live in CodeEditor.module.css, as theme tokens. */
import { HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'

import styles from './CodeEditor.module.css'

export const codeHighlightStyle = HighlightStyle.define([
  { tag: [tags.comment, tags.meta], class: styles.tokComment },
  {
    tag: [tags.keyword, tags.controlKeyword, tags.modifier, tags.operatorKeyword, tags.self],
    class: styles.tokKeyword,
  },
  {
    tag: [tags.string, tags.special(tags.string), tags.regexp, tags.inserted],
    class: styles.tokString,
  },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.unit, tags.constant(tags.name)],
    class: styles.tokNumber,
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName],
    class: styles.tokFunction,
  },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], class: styles.tokProperty },
  { tag: [tags.typeName, tags.className, tags.namespace], class: styles.tokType },
  { tag: [tags.tagName, tags.deleted, tags.invalid], class: styles.tokTag },
  { tag: [tags.operator, tags.punctuation, tags.bracket], class: styles.tokPunctuation },
  { tag: tags.heading, class: styles.tokHeading },
  { tag: tags.emphasis, class: styles.tokEmphasis },
  { tag: tags.strong, class: styles.tokStrong },
  { tag: [tags.link, tags.url], class: styles.tokLink },
])
