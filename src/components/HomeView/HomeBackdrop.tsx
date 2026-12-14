import homeBackground from '../../assets/home-bg-right.png'
import { AsciiEffect } from '../ui/AsciiEffect'
import styles from './HomeBackdrop.module.css'

type Props = {
  reducedMotion: boolean
}

/** The animated ASCII art behind the top of Home. */
export function HomeBackdrop({ reducedMotion }: Props) {
  return (
    <div className={styles.homeBackdrop} aria-hidden="true">
      <AsciiEffect
        imageSrc={homeBackground}
        alt=""
        variant="flow"
        fontSize={8}
        reducedMotion={reducedMotion}
        brightnessBoost={2.25}
        contrast={1.15}
        threshold={0.02}
        flowSpeed={0.16}
        flowStrength={9}
        mouseRadius={260}
        mouseStrength={16}
        scale={1}
        fit="cover"
        colors={['var(--fg-muted)', 'var(--fg)']}
        backgroundColor="transparent"
      />
    </div>
  )
}
