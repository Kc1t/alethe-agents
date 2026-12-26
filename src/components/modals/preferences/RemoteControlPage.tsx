import { RemoteLegacySection } from '../remote/RemoteLegacy'
import { RemoteV2Section } from '../remote/RemoteV2'
import styles from './RemoteControlPage.module.css'

/** Remote control: the phone app card first, the old browser access folded at the bottom. */
export function RemoteControlPage() {
  return (
    <div className={styles.page}>
      <RemoteV2Section />
      <RemoteLegacySection />
    </div>
  )
}
