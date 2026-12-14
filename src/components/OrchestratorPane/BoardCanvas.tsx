import { Minus, Plus } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'

import type { TFunction } from '../../lib/i18n'
import { type BoardGraph, DOT_SPACING, rootNodeId } from '../../lib/orchestrator/orchestratorGraph'
import type { MediaItem } from '../../lib/orchestrator/orchestratorMedia'
import type { OrchestratorRun, PlannerGroup } from '../../lib/orchestrator/orchestratorRuns'
import type { BoardShell, ShellControl } from '../../lib/orchestrator/orchestratorShells'
import type { OrchestratorDecision, OrchestratorJob, OrchestratorShell } from '../../lib/tauri'
import type { OrchestratorShortcut, Theme } from '../../lib/types'
import styles from './BoardCanvas.module.css'
import { MediaCardNode } from './MediaCardNode'
import type { BindNode, WorkerMenuFn } from './orchestratorPane.types'
import { PlannerNode } from './PlannerNode'
import { RunNode, ShellGroupNode } from './RunNode'
import { ShellNode } from './ShellNode'
import type { BoardViewport } from './useBoardViewport'
import { WorkerNode } from './WorkerNode'

const ZOOM_STEP = 1.2

export type BoardInspecting = { kind: 'worker' | 'shell'; id: string } | null

export type BoardCanvasProps = Pick<
  BoardViewport,
  | 'board'
  | 'world'
  | 'moved'
  | 'pointerOverBoard'
  | 'view'
  | 'panning'
  | 'fit'
  | 'startPan'
  | 'movePan'
  | 'endPan'
  | 'zoomBy'
> & {
  graph: BoardGraph
  runs: OrchestratorRun[]
  shells: BoardShell[]
  activeGroup: PlannerGroup | null
  jobById: ReadonlyMap<string, OrchestratorJob>
  shellById: ReadonlyMap<string, BoardShell>
  mediaByNodeId: ReadonlyMap<string, MediaItem>
  inspecting: BoardInspecting
  setInspecting: Dispatch<SetStateAction<BoardInspecting>>
  selectedWorkerId: string | null
  answering: ReadonlySet<string>
  shellBusy: ReadonlySet<string>
  shortcuts: readonly OrchestratorShortcut[]
  theme: Theme
  detached: boolean
  revealPlanner: (() => void) | null
  plannerAliveFor: (job: OrchestratorJob) => boolean
  answer: (jobId: string, decision: OrchestratorDecision) => Promise<void>
  stopJob: (jobId: string) => Promise<void>
  sendShortcut: (job: OrchestratorJob, shortcut: OrchestratorShortcut) => Promise<void>
  openWorkerMenu: WorkerMenuFn
  openShellInspector: (shell: OrchestratorShell) => void
  controlShell: (shell: OrchestratorShell, control: ShellControl) => Promise<void>
  bind: BindNode
  t: TFunction
}

