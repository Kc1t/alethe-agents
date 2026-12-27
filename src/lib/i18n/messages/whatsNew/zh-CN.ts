import type { whatsNewEn } from './en'

export const whatsNewZhCN: Record<keyof typeof whatsNewEn, string> = {
  'whatsNew.page.tab': '新功能',
  'whatsNew.page.title': 'Alethe {version} 的新功能',
  'whatsNew.page.date': '版本 {version}，{date}',
  'whatsNew.page.version': '版本 {version}',
  'whatsNew.page.pick': '版本',
  'whatsNew.page.index': '本版本内容',
  'whatsNew.page.changes': '更新内容',
  'whatsNew.page.always': '每次更新后打开此页面',
  'whatsNew.page.all': '在 GitHub 查看完整列表',
  'whatsNew.page.close': '关闭新功能',
  'whatsNew.v180.note1': '输入 /orchestrate，把任务分给多个智能体，并得到一份汇总结果。',
  'whatsNew.v180.note2': 'OpenCode 和 Antigravity 现在可以与 Claude 和 Codex 一起接收任务。',
  'whatsNew.v180.note3':
    '源代码管理重新设计：更改分组显示，分支以列表切换，可根据更改生成提交信息。',
  'whatsNew.v180.note4': '意外关闭后，Alethe 会显示哪些智能体中断了，并让你继续。',
  'whatsNew.v180.note5': '提供示例项目，试用时不会影响你自己的项目。',
  'whatsNew.v180.note6': '修复：终端中的链接可以重新打开，取消的智能体会真正停止。',
  'whatsNew.v180.lead':
    '现在可以用一条命令把任务分给多个智能体，在新面板中查看更改，并在意外关闭后继续工作。',
  'whatsNew.v180.split.title': '用 /orchestrate 拆分任务',
  'whatsNew.v180.split.text1':
    '输入 `/orchestrate` 并说明需求。Alethe 会分给你选择的或可用的智能体，最后给出一份结果。',
  'whatsNew.v180.split.text2':
    '任务可以拆分时，Claude 和 Codex 也会主动提出，并说明由谁负责哪一部分。**开始前会先询问你。**',
  'whatsNew.v180.split.text3': '适用于 Claude 和 Codex 的聊天，以及已开启编排的 Claude 终端。',
  'whatsNew.v180.split.alt': '一个把任务分给四个智能体的对话，图表已展开',
  'whatsNew.v180.split.try': '试一试',
  'whatsNew.v180.split.settings': '在偏好设置中更改',
  'whatsNew.v180.team.title': 'OpenCode 和 Antigravity 加入团队',
  'whatsNew.v180.team.text1':
    '安装后，它们可以与 Claude 和 Codex 一起接收任务。你可以中途纠正方向，并查看每个智能体的命令、文件、token 和报告。',
  'whatsNew.v180.git.title': '源代码管理，重新设计',
  'whatsNew.v180.git.text1':
    '面板沿用 VS Code 的布局：顶部是仓库和分支，然后是提交信息和分组的更改。',
  'whatsNew.v180.git.text2': '**点击文件**即可查看更改。可直接在列表中切换分支。',
  'whatsNew.v180.git.text3': '模型旁边的按钮会根据更改生成提交信息，仅在你点击时运行。',
  'whatsNew.v180.git.alt': '源代码管理面板，显示已暂存和其他更改',
  'whatsNew.v180.git.open': '打开面板',
  'whatsNew.v180.resume.title': '意外关闭后继续智能体的工作',
  'whatsNew.v180.resume.text1':
    '如果 Alethe 在智能体工作时突然关闭，下次打开会显示哪些中断了，以及将发送给每个智能体的消息。在你选择继续之前，不会发送任何内容。',
  'whatsNew.v180.resume.alt': '中断的智能体列表，以及继续全部三个的按钮',
  'whatsNew.v180.sample.title': '用来试用的示例项目',
  'whatsNew.v180.sample.text1':
    '新用户一开始就有一个终端、一个页面和一段已写好第一条消息的对话。你也可以打开它，试用时不会影响自己的项目。',
  'whatsNew.v180.sample.alt': '示例项目：终端、页面和对话并排显示',
  'whatsNew.v180.sample.open': '打开示例',
  'whatsNew.v180.also.title': '本版本还包括',
  'whatsNew.v180.also.drag': '**拖动标签页。** 像浏览器一样调整顶部标签页的顺序。',
  'whatsNew.v180.also.rename': '**给标签页命名。** 双击标签页并输入名称。',
  'whatsNew.v180.also.together':
    '**一起打开对话。** 按住 Ctrl 点击任意项目的对话，在一个标签页中全部打开。',
  'whatsNew.v180.also.sendNow': '**立即发送。** 排队的消息可以直接发送，无需等待回复结束。',
  'whatsNew.v180.also.outline': '**对话目录。** 在较长的对话中，右侧的短线可跳转到你的每条消息。',
  'whatsNew.v180.also.memory':
    '**占用更少内存。** 空闲的智能体可以暂停，并回到同一对话中继续。默认关闭。',
  'whatsNew.v180.also.openCode': '**OpenCode Go 用量。** 查看 5 小时、每周和每月限额。',
  'whatsNew.v180.also.backup': '**备份包含对话。** 备份可以带上 Claude Code 和 Codex 的对话。',
  'whatsNew.v180.fixes.title': '修复',
  'whatsNew.v180.fixes.links': '智能体在终端中显示的链接可以重新打开。',
  'whatsNew.v180.fixes.cancel': '在启动过程中取消的智能体现在会真正停止。',
  'whatsNew.v180.fixes.wsl': '打开 WSL 会话时不再要求安装 WSL。',
  'whatsNew.v180.fixes.linux': '在 Linux 终端中输入不再卡顿。',
}
