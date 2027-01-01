/** How providers write their own name, where the id OpenCode gives them does not say it. */
const NAMES: Readonly<Record<string, string>> = {
  'amd-tokenlab': 'AMD Token Lab',
  deepseek: 'DeepSeek',
  dl: 'dl.new',
  'github-copilot': 'GitHub Copilot',
  'github-models': 'GitHub Models',
  kilo: 'Kilo Gateway',
  nvidia: 'NVIDIA',
  openai: 'OpenAI',
  opencode: 'OpenCode Zen',
  openrouter: 'OpenRouter',
  orcarouter: 'OrcaRouter',
  xai: 'xAI',
  zai: 'Z.ai',
}

export function openCodeProviderName(id: string): string {
  const words = id.split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  return NAMES[id] ?? words.join(' ')
}
