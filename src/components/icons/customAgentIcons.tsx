import type { ComponentType } from 'react'

import type { CustomAgentIconSpec } from '../../lib/types'
import { FileAgentIcon, PresetIcon, UrlAgentIcon } from './customAgentIconViews'

export type CustomAgentIconInput = CustomAgentIconSpec | string | undefined

export function customAgentIconComponent(
  input: CustomAgentIconInput,
): ComponentType<{ size?: number | string }> {
  const spec: CustomAgentIconSpec =
    typeof input === 'string' || input === undefined
      ? { kind: 'preset', key: input ?? 'bot' }
      : input
  if (spec.kind === 'url') {
    const href = spec.href
    return (props) => <UrlAgentIcon href={href} size={props.size} />
  }
  if (spec.kind === 'file') {
    const assetId = spec.assetId
    return (props) => <FileAgentIcon assetId={assetId} size={props.size} />
  }
  const presetKey = spec.key
  return (props) => <PresetIcon presetKey={presetKey} size={props.size} />
}
