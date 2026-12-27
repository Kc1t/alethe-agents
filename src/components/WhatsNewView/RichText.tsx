import { Fragment } from 'react'

const MARKS = /(\*\*[^*]+\*\*|`[^`]+`)/

/** A translated text with `**bold**` and `` `code` `` in it. */
export function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(MARKS).map((piece, index) => {
        if (piece.startsWith('**')) return <b key={index}>{piece.slice(2, -2)}</b>
        if (piece.startsWith('`')) return <code key={index}>{piece.slice(1, -1)}</code>
        return <Fragment key={index}>{piece}</Fragment>
      })}
    </>
  )
}
