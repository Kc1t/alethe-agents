import bar from './ComposerBar.module.css'

export type BarStage = 1 | 2 | 3 | 4

const FOLD_CLASS: Record<BarStage, string> = {
  1: bar.fold1,
  2: bar.fold2,
  3: bar.fold3,
  4: bar.fold4,
}
const DROP_CLASS: Record<BarStage, string> = {
  1: bar.drop1,
  2: bar.drop2,
  3: bar.drop3,
  4: bar.drop4,
}

export function barClass(fold?: BarStage, drop?: BarStage): string {
  return `${fold ? FOLD_CLASS[fold] : ''} ${drop ? DROP_CLASS[drop] : ''}`
}

export { bar }
