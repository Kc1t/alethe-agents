import { modelLabel } from '../../lib/chat/chatStream'
import type { TFunction } from '../../lib/i18n'
import type { DiagramWorker } from './OrchestrationDiagram'

export function workerModelText(
  t: TFunction,
  worker: Pick<DiagramWorker, 'model' | 'effort'>,
): string {
  const model = worker.model
    ? modelLabel(worker.model) || worker.model
    : t('orchestration.chat.defaultModel')
  return worker.effort ? `${model} · ${worker.effort}` : model
}
