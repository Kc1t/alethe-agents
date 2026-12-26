import { agentHooksEndpoint, agentHooksToken } from '../tauri'

export async function opencodeBridgeEnv(
  agent: string | null | undefined,
  inWsl = false,
): Promise<Record<string, string>> {
  if (agent !== 'opencode' || inWsl) return {}
  try {
    const [endpoint, token] = await Promise.all([agentHooksEndpoint(), agentHooksToken()])
    return { ALETHE_BRIDGE_ENDPOINT: endpoint, ALETHE_BRIDGE_TOKEN: token }
  } catch (error) {
    console.warn('[pty-launch] opencode bridge endpoint unavailable:', error)
    return {}
  }
}
