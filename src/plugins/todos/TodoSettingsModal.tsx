import { Folder, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '../../components/ui/Button'
import { Field, FieldLabel } from '../../components/ui/Field'
import { FieldRow } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import { pickDirectory } from '../../lib/platform/dialog'
import { ensureTodoTemplate } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { TODO_SETTINGS_MODAL_ID } from './manifest'
import { useTodosStore } from './store'

export function TodoSettingsModal() {
  const t = useT()
  const open = useUiStore((state) => state.openModal === TODO_SETTINGS_MODAL_ID)
  const closeModal = useUiStore((state) => state.closeModal)
  const savedPath = useTodosStore((state) => state.storagePath)
  const setStoragePath = useTodosStore((state) => state.setStoragePath)
  const resetTodosToDefault = useTodosStore((state) => state.resetTodosToDefault)
  const savedWorkMinutes = useProjectsStore((state) => state.preferences.pomodoroWorkMinutes)
  const savedShortBreakMinutes = useProjectsStore(
    (state) => state.preferences.pomodoroShortBreakMinutes,
  )
  const savedLongBreakMinutes = useProjectsStore(
    (state) => state.preferences.pomodoroLongBreakMinutes,
  )
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const [path, setPath] = useState('')
  const [saving, setSaving] = useState(false)
  const [workMinutes, setWorkMinutes] = useState(savedWorkMinutes)
  const [shortBreakMinutes, setShortBreakMinutes] = useState(savedShortBreakMinutes)
  const [longBreakMinutes, setLongBreakMinutes] = useState(savedLongBreakMinutes)

  useEffect(() => {
    if (open) setPath(savedPath)
  }, [open, savedPath])

  useEffect(() => {
    if (!open) return
    setWorkMinutes(savedWorkMinutes)
    setShortBreakMinutes(savedShortBreakMinutes)
    setLongBreakMinutes(savedLongBreakMinutes)
  }, [open, savedWorkMinutes, savedShortBreakMinutes, savedLongBreakMinutes])

  const clampMinutes = (value: number) => Math.min(120, Math.max(1, Math.round(value)))

  const browse = async () => {
    const selected = await pickDirectory({ defaultPath: path || savedPath || undefined })
    if (selected) setPath(selected)
  }

  const save = async () => {
    const finalPath = path.trim()
    setSaving(true)
    try {
      if (finalPath) {
        await ensureTodoTemplate(finalPath)
      }
      setStoragePath(finalPath)
      setPreferences({
        pomodoroWorkMinutes: clampMinutes(workMinutes),
        pomodoroShortBreakMinutes: clampMinutes(shortBreakMinutes),
        pomodoroLongBreakMinutes: clampMinutes(longBreakMinutes),
      })
      closeModal()
    } catch (error) {
      window.alert(t('todo.templateError', { message: String(error) }))
    } finally {
      setSaving(false)
    }
  }

  const resetDefault = async () => {
    if (!(await confirmAction(t('todo.resetDefaultConfirm')))) return
    resetTodosToDefault()
    closeModal()
  }

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('todo.settingsTitle')}
      width={520}
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="button" onClick={() => void save()} disabled={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Field>
        <FieldLabel>{t('todo.pathLabel')}</FieldLabel>
        <FieldRow>
          <Input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={t('todo.pathPlaceholder')}
          />
          <Button
            type="button"
            onClick={browse}
            title={t('todo.choosePath')}
            aria-label={t('todo.choosePath')}
          >
            <Folder size={14} />
          </Button>
          <Button
            type="button"
            onClick={() => setPath('')}
            title={t('todo.clearPath')}
            aria-label={t('todo.clearPath')}
          >
            <RotateCcw size={14} />
          </Button>
        </FieldRow>
      </Field>
      <Field>
        <FieldLabel>{t('pomodoro.settingsWorkMinutes')}</FieldLabel>
        <Input
          type="number"
          min={1}
          max={120}
          value={workMinutes}
          onChange={(event) => setWorkMinutes(Number(event.target.value))}
        />
      </Field>
      <Field>
        <FieldLabel>{t('pomodoro.settingsShortBreakMinutes')}</FieldLabel>
        <Input
          type="number"
          min={1}
          max={120}
          value={shortBreakMinutes}
          onChange={(event) => setShortBreakMinutes(Number(event.target.value))}
        />
      </Field>
      <Field>
        <FieldLabel>{t('pomodoro.settingsLongBreakMinutes')}</FieldLabel>
        <Input
          type="number"
          min={1}
          max={120}
          value={longBreakMinutes}
          onChange={(event) => setLongBreakMinutes(Number(event.target.value))}
        />
      </Field>
      <Field>
        <FieldLabel>{t('todo.defaultLabel')}</FieldLabel>
        <Button type="button" onClick={resetDefault}>
          {t('todo.resetDefault')}
        </Button>
      </Field>
    </Modal>
  )
}
