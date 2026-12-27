// The script of the demonstration in the first conversation. Everything on screen is a
// function of the time, so the same moment always looks the same. No AI is called.

/** When each thing shows up, in milliseconds since the cycle began. */
export const DEMO_AT = {
  ask: 0,
  thought: 700,
  search: 1300,
  read: 1850,
  say: 2500,
  card: 3700,
  diagram: 5000,
  quote: 5150,
  lead: 5400,
  plan: 5900,
  wave: 6300,
  worker: 6500,
  out: 7500,
  result: 7700,
  loop: 8900,
  done: 9200,
  report: 9400,
  answer: 21_500,
  fade: 28_000,
} as const

export const DEMO_CYCLE = 28_500

/** The person arrives with the conversation ready, just as the diagram starts to be drawn. */
export const DEMO_START = DEMO_AT.diagram

const WORKERS_START = 4400
const NEXT_WORKER = 170

type DemoWorker = {
  key: 'route' | 'screen' | 'tests' | 'docs'
  acts: readonly string[]
  seconds: number
  doneAt: number
}

export const DEMO_WORKERS: readonly DemoWorker[] = [
  {
    key: 'route',
    acts: ['rg -n "router" src/server.ts', 'src/routes/login.ts', 'npm run typecheck'],
    seconds: 88,
    doneAt: 17_800,
  },
  {
    key: 'screen',
    acts: ['src/pages/Login.tsx', 'src/pages/Login.css', 'npm run lint'],
    seconds: 52,
    doneAt: 11_600,
  },
  {
    key: 'tests',
    acts: ['src/lib/auth.ts', 'tests/login.test.ts', 'npx vitest run login'],
    seconds: 104,
    doneAt: 20_600,
  },
  {
    key: 'docs',
    acts: ['README.md', 'curl localhost:3000/login'],
    seconds: 71,
    doneAt: 14_700,
  },
]

export type DemoWorkerState = {
  phase: 'queued' | 'running' | 'done'
  seconds: number
  act: string
}

export function demoWorkerAt(index: number, ms: number): DemoWorkerState {
  const worker = DEMO_WORKERS[index]
  const start = WORKERS_START + index * NEXT_WORKER
  if (ms < start) return { phase: 'queued', seconds: 0, act: '' }
  if (ms >= worker.doneAt) return { phase: 'done', seconds: worker.seconds, act: '' }
  const part = (ms - start) / (worker.doneAt - start)
  return {
    phase: 'running',
    seconds: Math.round(part * worker.seconds),
    act: worker.acts[Math.floor(part * worker.acts.length)],
  }
}

export function demoDoneCount(ms: number): number {
  return DEMO_WORKERS.filter((worker) => ms >= worker.doneAt).length
}
