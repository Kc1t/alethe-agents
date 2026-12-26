import { Folder, FolderSearch } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import { basename, pathSegments } from '../../../lib/platform/paths'
import { WslHint } from '../shared/WslHint'
import { WslPathPicker } from '../shared/WslPathPicker'
import styles from './NewTerminalModal.module.css'
import { RowSelect, type RowSelectOption } from './RowSelect'

const BROWSE_OPTION = '__browse__'

function shortenPath(path: string): string {
  const segments = pathSegments(path)
  if (segments.length <= 2) return path
  const separator = path.includes('\\') ? '\\' : '/'
  return `…${separator}${segments.slice(-2).join(separator)}`
}

type Props = {
  label: string
  cwd: string
  /** Folders to offer, the inherited one first; repeats and empty ones are left out. */
  paths: readonly string[]
  /** The WSL distro the chosen folder is in, when it is in one. */
  distro: string | null
  onChange: (path: string) => void
  onBrowse: () => void
}

/** The new-session dialog's folder: recent ones, the system picker and WSL paths. */
export function NewTerminalFolder({ label, cwd, paths, distro, onChange, onBrowse }: Props) {
  const t = useT()
  const options: RowSelectOption[] = [
    ...paths
      .filter(
        (path, index, list) =>
          Boolean(path) &&
          list.findIndex((other) => other.toLowerCase() === path.toLowerCase()) === index,
      )
      .map((path) => ({
        value: path,
        title: basename(path) || path,
        description: path,
        icon: <Folder size={15} />,
      })),
    {
      value: BROWSE_OPTION,
      title: t('term.chooseFolder'),
      icon: <FolderSearch size={15} />,
    },
  ]
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel}>
        <span className={styles.fieldLabelText}>{label}</span>
        <button type="button" className={styles.fieldAction} onClick={onBrowse}>
          {t('term.chooseFolder')}
        </button>
        <WslPathPicker onPick={onChange} triggerClassName={styles.fieldAction} />
      </span>
      <RowSelect
        field="folder"
        ariaLabel={label}
        value={cwd}
        options={options}
        onChange={(value) => {
          if (value === BROWSE_OPTION) onBrowse()
          else onChange(value)
        }}
        icon={<Folder size={15} />}
        title={basename(cwd) || cwd || t('term.shellDefaultPlaceholder')}
        side={cwd ? shortenPath(cwd) : undefined}
      />
      {distro ? <WslHint distro={distro} /> : null}
    </div>
  )
}
