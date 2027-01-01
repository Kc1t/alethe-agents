import { type TFunction } from '../../../lib/i18n'
import { type SettingsContribution } from '../../../lib/plugins'
import type { SearchItem } from './preferences.types'

/** Every setting the search box can find, with the words it matches on. */
export function buildSearchItems(
  t: TFunction,
  contributedSettings: readonly SettingsContribution[],
): SearchItem[] {
  return [
    {
      category: 'account',
      target: 'profile',
      label: t('prefs.profile'),
      description: t('prefs.profileDesc'),
      keywords: 'avatar photo name nome perfil account conta 头像 照片 名称 账户 账号',
    },
    {
      category: 'account',
      target: 'language',
      label: t('prefs.language'),
      description: t('prefs.languageDesc'),
      keywords: 'language idioma português english 语言 中文 chinese zh',
    },
    {
      category: 'account',
      target: 'local-accounts',
      label: t('prefs.localAccounts'),
      description: t('prefs.localAccountsDesc'),
      keywords: 'account profile conta perfil local switch trocar 账户 账号 个人资料 切换',
    },
    {
      category: 'appearance',
      target: 'ui-theme',
      label: t('prefs.uiTheme'),
      description: t('prefs.uiThemeDesc'),
      keywords: 'theme tema colors cores light dark claro escuro 主题 颜色 浅色 深色',
    },
    {
      category: 'remoteControl',
      target: 'remote-status',
      label: t('remote.settingsStatusTitle'),
      description: t('remote.settingsStatusDesc'),
      keywords: 'remote control lan security qr device mobile celular segurança pareamento',
    },
    {
      category: 'organization',
      target: 'archived-groups',
      label: t('prefs.categoryOrganization'),
      description: t('prefs.categoryOrganizationDesc'),
      keywords: 'archive archived groups grupo arquivado restaurar restore',
    },
    {
      category: 'appearance',
      target: 'ui-zoom',
      label: t('prefs.uiZoom'),
      description: t('prefs.uiZoomDesc'),
      keywords: 'zoom scale escala tamanho interface',
    },
    {
      category: 'appearance',
      target: 'window-opacity',
      label: t('prefs.windowOpacity'),
      description: t('prefs.windowOpacityDesc'),
      keywords: 'opacity opacidade transparency transparência desktop window janela',
    },
    {
      category: 'appearance',
      target: 'topbar-style',
      label: t('prefs.topbarStyle'),
      description: t('prefs.topbarStyleDesc'),
      keywords: 'topbar barra superior layout areas tabs sidebar',
    },
    {
      category: 'appearance',
      target: 'view-placement',
      label: t('prefs.viewPlacement'),
      description: t('prefs.viewPlacementDesc'),
      keywords: 'git source control plugin view sidebar esquerda direita left right',
    },
    {
      category: 'features',
      target: 'optional-features',
      label: t('prefs.features'),
      description: t('prefs.featuresDesc'),
      keywords:
        'features recursos modules módulos todo task tarefa git source control sidebar 功能 模块 待办',
    },
    {
      category: 'aiMemory',
      target: 'ai-memory-service',
      label: t('prefs.categoryAiMemory'),
      description: t('prefs.categoryAiMemoryDesc'),
      keywords: 'ai memory recall context service endpoint port start stop',
    },
    {
      category: 'plugins',
      target: 'plugins-installed',
      label: t('prefs.pluginsInstalledTitle'),
      description: t('prefs.pluginsInstalledDesc'),
      keywords:
        'plugin plugins extension extensao extensão addon bundled integrado local enable disable ativar desativar capability capabilities permissao permissão theme tema pane painel sidebar command comando',
    },
    {
      category: 'plugins',
      target: 'plugins-install',
      label: t('prefs.pluginsInstallTitle'),
      description: t('prefs.pluginsInstallDesc'),
      keywords:
        'plugin install instalar manifest manifesto json folder pasta uninstall desinstalar trust confiar',
    },
    {
      category: 'appearance',
      target: 'terminal-theme',
      label: t('prefs.terminalTheme'),
      description: t('prefs.terminalThemeDesc'),
      keywords: 'terminal theme tema colors cores',
    },
    {
      category: 'voice',
      target: 'voice-providers',
      label: t('prefs.categoryVoice'),
      description: t('prefs.categoryVoiceDesc'),
      keywords: 'voice speech providers api keys servers models download hugging face',
    },
    {
      category: 'terminal',
      target: 'resource-policy',
      label: t('prefs.resourcePolicy'),
      description: t('prefs.resourcePolicyDesc'),
      keywords: 'memory ram performance budget limit lru suspend memória desempenho limite',
    },
    {
      category: 'terminal',
      target: 'resource-policy',
      label: t('prefs.idleAgentSuspend'),
      description: t('prefs.idleAgentSuspendHint'),
      keywords: 'idle agents suspend park sleep memory ram ocioso suspender agentes memória',
    },
    {
      category: 'playbooks',
      target: 'playbooks',
      label: t('prefs.categoryPlaybooks'),
      description: t('prefs.categoryPlaybooksDesc'),
      keywords:
        'playbooks flow flowchart diagram fluxo fluxograma diagrama tiers profile perfil quota cota 剧本 流程图',
    },
    {
      category: 'orchestration',
      target: 'orchestration-preview',
      label: t('prefs.orchestrationTab.preview'),
      description: t('prefs.orchestrationPreviewDesc'),
      keywords:
        'orchestration orquestração preview prévia how it runs como funciona diagram diagrama strategy estratégia',
    },
    {
      category: 'orchestration',
      target: 'orchestration-agents',
      label: t('prefs.orchestrationAgents'),
      description: t('prefs.orchestrationAgentsDesc'),
      keywords:
        'orchestration orquestração agents agentes planner instructions instruções rules regras worker briefing backend frontend review research general geral',
    },
    {
      category: 'orchestration',
      target: 'orchestration-tools',
      label: t('callable.title'),
      description: t('callable.description'),
      keywords:
        'orchestration orquestração tools ferramentas planner agent agente model modelo combo freeway opencode codex claude antigravity turn on off ligar desligar 工具 代理 模型 组合',
    },
    {
      category: 'orchestration',
      target: 'orchestration-routing',
      label: t('prefs.orchestrationProfiles'),
      description: t('prefs.orchestrationProfilesHint'),
      keywords:
        'orchestration orquestração role papel profile perfil model modelo effort esforço read-only fallback',
    },
    {
      category: 'orchestration',
      target: 'orchestration-workers',
      label: t('prefs.orchestrationWorkers'),
      description: t('prefs.orchestrationWorkersDesc'),
      keywords: 'orchestration orquestração workers concurrency paralelo timeout budget orçamento',
    },
    {
      category: 'orchestration',
      target: 'orchestration-workers',
      label: t('prefs.orchestrationWorkersOnScreen'),
      description: t('prefs.orchestrationWorkersOnScreenHint'),
      keywords: 'workers on screen panes painéis tela grid tile live ao vivo 工作者 上屏 面板',
    },
    {
      category: 'orchestration',
      target: 'orchestration-routing',
      label: t('prefs.orchestrationRouting'),
      description: t('prefs.orchestrationRoutingDesc'),
      keywords:
        'orchestration routing roteamento preset regras rules delegate economy balanced performance custom 路由 规则 预设',
    },
    {
      category: 'orchestration',
      target: 'orchestration-workers',
      label: t('prefs.routingCriticalThreshold'),
      description: t('prefs.routingCriticalThresholdHint'),
      keywords: 'quota cota critical crítico threshold limite opus gate 配额 阈值 临界',
    },
    {
      category: 'orchestration',
      target: 'orchestrator-shortcuts',
      label: t('prefs.orchestratorShortcuts'),
      description: t('prefs.orchestratorShortcutsDesc'),
      keywords: 'orchestration orquestração shortcut atalho prompt template modelo merge',
    },
    {
      category: 'terminal',
      target: 'spawn-concurrency',
      label: t('prefs.spawnConcurrency'),
      description: t('prefs.spawnConcurrencyDesc'),
      keywords: 'spawn concurrency parallel paralelo fila queue performance pty',
    },
    {
      category: 'terminal',
      target: 'agents',
      label: t('prefs.agentsTitle'),
      description: t('prefs.agentsDesc'),
      keywords: 'agents agentes claude codex opencode shell 智能体 代理 代理程序',
    },
    {
      category: 'terminal',
      target: 'agent-canvas-permissions',
      label: t('prefs.experimentalPermissions'),
      description: t('prefs.experimentalPermissionsDesc'),
      keywords:
        'permission permissions ask bypass approval canvas sandbox worker skip dangerously permissão permissões aprovação 权限 审批',
    },
    {
      category: 'terminal',
      target: 'reset-session',
      label: t('prefs.resetSession'),
      description: t('prefs.resetSessionDesc'),
      keywords:
        'reset session resume retomar resetar sessão última last recover recuperar resume crash boot',
    },
    {
      category: 'integrations',
      target: 'usage-access',
      label: t('prefs.usageAccess'),
      description: t('prefs.usageAccessDesc'),
      keywords:
        'usage quota limits consent privacy credentials claude codex antigravity uso limite privacidade credenciais',
    },
    {
      category: 'integrations',
      target: 'terminal-command',
      label: t('prefs.cliCommand'),
      description: t('prefs.cliCommandDesc'),
      keywords: 'cli command terminal path shell comando linha de comando abrir pasta',
    },
    {
      category: 'integrations',
      target: 'router9',
      label: t('router9.title'),
      description: t('router9.desc'),
      keywords:
        '9router router proxy roteador rate limit fallback provider provedor base url api key chave anthropic openai',
    },
    {
      category: 'integrations',
      target: 'spotify',
      label: t('prefs.spotify'),
      description: t('prefs.spotifyDesc'),
      keywords: 'spotify music música client id secret',
    },
    {
      category: 'integrations',
      target: 'discord',
      label: t('prefs.discordPresence'),
      description: t('prefs.discordPresenceHint'),
      keywords: 'discord rich presence status integração',
    },
    ...contributedSettings.map((section): SearchItem => ({
      category: section.category ?? 'integrations',
      target: section.id,
      label: section.title(),
      description: section.description?.() ?? '',
      keywords: section.keywords ?? '',
    })),
    {
      category: 'tutorials',
      target: 'tutorials-videos',
      label: t('tutorials.videosTitle'),
      description: t('tutorials.videosDesc'),
      keywords:
        'tutorial tutorials video videos youtube learn guide help aprender ajuda guia vídeo 教程 视频 帮助',
    },
    {
      category: 'about',
      target: 'app-version',
      label: t('prefs.aboutVersionTitle'),
      description: t('prefs.aboutVersionDesc'),
      keywords: 'version versão about sobre build info app',
    },
    {
      category: 'about',
      target: 'app-updates',
      label: t('prefs.aboutUpdatesTitle'),
      description: t('prefs.aboutUpdatesDesc'),
      keywords: 'update atualização atualizar upgrade nova versão release check 更新 升级 版本',
    },
    {
      category: 'about',
      target: 'app-creator',
      label: t('prefs.aboutCreatorTitle'),
      description: t('prefs.aboutCreatorDesc'),
      keywords: 'creator author owner maintainer kc1t kaua miguel criador autor dono 作者 维护者',
    },
    {
      category: 'about',
      target: 'app-older-versions',
      label: t('prefs.aboutOlderTitle'),
      description: t('prefs.aboutOlderDesc'),
      keywords:
        'downgrade older previous version rollback release versão anterior antiga voltar 降级 旧版本 回滚',
    },
    {
      category: 'about',
      target: 'app-contribute',
      label: t('prefs.aboutContributeTitle'),
      description: t('prefs.aboutContributeDesc'),
      keywords:
        'contribute pull request pr issue bug feature github open source contribuir relatar 贡献 问题 拉取请求',
    },
    {
      category: 'about',
      target: 'app-info',
      label: t('prefs.aboutInfoTitle'),
      description: t('prefs.aboutInfoDesc'),
      keywords:
        'license privacy source code data folder logs licença privacidade código pasta dados 许可证 隐私 源代码 日志',
    },
  ]
}
