import { Palette } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'

import type { TFunction } from '../../../lib/i18n'
import { GROUP_COLORS } from '../../../lib/types'
import { Field, FieldLabel } from '../../ui/Field'
import { Input } from '../../ui/Input'
import { ImageInput } from '../shared/ImageInput'

function isGroupColor(value: string): value is (typeof GROUP_COLORS)[number] {
  return (GROUP_COLORS as readonly string[]).includes(value)
}

interface EditProjectFocusTabProps {
  t: TFunction
  name: string
  setName: Dispatch<SetStateAction<string>>
  submit: () => void
  color: string
  setColor: Dispatch<SetStateAction<string>>
  setIsColorPopoverOpen: Dispatch<SetStateAction<boolean>>
  iconUrl: string
  setIconUrl: Dispatch<SetStateAction<string>>
  previewIcon: string
}

export function EditProjectFocusTab({
  t,
  name,
  setName,
  submit,
  color,
  setColor,
  setIsColorPopoverOpen,
  iconUrl,
  setIconUrl,
  previewIcon,
}: EditProjectFocusTabProps) {
  return (
    <div>
      <Field>
        <FieldLabel>{t('crud.nameLabel')}</FieldLabel>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
        />
      </Field>

      <Field>
        <FieldLabel>{t('crud.projectColorLabel')}</FieldLabel>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {GROUP_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={t('crud.colorSwatch', { color: c })}
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: c,
                border: color === c ? '2px solid var(--fg)' : '2px solid transparent',
                cursor: 'pointer',
              }}
            />
          ))}

          {/* Active custom color (if not in the GROUP_COLORS presets and not rainbow) */}
          {color && !isGroupColor(color) && color !== 'rgb-rainbow' && (
            <button
              type="button"
              onClick={() => setIsColorPopoverOpen(true)}
              title={color}
              aria-label={t('crud.colorSwatch', { color })}
              style={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                background: color,
                border: '2px solid var(--fg)',
                boxShadow: '0 0 0 1px var(--bg)',
                cursor: 'pointer',
              }}
            />
          )}

          {/* Full Palette / More Colors button */}
          <button
            type="button"
            onClick={() => setIsColorPopoverOpen(true)}
            title={t('crud.moreColors')}
            aria-label={t('crud.moreColors')}
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              background: 'var(--panel-hover)',
              border: '1px solid var(--border-strong)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--fg-muted)',
              cursor: 'pointer',
            }}
          >
            <Palette size={14} />
          </button>

          <button
            type="button"
            onClick={() => setColor('rgb-rainbow')}
            title={t('crud.colorRainbow')}
            aria-label={t('crud.colorRainbow')}
            className="swatch-rgb-rainbow"
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              border: color === 'rgb-rainbow' ? '2px solid var(--fg)' : '2px solid transparent',
              cursor: 'pointer',
            }}
          />
        </div>
      </Field>

      <ImageInput
        label={t('crud.iconLabel')}
        value={iconUrl}
        onChange={setIconUrl}
        onEnter={submit}
        previewColor={color}
        hint={t('crud.projectIconEditHint')}
      />

      <div
        style={{
          marginTop: 6,
          padding: '10px 12px',
          borderRadius: 'var(--radius-md)',
          border: `2px solid color-mix(in srgb, ${color} 50%, transparent)`,
          fontSize: 11,
          color: 'var(--fg-muted)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        {previewIcon ? (
          <img
            src={previewIcon}
            alt=""
            style={{
              width: 16,
              height: 16,
              borderRadius: 4,
              objectFit: 'cover',
              flexShrink: 0,
            }}
          />
        ) : (
          <span
            style={{
              display: 'inline-block',
              width: 9,
              height: 9,
              borderRadius: 2,
              background: color,
              flexShrink: 0,
            }}
          />
        )}
        {t('crud.projectColorPreview')}
      </div>
    </div>
  )
}