/** The pannable, zoomable forest: the planner, its runs, their workers, media and shells. */
export function BoardCanvas({
  board,
  world,
  moved,
  pointerOverBoard,
  view,
  panning,
  fit,
  startPan,
  movePan,
  endPan,
  zoomBy,
  graph,
  runs,
  shells,
  activeGroup,
  jobById,
  shellById,
  mediaByNodeId,
  inspecting,
  setInspecting,
  selectedWorkerId,
  answering,
  shellBusy,
  shortcuts,
  theme,
  detached,
  revealPlanner,
  plannerAliveFor,
  answer,
  stopJob,
  sendShortcut,
  openWorkerMenu,
  openShellInspector,
  controlShell,
  bind,
  t,
}: BoardCanvasProps) {
  return (
    <div className={styles.canvas}>
      <div
        ref={board}
        className={styles.board}
        data-panning={panning ? 'true' : undefined}
        style={{
          backgroundSize: `${DOT_SPACING * view.scale}px ${DOT_SPACING * view.scale}px`,
          backgroundPosition: `${view.x}px ${view.y}px`,
        }}
        onPointerDown={startPan}
        onPointerDownCapture={() => {
          moved.current = true
        }}
        onPointerEnter={() => {
          pointerOverBoard.current = true
        }}
        onPointerLeave={() => {
          pointerOverBoard.current = false
          if (!moved.current) fit()
        }}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        {runs.length === 0 && shells.length === 0 ? (
          <div className={styles.blank}>{t('orchestrator.emptyPlanner')}</div>
        ) : (
          <div
            ref={world}
            className={styles.world}
            style={{
              width: graph.width,
              height: graph.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          >
            <svg className={styles.edges} width={graph.width} height={graph.height} aria-hidden>
              {graph.edges.map((edge) => (
                <path
                  key={edge.id}
                  className={styles.edge}
                  data-lane={edge.lane}
                  data-selected={edge.to === selectedWorkerId ? 'true' : undefined}
                  d={edge.d}
                />
              ))}
            </svg>

            {graph.edges.map((edge) =>
              edge.note ? (
                <span
                  key={`${edge.id}-note`}
                  className={styles.edgeNote}
                  data-verdict={edge.note.verdict}
                  style={{ left: edge.note.x, top: edge.note.y }}
                >
                  {edge.note.verdict === 'rule'
                    ? t('orchestrator.routingRule', { role: edge.note.role })
                    : t(
                        edge.note.verdict === 'fallback'
                          ? 'orchestrator.routingFallback'
                          : edge.note.verdict === 'ignored'
                            ? 'orchestrator.routingIgnored'
                            : 'orchestrator.routingChosen',
                        {
                          agent: edge.note.agent,
                          window: edge.note.window,
                          used: String(edge.note.used),
                          from: edge.note.verdict === 'fallback' ? (edge.note.from ?? '') : '',
                          to: edge.note.verdict === 'fallback' ? (edge.note.to ?? '') : '',
                        },
                      )}
                </span>
              ) : null,
            )}

            {graph.planner && activeGroup && (
              <PlannerNode
                group={activeGroup}
                node={graph.planner}
                theme={theme}
                onReveal={revealPlanner}
                detached={detached}
                bind={bind}
                t={t}
              />
            )}

            {graph.roots.map((node, index) => (
              <RunNode
                key={rootNodeId(runs[index].id)}
                run={runs[index]}
                node={node}
                onClear={() => setInspecting(null)}
                bind={bind}
                t={t}
              />
            ))}

            {graph.workers.map((node) => {
              const job = jobById.get(node.id)
              if (!job) return null
              return (
                <WorkerNode
                  key={node.id}
                  job={job}
                  node={node}
                  selected={inspecting?.kind === 'worker' && inspecting.id === node.id}
                  answering={answering.has(node.id)}
                  theme={theme}
                  shortcuts={plannerAliveFor(job) ? shortcuts : []}
                  onSelect={(id) => setInspecting({ kind: 'worker', id })}
                  onAnswer={(id, decision) => void answer(id, decision)}
                  onStop={(id) => void stopJob(id)}
                  onShortcut={(job, shortcut) => void sendShortcut(job, shortcut)}
                  onContextMenu={openWorkerMenu}
                  bind={bind}
                  t={t}
                />
              )
            })}

            {graph.media.map((node) => {
              const item = mediaByNodeId.get(node.id)
              if (!item) return null
              return <MediaCardNode key={node.id} node={node} item={item} bind={bind} />
            })}

            {graph.shellGroups.map((node) => (
              <ShellGroupNode
                key={node.id}
                node={node}
                attachment={node.id.endsWith('detached') ? 'detached' : 'attached'}
                count={
                  shells.filter((shell) =>
                    node.id.endsWith('detached')
                      ? shell.attachment === 'detached'
                      : shell.attachment === 'attached',
                  ).length
                }
                bind={bind}
                t={t}
              />
            ))}

            {graph.shells.map((node) => {
              const shell = shellById.get(node.id)
              if (!shell) return null
              return (
                <ShellNode
                  key={node.id}
                  shell={shell}
                  node={node}
                  selected={inspecting?.kind === 'shell' && inspecting.id === shell.id}
                  busy={shellBusy.has(shell.id)}
                  onOpen={openShellInspector}
                  onControl={(target, control) => void controlShell(target, control)}
                  bind={bind}
                  t={t}
                />
              )
            })}
          </div>
        )}

        <div className={styles.hint}>
          <span>{t('orchestrator.canvasHint')}</span>
          <span>{t('orchestrator.forestHint')}</span>
        </div>

        <div className={styles.zoomCtl}>
          <button
            type="button"
            className={styles.zoomBtn}
            title={t('orchestrator.zoomOut')}
            aria-label={t('orchestrator.zoomOut')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => zoomBy(1 / ZOOM_STEP)}
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className={styles.zoomBtn}
            title={t('orchestrator.zoomFitTitle')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => {
              moved.current = false
              fit()
            }}
          >
            {t('orchestrator.zoomFit')}
          </button>
          <span className={styles.zoomValue}>
            {t('orchestrator.percent', { value: Math.round(view.scale * 100) })}
          </span>
          <button
            type="button"
            className={styles.zoomBtn}
            title={t('orchestrator.zoomIn')}
            aria-label={t('orchestrator.zoomIn')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => zoomBy(ZOOM_STEP)}
          >
            <Plus size={12} />
          </button>
        </div>
      </div>
    </div>
  )
}
