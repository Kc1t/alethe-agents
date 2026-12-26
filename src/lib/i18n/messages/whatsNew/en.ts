/** The What's new page. Spread into the English catalogue. */
export const whatsNewEn = {
  'whatsNew.page.tab': "What's new",
  'whatsNew.page.title': "What's new in Alethe {version}",
  'whatsNew.page.date': 'Version {version}, {date}',
  'whatsNew.page.version': 'Version {version}',
  'whatsNew.page.pick': 'Version',
  'whatsNew.page.index': 'In this version',
  'whatsNew.page.changes': 'What changed',
  'whatsNew.page.always': 'Open this page after every update',
  'whatsNew.page.all': 'Full list on GitHub',
  'whatsNew.page.close': "Close What's new",
  'whatsNew.v180.note1':
    'Type /orchestrate to split a task between agents and get one result back.',
  'whatsNew.v180.note2': 'OpenCode and Antigravity now take tasks along with Claude and Codex.',
  'whatsNew.v180.note3':
    'Source Control was redesigned: changes in groups, branches in a list and commit messages written from the changes.',
  'whatsNew.v180.note4':
    'After a crash, Alethe shows which agents stopped and lets you resume them.',
  'whatsNew.v180.note5': 'A sample project to try things without touching your own.',
  'whatsNew.v180.note6':
    'Fixes: links in the terminal open again, and a cancelled agent stops for good.',
  'whatsNew.v180.lead':
    'Split a task between agents with one command, review changes in a new panel and pick up the work after a crash.',
  'whatsNew.v180.split.title': 'Split a task with /orchestrate',
  'whatsNew.v180.split.text1':
    'Type `/orchestrate` and say what you need. Alethe splits it between the agents you choose, or the ones available, and brings back one result.',
  'whatsNew.v180.split.text2':
    'When a task can be split, Claude and Codex also offer it and say who would do each part. **They ask before they start.**',
  'whatsNew.v180.split.text3':
    'It works in chats with Claude and Codex, and in Claude terminals with orchestration on.',
  'whatsNew.v180.split.alt':
    'A conversation that split the task between four agents, with the diagram open',
  'whatsNew.v180.split.try': 'Try it',
  'whatsNew.v180.split.settings': 'Change it in Preferences',
  'whatsNew.v180.team.title': 'OpenCode and Antigravity join the team',
  'whatsNew.v180.team.text1':
    'Both now take tasks along with Claude and Codex, when they are installed. You can correct them halfway through and see the commands, files, tokens and report of each one.',
  'whatsNew.v180.git.title': 'Source Control, redesigned',
  'whatsNew.v180.git.text1':
    'The panel follows VS Code: repository and branch on top, the commit message, and the changes in groups.',
  'whatsNew.v180.git.text2':
    '**Click a file** to see what changed. Switch branches right in the list.',
  'whatsNew.v180.git.text3':
    'The button next to the model writes the commit message from the changes, only when you press it.',
  'whatsNew.v180.git.alt': 'The Source Control panel with staged changes and the other ones',
  'whatsNew.v180.git.open': 'Open the panel',
  'whatsNew.v180.resume.title': 'Resume agents after a crash',
  'whatsNew.v180.resume.text1':
    'If Alethe closes suddenly while agents work, the next launch shows which ones stopped and the message each one will get. Nothing is sent until you choose Resume.',
  'whatsNew.v180.resume.alt':
    'The list of interrupted agents, with the button to resume the three of them',
  'whatsNew.v180.sample.title': 'A sample project to try things',
  'whatsNew.v180.sample.text1':
    'New people now start with a terminal, a page and a conversation with the first message written. You can open it too, to try something without touching your projects.',
  'whatsNew.v180.sample.alt': 'The sample project: terminal, page and conversation side by side',
  'whatsNew.v180.sample.open': 'Open the sample',
  'whatsNew.v180.also.title': 'Also in this version',
  'whatsNew.v180.also.drag':
    '**Drag the tabs.** Change the order of the tabs on top, like in a browser.',
  'whatsNew.v180.also.rename': '**Name a tab.** Double-click it and type.',
  'whatsNew.v180.also.together':
    '**Open chats together.** Hold Ctrl, click chats of any project and open them all in one tab.',
  'whatsNew.v180.also.sendNow':
    '**Send now.** A queued message can go right away, without waiting for the reply to end.',
  'whatsNew.v180.also.outline':
    '**Conversation outline.** In long chats, the lines on the right lead to each of your messages.',
  'whatsNew.v180.also.memory':
    '**Less memory.** Idle agents can be suspended and come back in the same conversation. Off by default.',
  'whatsNew.v180.also.openCode':
    '**OpenCode Go usage.** See the 5-hour, weekly and monthly limits.',
  'whatsNew.v180.also.backup':
    '**Backup with conversations.** A backup can carry the conversations of Claude Code and Codex.',
  'whatsNew.v180.fixes.title': 'Fixes',
  'whatsNew.v180.fixes.links': 'Links that agents show in the terminal open again.',
  'whatsNew.v180.fixes.cancel': 'An agent cancelled while it was starting now stops for good.',
  'whatsNew.v180.fixes.wsl': 'Opening a WSL session no longer asks to install WSL.',
  'whatsNew.v180.fixes.linux': 'Typing in Linux terminals no longer freezes.',
} as const
