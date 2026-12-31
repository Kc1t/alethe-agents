import type { MessageKey } from '../../../lib/i18n'
export const LEARN_LESSONS: {
  id: 'ask' | 'follow' | 'split' | 'arrange'
  title: MessageKey
  heading: MessageKey
  text: MessageKey
}[] = [
  {
    id: 'ask',
    title: 'home.learn.ask',
    heading: 'home.learn.askTitle',
    text: 'home.learn.askText',
  },
  {
    id: 'follow',
    title: 'home.learn.follow',
    heading: 'home.learn.followTitle',
    text: 'home.learn.followText',
  },
  {
    id: 'split',
    title: 'home.learn.split',
    heading: 'home.learn.splitTitle',
    text: 'home.learn.splitText',
  },
  {
    id: 'arrange',
    title: 'home.learn.arrange',
    heading: 'home.learn.arrangeTitle',
    text: 'home.learn.arrangeText',
  },
]
