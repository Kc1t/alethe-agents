import type { MouseEvent as ReactMouseEvent } from 'react'

import type { OrchestratorDecision } from '../../lib/tauri'

export type BindNode = (id: string, element: HTMLElement | null) => void

export type AnswerFn = (id: string, decision: OrchestratorDecision) => void

export type WorkerMenuFn = (event: ReactMouseEvent, id: string) => void
