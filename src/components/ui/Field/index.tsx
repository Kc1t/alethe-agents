import { createElement, type HTMLAttributes, type LabelHTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './Field.module.css'

type FieldProps = LabelHTMLAttributes<HTMLElement> & {
  /** label makes the whole field clickable for the control inside it. */
  as?: 'div' | 'label'
}

/** A stacked form row: label, control, then an optional hint. */
export function Field({ as = 'div', className, ...rest }: FieldProps) {
  return createElement(as, { ...rest, className: cx(styles.field, className) })
}

type FieldLabelProps = LabelHTMLAttributes<HTMLElement> & {
  /** span when the label names a group rather than one control. */
  as?: 'label' | 'span'
}

/** The small uppercase caption above a control. */
export function FieldLabel({ as = 'label', className, ...rest }: FieldLabelProps) {
  return createElement(as, { ...rest, className: cx(styles.label, className) })
}

type FieldHintProps = HTMLAttributes<HTMLElement> & {
  as?: 'span' | 'p'
}

/** The muted help line under a control. */
export function FieldHint({ as = 'span', className, ...rest }: FieldHintProps) {
  return createElement(as, { ...rest, className: cx(styles.hint, className) })
}

/** A control and its buttons side by side, such as a path input and Browse. */
export function FieldRow({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(styles.row, className)} {...rest} />
}
