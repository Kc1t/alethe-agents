import { type FormEvent, useState } from 'react'

import { Button } from '../../components/ui/Button'
import { Field, FieldHint, FieldLabel, FieldRow } from '../../components/ui/Field'
import { Input } from '../../components/ui/Input'
import { useT } from '../../lib/i18n'
import { useComputersStore } from './store'

const LINK_EXAMPLE = 'http://192.168.0.10:9340/?pair=…'
const FIELD_ID = 'computers-link'

/** For computers that cannot find each other, such as over Tailscale. */
export function PasteLinkForm() {
  const t = useT()
  const isBusy = useComputersStore((state) => state.isBusy)
  const connect = useComputersStore((state) => state.connect)
  const [link, setLink] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (await connect(link)) setLink('')
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Field>
        <FieldLabel htmlFor={FIELD_ID}>{t('computers.linkField')}</FieldLabel>
        <FieldRow>
          <Input
            id={FIELD_ID}
            value={link}
            placeholder={LINK_EXAMPLE}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setLink(event.target.value)}
          />
          <Button type="submit" disabled={isBusy || link.trim() === ''}>
            {t('computers.connect')}
          </Button>
        </FieldRow>
        <FieldHint as="p">{t('computers.byLinkHelp')}</FieldHint>
      </Field>
    </form>
  )
}
