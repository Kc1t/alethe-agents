import { Check, ChevronRight, Circle, ListChecks } from 'lucide-react'
import { useState } from 'react'

import type { ChatTodo } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import { ChatSpinner } from './ChatSpinner'
import styles from './ChatTodos.module.css'

export function ChatTodos({ todos }: { todos: ChatTodo[] }) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const done = todos.filter((todo) => todo.status === 'completed').length
  const current = todos.find((todo) => todo.status === 'inProgress')
  return (
    <div className={styles.todos}>
      <button
        type="button"
        className={styles.head}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <ListChecks size={13} />
        <span className={styles.title}>{t('chatMode.todos.title')}</span>
        <span className={styles.count}>
          {done}/{todos.length}
        </span>
        {!open && current ? <span className={styles.current}>{current.text}</span> : null}
        <ChevronRight size={12} className={open ? styles.chevOpen : styles.chev} />
      </button>
      {open ? (
        <ul className={styles.list}>
          {todos.map((todo, index) => (
            <li key={`${todo.id ?? index}-${todo.text}`} className={styles[todo.status]}>
              {todo.status === 'completed' ? (
                <Check size={12} />
              ) : todo.status === 'inProgress' ? (
                <ChatSpinner size={14} className={styles.spin} />
              ) : (
                <Circle size={11} />
              )}
              <span>{todo.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
