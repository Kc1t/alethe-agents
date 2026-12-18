import { useState } from 'react'

import { useT } from '../../../lib/i18n'
import { GROUP_COLORS } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { GroupFields } from './GroupFields'

export function NewGroupModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'newGroup')
  const context = useUiStore((s) => s.modalContext) as { parentGroupId?: string | null } | null
  const parentGroupId = context?.parentGroupId ?? null
  const parentGroup = useProjectsStore((s) =>
    parentGroupId ? (s.groups.find((g) => g.id === parentGroupId) ?? null) : null,
  )
  const closeModal = useUiStore((s) => s.closeModal)
  const createGroup = useProjectsStore((s) => s.createGroup)
  const setGroupIconUrl = useProjectsStore((s) => s.setGroupIconUrl)

  const [name, setName] = useState('')
  const [color, setColor] = useState<string>(GROUP_COLORS[0])
  const [iconUrl, setIconUrl] = useState('')

  const reset = () => {
    setName('')
    setColor(GROUP_COLORS[0])
    setIconUrl('')
  }

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    const group = createGroup(trimmed, color, parentGroupId)
    const trimmedIconUrl = iconUrl.trim()
    if (trimmedIconUrl) setGroupIconUrl(group.id, trimmedIconUrl)
    reset()
    closeModal()
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        closeModal()
      }}
      title={
        parentGroup
          ? t('crud.newSubgroupTitle', { name: parentGroup.name })
          : t('crud.newGroupTitle')
      }
      footer={
        <>
          <Button type="button" onClick={closeModal}>
            {t('crud.cancel')}
          </Button>
          <Button variant="primary" type="button" disabled={!name.trim()} onClick={submit}>
            {t('crud.create')}
          </Button>
        </>
      }
    >
      <GroupFields
        name={name}
        color={color}
        iconUrl={iconUrl}
        onNameChange={setName}
        onColorChange={setColor}
        onIconUrlChange={setIconUrl}
        onSubmit={submit}
        nameLabel={t('crud.nameLabel')}
        namePlaceholder={t('crud.groupNamePlaceholder')}
        colorLabel={t('crud.groupColorLabel')}
        colorSwatchLabel={(candidate) => t('crud.colorSwatch', { color: candidate })}
        iconLabel={t('crud.groupLogoLabel')}
        iconHint={t('crud.groupIconHint')}
      />
    </Modal>
  )
}
