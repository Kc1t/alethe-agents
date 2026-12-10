import {
  Bot,
  FolderKanban,
  Keyboard,
  type LucideIcon,
  MessageCircleQuestion,
  Moon,
  SquareTerminal,
  Terminal,
  TriangleAlert,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { type MessageKey, useT } from '../../lib/i18n'
import { alertsOf, countersOf, elapsedParts, type Mood, type Seat } from './officeState'
import styles from './OfficeView.module.css'
import { readPalette, resolveCssColor } from './palette'
import { type LabelPosition, OfficeScene } from './scene/OfficeScene'
import type { OfficeSource } from './source'
import { layoutFor, nextStage, stageFor } from './stage'
import { useOffice } from './useOffice'

type Props = {
  source: OfficeSource
  /** Called after a desk was opened, so the surface hosting the office can close. */
  onOpened?: () => void
}

const MOOD_LABEL: Record<Mood, MessageKey> = {
  typing: 'escritorio.mood.typing',
  question: 'escritorio.mood.question',
  celebrating: 'escritorio.mood.celebrating',
  idle: 'escritorio.mood.idle',
  sleeping: 'escritorio.mood.sleeping',
  error: 'escritorio.mood.error',
  off: 'escritorio.mood.off',
}

const BALLOON: Partial<Record<Mood, MessageKey>> = {
  question: 'escritorio.balloon.question',
  sleeping: 'escritorio.balloon.sleeping',
  celebrating: 'escritorio.balloon.done',
  error: 'escritorio.balloon.error',
}

function useElapsed() {
  const t = useT()
  return (ms: number) => {
    const { hours, minutes, seconds } = elapsedParts(ms)
    if (hours > 0) return t('escritorio.elapsed.hours', { hours, minutes })
    if (minutes > 0) return t('escritorio.elapsed.minutes', { count: minutes })
    return t('escritorio.elapsed.seconds', { count: seconds })
  }
}

function seatName(seat: Seat): string {
  const { name, tabName } = seat.session
  return tabName && tabName !== name ? `${name} · ${tabName}` : name
}

export function OfficeView({ source, onOpened }: Props) {
  const t = useT()
  const elapsed = useElapsed()
  const { seats, snapshot, now, open } = useOffice(source)
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<OfficeScene | null>(null)
  const markers = useRef(new Map<string, HTMLDivElement>())
  const [hovered, setHovered] = useState<string | null>(null)
  const [themeVersion, setThemeVersion] = useState(0)
  const accents = useRef(new Map<string, ReturnType<typeof resolveCssColor>>())
  const seatsByKey = useRef(new Map<string, Seat>())
  seatsByKey.current = new Map(seats.map((seat) => [seat.key, seat]))

  const openSeat = (seat: Seat) => {
    open(seat)
    onOpened?.()
  }
  const openRef = useRef(openSeat)
  openRef.current = openSeat

  useEffect(() => {
    const container = host.current
    if (!container) return
    let instance: OfficeScene
    try {
      instance = new OfficeScene(container, readPalette(), {
        onPick: (key) => {
          const seat = seatsByKey.current.get(key)
          if (seat) openRef.current(seat)
        },
        onHover: setHovered,
        onLabels: (positions: ReadonlyMap<string, LabelPosition>) => {
          for (const [key, position] of positions) {
            const marker = markers.current.get(key)
            if (marker) {
              marker.style.transform = `translate(${position.x}px, ${position.y}px)`
            }
          }
        },
      })
    } catch {
      // no WebGL: the HUD still works on its own
      return
    }
    instance.setReducedMotion(source.reducedMotion())
    scene.current = instance
    const appearance = source.onAppearanceChange(() => {
      accents.current.clear()
      instance.setReducedMotion(source.reducedMotion())
      // the theme's tokens apply on the next frame, after the attribute changes
      requestAnimationFrame(() => {
        instance.setPalette(readPalette())
        setThemeVersion((version) => version + 1)
      })
    })
    return () => {
      appearance.dispose()
      instance.dispose()
      scene.current = null
    }
  }, [source])

  useEffect(() => {
    const instance = scene.current
    if (!instance) return
    instance.setSeats(
      seats.map((seat) => {
        const agent = seat.session.agent
        let accent = accents.current.get(agent)
        if (!accent) {
          accent = resolveCssColor(source.accent(agent))
          accents.current.set(agent, accent)
        }
        return {
          key: seat.key,
          mood: seat.mood,
          accent,
          projectId: seat.session.projectId,
          projectName: seat.session.projectName,
        }
      }),
    )
  }, [seats, source, themeVersion])

  // the level comes only from how many desks are taken; zones are the project rooms on the floor
  const stage = stageFor(seats.length)
  const next = nextStage(seats.length)
  const zones = useMemo(
    () =>
      layoutFor(
        seats.map((seat) => ({
          key: seat.key,
          projectId: seat.session.projectId,
          projectName: seat.session.projectName,
        })),
      ).zones,
    [seats],
  )
  const [levelUp, setLevelUp] = useState<number | null>(null)
  const lastLevel = useRef<number | null>(null)
  const openedAt = useRef(0)
  useEffect(() => {
    openedAt.current = performance.now()
  }, [])
  useEffect(() => {
    const previous = lastLevel.current
    lastLevel.current = stage.level
    // sessions arrive over the first ticks after opening; that is not a level-up
    if (previous === null || stage.level === previous) return
    if (performance.now() - openedAt.current < 1500) return
    setLevelUp(stage.level > previous ? stage.level : null)
    const timer = window.setTimeout(() => setLevelUp(null), 3600)
    return () => window.clearTimeout(timer)
  }, [stage.level])

  const counters = useMemo(() => countersOf(seats, snapshot), [seats, snapshot])
  const alerts = useMemo(() => alertsOf(seats), [seats])
  const alert = alerts[0]
  const { AgentIcon } = source

  const counterItems: { key: MessageKey; value: number; icon: LucideIcon; tone?: string }[] = [
    { key: 'escritorio.counter.projects', value: counters.projects, icon: FolderKanban },
    { key: 'escritorio.counter.terminals', value: counters.terminals, icon: SquareTerminal },
    { key: 'escritorio.counter.agents', value: counters.agents, icon: Bot },
    { key: 'escritorio.counter.shells', value: counters.shells, icon: Terminal },
    {
      key: 'escritorio.counter.working',
      value: counters.working,
      icon: Keyboard,
      tone: styles.toneWorking,
    },
    {
      key: 'escritorio.counter.waiting',
      value: counters.waiting,
      icon: MessageCircleQuestion,
      tone: styles.toneWaiting,
    },
    { key: 'escritorio.counter.idle', value: counters.idle, icon: Moon },
    {
      key: 'escritorio.counter.errors',
      value: counters.errors,
      icon: TriangleAlert,
      tone: styles.toneError,
    },
  ]

  const highlight = (key: string | null) => {
    setHovered(key)
    scene.current?.setHovered(key)
  }

  const setMarker = (key: string) => (node: HTMLDivElement | null) => {
    if (node) markers.current.set(key, node)
    else markers.current.delete(key)
  }

  return (
    <div className={`${styles.root} ${source.reducedMotion() ? styles.reduced : ''}`}>
      <div ref={host} className={styles.canvas} />

      <div className={styles.markers} aria-hidden={seats.length === 0}>
        {zones.map((zone) => (
          <div
            key={zone.projectId}
            className={styles.marker}
            ref={setMarker(`zone:${zone.projectId}`)}
          >
            <div className={styles.zoneInner}>
              <span className={styles.zoneLabel}>{zone.projectName}</span>
            </div>
          </div>
        ))}
        {seats.map((seat) => {
          const balloon = BALLOON[seat.mood]
          return (
            <div key={seat.key} className={styles.marker} ref={setMarker(seat.key)}>
              <div className={styles.markerInner}>
                {balloon ? (
                  <span className={`${styles.balloon} ${styles[`balloon_${seat.mood}`] ?? ''}`}>
                    {t(balloon)}
                  </span>
                ) : null}
                <button
                  type="button"
                  className={`${styles.tag} ${hovered === seat.key ? styles.tagHover : ''}`}
                  onClick={() => openSeat(seat)}
                  onMouseEnter={() => highlight(seat.key)}
                  onMouseLeave={() => highlight(null)}
                  aria-label={t('escritorio.openTerminal', { name: seatName(seat) })}
                >
                  <AgentIcon agent={seat.session.agent} size={11} />
                  <span>{seat.session.name}</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <section className={styles.level} aria-live="polite">
        <span className={styles.levelHead}>
          <span className={styles.levelNumber}>
            {t('escritorio.level', { level: stage.level })}
          </span>
          <span className={styles.levelName}>{t(stage.name)}</span>
        </span>
        {next ? (
          <>
            <span className={styles.levelTrack}>
              {Array.from({ length: next.desks - 1 }, (_, index) => (
                <span
                  key={index}
                  className={`${styles.levelStep} ${index < seats.length ? styles.levelStepOn : ''}`}
                />
              ))}
            </span>
            <span className={styles.levelNext}>
              {t('escritorio.level.next', {
                count: seats.length,
                max: next.desks - 1,
                name: t(next.stage.name),
              })}
            </span>
          </>
        ) : (
          <span className={styles.levelNext}>
            {t('escritorio.level.max', { count: seats.length, projects: zones.length })}
          </span>
        )}
      </section>

      {levelUp !== null ? (
        <div key={levelUp} className={styles.levelUp} role="status">
          <span className={styles.levelUpTitle}>{t('escritorio.level.up')}</span>
          <span className={styles.levelUpBody}>
            {t('escritorio.level.upBody', { name: t(stage.name) })}
          </span>
        </div>
      ) : null}

      {seats.length > 0 ? (
        <nav className={styles.roster}>
          {seats.map((seat) => (
            <button
              key={seat.key}
              type="button"
              className={`${styles.row} ${hovered === seat.key ? styles.rowHover : ''}`}
              data-mood={seat.mood}
              onClick={() => openSeat(seat)}
              onMouseEnter={() => highlight(seat.key)}
              onMouseLeave={() => highlight(null)}
              title={`${seat.session.agentLabel} · ${seat.session.projectName} · ${seat.session.cwd}`}
            >
              <span className={styles.dot} />
              <AgentIcon agent={seat.session.agent} size={14} />
              <span className={styles.rowText}>
                <span className={styles.rowName}>{seatName(seat)}</span>
                <span className={styles.rowMeta}>
                  {seat.exit
                    ? t('escritorio.exitCode', { code: String(seat.exit.code) })
                    : t(MOOD_LABEL[seat.mood])}
                  {' · '}
                  {seat.session.projectName}
                </span>
              </span>
              {seat.session.startedAt && !seat.exit ? (
                <span className={styles.elapsed}>{elapsed(now - seat.session.startedAt)}</span>
              ) : null}
            </button>
          ))}
        </nav>
      ) : null}

      {alert ? (
        <aside className={styles.alert} data-mood={alert.mood}>
          <span className={styles.alertIcon}>
            {alert.mood === 'error' ? (
              <TriangleAlert size={14} />
            ) : (
              <MessageCircleQuestion size={14} />
            )}
          </span>
          <span className={styles.alertBody}>
            <span className={styles.alertTitle}>{t('escritorio.alert.title')}</span>
            <span className={styles.alertText}>
              {alert.exit
                ? t('escritorio.alert.exit', {
                    name: seatName(alert),
                    code: String(alert.exit.code),
                  })
                : alert.mood === 'error'
                  ? t('escritorio.alert.error', { name: seatName(alert) })
                  : t('escritorio.alert.question', { name: seatName(alert) })}
              {alerts.length > 1 ? (
                <span className={styles.alertMore}>
                  {' '}
                  {t('escritorio.alert.more', { count: alerts.length - 1 })}
                </span>
              ) : null}
            </span>
          </span>
          <button type="button" className={styles.alertOpen} onClick={() => openSeat(alert)}>
            {t('escritorio.alert.open')}
          </button>
        </aside>
      ) : null}

      {seats.length === 0 ? (
        <div className={styles.empty}>
          <strong>{t('escritorio.empty.title')}</strong>
          <span>{t('escritorio.empty.body')}</span>
        </div>
      ) : null}

      <footer className={styles.bottom}>
        <div className={styles.counters}>
          {counterItems.map(({ key, value, icon: Icon, tone }) => (
            <span key={key} className={`${styles.counter} ${value > 0 && tone ? tone : ''}`}>
              <Icon size={13} />
              <span className={styles.counterValue}>{value}</span>
              <span className={styles.counterLabel}>{t(key)}</span>
            </span>
          ))}
        </div>
        <span className={styles.hint}>{t('escritorio.hint')}</span>
      </footer>
    </div>
  )
}
