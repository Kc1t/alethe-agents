# Changelog

Notable user-facing changes to **Alethe** are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows
[Semantic Versioning](https://semver.org/). Dates use UTC.

> **Rule:** every feature addition, change, or removal must be recorded under
> `[Unreleased]` in the same task. During a release, `[Unreleased]` becomes the new
> dated version and a new empty `[Unreleased]` section is added at the top.

## [Unreleased]

### Changed

- **A friendlier "first steps" card on Home.** It now shows a progress ring, how many steps are left,
  a green "Done" on what is finished instead of crossing it out, and an X to hide it; the footnote is
  gone.
- Home now centers the greeting, seated Alethe character, quick launch and recent project continuation; usage and time open in a separate window.
- Clicking Alethe opens lessons and bundled release highlights in Learn Alethe.
- Report a bug opens a Bug/Idea form before continuing to the repository on GitHub.

### Added

- **Chat with OpenCode.** The chat view now runs OpenCode next to Claude Code and Codex: pick it in
  New session or in the AI menu of a new conversation. Its model menu opens with your Freeway combos
  and three models that come with OpenCode; See more models has all of them, each under its
  provider, with a search. The menu asks OpenCode again each time it opens, and has a button that
  does so on the spot, so a new key, model or combo shows up without a restart. Each conversation
  keeps its own choice, and one that picked nothing follows the Freeway panel. It asks before an
  edit or a command, with the change in view, and follows the four permission modes; what your own
  OpenCode rules forbid stays forbidden, also with Full access. Accept edits covers the files of the
  project, and still asks for a link that leads out of it, for `.git` and for OpenCode's own
  settings, which could turn the questions off. Answer its questions with a click, send images, add
  a message while it works, stop it, change model, effort or mode without starting again, use its
  slash commands, and move a session between chat and terminal. Going back to an earlier message is
  not available, because OpenCode does not offer it. Needs OpenCode 2.
- **See which model is answering, and why it takes long.** A chat with OpenCode names the model on
  each reply, and the button next to the message box says which combo or model the conversation is
  on. While you wait it says which model is loading and for how long, and what holds it up: the
  queue of a free model, a limit with a countdown to the next try, or the error the provider sent,
  also when it hit a subagent. When a combo is slow or a model fails, a card like the one of an
  orchestration opens, with a line for each model: the ones that failed, with the reason, the time
  they took and the error one click away, the ones it skipped because they cannot use tools, the one
  that is trying, with a countdown to the change, and the ones still in line. The reply keeps the
  card with the ones that failed and the one that answered. Point at it for a button that opens the
  combo. On the orchestration board, an OpenCode worker shows the model it is on right now instead
  of "CLI default".
- **Free models in OpenCode with one click, through the new Freeway plugin.** Turn it on and
  OpenCode starts on a free model that needs no account and no key, also when Claude or Codex hands
  it a task. When a quota ends, a model disappears, cannot use tools, goes silent for two minutes
  (one on NVIDIA) or answers nothing, the task moves to the next free model and goes on. Past the
  end of a combo that may leave its list, the ones that did well in our tests come first. With an
  image in the conversation it prefers a model that sees. A FreeLLMAPI you set up in OpenCode steps
  in when the others are used up. Private mode, on by default, uses only models that do not train on
  your code. An account with credit is not charged for the name of a free conversation: OpenCode
  gives that to a small paid model, and Freeway hands it to the model you are talking to. On
  Requesty, where one company gives away a model that another one sells, only the first is asked.
  It starts on a combo of the easiest models. The panel opens on your combos, one click away from
  each other, and shows the models of the one in use in order, with the ones that still need a key.
  Save the strategies you use as combos of your own: any models, in the order you want, with a
  private mode and a wait limit for each combo: with 15 seconds, a slow model is left behind sooner.
  One without a key may wait in a combo, and OpenCode never calls it until you set the key up. Drag
  a model to change its place, or move it with the arrow keys; changing the recommended combo makes
  a copy that is yours. OpenCode lists the combos next to its models, so they also work in the
  terminal, as `freeway/<name>`.
  A window lists every free model under its provider, with its context size, whether it sees images
  and what happens to your code, and one click starts OpenCode on any of them.
  Providers that need a free key, such as NVIDIA, take it right there: paste it and click once.
  OpenCode keeps the key, Alethe does not. That goes for AMD Token Lab, OpenRouter, Reflection and
  Z.ai too, and for providers that OpenCode does not have on its own: Dahl, dl.new and FreeInference.
  Your `opencode.json` is never changed, and turning it off removes everything. Needs OpenCode 2.
- **OpenCode on both sides of an orchestration.** A chat with OpenCode can now split a task between
  other agents, like the ones with Claude Code and Codex: turn Orchestrate on in New session, or
  type `/orchestrate`. It asks before each hand-off, except with Full access. And the agent that
  hands a task to OpenCode now knows what it runs on: the free model or combo in use, the model each
  combo is on, and what is paused and for how long. A model that cannot use tools is refused, with
  what to use instead, before a worker starts on it.
- **Choose what planners can call.** The orchestration board has a new tab, Tools, with a map: the
  planner, the agents it can hand work to and the models of each one, with a switch on every step.
  Turn off an agent, one of its models, or everything a provider of OpenCode has. Your Freeway
  combos are there too, each with the models it goes through. It applies to every planner from its
  next call, also in a session that is already open: a call to something that is off starts nothing,
  and the planner hears what it can use instead. Roles, routing rules and playbooks skip what is off.
  An agent that is missing has the button that installs it. The same map is in Preferences, under
  Orchestration.
- **Plugins can look like the rest of the app.** A plugin can now draw with Alethe's own button, text
  field, switch and window, which follow every theme and both visual styles. The page of a plugin
  shows the icon it chose.
- **Get OpenCode without leaving Alethe.** When OpenCode is missing, or is still version 1, the notice
  in the Freeway panel has a button that installs or updates it in Alethe's own window: see the
  command, click once, and the notice goes away. A chat has the same button when it does not find its
  agent, and sends your message again as soon as the agent is there. Nothing needs a restart. On a
  Windows without Node.js it goes through WinGet. When an update fails because the agent is open in a
  terminal, the window says so.
- **Install a plugin in one step.** Install shows who made the plugin and what it asks for. Accept it
  and Alethe downloads it and turns it on. The button is also in the list of the right sidebar. When
  a package asks for more than the marketplace showed, it stays off until you accept the real list.
  The warning no longer says that a plugin from the marketplace came from your own disk, and an
  update says when the new version starts.
- **New first-launch setup, in three short steps.** The first asks what matters most: spend less, go
  faster, or just explore, with a small picture of what each one changes. Spending less and going
  faster turn on delegation with the matching models; exploring keeps the defaults. The second shows
  the agents found on the computer with how many MCP servers and skills each one has, can give all
  of them the same MCP servers, and lets you start with a sample project or with a folder of yours.
  The last one is a welcome with a summary of what you chose, to look over before starting. The app
  now starts in the closest language to your system, your region or your time zone, and no longer
  asks for a name: it uses your computer's user, and you can change it in Preferences. Skip leaves
  everything as it was. Choosing features, usage reading and terminals or chat moved out of the
  setup; they stay in Preferences and in the sidebar, and so does the GitHub sign-in.
- **Bring your setup from Orca, T3 Code and Maestri.** When the setup finds one of these apps on
  your computer, it adds a step that lists what comes, with one switch per app. The projects of the ones left on go to the sidebar with
  their name and folder. Orca also brings light or dark mode, the terminal theme and font, and the
  agent you start with; T3 Code brings its default light or dark mode and the terminal font. Custom
  Orca shortcuts are counted but not brought yet. Nothing changes in the other app. Remote projects
  and folders that no longer exist stay out.
- **The app opens with something to do.** After the setup you land in a sample project in
  `~/Alethe/demo` with three panes: a terminal with a welcome, a page, and a conversation with the
  agent you chose. Your first message is already written: press Enter and the agent writes on the
  page while you watch. Nothing is sent before that. Until then the conversation plays a
  demonstration, over and over, of one task split between four agents, with its diagram: no AI is
  called and no tokens are spent. A button writes a real request for two agents. Your own folder
  opens the same way, with its README. Skipped the setup? "Open the sample" is on the home screen.
- **A living welcome in the sample's terminal.** The name of the app moves like water, and Alethe
  hops over the agents and wakes them up one by one. Rest the mouse on an agent to call her. She
  moves faster while an agent is answering, and stands still for anyone who asked the system for
  less motion. It only plays in that terminal, and stops when the window is not in use.
- **Portuguese: Alethe is now "a Alethe".** Every text in the app treats the name as feminine.
- **A What's new page after every update.** The first time a new version runs, its news open as a tab
  in the top bar, like the release notes in VS Code: what changed with pictures, buttons that open
  each feature, an index on the side and the earlier versions in a list. It opens once per version,
  never on a first install, and a checkbox on the page turns that off. Home and Preferences ▸ About
  open the same page, which replaces the What's new dialog.

### Changed

- **One look for every empty screen.** Source Control, MCP servers and skills, notifications, pull
  requests, agents, plugins, todos, the file explorer and the Markdown viewer now show what will live
  there as a faded preview, with a title, one sentence and the next step, like the empty workspace and
  Home. Source Control previews its changes list, its commit graph when the folder is not a repository
  yet, and a quiet check when everything is committed; with no project open it now says so instead of
  asking for a terminal.
- **OpenCode installs as version 2.** Alethe used to install version 1, which Freeway and the chat do
  not take. The setup, and a terminal that does not find OpenCode, now bring version 2, also through
  WinGet. npm removes the old package first, because both versions own the same command. In the setup,
  an OpenCode that is behind now shows Update.
- **An empty sidebar shows what will live there.** Without projects, the sidebar draws a faded
  project with its terminals, a button to create the first one and a link to the sample, instead of
  a boxed message. The files tab does the same, and says when the project only lacks a terminal.
- **The other empty screens follow the same idea.** Without a project, the workspace draws faded
  terminals and asks only which agent starts and for the folder, which opens right away. A folder
  that already is a project opens that project instead of a second one. The Graphify option left this
  screen and stays in the settings of the project. A project or group with nothing open says so and
  puts the next step in a button. The recent projects of the home screen show faded cards.
- **A cleaner new chat.** The projects to work in are now small buttons under the message box, and
  they hide when there is no project to choose.
- **A simpler loading screen.** While Alethe opens, the squares from Home fill the window and light
  up in a green wave from the middle outwards, and some of them turn into agent logos. The old
  drawing, the text and the row of dots are gone, and the screen now fades into the app. It stays up
  for at least one second, so the wave is seen even when the app is ready at once. With less motion
  turned on in the system, the squares stand still.
  The wave no longer freezes while the app opens: it only fades and scales the squares, which the
  graphics card animates on its own, so it keeps moving while the workspace is being built.
- **Faster theme changes.** Picking a theme or visual style now swaps the whole window in one
  short crossfade instead of easing the colors of every element one by one, which made the switch
  slow on busy workspaces. With less motion turned on in the system, the change is instant.
- **Rounder, calmer workspace in the Clean style.** Panes, cards, the composer, buttons, rows,
  menus, popovers, inputs and the cards inside modals, Home and Preferences use a 6px radius
  (dialogs 12px and the cards inside them 10px), and panes are spaced cards with one soft hairline border each, keeping the terminal
  theme's background instead of flush panes whose borders doubled up; the pull request cards in the
  right sidebar and the commit message in Git follow the same look. Every pane header (chat,
  terminal, browser, Markdown, image, video, diff and worker) sits on a slightly darker band, with
  no line under it, so it stands apart from what the pane shows, and shares one height and button
  size with the toolbars at the top of both sidebars, so they line up.
  Terminals take the interface's background, so a terminal and a chat side by side are the same
  color; the terminal theme still sets the text colors.
- **Lighter three-areas topbar.** AI usage shows as small logo pills; memory, Router9, remote,
  UI-stall, pomodoro and sync moved into one status button; the profile shows only at the bottom
  of the sidebar, and comes back to the topbar as an avatar while the sidebar is closed; and the
  stacked lines under the topbar are gone. Its side columns follow both sidebars live while you
  resize them. Like the left one, the right sidebar toggle sits at the panel's edge, in line with
  its tabs, while it is open, and moves to the right when it closes. In the Clean style the topbar
  sits on a lightly filled strip with a thin line under it, so it stands apart from the chats and
  terminals below.
  New profiles start with this look: this topbar, the Clean style, the pure black theme, 100% zoom,
  a 354px left sidebar, the right sidebar closed and Git in the left sidebar. Profiles that already
  saved their own choices keep them.
- **Cleaner Projects sidebar.** Compact rows, group names as small labels and folder actions on
  hover; pane headers and the toolbars at the top of both sidebars share a slimmer 34px height.
  The list fades out at the bottom like the empty states do. The footer holds a one-line update
  notice and your profile with a single layout button, which also shows your account name, and
  Home's footer lines up with it; the music player, the Organization header and the System section
  left the sidebar. The thin lines between the sidebars and the workspace stay visible.
- **Orchestration in chat takes less room.** The pinned strip above the composer is gone, the
  orchestration card sits collapsed under the latest response and expands on click, and wide chat
  panes show a small orchestration indicator in their header.
- **Chat steps are grouped by type.** Reads, searches, edits, commands and calls to the same MCP
  server that come one after the other are now a single line, such as "5 reads" with the file names.
  Click it to see each one, with the thoughts in between. Thoughts of zero seconds are not shown.
- **Clearer permission requests in the chat.** A request from an MCP server shows the tool's name,
  its server and each value on a line, instead of raw code, and the answers sit together on the right.
- **Lighter question card in the chat.** When an agent asks you something, the steps now sit in the
  header, each option shows the number key that picks it, and your own answer is the last row of the
  list. The extra lines, the page count and the key hints are gone.

### Fixed

- **Alethe moves on Home again.** The little pixel character above the prompt stood still for anyone
  on reduced motion in Preferences, which is the default. She now only holds still when the system asks
  for less motion; the app setting still calms the rest of Home.
- **Orchestration diagrams fit their boxes.** In the sample conversation and in the Diagram view,
  the hand-drawn words no longer spill out of their boxes on smaller screens or narrow panes; a word
  that is too long is squeezed to the room it has.
- **Scrollbars match the app everywhere.** Source Control, the Plugins sidebar, the marketplace,
  the folder picker and the worker panes showed the system scrollbar, with arrows; they now use the
  same thin rounded scrollbar as the rest of Alethe.
- **Importing a backup is safer to interrupt.** The backup is unpacked and checked before anything in
  the profile changes, and an import that fails puts the profile back as it was. The files it
  replaces are kept in `import-backups`, inside the profile's folder, for the last three imports.
- **Stop a chat while it starts and write again at once.** The end of the start you stopped no longer
  takes the new one down with it.
- **OpenCode with its settings in another folder.** Alethe now follows `OPENCODE_CONFIG_DIR` and
  `XDG_CONFIG_HOME`, so OpenCode finds the file that tells Alethe whether it is working.
- **Antigravity's models by their names.** The settings of a project show the name Antigravity gives
  each model, and only the ones it really has.

## [1.7.12] — 2026-12-27

### Added

- **OpenCode and Antigravity as workers.** Orchestration can now hand work to OpenCode and
  Antigravity (`agy`) next to Codex and Claude, when their CLIs are installed. They can be corrected
  while they work, take more work on the same session, and show their commands, files, tokens and
  report on the board. Roles in Preferences ▸ Orchestration can run on them too. Read-only and
  ask-for-approval stay exclusive to Codex, which is the only one with a sandbox.
- **The agent asks before orchestrating.** When a task could be split between agents, Claude and
  Codex now offer it once, with who would take each part, instead of waiting for you to ask or
  starting on their own. Preferences ▸ Orchestration ▸ Before using workers changes it to start
  without asking, or only when you ask.
- **`/orchestrate`.** Claude terminals opened with orchestration on have an `/orchestrate` command
  that splits a task between the agents you name, or the ones available, and brings back one
  result. In chats it works with both Claude and Codex.
- **Orchestrate in New session.** The dialog has an Orchestrate switch for terminals and chats, with
  two styles: Minimal keeps the workers inside the session, Board puts the canvas next to it. It
  replaces the Orchestration option of Open as and remembers your last choice.
- **Resume agents after a crash.** When Alethe closes unexpectedly (a crash, a power cut, a forced
  shutdown) while agents are working, the next launch opens a list of the interrupted agents with
  their project and folder, and the message they will get. Resume sends it to each one in turn,
  showing whether each agent was notified or failed, and ends with a summary. Idle agents are left
  alone, and nothing is sent until you choose Resume.
- **Rename a top-bar tab.** Double-click a tab, or choose Rename tab in its menu, to give it your
  own name, such as a tab that brings together chats from two projects. The name stays when chats
  are added to the tab; clear it to go back to the automatic name.
- **Open chats from several projects together.** Ctrl+click (Cmd+click on a Mac keyboard) chats in
  the sidebar to pick them, from any project, then right-click one of them to open them together in
  a new tab, with just those chats in one grid, or to add them to the current view. A plain click
  clears the picks.
- **Backups can carry agent conversations.** Export backup… asks whether to include the Claude
  Code and Codex transcripts the profile's tabs resume from (off unless you accept), and the saved
  notice says when the file holds them, since they can contain file contents, command output and
  pasted keys. Importing it on another computer puts them back where each agent looks for them, so
  the tabs pick up their chats there. A longer copy already on that computer is kept, and a
  transcript that cannot be written (for example, one an agent has open) is skipped instead of
  stopping the import. Projects must sit at the same paths on both computers.
- **OpenCode Go usage.** AI usage, the home usage strip and an optional topbar pill show the
  OpenCode Go rolling 5-hour, weekly and monthly limits, read from the local `opencode api`. The
  reading needs an OpenCode account sign-in (`opencode auth login`, provider OpenCode, method
  OpenCode account); the Go API key alone gives no limits, and the card says so. Like every usage
  reading it is off until you turn it on, also for profiles saved before it existed.
- **Send a queued chat message now.** Each message queued while the agent works has a **Send now**
  button. The agent reads it right away instead of only when the reply ends: in Claude chats it
  stops writing to read it and then carries on with the task, and a command that is running moves to
  the background. A web search in progress finishes first. Slash commands and `!` commands still
  wait for the reply to end.
- **Message outline in chat.** A long chat shows one short line per message you sent along its right
  edge, with the one you are reading drawn longer. Hovering shows the messages, and clicking one
  scrolls straight to it. It hides in narrow panes.
- **Reorder top bar tabs.** Drag a tab in the top bar to a new place, like browser tabs: the
  others slide aside and the tab settles where it is dropped. Ctrl+Shift+Left/Right and the tab's
  context menu (Move left / Move right) do the same from the keyboard. Pinned tabs stay before the
  others. Opening a project that is already in the bar keeps its place instead of moving it last,
  and a full bar still makes room by closing the tab you used least recently.
- **Terminal chat history.** Each agent tab remembers the chats it held before the current one.
  Recent chats lists this terminal's current chat first, then its earlier ones, each tagged, and
  shows the full date and time on hover.
- **Suspend idle agents (opt-in).** Preferences › Terminal › Memory monitoring can end Claude Code
  and Codex tabs that printed nothing for a set time (15 minutes by default) and are not on screen,
  freeing the 300–600 MB each one holds. Suspending ends the agent's whole process tree, so dev
  servers or background shells it started stop too. The pane says it was suspended to free memory,
  and Resume picks up the same conversation; switching back to its project or tab leaves it
  suspended until you press Resume. Shells, working agents, agents waiting on a permission prompt
  and planners with running or blocked workers are never touched; when memory runs low, the
  5-minute limit applies. Off unless you turn it on.
- **Larger Settings on big screens.** Settings opens large when it starts on Playbooks, and on
  screens wider than 1440px or taller than 900px a button next to Close maximizes or restores any
  page. Your choice is kept across pages and the next time Settings opens.
- **Agents for each situation.** Orchestration ▸ Agents lists the kinds of agent the planner can call
  (General, Backend, Frontend, Review and Research, plus your own), each with a name, a one-line
  "when to use" and its instructions. The planner now reads the "when to use" line of every agent
  to pick one when it delegates, and the worker gets that agent's instructions with General's. A
  Planner entry at the top holds your own instructions for every planner (how to split work, when
  to delegate), added after Alethe's. Which AI and model run a task stays the planner's call;
  pinning them is optional, under Routing ▸ Execution profiles.

### Changed

- **No cost in the chat.** Replies and orchestration workers in the chat no longer show a dollar
  amount; Claude reports the cost of the whole session there, so the figure grew with every turn.
- **What's new waits in a tab.** The first time a new version runs, including a fresh install, the
  What's new page is added to the tab bar without leaving the screen you are on.
- **Clearer Source Control.** Changed files show as a folder tree by default, with a button on each
  group to switch to a flat list; a folder can be staged, unstaged or discarded at once. Suggested
  commit messages always use the cheapest model of the chosen agent (Haiku for Claude, the mini
  model for Codex), picked from a simpler menu, and a Suggest button replaces the sparkles icon.
  Suggestions never carry emoji.
- **The bundled alethe skill is now version 24.** Installing it from MCP & Skills gives the current
  skill: Antigravity quota readings, consent before costly orchestrations, native OpenCode and
  Copilot workers, and checks that keep workers inside their worktree.
- **The playbooks editor keeps what the newer skill writes.** OpenCode and Copilot are built-in
  providers, the provider panel shows an adapter's prompt flag and denied arguments and each
  model's cost and efforts, effort pickers offer only the efforts the chosen model accepts, and
  saving keeps settings the editor does not show, such as the skill's `passive` block.
- **Orchestration settings, reorganized.** Every orchestration setting now lives on the
  Orchestration page, split into tabs: Strategies, Agents, Limits, Routing and Shortcuts. Agents
  replaces the former Roles and Rules sections, and each agent opens in place in one list. Strategies
  and routing presets are one plain list each, with an icon, a one-line summary and a check on the
  one in use. Roles, now called execution profiles, moved under Routing. A separate Preview tab at
  the end shows, read-only, how a task runs with the current settings: the strategy diagram, the
  agents the planner can call, the playbooks in the order the planner picks them (with the situation
  each fits and the strategies its waves of workers run with, one click away in the Playbooks editor)
  and the limits in use, each linked to where it is set. The Strategies tab says how the two fit:
  a playbook runs each wave of workers with one of the strategies. The quota
  threshold and what to do when every provider is low moved next to the worker limits. Shortcuts
  moved here from the former Multi-Agent page, now called Telemetry. Searching a setting opens its
  tab. Playbooks is described as the advanced, step-by-step view and its buttons got icons.
- **Quieter top bar buttons.** Home and the buttons that open and close the sidebars no longer
  stay highlighted while they are on; they only light up on hover.
- **A roomier top bar.** The notifications bell, the What's new button, the back and forward
  arrows and the divider next to the sidebar toggle are gone from the top bar. Past notifications
  stay on Home, and Alt+Left and Alt+Right still move back and forward through the workspace tabs.
- **Agent squares behind Home.** The ASCII drawing behind the top of Home is replaced by the grid
  of squares from the website: squares with agent logos come and go on both sides of the greeting,
  and the squares under the mouse light up and fade, softer behind the text. With reduced motion
  the squares stay still and only light up under the mouse.
- **What's new on Home.** Home has a What's new section with the first notes of the latest release
  and a link to every release. Preferences ▸ About still opens the full list.
- **About shows the app icon.** Preferences ▸ About now shows the app icon picked in Appearance
  next to the version, instead of the old white knight mark, which is gone from the app.
- **Home moved to the top bar.** The Home button now sits in the top bar next to the sidebar toggle,
  so it is reachable with the sidebar closed, and the sidebar keeps only project and tool tabs.
- **Source Control on by default.** Source Control is turned on and placed in the left sidebar for
  everyone once; turning it off or moving it afterwards sticks.
- **Plugins settings and sidebar, like the macOS app.** Preferences ▸ Plugins now follows the macOS layout:
  installed plugins as cards with their source, an on/off switch and a "What it can do" list;
  the marketplace; the plugin catalogue back on the page, with search, an Installed switch and
  All filters, where a plugin's name opens it in the marketplace; and installing from a folder,
  with the folder path next to Rescan and Open folder. The Plugins sidebar follows the macOS panel
  too: its tabs are Installed and Marketplace, clicking a plugin opens it in the marketplace, and
  the Marketplace tab ends with a button to the full marketplace and offers Try again when the
  catalogue cannot be read.
- **Plugins panel, redesigned.** The Plugins sidebar now matches the macOS app: one row with search,
  a status filter menu and refresh, Installed and Explore tabs, and compact rows with the version,
  an update tag and a switch to turn each installed plugin on or off. Clicking a plugin still opens
  its profile.
- **Source Control, redesigned.** The panel follows VS Code: a compact bar with the repository and
  branch pickers (switch branch from the list) and sync, the commit message box with its Commit
  button, then collapsible Merge Changes, Staged Changes and Changes groups. Clicking a file opens
  its diff, and each file and group has open file, discard and stage or unstage actions. The ✨ in
  the message box writes a commit message from the diff only when pressed, with the subscription
  (Claude or Codex), model and effort you pick next to it. Repositories inside subfolders are found
  on their own, with each one's change count in the repository picker. The commit graph starts
  collapsed and stops at 500 commits.

### Fixed

- **Smoother navigation with large chats.** Returning from Home keeps workspace panes and scroll
  positions intact. Hidden chats stop measuring their layout, the message outline uses fewer
  measurements, and Home's animated squares no longer force layout for every square. Switching
  project tabs no longer redraws every message of every open chat.
- **Lighter while agents work.** A tool step in a long chat redraws only the message being written.
  A chat is written to disk less often in the middle of a reply, and at once when the reply ends or
  the app closes. The orchestration board receives only the workers that changed, and several
  background reads no longer hold up the window.
- **Smaller project icons.** Icons and photos picked from a file are stored at the size they are
  shown, and open tabs no longer keep their own copy, so a tab follows a new project or group icon
  right away. Pick an existing large icon again to shrink it.
- **Freeze reports say where they happened.** The log entry for a frozen interface now has the open
  view, the kind of tab and how many chats were working. It has no names or content.
- **9router started outside Alethe.** A 9router launched from a terminal, the tray or a login item
  now shows as running in the title bar, Preferences and New Terminal, instead of off with a
  port-in-use warning. Alethe routes through it but leaves stopping it to whatever started it.
- **Claude in WSL runs the capture hooks.** Windows paths in the capture hook commands now use
  their `/mnt/<drive>/...` paths so the distro can execute them.
- **The blocks palette no longer covers the YAML file.** With `alethe-playbooks.yaml` open in the
  playbooks editor, the palette now ends above the drawer instead of hiding the left part of the
  file text.
- **New models show up in the chat without a restart.** The chat's model menu asks Claude and
  Codex for their models again when it opens and the list is more than ten minutes old, so a model
  released while Alethe is open appears there. A new chat that was on the newest Opus moves to the
  new one; a model you picked stays. A failed refresh keeps the last list.
- **Real models in the project's merge agent picker.** Edit project ▸ Agent settings now lists the
  Claude models your account can use and the models your installed Codex offers, instead of a
  fixed list of retired Claude 3 and GPT-4o models that no longer worked.
- **A cancelled worker stops for good.** A worker cancelled while its agent was still starting could
  keep running and changing files. More work sent right after a cancel no longer fails either.
- **Create more keeps your choices.** With Create more on, the New session dialog no longer goes
  back to its defaults, and turns Create more off, after the first session.
- **Clickable agent links.** Links that agents print as terminal hyperlinks (OSC 8, shown with a
  dashed underline, as Claude Code now does) open the link actions menu again; clicking them used
  to do nothing.
- **WSL tab no longer asks to install WSL.** Opening a WSL session reported "not installed" even
  with WSL present, because the launcher lookup searched for `wsl.exe.exe`. It now finds `wsl.exe`
  as written.
- **OpenCode terminals report working and idle again.** Alethe passes OpenCode terminals the
  address of its local listener and the token it requires, and the bridge plugin sends that
  token, so the activity tracker sees OpenCode sessions without polling. Terminals opened before
  the update need a restart.
- **OpenCode bridge plugin updated to the OpenCode 2.x format.** The plugin Alethe generates for
  OpenCode now uses the OpenCode 2.x plugin format, so OpenCode no longer reports "1 plugin failed"
  when it starts. With OpenCode 1.x installed, Alethe keeps writing the 1.x format, now with the
  bridge token. The plugin reports working and idle only when `ALETHE_BRIDGE_ENDPOINT` is set.
- **Voice plugin 0.1.1 in the catalogue.** Installing Voice 0.1.0 blacked out the window, because its
  manifest had no `spec`. The catalogue now offers 0.1.1, which has one and also works on the
  versions of Alethe already installed.
- **Opening Source Control no longer opens terminals.** Clicking a sidebar panel such as Source
  Control stays on the current screen instead of switching to the workspace, which reopened the
  project's terminals.
- Updating on Linux now also replaces the copy of Alethe you have open when it runs from outside
  `/usr/bin` (for example from `~/.local`). Before, the deb or rpm update was installed but Alethe
  closed and reopened in the old version. If that copy cannot be replaced, the update says so.
- **A tab no longer loses its chat when another tab holds the same one.** Opening a chat from
  another tab with `/resume` left both tabs on it; on the next start one of them opened an empty chat.
  That tab now reopens the chat it had before.
- **An existing empty graph no longer reports a false timeout.** Generating the Graphify
  knowledge graph for a repository whose graph file already exists but has zero nodes now shows
  that graph immediately, instead of polling for a minute and failing with a generation timeout
  ([#180](https://github.com/Kc1t/alethe-agents/issues/180)).
- **Typing no longer lags in Linux terminals.** Linux terminals stay on the DOM renderer:
  WebKitGTK runs without the DMABUF renderer, so each WebGL frame was read back through the CPU.
- **Settings spacing.** About & updates lost its cards, gaps and row layout, so buttons touched each
  other and text sat against the borders. The layout is back there and in the other pages that share
  it (Plugins, AI Memory, Multi-Agent & Telemetry, Tutorials and custom agents), and the clean style
  no longer halves the space around sections.

## [1.7.11] — 2026-12-24

### Fixed

- **"Are you sure?" questions show up again.** In the installed app the question never appeared and
  the action went ahead: deleting files, projects and terminals, discarding Git changes, merging
  pull requests, importing a backup, erasing all data and others. Now nothing happens until you
  confirm, and Cancel, or a question that could not be shown, leaves everything as it was.
- **A broken plugin no longer blacks out the app.** A plugin that crashes while it draws shows its
  error in its own place, and one you installed is turned off with a notice, while the rest of the
  app keeps working. You can turn it on again in Plugins.
- **Blank window from a plugin manifest.** A local plugin whose manifest has no `spec` no longer
  breaks the Plugins panel and leaves the whole window black.

## [1.7.10] — 2026-12-17

### Added

- **Shell commands in the chat with `!`.** In a chat, a message that starts with `!` (such as
  `!git status`) runs as a terminal command in the chat's folder instead of going to the agent,
  with the same shell a new terminal would start. The thread shows the command, how it ended and
  what it printed (the last 64 KB, without colors), and the agent gets that output with your next
  message, so you can ask about it. A command stops after 2 minutes, and Stop ends it earlier;
  messages sent while it runs wait for it. The composer turns into shell mode as soon as you
  type `!`.
- **Quick shell.** A shell button in the chat header, `/shell` and Ctrl+Shift+` (the key left of
  1) open a plain shell in a new pane of the project, in the chat's folder. Outside the chat view
  the shortcut opens it in the active project's folder.
- **`/reload-plugins` in the chat.** Claude chats now offer `/reload-plugins`: it reloads the
  plugins of the running conversation and refreshes its commands, subagents and MCP servers,
  without restarting the chat.

### Changed

- **VS Code icon in the chat.** The chat header and the chat tools panel show the VS Code icon on
  their Open in VS Code buttons instead of a generic code icon.
- **Voice is now a separate download, used only by voice plugins.** Speech recognition, text to
  speech and model downloads moved out of Alethe into a separate voice engine
  ([`Kc1t/alethe-voice-engine`](https://github.com/Kc1t/alethe-voice-engine)). Alethe downloads it
  the first time a voice plugin needs it, checks its signature, and shows a notice while it does.
  The engine runs only while voice is in use and closes after 10 idle minutes, so Alethe is about
  29 MB smaller and uses about 20 MB less memory when nobody speaks. The microphone button in the
  chat composer shows only when a voice plugin is enabled.
- **Links in chat.** Links in chat replies now stand out in the theme's accent color with a hover
  highlight and an arrow on web links. Clicking one opens the same actions menu as terminal links
  (open in grid, open in app, open in browser, copy); Ctrl+click opens it straight in the browser.
- **Orchestration card in chat.** Every worker shows its agent's logo and model (with effort), in
  the list and in the diagram, and the header stacks the logos of the agents taking part. Clicking a
  worker opens a short summary right in the chat: model, time, tokens and cost, what it is doing now,
  the files it touched and its report, with the full activity one click away. The orchestration bar
  pinned above the composer opens the latest run's workers and diagram in place, so a long wait no
  longer buries them. Following a run no longer needs the right sidebar (a sidebar button is still
  there). The card and the diagram keep the history of the chat's earlier attempts: workers that
  hit a usage limit or failed, and the agent and model that took their tasks over. When a run ends
  with tasks nobody took over, the card asks whether to delegate them again to Claude or Codex.
- **More actions in the chat header.** Chat panes now have a "⋯" menu like terminal panes: continue
  in the other agent, open in terminal, find, export, rename, open the folder in VS Code or
  Explorer, and, for chats in the workspace grid, move to another grid or close the pane. Actions
  hidden from the header in narrow panes stay reachable there.
- **MCP servers in chat.** The chat's MCP card now shows the live state of the running conversation
  and can reconnect a server or turn it on and off, like `/mcp` in the terminal. Claude chats start
  with Claude in Chrome enabled, so its tools are available when the extension is connected.
- **Every Claude command in chat.** The chat's `/` menu now lists all of Claude's commands. Commands
  that only work in a terminal (such as `/doctor`, `/hooks`, `/plugin` or `/memory`) open a Claude
  terminal that runs them, and the ones about the conversation itself (`/status`, `/diff`, `/btw`...)
  move the conversation to a terminal first. `/copy` copies the last reply and `/exit` stops the chat
  session.
- **Chat conversations in `/resume`.** Claude chats now show up in the terminal's `/resume` list.
  Claude hides sessions it ran headless, so after each turn Alethe marks the chat's session as a
  regular one; older chats appear after their next message.
- **Chat loaders.** Thinking, running tools, retries and in-progress todos in the chat use the same
  dot-matrix loader as the sidebar instead of a spinning ring.

### Fixed

- **Queued chat messages survive a restart.** Messages waiting in a chat's queue are saved right
  away and come back after Alethe closes or crashes. A queue left from an interrupted turn shows a
  **Send now** button, and a new message sent while a queue waits goes after it instead of jumping
  ahead.
- **Effort picker in chat.** The effort picker no longer disappears from the chat composer while
  Claude's model list reloads, after it fails to load, or when the model carries a context suffix
  such as `[1m]`.
- Copying a terminal selection on Linux (right-click or Ctrl+C) no longer freezes the window when
  the clipboard tool (`wl-copy`, `xclip`) hangs. Copying runs in the background and every clipboard
  tool gives up after 3 seconds, falling back to the web view's clipboard.
- Resuming a Claude conversation full of screenshots in a chat no longer makes Alethe use several
  GB of memory, which could close it on a machine short of RAM. The chat history now skips the
  image data and duplicated tool output it never shows.
- Orchestrator shells in a project inside WSL (`\\wsl.localhost\...`) now run their command, for
  example `npm run dev`, in the distro. Before, they opened an idle shell prompt while the board
  showed them as running.
- A profile deletion that fails (for example on Windows, while a file in the profile's folder is
  still open) now leaves the profile as it was. Before, it signed the profile out of GitHub sync,
  Cloud sync, Spotify and the voice providers but kept it in the list.
- Restarting a Claude terminal that was stopped before its first message no longer fails with
  "No conversation found with session ID"; it opens again as an empty conversation.
- Switching workspace tabs no longer sends a chat back to its first message; it stays at the end,
  or where you were reading.
- The notice shown when Ctrl+C force-stops a terminal now appears below the program's last screen
  instead of on top of it.
- PTY sessions now report an error when a requested project folder is unavailable instead of
  starting in the user's home directory.

## [1.7.9] — 2026-12-13

### Added

- **Switch a terminal to chat.** The ⋯ menu of a Claude or Codex terminal with a single tab now
  has Switch to chat: the terminal stops and a chat with the same conversation takes its place in
  the sidebar and the grid. Continue in chat still opens the chat next to the terminal.
- **Greeting in empty chats.** A new chat with no messages yet shows the agent's logo, a
  time-of-day greeting with your name, and "What are we orchestrating today?" instead of a blank
  area above the composer.
- **Full access when creating a chat.** The new-terminal window in Chat mode now has the Advanced
  section with a Full access toggle, so the chat starts accepting every tool without asking. It
  follows the "always start unrestricted" preference like the terminal toggle.

### Changed

- **Chat input bar on narrow panes.** The bar under the chat input no longer drops to a second
  line. As the pane narrows it hides the menu arrows, then the folder path, the effort and mode
  labels and the mic, keeping each control's icon with its name on hover.
- **Simpler Agent settings.** The Agent settings window is split into Workers, Strategy, Roles
  and Routing tabs, and each setting is one row with a one-line hint instead of a paragraph. The
  strategy is picked from chips above a left-to-right preview of the flow, each role is a one-line
  summary (agent, model, effort, limits) that expands to edit, and rarely used options sit under
  Advanced. Preferences ▸ Orchestration uses the same sections.
- **One loader per running terminal in the sidebar.** An expanded project no longer spins next to
  the terminal that is working: the project row spins only for work hidden behind a collapsed
  project, grid or archived grid. A planner's worker badge keeps its count without a second
  spinner, and the planner row's loader also stays on while its workers run.
- **No item counts in the sidebar.** Collapsed groups and projects no longer show how many items
  they hold at the end of the row, where the row's buttons appear on hover.
- Alethe reopens where you left it: unsent chat messages are kept per conversation across restarts
  (and dropped once sent or when the chat is deleted), the right sidebar and left sidebar keep the
  tab you had open, and the window reopens on the view you were last in unless the always-start-on-Home
  setting is on.
- Quick open (Ctrl+P) also finds projects and chat conversations, matches every word you type
  across names and projects regardless of case and accents, lists exact and prefix matches first,
  then terminals by most recent use, projects, chats and commands, and keeps the selected entry in
  view while you move with the arrow keys. Opening a chat shows its pane in the workspace, adding
  one to its project when it has none.
- Opening a new agent terminal waits less: Claude's MCP and hook settings are prepared at the same
  time instead of one after another, the agent's launcher is looked up once per session instead of
  on every terminal, and Codex and OpenCode check for AI memory while their first config file is
  written.
- After a crash, the next start no longer scans every process on the system before the window
  appears: the check and the orphan cleanup run in the background, and the crash notice shows once
  they finish. A clean exit with no terminal left also removes its process registry, so the next
  start skips that scan.
- The window paints sooner after launch: the saved workspace is read and parsed once, off the main
  thread, instead of two or three times on it, and the orchestration history, 9router and
  ai-memory autostart and a few other startup reads no longer hold up the first frame.
- The two most recent hidden workspace tabs keep their terminals live for 5 minutes after you leave
  them, instead of for as long as they stay among the two most recent. After that they work like any
  older hidden tab: their output waits, their terminal memory is freed 5 minutes later, and coming
  back redraws them from the saved output.
- A terminal printing faster than Alethe can show holds at most about 2 MB of unread output before
  the program waits, instead of up to 32 MB.
- A detached orchestration board's live copy of the subagent canvas stops being sent, and is freed,
  once the last board window is closed. Detaching a board again starts it over.
- The chat reads a conversation's messages only when you open it, and frees them from memory once
  it is saved and no pane shows it. Saved chats move to one file per conversation on the first
  launch; the previous `chats.json` is kept as `chats.v1.json`.
- A streaming chat reply updates the window at most once per frame instead of once per token, and
  other chat panes no longer redraw while one of them streams.
- Panning and zooming the orchestration board follows the pointer at once instead of easing behind it.
- The terminal font starts loading as soon as the window opens, so the first terminal no longer waits
  for it after the workspace appears.
- The app starts with less code to read: the orchestration board, worker, web, video and chat panes,
  and the detached board window, load the first time they are used (about 175 KB less at startup).
- Home, Chat, Settings and the heavier panes are fetched in idle moments after startup, so opening
  them the first time no longer waits for their code. Switching to a view that is still loading leaves
  the main area blank for that moment instead of showing the full-screen startup animation, and a
  window set to start on Home no longer shows the workspace for a frame first.
- The window opens black instead of white while the interface loads, and after loading it takes your
  theme's background, so resizing no longer flashes white at the edges.
- The built-in terminal font ships as WOFF2 instead of TTF, so the app is about 6 MB smaller and the
  font loads faster. The glyphs are the same.
- Each terminal no longer opens its own native listeners for file drops and Claude hooks; all panes
  share one, so opening many terminals adds less work per drag and per hook.
- Saving telemetry events no longer re-checks the log folder and file size and reopens the file for
  every event; the log stays open and is checked again once a minute.
- Hover and state changes across the interface respond at once instead of easing in over 0.18 s.
  Colours still fade when you change the theme. Elements with their own animation keep it.
- The main window now opens with the size, position and maximized state it had when you closed it,
  instead of 1280×800 every time. A position on a monitor that is no longer connected is
  ignored.
- Dragging a divider next to a terminal no longer reflows the terminal each time the drag pauses; it
  fits once, when you let go.
- A streaming chat reply re-renders its markdown about ten times a second instead of on every token,
  and always ends on the full text.

### Fixed

- **Terminals after the PC sleeps.** Terminals no longer come back with broken or missing letters
  after the computer suspends, and restarting them is no longer needed: the glyphs are redrawn
  for every terminal at once when the GPU gives its contexts back or the app is back in use after
  a while.
- **Stray characters at the top of a restored terminal.** A terminal rebuilt from its saved
  output no longer starts with leftovers such as `;117m` when the saved tail began in the middle
  of a color or cursor sequence.
- **`/mcp` in the chat.** `/mcp` (and `/agents`) now opens a card above the chat input that lists
  the MCP servers with their status and errors, plus the subagents, instead of a side panel that
  did not open for a chat inside the workspace.
- **Full access in a running Claude chat.** Switching a Claude chat to Full access now takes
  effect at once in the same conversation: tool calls stop asking, the ones already waiting go
  through, and the next message continues the session as `--dangerously-skip-permissions`.
  Before, Claude refused the switch and kept asking until a new chat was started.
- **Updates on Windows install again.** Accepting an update downloaded it and closed the app, but
  the installer was closed with it, so nothing changed. The app now closes its terminals and agents
  first and lets the installer outlive it. Versions up to 1.7.8 still need this release installed
  by hand once.
- **The chat keeps up with the reply.** While the agent writes, the chat follows the newest line,
  also when images or long blocks finish loading. Scrolling up stops it at once (even mid-reply and
  while selecting text), scrolling back to the end resumes it, and sending a message brings you to
  the end. The jump-to-latest button now floats on the right.
- The folder browser and the pull request review dialog take their colours from your theme instead
  of fixed dark ones (and an indigo accent), so they read correctly in the light theme.
- Errors that used to fail silently now say so: a failed "Open in VS Code" shows a notice with the
  reason; when your projects cannot be saved, one notice says why and that Alethe keeps retrying
  (with a Retry now button), and another confirms once a save works again; the New terminal dialog
  disables its button while opening and shows an error inside the dialog if it fails; and a terminal
  that cannot start prints a translated message with a hint to use Restart from the terminal's menu.
- Sidebar rows for terminals, projects and groups can be opened from the keyboard: Tab to a row and
  press Enter or Space, the same as clicking it. Keyboard focus now shows a clear outline in the
  theme's accent colour on buttons, rows and other controls (clicking looks the same as before).
  With the system's reduce-motion setting on, transitions and animations finish at once; loading
  spinners keep turning, more slowly.
- Ctrl+1 to Ctrl+9 open the projects in the order the sidebar lists them (groups and your
  drag-and-drop order included) instead of the order they were stored in.
- While a dialog is open, app shortcuts such as Ctrl+T and Ctrl+P no longer replace it and lose what
  you had entered; only Esc and zoom work. Shift+Tab moves focus backwards again in dialogs, menus
  and the sidebar instead of jumping to the next terminal; cycling terminals is Ctrl+PageUp and
  Ctrl+PageDown.
- A double Ctrl+C in a shell or in Claude Code no longer force-kills the terminal and wipes its
  session. The second press shows a dim hint, "Press Ctrl+C again to force-stop this terminal", and
  only a third press within 2 seconds of the first kills the process.
- Programs in a terminal get their own keys back: while you type in a terminal, Ctrl+B, Ctrl+N,
  Ctrl+T, Ctrl+P and Ctrl+W go to the program (readline, Claude Code's background task and todo
  list) instead of the app, and a shortcut the app handles is never also typed into the terminal.
  The app actions also work with Ctrl+Shift and the same letter everywhere, and the plain Ctrl
  version still works outside terminals. To make room, Find is also Ctrl+Shift+P, New project moves
  to Ctrl+Alt+P, and Reopen closed tab moves to Ctrl+Alt+Shift+T. Ctrl+Shift+C in a terminal only
  copies and no longer interrupts the program.
- Esc typed into a terminal in fullscreen goes only to the program (Claude Code's interrupt key)
  instead of also leaving fullscreen. With a dropdown menu open inside a dialog, Esc closes the menu
  instead of the whole dialog.
- Ctrl+W closes the pane you are working in instead of the first pane of the project, and focus
  moves to the terminal next to it. Closing a pane any other way (its button, a menu) also moves
  focus to a neighbouring terminal instead of leaving it nowhere.
- Restarting the selected agent from the keyboard is now Ctrl+Shift+R, and works from inside the
  terminal too. A bare R no longer restarts it (it did so with no confirmation whenever focus was
  outside a text field), and Ctrl+Shift+R no longer reloads the whole app.
- Deleting a chat now also deletes its scratch folder and the attachments no other chat uses, and
  attachments no chat has used for 30 days are cleared at startup, so they no longer pile up on disk.
- A terminal whose agent CLI is missing no longer forgets the conversation it was resuming. It now
  says "<CLI> was not found. Check that it is installed and on PATH (or set its path in Preferences),
  then restart this terminal." and keeps the conversation, so restarting the terminal once the CLI is
  installed picks it up again, instead of starting a fresh session.
- Saved terminal output is no longer deleted at startup for terminals whose id contains a colon,
  and terminals deleted while another profile was active now have their saved output cleaned up
  too. Activity statistics keep the last 400 days instead of every day forever.
- A release build no longer loads a `.env` file from the folder Alethe was started in, so its values
  no longer reach every terminal and agent. Development builds still read it.
- Alethe's own logs no longer grow without limit: `app-events.log`, `resource.log`, `spawn.log` and
  `9router.log` move to `<name>.1` at about 5 MB, keeping one older copy, and only the 20 newest
  unclean-exit reports are kept, like crash and frontend error reports.

## [1.7.8] — 2026-12-12

### Added

- **See when the interface froze and why.** If the window stops answering for more than a moment
  (a scroll or a tab switch that did not happen), the top bar shows how long it froze for about 15
  seconds. Hover it to see whether a terminal was flooding the interface with output, and which one,
  or whether no terminal was busy and the PC was likely loaded by something else; click it for CPU
  and memory per process. Each freeze is also written to the app log, at most once a minute.
- **Theme follows the system.** Settings › Appearance › Theme can follow the system: pick one theme
  for light mode and one for dark mode, and Alethe switches when the system does. A device that
  follows its system keeps its own theme when settings sync.
- **Grid tabs.** Off by default, per project. The grid button that shows when you hover a project's
  tab in the top bar (or its right-click menu) turns on a tab bar with Default and each named grid,
  with their terminal counts; the same button, lit at the end of the bar, turns it off again without
  touching any grid. Click a tab to switch, + to create a grid, double-click to rename, drag to
  reorder, and right-click for a new terminal in that grid, hide the tab, archive or delete. With
  several projects on screen the tabs sit in the project's own header. Archiving a grid puts its
  terminals to sleep and keeps their layout and sessions; restore it from the sidebar's Archived list,
  Manage grids or by opening it. Default now keeps its own layout next to the named grids, the
  sidebar shows Default under its own header while the tabs are on, a new empty grid offers its
  new-terminal actions, and New terminal › Advanced can create the grid together with the terminal.
- **Expand the focused terminal.** Off by default. Turn it on with the button next to Organization in
  the sidebar or with Ctrl+Alt+F: with five or more panes on screen, the pane you are working in gets
  a larger column and row while the others shrink but stay visible, and clicking another pane moves
  the extra room to it. Resizing is paused and your own sizes come back when the mode is off; the
  expanded pane's lit header button also turns it off. Focus mode is unchanged.
- **Chat commands that work in the chat.** /model, /effort and /permissions (also /mode, and
  /approvals on Codex) list their choices as soon as you type the command and switch the chat's own
  menus, so a restart no longer undoes them. /plan turns on plan mode, /rename names the conversation,
  /export saves it as Markdown, /rewind undoes your last message, /resume opens earlier conversations
  in a grid pane, /mcp (also /agents, /skills, /help) opens the chat tools panel, /login signs in
  from a terminal, /reset clears, and /compact also works on Codex (as does the context ring). Claude
  Code commands that only work in its terminal, such as /status, /memory or /hooks, are no longer
  listed.
- **Side topics move to a new chat.** When a chat that orchestrates drifts into a separate topic that
  needs its own long back-and-forth, the agent can offer to continue it elsewhere: a card in the chat
  shows why and what it would send, and Open new chat starts a chat in the same folder next to this
  one (in the grid or as a split) with that brief as its first message, so the original keeps its
  context. Keep it here dismisses the offer.
- **Rename chats.** Double-click a chat's title to rename it; renaming a chat pane from the sidebar
  renames the conversation too.
- **Find in a chat.** Ctrl+F (or the search button in the chat header) opens a find bar that
  highlights every match in the conversation, with Enter and Shift+Enter to move between them.
- **Images and videos in chat.** Images in replies, image attachments and images an agent reads
  or writes show as previews that open full size in a viewer (click to zoom, Esc to close); images
  from the web wait for a click before they load. YouTube, Vimeo and Loom links in a message get a
  player card that plays in place. Links in your own messages are clickable, and a Jump to latest
  button appears when you scroll up in a conversation.
- **Chat panes in the grid.** New session gets a Chat option under Open as: pick Claude or Codex and
  the conversation opens as a pane in the grid you are on, next to terminals and shells, and shows up
  in the projects sidebar with its title, a working indicator and a dot while it waits for your answer.
  The history button in a chat pane lists the project's conversations with search and a New
  conversation row; picking one switches that pane to it.
  Chat panes have the same drag handle as terminals to reorder them in the grid and no longer repeat
  the project name in their header.
  Ctrl+N opens a chat in the visible grid without the dialog, and Ctrl+Shift+D duplicates the focused
  session (same type, agent, folder and grid). The dialog drops the planner Goal field and the duplicate
  folder path field and keeps Grid under Advanced (defaulting to the grid you are on); "always start unrestricted", "always route" and the runtime profile moved to
  Preferences > Terminal > New sessions.
- **Orchestration at a glance.** When an agent delegates through Alethe's MCP tools, its terminal or
  chat shows a worker count (done/total, with a spinner while any runs and a highlight when one waits
  on you) in the sidebar row and the pane top bar, and a chat shows an Orchestration card above the
  input. Clicking any of them opens the Agents panel on the right scoped to that session. In chat,
  Alethe tool calls and skills read as "Alethe delegate", "Alethe check" and the skill name instead of
  raw MCP names.
- **Live orchestration card in chat.** When a chat delegates, the call turns into a card that lists
  each worker with its status, what it is doing right now, and its result once settled, without
  opening anything. A Diagram button expands a map of your prompt, the lead agent, the wave of workers
  (agent, model, read-only or worktree), their results and the final report, colored by status, in
  a Professional, Sketch (hand-drawn) or Explained style that is remembered. Follow-up "check" and
  "status" calls fold into the card as a count. Claude chats now also report their own subagents and
  tool use to the orchestration board, like a Claude terminal does.
- **Simple mode for Playbooks.** Preferences > Playbooks opens in a Simple mode: the strategy list and
  the same flow canvas, with a side panel for how much to spend (Base, Savings or Aggressive), quota
  limits and a one-line summary of what that means. Clicking a step picks its tier and read-only in
  place. Advanced keeps the full editor (blocks palette, routing, providers, simulation, YAML), and
  the choice is remembered.
- **Demo projects (dev builds).** The main menu in dev builds can add three demo groups with projects
  that mix logos and folder icons, grids, shells, WSL, several agents, multi-tab and disabled terminals,
  chat panes and earlier chats, to check the sidebar and workspace with realistic data.
- **Softer chrome.** The title bar keeps one light bottom line and the sidebars one light edge; its
  other separators go away, the active tab is a plain fill, and the RAM, profile and sync pills are
  borderless (RAM pressure now colors the text). Panes and project containers drop their outlines (including the colored top line) and
  the blue focus ring for a very faint outline on each pane; pane and chat headers lose their bottom
  rule, and the chat input is a filled box without a border or shadow. The sidebar footer drops its
  dividers, the player and account rows are more compact, and the sidebar toolbar uses even spacing
  with no bordered active button. Agent usage percentages stay in the
  title bar.
- **Leaner AI terminal top bar.** Recent chats, Continue in chat, Handoff, Open orchestration, VS Code,
  Restart, Pin top bar and the tabs lane moved into a "More" menu; focus, minimize and delete stay,
  and a suggested handoff still shows its button.
- **One list for chats and terminals.** The Chat tab is gone: chats live in the projects sidebar next to
  terminals and shells, in the same tree with groups, logos, drag and drop, and menus. The new Sessions
  rows add a second line with type, agent or model and state (running, waiting for you or reply ready),
  and the top bar becomes one row of icons plus "New Agent". Grids show as folders, and dragging a chat
  or terminal onto a grid moves it there (onto the project moves it back to the default grid). Earlier
  chats that are not open in any grid sit under each project and reopen as a pane. Preferences >
  Appearance > Projects list switches between Sessions and the previous
  one-line Minimal rows. Choosing chat in onboarding now opens a chat pane.
- **Chat mode.** A new Chat tab in the sidebar opens a conversation view on top of the Claude Code or
  Codex CLI you are already signed into, with no API key. In the input, pick the agent (only before the
  first message), a registered project (or no project, which runs in a temporary folder), a model (the
  list comes from your account: the Claude models your plan offers or the Codex models) and a permission mode,
  then talk in bubbles. Attach files with the clip, by pasting an image or by dragging them onto the
  chat; images go to the agent as images and other files as paths it reads. Continue any chat in the
  other agent from the header, which opens a new chat carrying a summary of
  this one, and the chat offers it on its own when the agent nears or hits its usage limit: replies stream in as they
  are written, thinking and tool calls collapse into compact steps you can expand, and Esc or the stop
  button interrupts the turn. The list groups conversations by project, with the project you are on
  at the top and a live dot on the ones still answering, and reopening a conversation after a restart resumes the same Claude session. Split the
  chat into up to three resizable conversations (side by side, or stacked when the window is too
  narrow, each one adapting its layout to its size), switch between reading width and full
  width, continue a Claude or Codex terminal session in the chat (the chat button on the pane header,
  "Continue in chat" in the terminal's menu in the projects sidebar, or the recent sessions under a
  new conversation, all of which bring the history along), and send a chat back to a terminal pane
  that resumes the same session. Onboarding gains a step that presents terminals and chat, how a
  conversation moves between them, and where Alethe opens. Typing / in the input lists the slash
  commands and skills your Claude Code has (read from the CLI itself, with descriptions and
  argument hints) plus chat commands to start a new conversation, open the folder in VS Code or the
  file explorer, or move the chat to a terminal; the header also opens the folder in VS Code. A tools
  button in the chat header opens a Chat tab in the right sidebar with the focused conversation's
  commands and skills (searchable, a click puts it in the input), its MCP servers with live status
  and a shortcut to manage them, the subagents Claude Code can call, and a way into the orchestration
  workers panel. A microphone button in the input dictates with the local speech model you already
  downloaded (click again to transcribe, Esc to cancel), with a level ring while it listens and a
  shortcut to the voice settings when no model is ready. An effort menu next to the model sets how hard the
  agent thinks, listing only the levels that model supports (Claude: low to max; Codex: its own
  reasoning levels). A Claude chat starts with the same MCP servers a Claude terminal gets
  (orchestration, Playwright, AI memory, Graphify, each when it is on), so it can delegate work to
  workers like a planner terminal; the chat tools panel lists that chat's workers with live status,
  or offers to turn orchestration on. Codex chats get the same: they register as planners through the
  project's Codex config (in a git repository) and can delegate too, and typing / lists your Codex
  skills, inserting $skill and sending it to Codex as a skill. Your messages can be copied or brought back
  into the input to edit and send again, the last reply has a button to send the last message
  again, the header exports the conversation as Markdown, and the list search also matches what was
  said in each conversation, not only its title. Typing @ in the input suggests the project's files (what git
  tracks, or a scan that skips dependency and build folders), ranked by name, and inserts the path. While
  the agent is answering you can keep writing: Enter queues the message (attachments included), the
  queue shows above the input with a way to drop each one, and it is sent in order as each reply
  ends, holding after you stop a reply. A small ring in the input shows how full the conversation's
  context is (tokens used of the model's window, read from Claude Code and Codex), turns amber past
  80%, and on Claude a click compacts the conversation. Chats now ask before acting: a new "Ask first" mode, and
  anything the current mode does not allow on its own (such as a command in "Accept edits"), shows a
  permission card with the command or file and Allow, Allow for this chat, or Deny, for Claude Code
  and Codex alike. A finished reply or a permission request notifies you when you are not looking at
  that chat. When the agent asks you something, the chat shows its question with clickable options
  (several at once when it allows it, or your own answer) and sends your choice back; a finished plan
  shows in full with Approve and accept edits, Approve and ask before edits, or Keep planning, and the
  mode in the input follows the agent. Denying can carry a note telling the agent what to do instead,
  and an edit waiting for permission previews its diff. Edits show their changes as a diff with line
  numbers (Claude Code and Codex alike), commands show what ran with their output and exit code, file
  steps open the file in VS Code, and subagent work nests under its Agent step with a live view of
  what it is doing, even when it runs in the background after the reply. The agent's task list
  (Claude Code tasks or the Codex plan) stays pinned above the input while it works. Tools appear as
  soon as the agent starts writing them, thinking can be read while it streams, connection retries
  and context compaction show in the conversation, replies show their cost when Claude Code reports
  one, a run that hits the turn limit says so, real failures are no longer shown as stopped, and a
  sign-in error offers to open the agent in a terminal to sign in. In the input, Up and Down walk
  through the messages you sent, Shift+Tab cycles the permission mode, and /clear starts a new
  conversation; switching a Claude chat's mode or model applies right away without restarting it.
  Any message you sent can rewind the conversation to that point, putting the message back in the
  input (Claude Code forks the session there; Codex reverts its thread history; files are not
  restored).

### Changed

Blocked-agent dots now breathe by scaling and fading the dot itself instead of growing a box-shadow halo, and focus-mode panes drop their backdrop blur for a more opaque background, so neither repaints the window on every frame on Windows.
- A chat's orchestration cards and its tools panel re-render only when one of their own workers changes, not on every orchestrator board push.
- On Windows, minimizing Alethe asks the web view to use as little memory as it can, and restoring
  the window sets it back to normal. Nothing changes on screen. Deleting a chat now also drops its
  pending approvals and queued messages, and a closed terminal no longer leaves its size behind.
- The overlay watcher that hides native surfaces under dialogs and menus scans the document only for DOM changes that can add or remove an overlay, not for every terminal row a DOM-rendered terminal rewrites.
- Saving projects skips rewriting projects.json and the external todo file when their content is unchanged, the active profile's directory is resolved once per profile change instead of on every call, and the title bar's 2-second remote control check no longer runs on the window thread.
- The resource sampler measures only Alethe's own process tree every 5 seconds instead of reading memory and CPU for every process on the machine; on Windows the tree comes from one Toolhelp snapshot, and closing a terminal finds its child processes the same way.
- Terminal and chat panes and sidebar rows no longer re-render on every orchestrator board push; each reads only its own planner's worker counts.
- On Windows, the programs Alethe starts in the background (git, gh, where, wsl, node and others) no longer flash a console window on screen. The git calls behind agent handoffs were the ones still missing the hidden-window flag.
- Busy-agent spinners, orchestrator edges and the Home background cost less to animate: spinner glows no longer redraw each step, dashed edges move in small steps instead of every frame, and the Home effect holds still while another app has focus.
- Reading git status spawns one git process instead of four, and the git panel and file explorer poll every 15 s instead of every 3 s while another app has focus.
- Hidden terminals report their output to the window once a second instead of every 450 ms, with a 4 KB tail instead of 8 KB, so many busy background agents queue fewer scripts on the Windows UI thread.
- Claude agents no longer wait on the window after each tool call: Alethe now answers a tool hook
  before passing it to the window, so a window busy drawing other terminals no longer holds every
  agent's next step.
- Terminals in background workspace tabs that keep streaming no longer make the window restyle and
  relayout their hidden screens on every write, and terminal text no longer runs the app's color
  fade on each repaint. Several agents printing in other tabs now cost far less on the tab you are
  using.
- Terminals get their fast renderer back after the PC sleeps, the screen locks or the graphics driver
  resets. Windows drops every terminal's GPU context at once in those moments; a terminal used to
  retry once and then stay on the much slower fallback renderer for the rest of the session. It now
  retries after 1, 5 and 30 seconds, starts over when a context had lived a while, and tries again
  whenever the window gets focus.
- The window no longer freezes while a new Claude, Codex or OpenCode terminal sets up its hooks,
  MCP and AI memory configuration, while a paste reads the clipboard (images included), or while
  sync, Tailscale, plan and memory status checks read the disk or start a helper program. These
  ran on the thread that handles scrolling, clicks and tab switches, so opening a project with
  several agents on Windows could stall the window for seconds.
- When the computer runs low on memory (under 1 GB free), terminals that are out of sight drop their
  output buffer right away instead of 5 minutes after they were hidden. Showing one rebuilds it from
  the saved output, as it already did after 5 minutes.
- Opening a long Claude session in the chat no longer loads the whole transcript into memory first:
  only the newest 4000 messages, the ones the chat shows, are kept while reading. Saving and loading
  the chat history checks the file without building a second full copy of it in memory, and a
  hidden terminal that printed more than 1 MB gives that buffer back instead of holding it.
- Each terminal keeps less of its output in memory: 1 MB of recent output instead of up to 8 MB
  (the 4 MB ring grew to twice its size once full), so 20 open terminals hold about 140 MB less.
  Panes and remote viewers still replay the same last 512 KB, and the full history stays on disk.
  If the disk stalls, the output waiting to be written is capped at 1 MB per terminal instead of
  growing until the disk catches up.
- Watching for new Codex sessions no longer lists and remembers every rollout Codex ever wrote at
  startup: only the last few days of rollout folders are listed, and writes to older ones (a
  resumed session) are ignored as before.
- Usage time tracking reads its file once and writes it at most once a minute (and on exit), instead
  of reading and rewriting the whole history every 30 seconds. A Cloud sync pull or backup import
  that replaces the file is picked up, with the last minute of tracked time kept on top of it.
- The activity heatmap opens faster after a long working day: a Claude conversation that grew since
  the last look is read from where that look stopped instead of from its first line.
- The token cost shown for Claude and Codex sessions takes less work to keep current: transcript
  lines that cannot hold token counts are skipped without being parsed, opening many old transcripts
  no longer makes the live sessions' costs be recounted from the start, and the OpenCode database
  location is looked up once instead of starting the `opencode` command on every refresh.
- Busy agents weigh less on the window: when a hook reports a tool result, a result larger than
  16 KB (a whole file read or long command output) is cut down before it reaches the window instead
  of being passed on whole, and the app's event log keeps its file open instead of reopening it for
  every line.
- Smoother terminals while an agent works: the pulsing "working" dot in a terminal's header no
  longer repaints the header on every animation frame, so many busy panes cost less to draw.
- Faster startup: the Portuguese and Chinese translations load only when one of them is the app
  language, instead of both shipping with every launch (about 510 KB less script to parse at
  startup). Picking a language in Preferences switches as soon as its translation has loaded.
- Faster startup: dialogs (new project, edit project, MCP manager, onboarding and the rest) load the
  first time you open them instead of with the app, which cuts the code the app parses at launch by
  about 190 KB of script and 110 KB of styles. Opening or closing a dialog no longer re-renders the
  whole window.
- **Terminals stay responsive when the PC is busy.** Output from every terminal now shares one
  per-frame budget that shrinks while frames run late, serves the pane you are typing in first and
  steps aside for a moment whenever you scroll, click or type. Scrolling and switching tabs no longer
  wait behind several agents printing at once, on Windows and on Linux.
- The window no longer freezes while the merge gate runs a project's validation commands, while a
  merge is analyzed, or while git is asked about a worktree's planning state and audit history. The
  9router status check moved off the window's thread too. These used to run on the same thread that
  handles scrolling, clicks and tab switches, so a slow `npm test` or a slow `git` on a busy PC
  froze the whole app until it finished.
- The file explorer and the Git panel no longer queue `git status` behind each other when a repository
  is slow to answer. Both refresh every few seconds; while one read is still running, the next one
  now waits for it and uses its result instead of starting more git processes on a PC that is
  already busy.
- A terminal tab left out of sight for five minutes now gives back the memory of its scrollback, often 8 to 15 MB for a long agent session, and rebuilds its screen from the saved history when you open it again.
- A resumed Codex terminal stops checking its output for a busy-session error once Codex has been running for 15 seconds, instead of re-reading the last 8 KB of output on every update for the rest of the session.
- Typing and busy output in a terminal no longer make the window recompute its layout on every keystroke and every frame just to keep the pane from scrolling sideways.
- Terminal output now reaches the window as raw bytes on a channel per terminal instead of as JSON text, so busy agent screens with many color codes send up to three times less data and the window spends less time unpacking it.
- Switching tabs and showing or hiding terminals no longer queues on the window's main thread: the
  small terminal commands behind them run in the background, and a late visibility report can no
  longer undo a newer show or hide.
- Linux: a terminal that runs one command and ends, such as an agent install, now waits for that
  command to exit instead of checking on it four times a second, and reports the end right away.
- **Appearance settings, redone.** One live preview at the top, drawn with the chosen theme, terminal
  palette, style and sidebar layout over your own projects, groups and sessions, replaces the
  per-option mockups. Themes and terminal palettes are picked from miniatures in their real
  colors, layout and window options are compact rows, and the page header in Settings is
  centered.
- Markdown and file panes use the same top bar as terminals: icon and name on the left, then
  focus, a ⋯ menu (refresh, copy source, edit, open folder), minimize, and close.
- Linux: closing a terminal or an agent that started many child processes is quicker, since each
  process is now ended directly instead of through a separate `kill` command per process.
- Restoring a workspace with many terminals is lighter on Windows and Linux: the list of running
  terminals kept for crash recovery is written once per burst of changes instead of once per
  terminal, where each write scanned every process on the system.
- Lower CPU use from the memory sampler on Windows and Linux: each process behind a terminal is
  measured once per five-second sample instead of twice.
- The window stays responsive while the memory sample is read, most noticeably right after launch:
  reading it no longer runs on the window's main thread on Windows and Linux, and a terminal's
  visibility change is logged without holding up keystrokes in other terminals.
- Windows: at 100 % window opacity the main window is no longer drawn as a translucent (layered)
  window, which cost an extra copy of every frame; lowering the opacity works as before.
- Terminal scrollback is written through one open file per terminal; queued writes to the same file are merged, the queue is bounded so a slow disk no longer grows memory without limit, and compaction reads only the tail and replaces the file atomically.
- Restoring many terminals at once no longer holds up typing in the others: a terminal's saved output
  is copied without blocking the rest, and only the part that is shown is read from disk.
- Lower CPU and memory use with hidden terminals: a terminal you are not looking at sends the app at
  most its last 8 KB of output per update instead of up to 256 KB.
- Lower CPU and disk use with Claude sessions: a pane's title and the session history list no longer
  re-read whole Claude transcripts each time. Each transcript is read once and then only from where
  the last read stopped, and a title lookup stops at the title.
- Lower CPU use with OpenCode and Antigravity panes: a new pane no longer runs the agent's CLI every
  15 seconds for as long as it is open to find its conversation. It looks for about two and a half
  minutes, not while the pane is hidden, and again for a short while after you send a prompt. The GSD
  Sync activity view stops refreshing while the window is hidden.
- Lower CPU and disk use with Codex sessions: Alethe remembers which session each Codex transcript
  belongs to instead of opening and parsing every file under `~/.codex/sessions` on each launch check,
  pane title refresh and cost update.
- Terminals feel quicker to type in: a keystroke echo or a short reply now shows at once instead of
  after a fixed 16 ms wait, while busy output is still batched.
- Lower CPU use with many terminals streaming: each terminal works out where its scrollback file
  lives once (and again after a profile switch) instead of on every save.
- Lower CPU use with many terminals streaming: terminal output no longer refreshes app-wide state
  several times a second, so the rest of the window stops re-checking itself on every output event.
- Lower CPU use with many workers delegated: the orchestration board, the agents panel and worker
  panes now get at most about five updates a second from the delegation core, instead of a full
  refresh of every job on each worker event.
- Terminals on screen get the faster WebGL renderer first: panes kept alive in a hidden tab no longer
  hold one of the eight WebGL slots, a pane that found them all taken gets one as soon as one frees,
  a lost WebGL context is tried again once, and switching away and back within three seconds keeps
  the renderer instead of rebuilding it.
- **Lighter project sidebar.** Groups are rows with a stack icon, like projects, without the rule
  line, box or guide line; what is inside a group is just indented. Groups and ungrouped projects can
  be dragged into any order, so a group can sit between projects. The column of chevrons is gone: a
  row's icon turns into its expand toggle on hover, and a collapsed group or project shows how many
  items it holds. In the Sessions layout each chat or terminal takes one line with its title and a
  slightly larger agent logo; running, waiting for you and reply ready show only as the icon on the
  right. Codex terminals now show their first prompt as the title, as Claude terminals show
  their summary, instead of the project's AGENTS.md instructions.
- Chat, new session dialog, onboarding and the agents panel use neutral colors: hover and selected
  rows, the send button, links and focus borders no longer take the theme's accent (which is purple,
  blue or gold in several themes), banners sit on a plain surface, the Router9 toggle no longer looks
  like a warning, and amber stays for what needs you (unrestricted or admin sessions, blocked
  workers, find matches).
- Chat: the offer to continue in a new chat no longer asks for permission first and shows below the
  reply once it ends as a suggested fork: the agent's note on why, how much context it saves (this
  chat's tokens against the brief's), and "Start a frontend agent in another chat" with the agent's
  logo, Keep here and Open beside; once answered it stays as a divider linking to the new chat; permission cards drop the yellow fill for the
  same neutral card and light primary button as questions.
- Continue in chat on a Claude or Codex terminal opens the conversation as a new chat pane next to
  the terminal, in the same grid, instead of switching to the chat view and replacing the chat shown
  there. A chat question card now reads like a form: who is waiting and for how long, the question
  set as tabs with a step count, check boxes or radio buttons per option, and Back, Next and Send.
- Chat: the offer to continue in a new chat is a single compact step (Open, Keep here, and the brief
  behind a chevron), and the thinking indicator is a plain line with a spinner instead of a boxed step.
- A chat question from the agent is a compact card like Claude Code's: one question per page with
  tabs on top (a check on each answered one) and a Review page when there are several, numbered
  options with the description beside the label, and key hints drawn as keys (1-9 to pick, the arrows
  to switch question, Enter to send). A single question is sent as soon as you pick an option.
- Settings opens, switches pages, and searches more responsively, with compact sidebar rows without subtitles and aligned header and page spacing.

- Chat rows in the projects sidebar show the agent's logo (Claude or Codex) with a small outlined white
  chat mark, instead of a chat bubble tinted in the agent's color.
- Agent cost tracking on the orchestration board and the Agents panel no longer re-reads the whole
  Claude or Codex transcript on every refresh: only new lines are parsed, and a Codex session's file
  is remembered instead of searched for again, lowering CPU and disk use in long sessions.
- Installing ai-memory or a catalog plugin, and starting the browser session, no longer stall other
  app requests while they run.
- Clicking inside a pane you are already working in no longer rewrites the project list and
  schedules a save each time: a pane is marked as used again only after 30 seconds, or when another
  pane was used in between.
- Lower CPU use with many terminals open: panes share one watch on which terminals are on screen,
  and it only re-checks when the workspace view, the panes shown or the focused pane change, instead
  of on any change to app state.
- Dragging files over the window and agent hook events cost less with many panes open: chat panes,
  the side panel and the agents board share one listener for each, and the element under the
  pointer is looked up once per drag event instead of once per pane.
- The orchestration board and the agents panel keep the 200 most recently finished subagents and
  background shells; older finished ones are dropped so long sessions no longer grow memory without
  limit. Running agents, teammates and the selected node always stay.
- Lower CPU and disk use on the orchestration board and the agents panel: a finished subagent's
  cost is read for a few more seconds and then no longer every 4 seconds for as long as the board
  is open.

### Removed

- The faint Alethe mark behind the empty workspace.
- The projects sidebar no longer lists earlier chats under each project; reopen them from a chat
  pane's history button.
- The leftover "Agent Planning" title-bar tab from the retired agent canvas.
- The pane count next to each workspace tab in the title bar.

### Fixed

- Starting the app no longer checks every agent CLI on the machine before your workspace loads.
  The first-launch setup ran its agent detection (finding each CLI, asking its version and looking
  up the latest release) on every launch, even after setup was done.
- Settings no longer freezes the app while a page checks its integrations: the Tailscale, git,
  9router, ai-memory, keyring and plugin-folder checks behind Integrations, AI Memory, Remote
  Control, Multi-Agent and Plugins now run off the window thread. Opening Settings on the Voice
  page without a voice plugin shows Account instead of a blank page, a search result that cannot
  be found stops waiting after two seconds, and dragging the window opacity slider no longer
  redraws the whole app.
- Agent terminals are watched by one completion monitor instead of two, and text that plugins type
  into an agent now reaches the monitor that sends the "agent finished" notification.
- The post-merge health check no longer crashes when the server's output has an accented or other
  multi-byte character where the kept output is trimmed.
- Chat in narrow or short panes: approval and plan buttons wrap instead of spilling out, the input
  toolbar wraps instead of squeezing its menus, menus and the history list stay inside the pane, the
  find bar no longer shifts the conversation, secondary header buttons step aside below 440px (their
  commands remain), tall pieces such as diffs, plans and the input cap themselves to the pane height
  so the input and buttons stay reachable, and menus on the new-chat screen open downward. A question
  from the agent no longer takes keyboard focus from another pane, and Enter on its buttons presses
  the button. In the projects sidebar, a row's second line starts with "waiting for you" or "reply
  ready" so a narrow sidebar does not cut it off.
- Chat: the / and @ suggestion lists fit inside short panes instead of running off the top (which hid
  the best matches), and long entries are cut with an ellipsis instead of adding a sideways scroll.
- Claude terminal and chat titles no longer show Claude Code's internal wrappers such as
  `<local-command-caveat>`: a session that starts with a slash command is named after the command, and
  command output or caveats are skipped to find the first real prompt.
- Chat: the orchestration card header, the "continued in a terminal" note and the usage-limit banner
  wrap in narrow panes instead of overflowing or squeezing their button.
- Chat: messages from earlier days show their date next to the time; an attached image too big for the
  agent's 5 MB limit once encoded is sent as a file path instead of failing the turn, and previews of
  images up to 15 MB load; unsent text and attachments stay with their conversation when a pane
  switches to another one and come back when you return.
- Chat: renaming a chat row in the projects sidebar now renames the conversation it shows; Shift+Tab
  in the chat input only cycles the permission mode when the input is empty, so it can move focus back
  again; streaming a very large file edit no longer slows the window; rewinding a Codex chat waits for
  Codex to confirm and shows an error instead of leaving the history out of sync.
- Chat: sending, stopping and reading images no longer block the window, and one chat that stops
  reading its input no longer stalls the others; a chat that no pane shows and that sat idle for three
  minutes stops its agent process (the next message resumes the session); errors such as a missing
  folder, a stopped agent or an exit code show as translated messages instead of internal codes; a
  chat that continued in a terminal no longer sends until you choose Continue here, so the two cannot
  write to the same session at once.
- Chat: changing a chat's effort or permission mode no longer leaves the new agent process running
  unseen when the old one exits; Stop during a chat's first seconds really stops the turn; an
  unreadable `chats.json` is set aside instead of being overwritten; approval cards no longer take
  keyboard focus, so Enter cannot approve by accident, and show the arguments of MCP tools; pasting
  from Office apps pastes the text instead of a picture; pasted files over 25 MB are refused with a
  message; dictation no longer leaves the microphone on when the input moves; long replies are saved
  while they stream.
- Memory no longer creeps up over long sessions with many delegated workers: the orchestration
  board keeps the last 200 finished workers (older ones drop off, as with "Clear finished"), a
  worker's diff is capped at 512 KB, and only the 32 most recent finished workers keep theirs.
- Remote control: a paired phone that stops reading no longer makes Alethe buffer terminal output
  without limit. Past a bounded queue the connection closes and the phone reconnects with the
  scrollback.
- Terminals hand their GPU memory back as soon as they leave the screen instead of waiting for the
  browser to collect it, so switching tabs for hours no longer piles up WebGL contexts.
- Closing a terminal frees everything Alethe kept for it: its subagents and their costs on the
  agents board, plugin sessions, process-tree entries and job handles, its temporary hook settings
  files and its voice targeting.
- Terminals that exit on their own or fail to start no longer leave their process IDs in the crash
  recovery list, so a later launch can no longer end an unrelated process that reused one of them.
- Closing a browser pane, changing its URL while it loads, or opening it again no longer leaves a
  hidden browser tab running; a pane closes the tab it opened even when it was showing an agent's
  tab, disconnects from tabs it stops showing, and keeps updating after a burst of activity.
- Chat keeps the file list of the 4 most recently used folders instead of every folder opened, and
  a chat whose process ends is removed from memory.
- The Codex session index holds at most 4096 sessions and forgets deleted ones.
- A terminal pane closed while it is still starting no longer leaves a completion monitor behind,
  the title bar no longer subscribes to window focus again on every update, and toggling remote
  control quickly no longer leaves its listeners registered.
- Stopping the Agent Sandbox and removing an orchestrator shell release their terminal records, and
  shells started by agents no longer leave leftovers when they fail to start or are stopped.
- Finished tasks are no longer kept after they leave `task.md`, and a completed task is no longer
  marked as failed about 40 minutes later.
- Linux: opening a folder, link, log file or VS Code from Alethe no longer leaves dead processes
  behind.
- The voice model search drops expired searches and keeps at most 64, and Spotify sign-in stops
  waiting after 5 minutes when the browser never returns instead of blocking later attempts.

## [1.7.7] — 2026-12-08

### Removed

- macOS builds are no longer produced from this repository; the native macOS app is
  [Alethe for macOS](https://github.com/Kc1t/alethe-agents-mac).
- The unreachable experimental agent canvas view and its token HUD were removed.

### Changed

- The Agents sidebar panel is simpler to scan: each worker shows its agent's logo with a status
  badge, the status and model on one line, and long-finished workers no longer show a runaway
  elapsed time.
- Terminals render with the GPU (WebGL) on up to 8 visible panes at once, falling back to the
  regular renderer when WebGL is unavailable or its context is lost, so heavy agent output scrolls
  smoothly. Resizing a pane no longer repaints terminals whose size did not change.
- The app shell, terminal panes and the orchestration board re-render far less while agents work:
  orchestrator events, terminal output timestamps and elapsed-time counters no longer re-render the
  whole window, and the Agents panel and the board share one job feed and one cost poller, paused
  while the window is hidden.
- Rarely used dialogs load on demand and only mount while open, for a faster first window.
- The diagram renderer (Mermaid) loads only when a document actually contains a diagram, cutting
  the code parsed at startup by about a quarter.
- Overlays and Home cards no longer use full-screen blur effects, and sidebars no longer animate
  their width, which kept the GPU busy on Windows.
- Faster startup on Windows: the orphan-process sweep, CLI shim install, scrollback cleanup and
  OpenCode plugin install run in the background after the window opens, and the shim is only
  rewritten when it changed.
- Lower idle CPU and disk use: one shared process snapshot replaces the duplicated ones, the orphan
  sweeper backs off when there is nothing to sweep, the crash heartbeat is written every 30 seconds,
  usage telemetry writes leave the async runtime, Claude session files are no longer watched for an
  event nothing used, and Claude activity counts are cached per session file.
- Closing a terminal on Windows is faster: when the job object already ended the process tree, no
  extra `taskkill` runs, and remaining processes are ended directly instead of spawning `taskkill`.
- Memory figures in Memory Analytics now report private memory instead of working set.
- The bundled agent library templates are now in English, and their cost badge is translated.

### Added

- Agents panel commands: clear finished agents from the history, resume an interrupted worker,
  restart a finished one, and a per-worker menu (right-click or `⋯`) to open it on the board, copy
  its prompt or id, or stop it.
- Agent settings open in a modal straight from the Agents panel header.

### Fixed

- The "Update available" button installs the update again instead of failing with "not allowed by
  ACL": the app now has permission to download and install the update as separate steps.
- Signing in to Alethe Cloud with GitHub works again: release builds now talk to the live Cloud
  server instead of a domain that no longer pointed at it.
- The memory-pressure manager no longer deadlocks on its first check, so low-memory relief
  (hibernating idle terminals, WebView low-memory mode) works again. It also escalates straight to
  the matching level when memory drops, instead of staying at normal, and runs on the same sampling
  loop as the resource metrics.
- Open PRs, merging a PR and opening a diff no longer freeze the window while `gh` or `git` runs;
  `gh` calls give up after 60 seconds.
- Console windows no longer flash on Windows when listing an agent's models, probing the Node
  toolchain, checking CLI versions, reading OpenCode sessions or running orchestrator git commands.
  Model discovery and version probes now time out instead of hanging on a stuck CLI.
- Error messages from terminals, worktrees, projects and agent cost lookups are now in English.

## [1.7.6] — 2026-12-07

### Fixed

- Title bar on Windows and Linux: minimize, maximize and close no longer get cut off when the
  window is narrow or the right sidebar is closed, and status pills that do not fit hide whole.

## [1.7.5] — 2026-12-01

### Added

- **Workers on screen.** A new orchestration mode (Preferences → Orchestration, the switch in the New session dialog when you pick Orchestration, or the toggle on the
  orchestration board) opens every worker a planner delegates as its own live pane, tiled next to the
  planner so the work fills the screen. Each pane shows the worker's agent, model, playbook phase,
  plan, messages, commands with their exit codes and changed files as they happen, then its report
  and diff; it closes when the planner releases the worker. A session started with the mode on opens just the planner, without the board.
- **Playbooks through the MCP.** Planners can apply the playbooks from Preferences → Playbooks
  without the skill: the new `alethe_playbooks` tool lists them, and `alethe_delegate` takes
  `playbook`, `phase` and `facts` to pick each worker's agent, model, effort, read-only mode and
  worktree from the playbook and the active profile. The board and worker panes show the phase.
- **Voice plugin.** A new plugin in the catalogue, [Voice](https://github.com/Kc1t/alethe-voice),
  brings the voice conversation from #336 by @SrAmaral: talk to an agent tab, hear its progress and
  replies, answer permission prompts by voice, and follow along in the floating HUD. Its settings sit
  under Preferences → Voice.
- **Voice conversation plugin support.** Plugins can submit prompts safely, focus background agent
  tabs, resume conversations on restart, observe agent activity and transcripts, and request permission
  decisions through separate permissions. Voice plugins can enable Claude conversation hooks, track
  speech progress, follow app appearance, and add settings below Preferences → Voice on plugin API 3.
- **Core voice HUD renderer.** The floating voice window displays plugin-published conversation
  state and sends controls back without loading plugins or writing workspace data.

- **Typed plugin voice API.** Plugins can request microphone transcription, speech playback, and
  floating voice HUD access through separate permissions, inspect provider key availability, and
  open Preferences → Voice while the app manages provider credentials.
- **Voice in Preferences.** A new Voice page manages cloud provider API keys, custom speech servers
  and local speech models, with Hugging Face search and downloads you can pause, resume, cancel or
  remove. Keys stay in the system keychain; plugins can only check whether one is set.

- **9router remote gateway.** Preferences → 9router now has a *Remote gateway* mode that routes
  Claude Code and Codex through a hosted 9router-compatible gateway (URL, key, model ids) instead
  of a local install. The key is kept in the system keychain, is never shown again, and only reaches
  the terminals routed through the gateway. The per-terminal *Route through 9router* toggle picks
  gateway or own account when the terminal opens. A checklist marks what is missing, and *Done*
  confirms the setup is saved and routing is live.
- **Agent Voice plugin.** A new plugin in the catalogue (Preferences → Plugins), kept in
  [its own repository](https://github.com/Kc1t/alethe-agent-voice), makes each terminal speak with
  its own Fish Audio voice when an agent finishes a turn: the first sentence or two of its reply, or
  a success or failure line when a shell exits. Voices queue, a card shows who is speaking, and with
  Reply by voice on, the terminal that just spoke listens for a few seconds and types the reply it
  hears, transcribed on this computer. The Fish Audio key lives in the system keychain and requests
  go through the app backend; the plugin can set or clear the key but never reads it.
- **Plugin API 3.** Plugins can follow every running terminal tab, including background ones: its
  status, its output and its exit, and type into that exact tab. Reading terminal output is a new
  permission, *Read what your terminals print*, named in the trust dialog. Plugins can also show the
  app's own agent names, colors, icons and dropdowns, read the app language, and receive results a
  host command streams back. Text a plugin types into an agent, including Jev's, now counts as a
  prompt the same way typing it does, so the agent shows as working and its completion is detected.
- **Tutorials in Preferences.** A new Tutorials page plays the videos that show Alethe in real work
  inside Settings, one at a time, with a link to open each on YouTube and to the channel.
- **Playbooks editor in Preferences.** A new Playbooks page shows every orchestration playbook as a
  canvas of blocks: the planner, each decision, the role and model each step runs on with its list
  price, the fallbacks when a provider runs low, and the escalation when a check fails. Drag workers,
  your own steps, checks and conditions from the block palette, connect their ports, and drop a
  condition on a worker to give it a model rule. Conditions cover the task, quota (a provider low, a
  window past a percent, quota that would be lost, every provider low) and cost (budget low, the
  model's price per million tokens, the spend so far). Pick a task, check result, budget and spend to
  light the path that would run, switch between the base, savings and aggressive profiles, and see
  Claude and Codex quota read live. Create, duplicate or delete playbooks; a shape the skill cannot
  run is outlined with what to fix, and saving writes `alethe-playbooks.yaml`, the file the
  orchestration skill plans with.
- **Official skills, always listed and installable into a project.** The Skills window lists Alethe's
  official skills even after they are installed, with their version and a link to their source. A
  project's MCP & skills tab installs, updates, or removes them inside the repository, where Claude
  Code reads `.claude/skills` and Codex reads `.agents/skills`, so they travel with the project.
- **Minimize a terminal instead of deleting it.** The terminal header gets a minimize button, and
  the sidebar context menu gets a matching option, that hides the pane while keeping its process
  running in the background. Clicking the terminal in the sidebar reopens it.
- **Close tabs with the middle mouse button.** Terminal sub-tabs and workspace tabs in the title
  bar now close on a middle-click, matching browser tab-strip convention.
- **Start agents and follow orchestration from your phone.** Remote control can now start a Claude
  Code or Codex terminal in any project from the paired device; the desktop opens it already shared
  and the phone jumps into the chat. The phone also lists the orchestrator workers of shared projects
  with their task, status, time, and cost, and says when one is waiting for approval on the desktop.
  Read-only devices cannot start agents.
- **Leftover processes in Memory analytics.** Dev servers and runtimes still running after the
  terminal that started them closed (Node, Python, shells, agent CLIs) are listed with how long they
  have been running, when they started, their folder, and their memory, each with an End button and
  an End all action.
- **Alethe Cloud sync that merges instead of overwriting.** A single Sync now button replaces Upload
  and Download. Edits made on different machines are merged. The cloud carries preferences (now including custom agents and orchestration
  settings), plugin state, project settings, and the account's MCP servers and skills. At startup,
  Alethe says when another device changed something and offers to sync.
- **MCP servers and skills saved per account and per project.** Save the current setup from Accounts
  (global MCP servers and skills) or from a project's new **MCP & skills** tab, and the list travels
  with sync. On another machine Alethe shows what is installed and what is missing, and installs the
  missing items in one click. Secret env and header values are never stored and are asked for again
  on install; only skills bundled with Alethe install automatically.
- **Project settings travel with sync.** Name, color, validation and health-check commands, merge and
  worktree options, and linked MCP servers sync without terminals or layout. Projects are matched by
  id, Git remote (detected automatically), or folder.
- **Projects by computer.** Each computer keeps its own list of projects and its own folder for each
  one. Sync → Projects by computer shows which computers have each project and where; a project from
  another computer is added here only when you choose, using its folder if it exists or one you pick.
  Removing a project removes it from this computer only, and it leaves your account when no computer
  has it anymore. A computer you no longer use can be forgotten.
- **Per-computer project settings.** The Agents and MCP & skills tabs of a project have an Only on
  this computer switch that keeps that tab's settings off sync; turning it off asks whether to use
  the shared version or share this one.
- **Devices, history, and account controls in Sync.** See the devices signed in to your account and
  sign any of them out, restore an earlier version of settings, projects, or MCP servers and skills,
  and download or delete everything stored in your Alethe Cloud account.
- **Supporter plan.** An optional monthly or yearly subscription, sold through Polar, that turns on
  automatic background sync and keeps 30 days of version history. Alethe itself stays free and open
  source.
- **Settings file export and import.** Sync → File saves preferences, project settings, and the MCP
  setup to a `.alethe` file, and imports one after showing what will change. No account is needed and
  secrets are never included.
- **Orchestration setup guidance and strategy preview.** The bundled skill now walks through
  provider and strategy choices, asks about additional CLIs and routing tools such as 9router,
  and describes ready-made routes. Preferences shows a diagram of the selected default strategy
  with official provider marks and labeled delegation and traffic arrows. A new SVG renderer
  creates a shareable, dark, top-down architecture preview from the resolved dry-run plan.
- **Strategy playbooks that orchestrate and save.** Before planning, the bundled skill reads a
  playbooks file with eleven presets: plan big, execute small; cascade; scout, then build; advisor
  on call; review gate; and an adaptive Complete flow, among others. Each phase names a role, a
  tier, its model and effort, and conditions such as "when Claude's 5-hour or weekly window runs
  low, use Codex at the same tier". Quota that would otherwise be lost, because a plan ends before
  its weekly reset or a weekly window resets soon with plenty left, goes to the strong tier.
  `orchestrate.py playbook` prints the file in effect, and `playbook --init` creates a copy to edit.
- **Orchestration setup builds your profiles.** Setting up the bundled skill now takes inventory of
  the CLIs, models and routes you actually have, including Antigravity, Kimi, Kiro, Copilot and
  9router, and proposes base, savings and aggressive profiles over the same playbooks. They are
  saved to your playbooks file only after you approve. A custom CLI is added only after its help
  confirms a non-interactive mode, and flags that approve every tool, such as `--trust-all-tools`,
  now need explicit authorization.
- **Orchestration reports.** Ask the bundled orchestration skill what a run did or cost and it
  reports each worker's role, where it ran, how long it took, the tokens and cost its CLI
  reported, what it changed, and what is left to review. It never estimates a number a CLI did
  not report.
- **Orchestration limits the skill enforces.** The bundled skill can cap calls, reported cost and
  reported tokens across every wave of an orchestration, gives Claude workers a hard cost cap, and
  stops Codex and Claude workers from starting subagents. Workers start without MCP servers unless
  they need one, which halved the tokens of a one-line Claude check. Read-only workers that change
  the checkout, blocked workers and failed checks now show up in the report, and marking each
  result used or discarded shows what the spend bought.
- **Administrator shell tabs.** New terminal and new tab dialogs offer a Windows administrator
  option when Shell is selected. Elevated shells stay in the Alethe tab and request UAC approval
  through gsudo or Windows Sudo configured in inline mode.
- **OpenRouter transcriber.** Preferences → Voice now has a Transcriber option: keep the
  on-device model, or send each recording to OpenRouter using the same API key as Jev. Pick
  GPT Audio Mini (fastest, about 1.2 s per command) or Gemini 3.1 Flash Lite (about 1.7 s, more
  precise with technical words). Requests route to the lowest-latency provider. Applies to both the voice pill and
  Ctrl+E dictation; live partial transcripts are skipped in this mode to avoid a paid call every
  poll.
- **Compact voice pill.** The voice command bar is now a small floating pill at the bottom of
  the screen instead of a large centered modal: mic, waveform and status share one rounded bar,
  confirmation details sit in a compact card above it, and a small hint reads "Esc to cancel".
  The pill now has a smaller footprint, fully rounded controls, a gentle entrance and idle
  animation, and animated processing dots. It fits its contents, with a travelling border highlight
  and rounded confirmation card, and respects reduced motion.
  Commands are voice-only; the API key is configured in voice dictation preferences.
  Rounded voice surfaces are preserved in the Clean visual style.
  Opening the voice pill no longer shows an automatic microphone focus ring.
  Voice launch counts now honor the first-agent quantity for bare terminal requests, and
  distinguish two terminals from three; speech recognition also biases common launch phrases.
- **Voice focus flash and ordinals.** Focusing a pane by voice ("open terminal three", "show
  agent one") now flashes the target pane so it is obvious what gained focus.
- **Continuous listening mode.** A new toggle in the voice pill keeps the microphone live between
  commands until the bar is closed; each finished command re-arms the mic automatically.
- **Voice success toast.** Commands that run now confirm with an ephemeral toast, matching the
  existing failure toast.

- **OpenRouter credit usage.** OpenRouter joins the AI usage panel, the topbar and the usage
  reading switches (off until turned on). With the OpenRouter API key from voice it shows that
  key's spend today, this week and this month, its limit and the budget that blocks it first. An
  optional management key, checked with OpenRouter and kept in the system keychain, adds the
  account balance (credits bought, used and left), 30-day activity and the most expensive models.
  The card leads with the percentage used of the tightest cap and estimates how many days the
  balance lasts at the last week's pace; the topbar pill shows the dollars left. Alethe warns once
  at 80% used or 3 days left, again at 95% or 1 day left, and when the balance is used up, with a
  system notification while the window is in the background.
- **Cleaner Markdown viewer tabs.** The right-sidebar document tabs now use a compact strip with a
  clearer active state, hidden scrollbar chrome, and a less prominent file path row.
- **Easier hands-free voice sending.** Short Portuguese send phrases such as “manda”, “envia” and
  “pode mandar” now end recording without requiring the less reliable “thanks Jev” phrase.
- Kimi Code is now an option in AI usage details, with independent panel and topbar visibility
  settings. Live five-hour, weekly, and monthly quotas are fetched using the CLI's existing login,
  with token renewal, manual refresh, and automatic polling; unavailable data is never shown as zero.

- **Hands-free voice sending.** A command no longer waits for a keypress: end the
  sentence with a send phrase such as "thanks Jev" or "send it" and it fires as soon as
  the phrase is recognised, and a pause of about two seconds sends by itself. Releasing
  F9 or clicking the stop button still works.
- **The `alethe` command gains `--version`, `--help` and `update`.** `alethe update` installs a
  newer release from the terminal, and refuses while Alethe is open, since installing would close it
  and its terminals. A command installed by an older release shows as outdated in Preferences →
  Integrations until it is reinstalled.
- **Worker cards now show each worker's model and effort**, including whether each value came from
  the planner, a role, a fallback role, or the CLI default.
- **Notifications stay within reach after their toasts disappear.** Open the title-bar bell to
  browse recent notifications and clear the history from any view.
- **AI Memory has its own Preferences page.** Check the service status and control it directly, even
  while the feature is disabled.
- **Claude Code's fullscreen renderer is now a choice, and it starts off.** In fullscreen rendering
  Claude Code draws on the terminal's alternate screen and takes the mouse, so scrolling, selecting
  and searching belong to the agent instead of the pane — on a slow terminal, that is also where a
  fast scroll tears. Alethe launches Claude Code in the classic renderer, the same ground Codex gets,
  and Preferences → Terminal has a *Claude Code fullscreen rendering* switch for anyone who wants the
  fullscreen view back. Existing profiles keep working: the switch starts off, and turning it on
  applies to terminals opened afterwards.

- **Turning on AI Memory now takes you to a working install, and recall actually works.** The switch
  in Preferences → Features grew a panel beneath it: whether ai-memory is there, a button to install
  it — the download checked against the hash the project publishes — and whether it is running, with
  what it has stored. The agents Alethe launches now *record* to that memory and can *recall* it
  through its MCP server, so asking one what happened last week has something to find. The service now
  starts on its own once the feature is on and a binary is installed — on this launch and every one
  after — instead of staying off until someone opens the panel and clicks Start by hand. Start and Stop
  show while they are working, and the panel says when it could not check the store rather than
  showing an empty one. What it records stays on your machine as markdown in a git repository you can
  read without Alethe.

- **Plugins got a marketplace of their own.** Browsing left the settings modal for a window
  built to hold a lot of plugins: search that ignores case and accents, filters by what a
  plugin can do, sorting, and a tab for what you already have beside the one for what you
  could install. A plugin's page explains, in words, what each capability lets it do —
  which is where deciding to trust it belongs. Only the rows on screen are drawn, so a long
  catalogue scrolls as smoothly as a short one. Preferences keeps installing from a folder
  and the plugins' own settings.

- **A plugin can now open its own tab.** A command a plugin contributes to Ctrl+P can reveal
  the plugin's own panel, and a plugin can open a modal it contributed — wherever you moved
  that panel to. Until now only the plugins that ship with Alethe could do this, which meant a
  plugin you installed yourself could draw a panel but never take you to it.

- **Alethe now hands its own engineering rules to the agents it delegates to.** Every delegated task
  carries a general set — verify before you report, write the failing test first, record an
  architecture decision in the same change, never weaken shared CI to make your change pass — and the
  lead agent names the set that matches the work, so a frontend worker gets frontend rules instead of
  database ones. Alethe ships General, Backend and Frontend, written to hold in any language or
  framework; a repository's own conventions always win over them. Edit them, add your own — "Banco de
  Dados", "Pesquisa" — or remove them entirely in Preferences → Multi-Agent & Telemetry, and the
  board shows which set each run was delegated with.

- **Shells the lead agent starts now live on the orchestration board.** Ask it to run your dev
  server or `docker compose up` and it opens a shell Alethe owns: it keeps running when the project
  is off screen or the agent is done, and shows up on the canvas as its own card joined by a line to
  the agent that started it, with stop, restart, run again, open terminal and remove on hover. A
  shell whose agent has closed keeps showing under its own "Shells with no agent" group instead of
  disappearing. Stopping sends Ctrl+C first, so `docker compose up` brings its containers down
  cleanly, and closing the terminal view never stops the service. The agent reads what the shell
  printed to react to it.

- **Worker, subagent and shell details now open in a panel over the board** instead of expanding the
  card in place. Click any node to read its full report, open the diff tab for its complete diff,
  or — for a shell — its live terminal, in colour, that you can type into, all without the canvas
  reflowing around it. The rail's old "Shells" list is gone now that shells live on the canvas.

- **The buttons on a finished worker became instructions you send to the lead agent.** Apply,
  Review and Continue no longer act behind your back: each writes a ready-to-edit message into the
  planner's own terminal, which you review and send yourself. Reword them, add your own, or remove
  ones you don't use, in Preferences → Multi-Agent & Telemetry. If a worker's lead agent is no
  longer open, the panel says so instead of showing buttons that would go nowhere.

- **A worker can now be stopped right from the board**, without asking its lead agent to cancel it
  for you — the same stop control a shell already has.

- **The lead agent now knows it is working inside Alethe from its very first turn.** When it
  connects, Alethe hands it a short briefing: which workers it can delegate to right now, how many
  run at once, and how to collect their reports. It used to find out only by reading a tool's full
  description, by which time it had often already reached for its own subagents instead.

- **The lead agent can now explain Alethe to you.** Ask it how to do something in Alethe — where a
  setting lives, how to start an orchestration, what a shortcut does — and it reads a built-in
  guide to the app before answering, then walks you through the screens instead of guessing. It is
  told never to edit Alethe's own settings files, which the running app would overwrite.

- **Custom agents.** Preferences → Terminal and agents has a Custom agents section where you
  can add your own agent CLIs with an ID, display name, CLI command, optional unrestricted flag,
  accent color and icon. They appear next to the built-ins in the new-terminal and new-tab
  pickers, open a real terminal with the configured command, and persist across restarts. The
  icon can be a built-in preset, a local square `.ico` file (up to 512KB, kept in app data), or
  an `https` image link ending in `.png`, `.jpg` or `.jpeg`.
- **Projects inside WSL.** On Windows, a project or terminal whose folder lives under
  `\\wsl.localhost\<distro>\…` now runs inside that distro: shell tabs open the distro's login
  shell in the right Linux directory, and agent tabs run the CLI installed in the distro, found
  through the account's own login shell so installers that only edit `~/.bashrc` or `~/.zshrc`
  still count. A **WSL** button next to Browse in the New Project and New Terminal dialogs opens
  the folder picker inside a chosen distro, and a pane running in one carries a badge naming it.
  Claude Code, Codex, OpenCode and Antigravity sessions started there are listed and resumed, Git
  actions no longer fail with git's *dubious ownership* error on those repositories, and
  installing a missing agent installs it inside the distro. Graphify and AI memory stay off for
  these panes. The whole integration sits behind **Preferences → Features → WSL integration**, on
  by default; turning it off treats every folder as a Windows one again.

- **The orchestration skill routes work to cheaper models within one provider.** Workers can
  declare `tier: cheap` or `tier: strong` instead of pinning a model; the saved policy maps each
  tier to a concrete model or effort per provider (`policy set --cheap-model claude=haiku`), so
  tiers compose with `provider: auto` and work in single-provider setups where cross-provider
  routing does nothing. The `economy` strategy now defaults its worker to the cheap tier, and
  `dry-run` shows the resolved model or says when no mapping exists.
- **The orchestration skill checks its own setup and scaffolds plans.** A new `doctor` command in
  `alethe-orchestrate` reports the Python version, installed providers, and whether the saved
  policy exists and is valid, with plain-language hints; on a fresh setup the skill now offers a
  short configuration interview in chat (providers to prefer or conserve, default strategy, hard
  budget) and persists only confirmed choices. Loose requests like "save provider X" or "at most
  $2 per run" are mapped to the right persistent policy change — always confirmed — or to the
  current run's budget when they are one-off. A new `scaffold` command prints a valid starter
  plan for any strategy so plans are never written from memory.
- **The orchestration skill previews a run and enforces hard budgets.** A new `dry-run` command in
  `alethe-orchestrate` explains what a plan would do before anything starts: the resolved strategy
  and why it was chosen, the effective provider per worker (including automatic conservation
  switches), concurrency, per-worker prompt size as an estimated token count, and the budget that
  would apply. Plans (and optionally the saved policy) can now carry a `budget` with hard limits
  for worker calls, batch wall time, estimated prompt tokens — rejected at validation time before
  anything runs — and reported cost, which gates later workers on what earlier workers actually
  reported. Workers stopped by a budget gate end as `skipped`, and `state.json` records the
  effective budget and its usage. Worker invocation and result/usage extraction for all four
  built-in providers (Codex, Claude, Agy, Kimi) are now verified against the real CLIs: Agy
  receives the task attached to `--print`, Kimi read-only workers no longer pass the incompatible
  `--plan` flag, and reported token totals are summed from per-provider usage shapes without
  double-counting cached input.
- **An orchestration skill ships with Alethe, one click away in the Skills tab.** MCP & Skills now
  lists skills that come with the app under **From Alethe**, with the full `SKILL.md` readable
  before installing. The first one, `alethe-orchestrate`, teaches Claude Code and Codex to split a
  task across Codex, Claude Code, Agy/Antigravity, Kimi, or a custom CLI. Its cross-platform runner
  executes argument-safe batches with seven strategies, deadlines, structured outcomes, resumable
  session IDs, compact token/cost metadata when providers emit it, and isolated git worktrees that
  can receive selected uncommitted paths. **Orchestration** preferences select the default strategy,
  local or MCP backend, preferred provider, a provider to conserve, and whether it may be replaced
  automatically. A skill-only policy file carries those choices to `provider: auto` without
  requiring MCP.
  Supporting references stay out of the agent's context until needed. Workers started this way are
  plain CLI processes, so they do not appear on the orchestration board and have no live steering or
  automatic live-quota readings. Installed copies carry an **Alethe** badge, can be removed like any
  other skill, and offer **Update** when a newer version ships; a skill of the same name that Alethe
  did not install is never overwritten. Updates replace or remove only files recorded as
  Alethe-managed and preserve extra files in the skill folder.
- **Routing rules pick the role a delegated worker runs as.** The orchestration settings now carry
  ordered rules over the task kind (`research`, `code`, `review`, `command`, `scrap`, `docs`), a
  coarse effort class (`light`, `standard`, `deep`) and live quota gates per provider window. A
  delegate call that names neither a role nor a model runs as the first matching rule's role; an
  explicit role or model still wins. The quota share that counts as critical is now configurable
  (default 80%), Opus-class roles can be kept out of rule routing, and when both providers are
  past critical the settings choose between asking, running anyway with a note, or refusing the
  delegation. Advanced role and quota selectors identify their providers with the existing compact
  Claude Code and Codex marks.
- **Preferences → Terminal → Shell** picks which binary plain Shell tabs open. Alethe still detects
  one on its own (PowerShell 7 when available, then Windows PowerShell; `$SHELL` elsewhere), so the
  setting only matters when you want a specific shell — PowerShell 7 installed outside PATH, or
  `bash`, `zsh` and `nu`. The choice survives restarting a tab, and a path that no longer exists
  falls back to the automatic detection instead of failing to open.
- **Preferences → Terminal → Terminal font** sets the font the terminal panes render with. Custom
  prompts such as oh-my-posh and Starship draw their separators and icons with Powerline/Nerd Font
  glyphs, which the previous fixed font stack did not carry — they showed up as empty boxes. Point
  this at an installed Nerd Font (for example `CaskaydiaCove Nerd Font`) and the prompt renders as
  intended.
- **Simplified Chinese.** The interface can now be shown in Simplified Chinese (中文), and the
  README has a Chinese edition.
- **Right-click a worker to open, stop or restart it.** On the orchestration board and in the
  Executions list, a worker's context menu opens its details, stops it while it is queued,
  running or waiting on you, or runs the same request again as a new worker under the same
  planner. Claude's own subagents and background shells run inside the planner, so they can only
  be opened.
- **Start orchestration on a Claude terminal that is already open.** A button in a Claude
  terminal's header puts an orchestration board next to it, so the conversation where the work
  was planned can become the planner. A conversation started before orchestration was on is
  restarted on the same conversation, after asking, to get the orchestrator tools, and
  orchestration stays on for the Claude and Codex terminals opened after it.
- **Open the orchestration board in its own window.** A button in the orchestration pane's header
  opens its board in a separate window, handy on a second monitor, and brings it back if it is
  already open. It follows the same live workers and keeps the board's own actions; actions that
  change the main workspace stay in the main window. The detached window reads the saved state
  but never writes it, so the two windows cannot overwrite each other.
- **Orchestration settings with named worker roles.** A new Orchestration category in Preferences
  holds roles such as a reviewer: each sets the agent, model, effort, read-only mode and time
  budget, with the models and efforts listed from the installed Codex (and Codex's common efforts
  when it cannot be asked). A planner delegates with
  `role` and gets exactly that, so switching the model that does a kind of work is one change in
  Preferences. The same page sets how many workers run at the same time and the default budget
  per worker, which were fixed at 4 and 900 seconds.
- **Codex workers can start without chosen plugins.** The Orchestration settings take a list of
  Codex plugin ids that worker threads start without, so plugins that run hooks on every start
  and prompt, or add their context to every call, stay out of workers that only read and report.
  Interactive Codex sessions, and your own hooks and MCP servers, are not affected.
- **A role can fall back to another when its provider runs out.** Each role in the Orchestration
  settings can name a fallback role. When a delegation asks for a role whose provider is at or past
  80% of its quota and the fallback's provider has room, the workers run as the fallback role, and
  the worker card says so. A read-only role only falls back to a read-only one. The headroom hint a
  planner gets now reads the agent a role runs on instead of assuming Codex.
- **A role can run differently for Claude and Codex orchestrators.** Each role row in the
  Orchestration settings can be for Any, Claude or Codex orchestrators. When a session delegates a
  role, the row for its own agent wins over the Any row of the same name, so switching the
  orchestrator also switches which provider the workers spend.
- **Delegated workers can run on a chosen model, effort and read-only sandbox.** A planner can now
  pass `model`, `effort` and `readOnly` when it delegates, so work such as an independent review on
  another model runs as a worker on the orchestration board instead of outside Alethe. The worker
  card shows the model, the effort and a read-only mark, and a worker picked up again keeps them.
  `readOnly` applies to Codex workers; asking for it on a Claude worker is refused, while `effort`
  reaches Claude as `--effort`.
- **Grok Build and Codewhale are now native agents.** Grok Build (xAI, `grok` CLI) and
  Codewhale (`codewhale` CLI) appear in every agent picker with their own icons and accent
  colors. Install entries cover the official Grok PowerShell/npm installers and
  `npm install -g codewhale`. Unrestricted mode maps to Grok's `--yolo` (alias of
  `--always-approve`); Codewhale has no documented launch-time unrestricted flag, so Full
  Access remains a TUI posture. Launch can pass a known session id (`grok --resume <id>`,
  `codewhale resume <id>`), but Alethe does not yet mint or discover those ids across
  restarts — pane auto-resume is therefore not wired the way Claude/Codex are.
- **Kimi Code is now a native agent.** Kimi Code (Moonshot AI) appears in every agent picker with
  its own icon and accent color, launches through the `kimi` CLI (unrestricted mode maps to
  `--yolo`), ships an install entry (`npm install -g @moonshot-ai/kimi-code`), and is part of the
  MCP manager, which reads and writes `~/.kimi-code/mcp.json` (or `$KIMI_CODE_HOME`) and
  per-project `.kimi-code/mcp.json`.
- **AI usage items are customizable.** The AI usage details modal gained a customize button that
  opens an editor where each provider (Claude Code, Codex, Antigravity) is shown or hidden
  independently in the usage panel and in the topbar. The existing topbar toggles stay in sync,
  and hiding every item shows an empty-state hint instead of the cards.
- **Memory-aware terminal startup feedback.** When system memory is below the safe spawn
  threshold, terminal panes now show the available memory and elapsed wait instead of an opaque
  loading state; the wait is also recorded separately in diagnostics.
- **Voice commands into the workspace.** `Ctrl+Shift+Space` opens a command bar where you say or
  type what you want, and Alethe routes it into a real action: launching one or more agents in a
  project, handing the task to a terminal that is already open, bringing one up, or stopping one.
  Routing runs on TypeSafe Jev, a model that only picks between options built from live workspace
  state, so the prompt handed over is a verbatim span of what you said, never text the model wrote.
  The plan, its confidences, latency and cost are shown before anything runs, and nothing runs
  without confirmation. The first time the bar opens it asks for a decisions API key and remembers
  it. A mic button starts and stops recording by click, F9 still works as push to talk, and a live
  spectrum shows the audio actually coming in, so a dead microphone is visible immediately rather
  than after the fact. Plans now run the moment they are decided; the bar only stops to ask when the
  request looks destructive, when it would stop a running agent, or when the task would be handed to
  an agent that is already busy. Held plans show Run and Cancel buttons next to the Enter and Esc
  shortcuts. Plain
  shell and WSL panes are never offered as the agent for a task, so an unclear agent name falls back
  to a coding agent instead of typing the request into a PowerShell prompt.
- **One sentence can now delegate different jobs to different agents.** Saying "open one agent to
  run the build and another to read the first line of main.ts" starts two agents, each with its own
  task, instead of starting two copies of the same request. The sentence is split into clauses and
  the model picks which clause is each job and which agent should carry it, so every prompt handed
  over is still a verbatim piece of what was said. Repeating one task across several agents still
  works and still says so.
- **Faster, English-first dictation.** A Zipformer model trained on conversational speech replaces
  the multilingual Parakeet as the default: roughly nine times smaller and several times quicker to
  transcribe. Agent and command words such as Codex, Claude Code, terminal and git status are now
  boosted during decoding, so a coding request is recognised as one instead of being spelled out
  phonetically. Parakeet stays available for other languages and keeps its original decoding.
- **Counts are honoured per agent.** Asking for "two claude codes and two codex" opens two of each
  instead of one of each, and a sentence that names no number still opens one.
- **Voice tells a shell apart from an AI agent.** Open panes reach the model labelled by what they
  are, so "run the build" goes to a shell that is already open while "read this file and explain it"
  goes to a coding agent, without either being named out loud.
- **Voice can answer an agent that is already open.** Terminals now reach the model with their pane
  name and the order they were opened in, so "agent one, answer yes" or "tell the codex to continue"
  lands on the right pane, and a one word reply counts as something to hand over.
- **Jev history in the right sidebar.** A new tab records every voice command of the session: what
  was heard, what it was routed to, the prompt handed over, any warnings, and the action and agent
  confidences alongside latency and cost. Failures are recorded with their reason instead of
  disappearing, which makes a request that did nothing traceable after the fact. Releasing the key
  closes the bar immediately and the sidebar takes over, so transcription and routing no longer hold
  a modal open; only a destructive plan reopens it to ask. Each entry also lists what actually
  happened, terminal by terminal, so the plan and the result can be told apart.
- **Per-model Claude limits.** The Claude usage card, the title-bar popover, and the canvas usage
  panel now list each model-scoped weekly limit, such as Fable, below the Opus row, and the
  orchestrator counts them when it checks Claude's remaining quota
  ([#208](https://github.com/Kc1t/alethe-agents/issues/208)).
- **A fuller About page.** Preferences → About now shows who builds Alethe, with links to the
  creator's GitHub, YouTube, Instagram, and LinkedIn; shortcuts to report a bug, request a feature,
  or open a pull request; and the license, privacy notes, source code, data folder, and logs.
  **Older versions** lists earlier releases from GitHub and installs the chosen one through the
  signed updater after offering a backup; releases from before signed updates link to their
  installer instead.

### Changed

- **Cleaner orchestration layout.** A planner and its board now stack like any other panes, without
  the extra "Orchestration" header and nested border, and the board's quota pills show the agent's
  logo and percentage like the title bar, with the window and reset time in the tooltip. A narrow
  board keeps its header on one line and no longer draws its hints over the empty state.
- **ai-memory 3.x.** Preferences installs ai-memory 3.1.1. Agents use its token-aware stdio bridge
  on 3.x and retain HTTP on 2.x. Version detection times out after three seconds.

- **Jev uses the app's OpenRouter key.** The OpenRouter key Jev kept in its own settings moves to
  the system keychain at startup, where Preferences → Voice manages it. Jev 1.1 reads it from there
  and leaves local model downloads to Preferences → Voice; Jev 1.0 needs that update for cloud
  dictation, since the command that took a raw key from the plugin is gone. The catalogue offers
  each app the newest release it can run, so older Alethe versions keep listing Jev 1.0.
- **New default look.** A fresh install starts on the Elite Pure Black theme with the clean visual
  style, reduced motion, 90% zoom, the Dark Lemon terminal theme, and wider sidebars. Saved
  preferences are kept. Without a profile photo, the avatar shows the app icon and follows the
  icon chosen in Appearance.
- **Agents tab grouped by project and planner.** Workers and subagents now sit under their
  project and the terminal that delegated them, with each agent's icon, a summary of what is
  running, waiting on you, or queued, and cost per project. Finished work folds under a toggle,
  a blocked worker shows the command it wants to run next to Approve and Decline, clicking a
  planner jumps to its terminal, and a This planner / All switch widens the view while a planner
  is focused. The board button reopens the project's existing board instead of adding another.
- **Consistent selects in Settings.** Every select in Settings uses the same dropdown as the rest of
  the app, at a steady width instead of stretching across the page or shrinking to its text. The
  current choice is marked with a check, and options show the agent icon or the theme colors where
  that helps. The accent color and icon pickers for custom agents show agent names and icon
  previews instead of internal ids. Clicking the label of the worker count or a 9Router setting no
  longer presses its first button, and Esc on an open select closes only the select instead of the
  whole Settings window.
- **The orchestration skill is now `alethe` v21,** vendored from
  [`Kc1t/alethe-orchestrate-skill`](https://github.com/Kc1t/alethe-orchestrate-skill): a playbook
  editor and HTML reports, real quota checks with a stop line, a freestyle mode that only watches
  cost, and playbook conditions on a model's price (`price-above`) and the spend so far
  (`spent-above`). Installing it replaces an `alethe-orchestrate` copy that Alethe installed; a folder you made
  yourself is left alone.
- **Jev is now a plugin.** Voice commands, Ctrl+E dictation, the Jev history tab, and the voice
  settings moved out of the app into the `alethe.jev` plugin, installed from Preferences → Plugins.
  Without it, Ctrl+Shift+Space and Ctrl+E do nothing and the Jev tab is gone. Existing voice settings
  and the decisions API key are handed to the plugin the first time it runs. Voice settings no longer
  sync between computers.
- **Plugins can do more.** A plugin can now draw over the window, add sections to Preferences →
  Integrations (found by the settings search), read the open projects and terminals, open, focus,
  close and type into terminals, show notifications, and follow app events. Each of these is a
  separate permission shown in the trust dialog before the plugin is turned on. These additions are
  plugin API version 2: existing plugins keep working, and plugins that need version 2 are hidden
  from older versions of Alethe instead of failing there.
- Release builds now connect to the hosted Alethe Cloud server. Before, they pointed at a local address
  and cloud sign-in could not complete.
- The Alethe Cloud session token is stored in the system credential store instead of a plain file,
  and signing out also revokes the device on the server.
- **One agent list everywhere.** Onboarding now also detects the Cursor CLI, and agent names in
  onboarding and Preferences → Terminal match the rest of the app (for example "Claude Code").
- **Backups restore the whole profile.** An export now also carries the profile name, the terminal
  prompt history, open Markdown tabs, and folded settings sections, and saves the profile photo and
  project logos that were only links inside the file. Importing puts all of it back, and a
  notification says what the backup holds.
- Backups no longer include the shared browser session, MCP configuration backups, downloaded speech
  models and tools, or this device's cloud session. Importing a backup keeps the current device signed
  in and resets its sync state, so the next sync cannot delete anything.
- GitHub Gist sync is being retired. New connections are no longer offered; a connected profile can
  still download its Gist once before moving to Alethe Cloud.
- Plugin Market profiles now open in a modal without adding workspace panes or requiring a project.
  The sidebar and preferences catalogue share status/source filters, sorting, result counts, and
  accent-insensitive multiword search across names, authors, descriptions, repositories, and permissions.
  Installed local plugins can be uninstalled from their profile; bundled plugins explain how to disable them.

- **Preferences sections fold away.** Every section on a Preferences page now has a clickable
  heading, so a long page reads as a list of subjects instead of one wall of settings. Alethe
  remembers what you left open. On Multi-Agent & Telemetry the bulky read-only sections
  — metrics, traces and the audit log — start folded; jumping to a setting from the search
  opens its section on the way.

- **Agent Canvas workers now ask before acting — behaviour change.** The experimental Agent Canvas
  used to start every agent with its permission checks off, without saying so. It now has a
  permission mode, **Ask** by default for new and existing profiles: Claude starts without
  `--dangerously-skip-permissions` and Codex with an on-request approval policy and a
  workspace-write sandbox. The lead Claude terminal asks you in the terminal as usual. A worker
  running in the background has nobody to ask, so an action that needs approval is refused instead
  of approved automatically — **if you already use the Canvas, expect such workers to stop where
  they used to carry on**; the worker card says why. To let agents run commands and edit files
  without asking again, switch **Preferences → Terminal and agents → Agent Canvas permissions** to
  **Bypass**. The Canvas toolbar shows the current mode and opens that setting. The choice stays on
  this computer and is not synced. Regular terminal tabs and the orchestrator are not affected.
- **The MCP introduction no longer opens by itself.** It used to appear right after the first-run
  setup closed, for anyone who already had MCP servers configured. It now opens only from
  **Preferences → Features**.
- **Usage reading is now opt-in, per provider.** Reading your Claude Code, Codex or Antigravity
  usage means using the credentials of the CLI already installed and contacting that provider, so
  Alethe now asks first. **Preferences → Integrations → AI usage reading** has one switch per
  provider, and onboarding asks the same question. While a provider is off, Alethe never reads its
  credentials or contacts it: no check at startup, none in the background, none when the usage
  panel opens. Hiding a card or a topbar pill is still a separate, purely visual choice. A card
  whose provider is off says so and offers to turn it on. New profiles start with all three off;
  existing profiles keep them on. Turning the orchestrator on turns the reading on for Claude Code
  and Codex, which it uses to warn about quota and to pick roles, and says so in a notification;
  you can turn them off again and the orchestrator simply runs without quota information.
- **GitHub Sync and Spotify credentials live in the system credential store.** The GitHub Sync
  token, the Spotify Client Secret and the Spotify access and refresh tokens are no longer kept as
  plain text in the profile folder. What is already saved moves over on its own, and the plain-text
  copy is only removed once the stored value has been read back; if the credential store cannot be
  reached, nothing is lost and the app says so. Spotify credentials are also left out of exported
  backups. On Linux this needs a keyring such as GNOME Keyring or KWallet.
- **Remote Control fails closed.** Turning it on from the quick dialog or from Preferences now asks
  for confirmation first, spelling out which network the listeners open on, how long paired
  sessions last, and whether paired devices can send agent or shell input. It only reports itself
  on once every access setting was applied and both listeners are open; if anything fails it stays
  off, the setting is switched back, and a notice says why. Turning it off always wins over a
  pending turn-on, and no remote input reaches a terminal after it is off. A fresh backend also
  starts read-only until the app applies your settings.
- Selectors now use the same themed dropdown pattern across preferences, voice controls and grid
  actions. Their menus stay inside the window, contain their own scrolling, and support arrow,
  Home, End and Enter keyboard navigation; the richer new-terminal selectors keep their layout
  while gaining the same positioning and keyboard behavior.
- Adding an MCP server from the registry now shows where it comes from, its version and
  repository, and asks you to confirm before it is saved. Packages are pinned to the exact
  version the registry lists, and options without one, along with Docker and NuGet options,
  are no longer offered. The registry cache is readable only by you on Linux and macOS.
- The local telemetry log keeps only event identifiers and duration, cost and memory figures, is
  readable only by your user on Linux and macOS, and stays under 2 MiB. It never leaves the
  device.
- **A worker that runs out of time no longer loses its work.** A delegated worker is told its time
  budget when it starts, and by when to write its answer. If it is still stopped at the end, the
  planner and the board get what it had written by then along with the timeout, instead of only
  the message that the budget ran out.
- The startup loading screen now opens in your selected theme and visual style instead of the
  default dark theme, and its card, backdrop and progress indicator follow the design system
  tokens used across the rest of the app.
- **The voice command UI is fully localized.** Every string in the command bar, the plan summary,
  the block and warning reasons, and the Jev history now goes through i18n in English and pt-BR,
  so nothing in the voice flow is hardcoded to a single language anymore.
- **The handoff dialog asks what the other agent receives.** *Full conversation*, the default and
  what a handoff carried before, sends your messages, the assistant replies, tool activity and the
  names of changed files, so file contents or secrets that appeared in the conversation can reach
  another vendor. *Only my messages* sends what you typed plus the branch and how many files
  changed, and nothing else. The dialog remembers the last choice. In both, the packet is redacted
  again when it is saved, after your edits, its generated title is redacted too, and the temporary
  context file is created owner-only and never overwrites an existing one.

### Security

- **Agent hooks.** Hook endpoints accept only POST requests to exact routes, hook payloads stay
  out of logs, and temporary Claude hook settings are removed on exit.

### Fixed

- **Claude planners survive the folder trust prompt.** A Claude terminal started with a goal in a
  folder Claude has not trusted yet no longer has its goal submitted into the trust prompt, which
  picked "No, exit" and closed Claude; the goal is sent once the prompt is answered.
- **Orchestration header stays on one line.** Quota warnings show as a compact chip (agent, usage, reset time) with the full sentence on hover, and the running, queued, and limit counts no longer wrap.
- **Orchestration results stay with their planner.** `alethe_check` returns, acknowledges and waits
  on only the calling planner's workers, so two planners side by side no longer take each other's
  results. Releasing a blocked or queued worker frees its slot, so checks no longer wait out the
  full 45 seconds on a worker that is gone, and the worker limit set in Preferences applies from
  startup.
- **Failed Codex workers report as failed.** A Codex turn that ends failed or interrupted is no
  longer recorded as succeeded.
- **Workers run in the planner's folder.** A delegated worker or shell opened without a folder now
  starts in the planner's terminal folder instead of Alethe's install folder.
- **Leaner `alethe_status`.** It lists only the caller's planner and shells unless `all` is set,
  caps the rest, and prunes planners no longer in use, so its answer fits in an agent's context.
- **Ask-for-approval workers work.** They keep their approval policy, show up in `alethe_check`
  when they have a question, and accept Cancel.
- **Worker time budgets and teardown.** Each follow-up turn gets its own time budget, and stopping a
  worker also ends the real Codex or Claude process behind the Windows `.cmd` shim.
- **Isolated worktrees no longer collide.** Worktree folders and branches get a unique suffix, and
  errors name the real cause.
- **Codex planners handle accents.** The bridge Codex uses to reach Alethe now speaks UTF-8 both
  ways, so text with accents or dashes no longer hangs the call, and a failed request answers with
  an error at once. A dev build and the installed app open on the same repository no longer take
  over each other's planner, and Codex workers no longer receive planner tools.
- **Playbooks editor keeps your edits.** Escape inside the editor deselects instead of closing
  Preferences, and leaving the page or closing Preferences with unsaved changes asks to save or
  discard. Fields apply as you type, and Discard also restores moved blocks.
- **Saved playbooks stay readable.** Values such as `4o`, `12:30` or `yes` are quoted, invalid
  custom model names are refused inline, and Save checks the file against the skill's own rules.
  A broken playbooks file can be reset to the bundled one, keeping the old copy as `.bak`.
- **Playbooks routing and previews.** Routing in Playbooks now mirrors the real Orchestration
  settings read-only, with a link to them, and opening it no longer changes what is saved. Profile
  chips and the all-low picker only preview; a separate button sets the active profile.
- **Playbook editing details.** Deleting a step reconnects the steps around it, Save names the
  playbooks that have problems and the sidebar marks them, and new or copied playbooks join the pick
  order.
- **Tooling panel no longer loops.** Opening a project's or profile's Tooling tab no longer rescans
  the machine thousands of times a second.
- **MCP health check is accurate.** It runs inside the project, so project servers report their real
  status; status symbols and names such as `plugin:figma:figma` are read correctly; a hung CLI is
  stopped; and a failed check has its own message.
- **MCP manager details.** The manager loads its data when it opens, the sidebar Skills list updates
  right after an install or removal, Sync and Copy skip agents that are not installed, servers Alethe
  manages (`alethe`, `graphify`, `ai-memory`) are marked and protected, Reveal reads the right
  source, required registry values cannot be left empty, SSE servers are no longer copied to Codex,
  and skill errors are translated.
- **Long first prompts reach Codex.** A long prompt Codex shows as pasted content is no longer pasted
  again and again; it is pasted once and submitted, and it still arrives if the pane was hidden
  during a startup dialog.
- **No Portuguese in the English interface.** Terminal messages, worktree dialogs, the Graphify pane
  name and the review prompts are translated or in English.
- **Non-ASCII PATH no longer crashes terminals.** Starting a terminal whose PATH holds non-ASCII
  characters could close the app.
- **A failed projects load keeps your data.** If `projects.json` cannot be read, Alethe keeps a
  backup copy, stops saving over it and says so.
- **Shift+Enter in plain shells.** It inserts a newline only in Claude Code and Codex; other
  terminals behave normally again.
- **Smoother plugins that follow terminals.** Plugins watching terminal sessions are notified only
  when a session actually changes.
- ai-memory installs accept Unix archives with a root directory entry, find manually installed
  binaries outside the app PATH, and avoid duplicating Claude Code capture hooks already configured.
- **Light terminal contrast.** Light themes, including plugin themes, enforce a WCAG-AA contrast
  floor for agent output and use darker bright ANSI colors for readable terminal text.

- **Voice server keys follow their URL.** Changing the address of a saved voice server now clears
  its key unless a new one is entered with it, so a stored key is never sent to a host it was not
  typed for.
- **Handing a conversation to Codex survives its startup dialogs.** The handoff prompt now waits
  until Codex's composer is ready and no trust, hooks-review or update dialog is open, so it no longer
  picks an option in one and fails with "config/read failed"; it is sent once the dialog is closed.
- **A handoff packet lasts as long as its pane.** The context file the other agent reads is no longer
  deleted after its first reply, so a turn that fails can be sent again; packets no pane uses are
  removed when Alethe starts.
- **Old Alethe hooks leave `.codex/config.toml`.** Earlier releases added another copy of their
  subagent hooks on every Codex launch; the next launch removes them and keeps only the current block.
- **Skill installs report each agent.** A failure for one agent no longer hides what happened for the
  others, an interrupted first install no longer leaves a folder that reads as "name already in use",
  and updates replace each file in one step.
- **Shared and system skills are protected.** The shared copy other agents link to can no longer be
  deleted from one agent's row, and Codex system skills can no longer be removed.
- **Orchestration preferences reach the skill on macOS and Linux.** The app now writes
  `~/.config/alethe/orchestrate.json`, or the path in `ALETHE_ORCHESTRATE_POLICY`, which is the file
  the skill reads.
- **Saved setups that name the skill `alethe-orchestrate` still install it,** and only for Claude Code
  and Codex, the agents it supports.
- **Searchable pickers inside dialogs keep the cursor in their search box.** Model pickers in
  Preferences and the project agent settings lost focus to the dialog as soon as the list opened.
- **Antigravity panes find a new conversation right away.** Alethe also reads Antigravity's
  `last_conversations.json`, so a chat started in a pane is saved and reopened even before
  `conversation_metadata.json` lists it, including in folders whose path has a space.
- **Long Claude Code replies no longer get their earlier lines written over the newer ones on
  Windows** ([#303](https://github.com/Kc1t/alethe-agents/issues/303)). Panes force a terminal
  resize on many events (switching tabs, the inspector, resuming), and ConPTY repaints the whole
  visible screen on every resize, even to the size it already has. A resize to the pty's current
  size is now skipped, so only a real size change repaints.
- **Typing accented characters quickly no longer duplicates letters or brings back text already
  sent.** The terminal empties its hidden input buffer once typing pauses, never during an open IME
  composition.
- **Remote control can send a message Claude Code queued while busy.** With the message box empty,
  tapping send twice on the phone sends the queued message right away, the phone's take on Claude
  Code's Ctrl+X Ctrl+S.
- **On macOS, the window uses the native title bar and traffic lights**, so maximize, restore and
  display changes behave like in other Mac apps. On every platform, double-clicking an empty part
  of the title bar now maximizes or restores the window.
- **Shift+Enter adds a line instead of sending.** Claude Code and Codex now get a line break in the
  prompt. In Claude Code panes, Ctrl+Enter (Cmd+Enter on macOS) sends the typed message right away,
  even while the agent is busy and Enter would only queue it.
- **Long task titles in the Todo sidebar wrap instead of being cut off.** Tags and project links
  move below the title, and rows keep their height when the hover actions appear.
- **On macOS, agents installed with npm, bun, pnpm, Volta, nvm or fnm are found when Alethe is
  opened from the Dock or Finder.** Remote control's Tailscale mode also finds the CLI bundled in
  Tailscale.app or installed with Homebrew.
- **Picking `C:\Windows\System32\wsl.exe` as the terminal shell opens WSL**, the same as `wsl.exe`.
- **Right-click paste no longer pastes twice.** The same clipboard text arriving again within two
  seconds is ignored by the terminal.
- **Cloning keeps the repository's own agent guides.** Cloning a repository from Alethe no longer
  overwrites its `AGENTS.md` or `CLAUDE.md` with the generated briefing, and a README with accented
  or other non-ASCII characters no longer crashes the briefing step.
- **New terminals open right away on macOS.** Alethe read the Mac's free memory as 0 MB whenever
  macOS was compressing memory, so every new CLI sat on "Waiting for memory" for up to 45 seconds,
  the RAM indicator stayed red, and the resource manager kept trimming caches and hibernating idle
  terminals. Free memory now comes from the share the macOS kernel reports as available.
- **Moving a project into a group works again.** **Move to group…** now lists the groups to pick
  from (nested ones with their path) instead of asking for a typed number, which did nothing on
  macOS, and a project already in a group can move straight to another one. Dropping a dragged
  project anywhere on a group's area, including the "No projects yet" space of an empty group,
  moves it into that group; before, only the group's name strip took the drop.

- **Exporting a backup no longer stops at a permission error.** Files the embedded browser keeps
  locked while Alethe is open are left out, and any other file in use is skipped and named in the
  confirmation instead of failing the whole export.
- On Linux, terminals and files or links opened from the AppImage no longer inherit the AppImage's
  bundled library and runtime paths. System tools such as `curl` and `python` run normally inside
  Alethe terminals again, and links open in the browser with its own libraries.
- **Pasting images and Finder files into a terminal works on macOS.** Ctrl+V or Cmd+V with a
  screenshot or a copied image now saves it as a PNG and pastes its path, so Claude Code attaches
  it as an image; files copied in Finder paste as their paths. Before, only text was read and an
  image on the clipboard pasted nothing.

- Closing or killing a terminal on Windows now also ends the dev servers and background jobs it
  started, even when the shell that launched them had already exited. Each terminal runs inside its
  own Job Object, so a `npm run dev` left behind by an agent no longer keeps holding memory.
- Starting Alethe or saving the Orchestration preferences no longer erases the budgets, model
  tiers and provider order set through the orchestration skill. Alethe now updates only the
  preferences it shows and moves your preferred provider to the front of the saved order.
- Worktrees the orchestration skill creates under `.alethe/worktrees/` no longer show in
  `git status` or get staged by `git add -A`.
- Kimi workers started by the orchestration skill on Windows no longer lose everything after the
  first line of their task, and Kimi write workers no longer fail at startup. Codex resumes keep
  the worker's sandbox, and a Claude worker that times out can be resumed.
- **The Claude usage indicator shows up in the top bar again with Orchestration open.** Each
  Orchestration pane read Claude usage on its own every minute, so the usage service refused the
  reads and the top bar never got one to show. All readers now share a single request.

- Claude panes reopen on the conversation they were on when the project folder has a space, an
  underscore, an accent or other punctuation in its path. Alethe looked for the saved conversation
  in the wrong directory, treated it as gone and started a new chat on every launch.
- A Claude pane now follows `/clear` and an in-CLI `/resume` immediately, instead of only after the
  next prompt, so closing the app right after switching conversations no longer brings back the
  previous chat.
- A Codex pane now follows the conversation started by `/new`: it moves to the new chat once its
  first prompt is sent, and reopens on it. Codex panes also keep getting their conversation when
  the pane is not visible, when it was resumed, or when `codex exec` runs share the folder.
- Restarting a Claude pane from the inspector or with "Reset last session" no longer stops it from
  tracking later conversation changes.
- Installing an update saves the workspace first, so the last changes before the update are kept.
- Terminal output from agents (Claude Code tables, `⏺`/`⎿` markers, box borders) no longer
  misaligns or overlaps, especially on Linux. Terminals now use the bundled Caskaydia Cove font plus
  a bundled symbols font (subset of JuliaMono, SIL OFL) instead of whatever the system falls back
  to, and re-measure their cells once the fonts load and when the app zoom changes.
- Agent history in a terminal no longer turns into unreadable fragments after the pane is hidden and
  shown again (maximizing another pane, switching projects). Instead of wiping the terminal and
  replaying the last 512 KB of raw output, which re-drew old frames at the wrong width, the pane now
  receives only the output it missed while hidden; the full replay remains a fallback when that
  backlog overflowed.
- Resizing a pane (dragging a divider, maximizing, the pane animation) now sends the new size to the
  running agent only once it has settled and the divider is released, so agents stop redrawing their
  screen at every intermediate width.
- Terminal clipboard events now use bounded paste writes instead of bypassing them through xterm's
  keyboard input path. Failed or slow paste writes no longer automatically restart the live agent session,
  and read-only terminals reject clipboard input.
- **Switching accounts no longer overwrites the new account's plugin data.** The Todo list and
  other plugin data were kept from the previous account after a switch, and the next change saved
  them over the new account's. Switching now reloads the app, as creating or deleting an account
  already did.

- **Orchestrator quota warnings now identify the limit that triggered them** and use raw utilization
  so their threshold matches the usage indicators.
- **GitHub sync is reachable from Preferences → Account and reports push and pull results.**
  Existing profiles can open the sync dialog from Account settings without repeating onboarding,
  and GitHub Gist or cloud push and pull now show a toast when they succeed or fail, alongside the
  inline message.
- **Pairing from Preferences now shows its QR code and address.** You can scan the code or enter
  its address manually while pairing is active.
- **Routing rules now show their role on the orchestrator board**, instead of an incomplete
  usage label.
- **The orchestration board no longer auto-fits while hovered or after you move its view.** Live
  worker updates and container resizes preserve the view you chose, while Fit and tab switches
  still bring the selected board into view.
- **Returning to a pane no longer throws away where you were reading.** A pane that produced output
  while it was hidden rebuilds its screen when you come back to it, and that rebuild left the view at
  the newest line: scrolling up through an agent's answer and switching tabs dropped you back at the
  end of the conversation. Alethe now looks for the text that was on screen again in the rebuilt
  buffer and puts the reader back on it — falling back to the distance from the end when the replay no
  longer has those lines — and a pane that was following the output keeps following it.

- **The wheel no longer goes dead in a pane an agent took over and left.** Claude Code in fullscreen
  rendering draws on the terminal's alternate screen and takes the mouse; when a session ended
  without undoing those modes, the pane kept sending wheel events to a process that was gone, so
  nothing scrolled — not the app, not the history. Alethe now restores the pane when such a session
  exits, and a wheel over a pane stuck that way brings the scrollback back instead of doing nothing.

- **Reconnecting a planner no longer starts a duplicate shell.** Asking the lead agent to open a dev
  server or watcher it already has running on the board (for example after reopening the app, or
  from a new planner terminal) now reuses that running shell and adopts it under the new planner,
  instead of starting a second copy of the same command. A shell that already stopped or exited
  still opens a fresh one, as before.
- A planner's tab could look disconnected even while its terminal was working fine: the status dot
  was driven by its jobs' state, so a planner with no delegated work yet, or whose work had all
  finished, showed the same grey dot as one whose terminal had actually closed. The dot now reflects
  whether the planner's own terminal is alive, and its count badge is hidden entirely instead of
  showing "(0)" when there is nothing to report.
- Resuming a conversation from history (Recent Chats or Claude's own history) could silently drop
  the Alethe orchestrator connection: the agent came back without its MCP config and could no longer
  delegate work or open shells. It also occasionally showed up on the board under a raw, unreadable
  id instead of its terminal's name. Both are now resolved the same way a freshly spawned session is.
- An orchestrator shell's last output could occasionally be lost right after it exited: the
  scrollback write to disk raced the exit report, so a command that failed at once could come back
  with an empty or stale error instead of what it actually printed.
- Running orchestrator shells no longer disappear from the board when the planner that started them
  closes its terminal — they keep showing there, in their own group, matched by working directory,
  so they can still be stopped, restarted or reopened.
- "Open terminal" on an orchestrator shell could land back on a dead view left over from before an
  app restart, still saying the shell was not running. It now opens a fresh terminal whenever the
  previous one has no live process to attach to.
- Parking a project or switching profiles could hard-kill an orchestrator shell you had open, with
  no chance for it to shut down gracefully. Both now leave orchestrator shells running.

- **A worker's report could vanish before reaching the lead agent.** Waiting on workers held the
  lead's call open for up to ten minutes, long past the point where Claude Code gives up on it, so
  the call failed with "The operation timed out" and any report it had already collected was lost
  with it. A wait now answers within 45 seconds and says to check again, and a report stays in line
  until the lead confirms it received it — one that never arrived comes back on the next check.
- The "Browser" sub-option under Playwright browser in the onboarding feature list had no icon,
  unlike every other row. It now shows the Browser module glyph, aligned with the icon column.
- A plugin installed from disk never loaded on Windows: its files were requested at an address the
  webview does not resolve there. It also failed silently, leaving an empty panel with no
  explanation — a panel whose plugin failed to start now says so, and why.
- A plugin whose folder name did not match its identifier appeared in the list but could never load
  its code, failing with no explanation. Such a folder is now ignored outright.
- A plugin folder dropped straight into the plugins directory started out enabled, skipping the
  confirmation that was supposed to gate anything unreviewed. A local plugin now runs only after you
  turn it on yourself.
- Uninstalling a plugin used its display name instead of its identifier, so any plugin whose name
  differed from its id could not be removed.
- The loading placeholder shown while a graph or markdown pane opened had no styling at all, because
  it referenced a CSS class that was never defined.
- Switching the sidebar's visual style no longer resets which sidebar tab was open: the two sidebar
  shells kept separate copies of that state.
- Putting a group or project on standby now tears all of its terminal and agent process trees down
  through one reliable batch operation. Per-instance PTY registries also prevent Claude, Codex,
  shell, and MCP wrapper processes from surviving an app update or overlapping Alethe instance.
- Codex handoffs on Windows now write escaped bridge-script paths to project `config.toml` files,
  preventing `\U` TOML parse errors from blocking the receiving session.

- **Agent CLIs installed under fnm or a custom Volta home are found on Linux.** Launched from a
  desktop menu, Alethe does not inherit the PATH your shell sets up, so a CLI installed through
  fnm, or through Volta with `VOLTA_HOME` pointing somewhere other than `~/.volta`, was reported
  as missing.
- Explorer rows in the left sidebar no longer stay on a transformed layer and render blurry after
  opening. Their context menu now opens at the pointer, stays inside the window, and renders above
  the workspace instead of being displaced or clipped by the sidebar.
- The AI usage details modal no longer squeezes every provider into three fixed columns. With
  more than three providers visible, the modal widens to fit them side by side, and the cards
  redistribute evenly for any count instead of leaving a lone narrow card on a new row.
- The Linux AppImage no longer opens to an empty window on modern Wayland desktops (Ubuntu
  24.04+, Fedora 40+, Arch). It shipped its own copy of a system graphics library that clashed
  with the one your graphics driver loads, so the window died before drawing anything. It now
  uses the system's copy, and the release build checks the finished AppImage, so this cannot be
  announced as fixed again without being fixed. The `.deb` and `.rpm` installers were never
  affected.
- Mermaid, nanoid and DOMPurify are updated past versions with published security advisories,
  among them a DOMPurify issue that could let a crafted diagram run script.
- On Linux, the settings file that lets Claude Code report back to Alethe is no longer written
  to the shared temp folder, where other users of the machine could read the access token in
  it. It now lives in your own runtime folder, readable only by you.
- On Linux, opening Alethe while it is already running no longer exits without a word. It says
  it is focusing the open window, or, when that instance is stuck, which process holds it and
  how to end it.
- Text copy and paste works on KDE Plasma without `wl-clipboard` or `xclip`, through Klipper.
  Images and files still need `wl-clipboard` (Wayland) or `xclip` (X11), and the error now says
  which one to install.
- A Codex worker that Codex refuses to start, for example on a model or reasoning effort it
  does not accept, now fails with Codex's reason. It used to show as running, holding a slot,
  until its time budget ran out, or for good when it had none.
- Alethe no longer closes by itself while a delegated worker streams a long reply with accented
  or other non-ASCII text. Trimming the live reply to its last 16,000 bytes could cut a character
  in half, which crashed the whole app
  ([#256](https://github.com/Kc1t/alethe-agents/issues/256)).
- The orchestration board names a newly opened terminal's planner after the terminal again. Its
  label was looked up before the terminal's first launch had given the tab its pty, so the board
  showed a random id instead ([#264](https://github.com/Kc1t/alethe-agents/issues/264)).
- **The Open PRs sidebar showed a raw git error for a project whose folder is not a git
  checkout.** A project opened on `C:\`, for example, made `gh pr list` run git in a folder
  without a repository and fail with "not a git repository". The sidebar now falls back to the
  account-wide list (every open PR you are involved in) whenever the project's own list cannot be
  loaded, and its header switches to the account-wide label so it is clear which list you see.
- **A task sent again no longer shows its dead worker next to the new one.** When a worker is
  interrupted, cancelled or fails and the same planner sends the same task again, the earlier worker
  leaves the orchestration board and the run list, so each task shows the worker that currently has
  it. This survives a restart. What the earlier worker spent still counts in the session totals, and
  it comes back to the board if it is sent more work. Workers that finished are never hidden.
- A planner can read its orchestration status again. `alethe_status` returned every worker of
  every planner with the whole task text, which with a dozen long tasks passed the size a tool
  result may have, so the call failed. It now lists the calling planner's active and most recent
  workers with long texts trimmed, says how many were left out, and takes `all` for the rest
  ([#258](https://github.com/Kc1t/alethe-agents/issues/258)).
- Every coding agent reached the routing model described the same way, so a request that named no
  agent had nothing to choose on and the answer spread evenly across them, which showed up as a low
  confidence and a fallback. Agents now carry how many panes they have open and whether one of them
  is the pane in front of the user, which is what an unnamed follow up actually refers to.
- Voice history no longer leaves a command that asked for confirmation stuck on “waiting”.
  Confirming the plan now settles the entry as ran, with the actions it actually performed.
- Jev routing requests now have a hard timeout and retry transient failures (network errors, 429
  and 5xx) before giving up, instead of failing the whole command on a single network blip.
- Naming a pane out loud left the pane's name inside the command that was handed over, so "run git
  status in the shell" typed the whole sentence into the shell whenever dictation misheard the pane
  name. The trailing place is now dropped by shape as well as by name, while a place that is part of
  the work, such as "in the web folder", is kept. "Shell" is also boosted during dictation now.
- A prompt handed to a freshly launched agent could stay typed but unsent when the CLI was still
  drawing its first screen or sitting on a trust prompt, which swallowed the return. Sending it now
  retries a few times instead of once.
- Boosted command words had no effect on the English dictation model, because biasing on a
  BPE model also needs its vocabulary, which was never downloaded or passed along. It ships with the
  model now, so agent names are recognised as words instead of being spelled out phonetically.
- Codex asked to review and trust its hooks on every single launch, and kept asking even after the
  script stopped being written per terminal, because the listener port reached the filename too and
  that port moves between runs. The scripts are now named per install, so the command Codex reads
  stays the same and trusting once holds.
- Dictation rebuilt the whole speech recogniser on every utterance, reading the model from disk and
  creating fresh ONNX sessions each time a sentence was transcribed. The recogniser is now kept for
  as long as the model stays the same, it is loaded as soon as the voice bar opens rather than after
  a sentence ends, decoding uses the machine's cores instead of a fixed pair of threads, and leading
  and trailing silence is dropped before decoding instead of being transcribed along with speech.
  The voice history now reports transcription and routing time separately, so the two are no longer
  guessed at from a single number.
- Voice commands could stop responding entirely after a decision request hung, because the request
  had no timeout and the bar stayed permanently busy without saying so. Requests now give up after
  20 seconds, and every refusal to act reports why instead of ignoring the keystroke.
- Removed the duplicate Pomodoro widget embedded between the Todo List composer and tasks; the
  timer remains available in the title bar.
- Markdown tabs in the sidebar viewer now keep readable labels at narrow widths and scroll
  horizontally instead of collapsing into a row of close buttons.
- Opening a pull request now uses the system browser instead of creating an unexpected app surface.
- The Features preferences page now matches the grouped, searchable feature selector used during
  onboarding, with consistent Browser and Playwright controls.
- Closing the app no longer leaves the window frozen on screen for up to four seconds while the
  terminals' processes are stopped. The window disappears as soon as the close is confirmed, and
  how long the teardown took is written to `app-events.log`.
- A Codex worker's card read "100% context" after a few turns, because it added up every turn's
  prompt. It now shows how full the context window is on the last turn.
- A finished worker on the orchestration board showed the same green dot as a running one. Its dot
  now uses the finished colour from the legend, in the run list, on its card and in the composer.
- The close button of a pane shown inside a group, such as the Orchestration pane next to its
  planner, now closes it. It did nothing, because the group kept drawing the pane. Closing the
  first pane of a group also no longer hides the other panes in it.
- Terminal links to files in your home folder now open. A `~\` path was cut down to a path inside
  the terminal's folder, and neither `~/` nor `~\` was expanded to the home folder, so opening such
  a link in its folder, in VS Code, in a pane or in a preview reported that the path did not exist.
- A background command started by a Claude planner no longer stays running on the orchestration
  board after it finishes. The board only noticed a background task when the agent stopped it,
  so one that ended on its own kept its timer counting indefinitely; it now ends when Claude
  reports the task as completed, failed or killed. At the end of each of the planner's turns, any
  background command or subagent Claude no longer lists as running is ended too, which also clears
  a subagent that was interrupted before reporting that it stopped.
- The Claude Code usage card no longer claims "no token configured" when the usage service is
  only rate limiting. A refresh it refuses keeps the last reading on screen, without the live
  marker and dimmed in the title bar, and a card with no reading yet says usage is unavailable.
  Such an old reading no longer suggests switching agents, and pressing refresh while a read is
  already on its way no longer sends another request.
- Cancelling a worker that was still waiting in the orchestration queue no longer starts it. It
  also freed a slot it never held, letting one more worker run than the concurrency limit allows.
- A worker restored after a restart keeps the time budget it was delegated with, instead of
  falling back to 15 minutes.
- A relative path printed by an agent working in another git worktree of the project failed to open
  ("path nao existe"), because it was looked up only in the terminal's folder. When it is not there,
  the project's other worktrees are searched too, including paths that start with the worktree's
  folder name.
- Relaunching a Claude terminal no longer drops its MCP servers and hooks. Claude only reads them
  at launch, and only the first launch passed them, so restarting a terminal (from its header, the
  inspector or the sidebar), resuming a conversation in it, resetting the last session or moving
  it to a new worktree left a planner without the orchestrator tools, along with Playwright,
  Graphify and AI memory.
- On Linux, closing a terminal could end every process of your user session instead of only that
  terminal's processes, depending on the process ID it got. Terminals are now stopped directly
  through the system call, so only their own processes are affected.
- **What's New lists 1.6.0 and 1.7.0.** The in-app panel stopped at 1.5.0 and its title read
  1.5.0. It now covers both releases, the title follows the installed version instead of the
  list, and `npm run release` refuses to stamp a version that has no notes yet, so a release can
  no longer ship with a stale panel. Release dates in the panel no longer show the day before for
  anyone west of UTC
  ([#213](https://github.com/Kc1t/alethe-agents/issues/213)).
- **Graphify MCP server starts for Claude, Codex, and opencode.** Alethe configured it as
  `graphify <repo> --mcp`, a flag Graphify does not have, so the agent timed out waiting for it;
  it now runs `graphify-mcp <repo>/graphify-out/graph.json`. Existing entries are rewritten the
  next time a session starts ([#206](https://github.com/Kc1t/alethe-agents/issues/206)).
- **Graphify builds the code graph without an LLM API key.** Alethe generated a missing graph with
  Graphify's full extraction, which needs an API key for docs and images; without one it failed
  and the graph never appeared. It now runs `graphify update`, which builds the code graph in
  seconds and spends no LLM credits ([#211](https://github.com/Kc1t/alethe-agents/issues/211)).
- **Codex usage no longer starts `codex.exe` on every poll.** Usage is read over HTTP with the
  Codex CLI's saved ChatGPT login, falling back to `codex app-server` only when that fails, and the
  fallback now lets the process exit on its own instead of killing it. Frequent short-lived
  `codex.exe` processes were linked to `lsass.exe` crashes that forced a reboot on Windows 11 ([#202](https://github.com/Kc1t/alethe-agents/issues/202)).
- **Codex weekly quota shown in the right place.** On plans whose only limit is weekly, such as
  ChatGPT Pro Lite, the weekly usage appeared as the 5-hour quota and the week read 0%. Windows are
  now placed by their length, and plans without a 5-hour limit show only the weekly one ([#187](https://github.com/Kc1t/alethe-agents/issues/187)).
- Agent and 9router install and uninstall dialogs can now be cancelled while an installer runs, so
  one stuck on a prompt no longer locks the dialog and every other install until Alethe restarts.
- npm installs now work on a fresh Windows, where the default PowerShell execution policy refused
  to run the `npm.ps1` shipped with Node.js; the relaxed policy only applies to the installer's own
  shell.
- WinGet and Chocolatey installs no longer stop on a confirmation prompt the dialog could not
  answer, such as WinGet's source agreement on its first run.
- Installing Node.js through WinGet, Scoop or Chocolatey is no longer cut short as soon as `npm`
  appears on disk; Alethe now waits for the package manager to finish.
- Renaming a project, group, or terminal now also updates its pinned/recent tab in the topbar. The
  tab strip snapshotted its label only once, when the tab was first created, so a later rename kept
  showing the old name there even though the workspace itself reflected the new one.
- Renaming a terminal from the sidebar now actually sticks there too. The row's display name
  preferred a live auto-title — Claude's own session title, or the active sub-tab's agent-type
  name — over the renamed value, so the rename looked like it silently did nothing.


## [1.7.0] — 2026-09-20

The release where Alethe stops being one fixed app and becomes a platform. Features now load as
**plugins**, and a **plugin catalogue** inside Preferences installs and updates them in one click,
pinned to a SHA-256 checksum so what runs is exactly what the listing was reviewed against. Around
it: **orchestration v2** — a board where a lead agent delegates to Claude and Codex workers, asks
you before leaving its sandbox, and reads each vendor's remaining quota before deciding where work
goes; **remote control** grown into a real mobile client with a live terminal, agent chat and
interactive questions; **optional project grids**; **9router** routing; **cloud sync** for
preferences; and three new agents — **Cursor CLI**, **Kiro CLI** and plain **WSL** terminals.

### Added

- **Per-agent orchestration spend.** Worker cards now show their session cost, while the header totals reported spend by provider for the selected planner and preserves delegated-worker usage across app restarts.

- **Reset credit details.** The Codex reset credit is now shown as a compact button beside the credit count; clicking it opens a separate modal with expiry information and the action to use the credit.

- **Optional named grids per project.** A project can be split into named grids, each with its own
  terminals and its own layout. Grids are opt-in: a project starts with none, its terminals stay
  ungrouped, and the grid rows appear in either sidebar only after you create the first one — an
  existing project is left exactly as it was. A new session picks its grid from Advanced options in
  the New session modal, a terminal moves between grids (and back to ungrouped) without ending its
  session, and deleting a grid asks whether to keep its terminals or close them with it.

- **Install a plugin straight from the catalogue.** A listing that publishes a package can now
  be installed in one click instead of being downloaded and imported by hand. The index pins each
  package to a SHA-256 checksum, so what installs is the exact build the listing was reviewed
  against — the manual route never had that guarantee. An installed plugin still arrives switched
  off and still goes through the trust dialog before it can run.
  A listing whose version differs from the installed one is flagged, so the same button updates
  a plugin in place.

- **WSL terminals.** WSL (Windows Subsystem for Linux) is now available as a terminal type
  alongside Shell in the new-terminal and new-tab pickers — it opens the default WSL distro in the
  chosen folder. It behaves like a plain shell (no agent session, resume, or completion tracking)
  and can be turned off in Preferences → Terminal like any other provider.

- **Sidebar chat rows light up while the agent is thinking.** A chat that is busy answering now
  keeps its full-color, active look in the Projects sidebar even when it is not the focused
  terminal, so it is easy to spot which chats are still running. When the answer finishes in the
  background, the spinner is replaced by a small `✓` glyph — the row goes back to the usual dimmed
  style, with the check marking that a response is ready to be read.

- **Cloud sync (free tier).** The Cloud card in Sync your data now works: sign in with your GitHub
  account (device flow — no token to paste) and upload or download your preferences — name, theme,
  UI settings and which plugins are enabled — across devices. The free tier covers preferences only;
  full projects and stats sync stays reserved for the upcoming Premium plan. The card keeps showing
  "Coming soon" until the build is configured with a sync server.

- **Optional GitHub sign-in during onboarding.** When cloud sync is configured, the profile step
  offers a real "Sign in with GitHub" (replacing the avatar-by-username import). Signing in fills
  your name and photo from the account, restores preferences already stored in the cloud, and
  uploads them when onboarding finishes. It is entirely optional — skipping it keeps the app fully
  local, as before.

- **Plugin system.** Alethe now loads features as plugins instead of hard-wiring every one of them
  into the app. Official plugins ship inside the installer, are on by default, and can be switched
  off in Preferences → Plugins; turning one off removes its surfaces immediately, with no
  restart. Each plugin declares what it needs in its manifest, and the app refuses anything it did
  not ask for.

- **Themes can come from a plugin.** A plugin can now register a full theme — application palette,
  picker swatch, and terminal colors — without touching the app's stylesheet. Contributed colors are
  validated before they reach the page, so a theme can style the UI but cannot reach the network or
  inject rules of its own.

- **Theme Pack, the first bundled plugin.** Ember, Golden Premium, Dark Lemon, and Orca moved out of
  the core stylesheet into an official plugin. They look and behave exactly as before, and are now
  removable. Selecting a theme whose plugin is disabled falls back to the default theme and keeps
  your choice, so re-enabling the plugin restores it.

- **Git Control is now an official plugin.** Source control works exactly as before — same panel,
  same placement setting, same left or right sidebar — but it can now be turned off entirely, and
  its tab appears and disappears without a restart. Its old switch in Preferences → Features is gone:
  the plugin's own switch replaces it, and if you had the feature turned off, it stays off.

- Panes, sidebar tabs and commands are now contribution points, so a plugin can add a whole
  workspace pane, its own sidebar tab, or an entry in the command palette.

- **Ctrl+P now finds commands, not just terminals.** Plugin-contributed commands are listed above
  the terminal results and match on their own keywords. Git Control ships the first one: "Source
  Control", which reveals its panel on whichever side it is placed.

- **Plugins are only loaded when you actually use them.** A plugin now announces its tabs and
  commands in its manifest, so Alethe can draw them without running any of its code, and loads the
  plugin the first time you open one of them. An installed plugin you never touch costs one small
  file read at startup instead of running. Git Control is the first to work this way.

- **Plugins can be installed from a folder.** A plugin dropped into the plugins folder is served
  through an address that resolves only inside that plugin's own directory, with traversal and
  symlink escapes refused. Nothing is loaded from the internet and nothing is evaluated from text.

- **Import a plugin by picking its folder.** Preferences → Plugins → Import plugin opens a folder
  picker and copies the plugin in, checking its manifest first and refusing anything that reaches
  outside the folder you chose. The plugin arrives switched off — importing is not consent to run
  it. Pasting a manifest by hand is still there, under Advanced.

- **Todo List is now an official plugin.** The checklist works exactly as before — same panel, same
  tags, same per-project assignment — but it can be turned off entirely, and its settings now open
  from a button in its own panel instead of the sidebar toolbar. Its old switch in Preferences →
  Features is gone; the plugin's switch replaces it, and if you had the feature turned off, it stays
  off. Your list and your Todo folder are carried over on first run and also left untouched where
  they were, so nothing is lost if you go back.

- A todo assigned to a project you later delete now shows up as unassigned instead of disappearing
  from the list while still counting towards the progress bar.

- **A plugin catalogue in Preferences.** Plugins published by other people are now listed inside
  Alethe, with what each one is allowed to do spelled out before you decide. *Get plugin* opens the
  author's page in your browser — Alethe never downloads or installs anything for you, and the
  plugin still arrives switched off after you import it. The list is kept for six hours and is shown
  from your last copy when you are offline, marked as such.

- **Plugins can remember things.** A plugin now has its own storage, so what it holds survives
  closing the app. It is kept apart from the plugin's own files, which means updating a plugin no
  longer risks taking its data with it, and one plugin cannot read another's. Removing a plugin
  removes what it stored.

- **Plugins now have their own page in Preferences.** Every plugin is listed with its version, kind,
  description, and whether it ships with Alethe or came from your disk, alongside a switch to turn it
  on or off and the reason when one fails to load. Each entry spells out what the plugin is allowed
  to do — add themes, add panes, add a sidebar tab, read and write Git state — in plain words instead
  of manifest tokens. Enabling a plugin from your own disk now asks first, naming those permissions
  and saying outright that nobody has reviewed it, and plugins installed that way can be uninstalled
  from the same page, which also links straight to the plugins folder.

- Empty project and group workspaces now use a quiet launcher-style state with a large Alethe mark
  and direct keyboard-labelled actions instead of boxed empty-state cards.

- **9router integration.** Alethe can now install, run, and route agents through
  [9router](https://github.com/decolua/9router), a local proxy that spreads Claude Code, Codex, and
  OpenCode traffic across multiple providers with automatic fallback. Alethe detects what you
  already have — whether Node.js is present, and whether a 9router is already on your PATH — and
  lets you pick between running your own install or letting Alethe install a private,
  version-pinned copy for you (your global npm packages are untouched). Missing Node.js can be
  installed from the same dialog. Preferences -> Integrations starts and stops the proxy, opens its
  dashboard, and holds the endpoint key and port. Routing is off by default, and the master toggle
  stops the proxy and stops injecting the proxy address the moment it is switched off. An optional
  topbar pill starts and stops the proxy in one click, and a new optional onboarding step offers
  the choice during first run.

- The new-terminal modal now offers "Route through 9router" per agent, with an "always route new
  agents" default and an inline start button when the proxy is installed but not running. Only
  terminals opened after a change are affected: an agent keeps the address it started with, so
  changing the route means restarting it.

- The new-terminal flow can now start an orchestration with the selected Claude Code or Codex agent
  as its planner. Alethe keeps the planner above a ready canvas inside one dedicated pane group,
  without replacing or rearranging the project's surrounding terminal layout.

- A worker on the orchestration board whose report mentions an image it produced now gets its own
  card on the canvas, directly below it, automatically — no click needed to see it (previously it
  was a small thumbnail hidden inside the worker card's click-to-expand detail panel). Click the
  card to open a full-size preview. Only the first image is promoted this way; a second one or a
  plain link still show in the expanded detail panel as before.

- Clicking an image link in a terminal (png, jpg, gif, webp, bmp, avif, ico, svg) now offers "Open
  in grid" like markdown and text files already did — it opens in its own pane with a header
  (drag, open in Explorer, focus mode, close) and the image scaled to fit.

- **Kiro CLI** is now a selectable agent alongside Claude Code, Codex, Copilot, OpenCode,
  Antigravity, Mimo, and Freebuff — pick it from the new-terminal/new-tab pickers, onboarding,
  preferences, and the quick-open palette, with its own icon, accent color, install flow
  (`irm 'https://cli.kiro.dev/install.ps1' | iex`), and unrestricted-mode flag
  (`--trust-all-tools`).

- Delegated work can now ask before it leaves the folder it was given. Turned on for a run, a worker
  keeps acting on its own inside that folder and only stops — for the network, another folder, or
  anything else its sandbox would otherwise refuse — on the orchestration board, where you answer.
  A worker that is asking shows the question on its own card — the command it wants to run, or that
  it wants to change files, the reason it gave, and the folder when that folder is not the run's —
  with four answers right there: approve once, approve for the rest of its session, decline, or
  abort. Declining lets it carry on down another path; aborting ends its turn. The buttons go quiet
  while the answer is on its way, and say so if the worker did not take it.

- **Waiting on you** is now a state of its own across the whole board, and it outranks everything
  else. A worker that is asking is not running, not failed and not finished: it is holding its slot
  doing nothing until you answer, so it leads the run's state, the planner's state, the counts in
  the summary rail, the run node and the pane header. Its dot breathes, and its card and run node
  take a filled surface so it reads before anything else on the canvas.

- A worker waiting on you in a run or a planner you are not looking at now reaches you anyway. The
  header counts it across every planner, the planner tabs flag it, and the "needs you elsewhere"
  list puts it above failures and interruptions — a failure is already over, a blocked worker is
  still costing you a slot.

- Claude's own subagents and teammates now show up on the orchestration board next to any Codex
  workers a planner delegated, under a shared "Subagents" branch — one board for everything a
  terminal is running, native or delegated.

- Codex's own native subagents report to the same board too, through a generated hook forwarder
  (Codex has no built-in http hook, unlike Claude Code) — each carries the Codex icon so its origin
  reads at a glance next to any Claude subagents on the same tree.

- The orchestration board now only shows the planners and runs that belong to the open project —
  a terminal from another project no longer leaks onto a board it has nothing to do with.

- A shell a planner backgrounds on its own (a dev server, a long build) shows up on the board too,
  next to its subagents, and stays "running" there for as long as the planner leaves it up.

- A worker that changed files can now show the diff right on its card — the same unified diff its
  own `alethe_diff` tool reads, no need to leave the board to see what it actually did.

- Delegated work can now target a Claude worker, not only Codex — `alethe_delegate` takes an
  `agent` param. A Claude worker reports its own result, tokens, cost and diff, and resumes
  correctly after a restart; it runs with permissions bypassed, since its headless mode has no
  interactive approval channel to route a question through.

- A Codex terminal can now register as a planner too, the same way a Claude terminal already does —
  it can call `alethe_delegate` and target either a Codex or a Claude worker.

- The orchestration board now warns when Claude or Codex is close to its usage cap, right in the
  header — no more finding out only after new work stalls waiting on a reset.

- A finished worker that ran in its own isolated worktree can now be applied to the branch right
  from its card — commits, merges and cleans up the worktree in one click, no more leaving the app
  to land what it did by hand.

- A worker's report can now show its own images and links right on the card — a local image path
  or a URL mentioned in the summary renders inline (an image) or as a one-click open-in-pane button
  (a link), instead of sitting there as plain text. Clicking a thumbnail opens it full size; a link
  chip shows the site's host up front instead of the raw URL.

- Remote control can now show a **chat instead of a terminal**. A Terminal/Chat switch in the shared
  terminal's header swaps the live output for the agent conversation — your prompts, the agent's
  replies with code blocks, and each tool call collapsed into a line you can expand. It reads the
  same session transcript the handoff capsule does, so it only applies to Claude Code and Codex;
  any other terminal says so and stays on the terminal view. The choice is remembered per device,
  the message box works the same in both views, and new messages arrive on their own without
  reloading.

- Playwright MCP can now run its own dedicated browser, headed or headless, instead of always
  attaching to the shared browser Alethe uses for Browser Panes. Pick the mode in Preferences →
  Features, under the Playwright toggle.

- Workers whose process died with Alethe are now shown as interrupted instead of quietly reading as
  running or failed. They appear with a dashed outline and a dashed amber edge on the board, get
  their own line in the summary rail and their own counter in the pane header, and the tooltip
  explains that the thread is still on disk so the work can be picked up again. A planner with
  interrupted work is flagged in the tab strip and in the "needs you elsewhere" list, the same way
  a failure is.

- The orchestration pane now separates the runs a project has going at the same time. Every round
  of delegation gets its own tab, named after the label the lead gave it, showing how many workers
  it owns and a dot for the worst state among them, and the board, the summary rail and the message
  box below always belong to the tab you picked. A line beside the tabs counts the runs and workers
  the project has in total, and a run that is not on screen still tells you when one of its workers
  failed — on its own tab and in a list on the rail that takes you straight there.

- The orchestration pane was rebuilt around a board of worker cards. Workers are laid out in
  columns by what they are doing right now — running, queued, failed, finished — and each card
  shows its id, status, latest report, elapsed time, how much of the model context window it has
  burned, tokens spent, and whether it works in its own worktree or already has a diff. Clicking a
  card opens it in place, with the worker's plan and its full last report, and a summary rail on
  the right keeps the totals, the share of workers already finished, the slots in use, and a
  clickable list of every worker that jumps to its card, with the finished ones folded away. The
  message box moved to the bottom of the pane and always addresses the worker you selected, saying
  whether the text will steer the turn it is running now or become its next turn.

- Agent orchestration, off by default under a new preference. When it is on, Claude Code terminals
  get a set of Alethe tools for handing independent units of work to Codex workers that Alethe runs
  in parallel, up to a concurrency limit it enforces itself. The lead gets job ids back immediately
  and waits for every worker to settle before it can report, so it never claims an outcome it does
  not have. Each worker can optionally get its own detached git worktree, which is what makes it
  safe to run several of them over the same files, and each carries a time budget after which
  Alethe stops it rather than letting it hold a slot forever. Alethe pins every worker to
  workspace-scoped writes, and can correct one while it is still running or cancel it outright
  without losing its context. Worker status, plan, elapsed time, token usage and unified diff are
  reported as they change. The same orchestrator also ships as a standalone MCP server, so the
  tools can be used from any editor without Alethe running.

- When an agent opens a page in the shared browser, Alethe asks where it should go. The browser
  itself has no window, which is right most of the time — an agent reading a page needs no
  interface at all — so the question only comes up when a page actually appears. All three
  answers are spelled out: show it in a pane, open it in your own browser, or leave it running
  out of sight. Nothing takes over the layout on its own. A pane attaches to the agent's own
  tab rather than opening a copy, so its work can be watched and taken over by hand; your own
  browser gets a copy instead, since no page in it can be driven from here.

- Tabs in a browser pane can be closed from the tab strip. An agent that navigates a lot leaves
  tabs behind and nothing reaped them, so they piled up for as long as the browser lived.

- Browser panes can now render inside the pane itself instead of in a native child webview.
  Toggle it from the pane toolbar. The page is painted from CDP screencast frames onto a canvas,
  which is ordinary DOM, so clipping, z-order and dragging behave like any other pane, and it
  streams only while the pane is actually visible. Mouse, wheel and keyboard are forwarded back
  to the page. The browser runs without a window of its own, so the pane is the only view, and a
  tab strip appears when more than one page is open — including tabs an agent opened, so its
  work can be watched live and taken over by hand.

- A commit graph, cherry-pick, revert, reset-to-commit, and branch-from-commit now live in the
  Git panel, alongside an incoming/outgoing changes view against the remote.

- Agent worktrees can now be integrated through a full merge cycle: analyze for conflicts,
  auto-commit pending work before integrating, spawn an ephemeral conflict-resolution agent when
  needed, validate with the project's configured commands, and finalize with an optional health
  check that boots the app in an isolated environment. The Merge Center in the sidebar tracks
  every worktree pending review, with reject/validate/test/review actions per agent.

- An end-to-end test harness (WebdriverIO) covering onboarding, the git pipeline, the commit
  graph, and conflict/merge UI flows.

- Projects can now be given an animated rainbow color, both as the sidebar swatch and as the
  project container's border.

- The embedded terminal font now bundles "Caskaydia Cove Nerd Font Mono" so Powerline/Nerd Font
  glyphs (icons and separators used by TUIs like OpenCode's `opentui`) render correctly on every
  OS instead of falling back to a mismatched system font.

- A new "GSD Sync" tab in the right sidebar shows a read-only activity feed for each project's GSD
  Sync child sessions — no PTY terminal involved, reads straight from `opencode export`.

- An Audit Center (main menu) captures uncaught errors and unhandled promise rejections as they
  happen, with search/filter and one-click copy or JSON export of the full report.

- The Markdown sidebar now lists a project's planning docs (`.alethe/plans/`) as quick-open tabs
  when no document is selected.

- An in-app folder/file browser (breadcrumbs, search, drive quick-jump) is available as an
  alternative to the OS file picker for any environment that can't show a native dialog.

- Duplicate in-app notifications (same title and body within 5 seconds) are now collapsed into
  one instead of stacking.

- New projects can now be created directly from a GitHub URL — Alethe clones the repo and injects
  an AI context briefing into AGENTS.md/CLAUDE.md. Pointing a new project at a folder that already
  has an exported Alethe config (`.alethe/project.json`) now offers to restore it instead of
  starting from scratch.

- Project configs can be exported to a file and re-imported as a new project from the sidebar's
  project menu, for sharing a project's setup or moving it to a new machine.

- Two new themes: **Catppuccin Frappé** (cool slate surfaces with a soft pink accent) and
  **Gruvbox Material** (muted earthy tones on a hard dark background). Both cover the full UI
  palette and ship a matching 16-colour terminal palette, and are selectable under
  Preferences > Appearance.

- Git status decorations and standard file type icons in the File Explorer. Changed, uncommitted,
  untracked, staged, deleted, and conflicted files now display standard VS Code-like status colors
  (amber for modified, green for untracked/added, red for deleted/conflict) and badge letters (`M`,
  `U`, `A`, `D`, `!`, `R`). Parent folders propagate the status of their dirty contents and display
  a matching status dot indicator (`●`). Files across the tree also render extension-aware icons.

- Cursor CLI (`cursor-agent`) as a first-class agent: pick it when creating a pane or a sub-tab,
  enable or disable it under Preferences → Terminal, point it at a custom binary, and install it
  from inside Alethe when it is missing. Panes keep their conversation — Alethe opens a chat through
  the CLI and reattaches to it with `--resume` on every relaunch, including after a crash or a
  restart — and its models are read from the signed-in account instead of a hardcoded list. Cursor's
  `mcp.json` (global and per repository) also joins the MCP tab, so its servers can be listed,
  edited, and copied to and from the other agents.

- Pull Request review and squash merge from the merge panel. Alethe locates an open GitHub Pull
  Request for an agent worktree through the local GitHub CLI (`gh auth login` required), opens its
  metadata, and can start an AI review inside the same isolated worktree — the agent is instructed to
  only inspect the diff, never to commit, push, merge, or comment on GitHub. Merging stays an
  explicit human action: before the squash merge Alethe re-fetches the PR, blocks it when the head
  SHA moved since the review, when the PR is a draft, or when GitHub reports conflicts, and passes
  the same SHA to GitHub as a concurrency guard. No GitHub token is stored; authentication is
  delegated to the local GitHub CLI.

- Local voice dictation with on-device Parakeet TDT v3 (sherpa-onnx). Enable it under Preferences →
  Integrations, download the model once (~640 MB), then press Ctrl+E (⌘E on macOS) to dictate into
  the active terminal. The mic indicator appears only while listening or while the model is
  transcribing (spinner), so a long transcription does not look like a freeze. Choose Toggle or Hold
  mode and pick a microphone; System default follows the OS input device. Mic capture uses the
  native audio stack (cpal/PipeWire), not WebKit getUserMedia, so AppImages still see microphones.
  On Linux, Alethe also enables WebKitGTK media-stream as a fallback path for other features.

- Agent CLIs installed via nvm, bun, `npm --prefix`, pnpm or volta are now detected on Linux
  even when Alethe is launched from the desktop menu — which inherits a minimal PATH — matching
  the existing `~/.local/bin` and `~/.cargo/bin` fallbacks. Onboarding and agent tabs now see
  these installs instead of reporting them as missing.

- A new "PRs" tab in the right sidebar lists every open GitHub Pull Request you're involved in as
  author or reviewer, across every repo you can see — a global `gh search prs --involves=@me`
  through the local GitHub CLI, not limited to repos registered as Alethe projects. Each PR can be
  sent to the TODO list with one click, creating a linked task (duplicate-safe) that carries a
  quick-open link back to the PR. A Pomodoro timer also lives in the TODO panel now: configurable
  focus/short-break/long-break durations (default 25/5/15), an optional "focus on" a task, a
  desktop notification at the end of each phase, and a live countdown pill centered in the title
  bar while it runs. A session survives an app restart, resuming from the real elapsed time.

### Changed

- **Open-source and brand terms clarified.** Alethe remains licensed under
  AGPL-3.0-or-later so covered derivatives stay open source, while the Alethe name,
  logo, application icon, and official branding are expressly reserved to Kauã Miguel.
  Modified builds must use independent branding, and commercial use of the Alethe
  brand requires prior written permission.

- **Interactive Remote Control questions for Codex and Claude Code.** Structured agent questions now
  appear as touch-friendly cards on the phone, including descriptions, multiple questions, and
  multi-select and free-form choices. Answers drive the live terminal prompt directly, with
  stale-question validation, loading and retry states, and read-only handling. Active turns can
  also be stopped from the phone, including turns started on the desktop that are still awaiting a
  response. Drafts survive page reloads, shared-chat changes refresh automatically, and returning
  from the background triggers immediate state recovery with bounded network reconnect backoff.
  The mobile workspace list now marks working chats, unanswered questions, saved drafts, and ended
  sessions. Each interactive prompt carries its exact agent call identity, preventing a delayed
  phone response from answering a newer question, and conversation messages can be copied with
  touch-friendly feedback.

- **Mobile chat for Codex and Claude Code.** Chat opens by default for supported agents, with
  conversation loading, immediate outgoing messages, delivery and response-wait feedback, faster
  refreshes, and retry controls that preserve the visible history. Drafts survive navigation and
  view changes; mobile Enter adds a line. Replies have clearer formatting, larger touch targets,
  persistent expanded tool details, and a jump-to-latest control. Rate limits keep the device paired.

- **The lead agent can now see how much of each vendor's limit is left.** Every orchestrator tool
  answers with the current headroom for Claude and Codex — which window is closest to full, when it
  resets, the detected plan — so the agent doing the delegating decides with the same numbers the
  usage widget shows you, instead of delegating blind. Ask it to send work to a side that is running
  out and it is told which side has more room, with the figures behind the call — and when both
  sides are running out it is told that too, rather than being pointed at an agent that is just as
  close to its ceiling. It is still the one that chooses: Alethe reports, it never silently moves
  work to another vendor.

- **The board now shows why a worker ran where it ran.** When one agent is running out, the line
  from a delegation to its worker is labelled with the reason — `chosen · codex week 91%` when the
  lead went to the side with room, `ignored hint · codex week 91%` when it sent work into the
  strained one anyway. Lines stay clean when both sides had room, so a label always means something.

- **The quota warning no longer misses a worker that ran out for the week.** It compared only the
  5-hour window, so an agent sitting at 60% of its weekly limit while comfortable on the hour raised
  no warning at all. Both the chip and the lead agent now read whichever window is closest to full.

- **Correcting a Claude worker now actually stops it.** Steering one used to wait out whatever it was
  already doing and only apply the correction on the following turn — precisely when the run was
  going the wrong way. The correction now interrupts the turn in flight and starts as the next one,
  the same way steering a Codex worker already behaved. Cancelling a Claude worker also clears
  anything it still had queued, so nothing starts a last turn on the way out.

- A pane whose type has no provider — because the plugin that supplies it is disabled — now says
  so instead of quietly turning into a terminal pointed at that pane's folder.

- **9router settings rebuilt around state.** The Integrations panel now opens with a single status
  line (off / ready / routing through the address it is using) with the start, stop, and dashboard
  actions beside it, instead of hiding whether the proxy runs inside a button label. What is shown
  depends on what is true: with nothing installed you get only the install offer; the endpoint key,
  port, and auto-start appear once routing is on; the install picker appears only when you actually
  have two installs. Scattered coloured warnings were folded into one notice list with severity, and
  the "only new terminals change route" note dropped from a permanent warning to a hint shown while
  routing is actually running.

- **New session modal redesigned.** The dialog is now a single stack of identical rows: an
  **Open as** field that switches between a plain terminal and an orchestration, then the
  agent (planner), then the folder (project). Choosing orchestration relabels the fields, limits
  the agent list to the planners, and reveals an optional **Goal** that is sent to the planner as
  its first message. Permissions, 9router routing, the runtime profile, and the manual folder path
  moved into **Advanced**. The footer gained a **Create more** switch that keeps the dialog open
  after opening a terminal, and the primary button now states what it will do
  (`Open Claude Code` / `Create orchestration`) with a `Ctrl`/`Cmd` + `Enter` shortcut. The dialog
  itself is rounder and its title reads `New session` instead of a lowercase `new terminal`.

- Remote control now renders a real terminal on the phone. The shared output is fed through a
  terminal emulator instead of being stripped of its escape codes and dropped into a plain text
  block, so colors, box drawing, and in-place redraws (an agent's input box, spinners, progress
  bars) show as they do on the desktop instead of piling up as duplicated frames. The mirror keeps
  the desktop pane's column count, so nothing wraps mid-box; text is auto-sized to fit the screen
  width, with buttons and pinch to adjust it and horizontal panning when the terminal is wider than
  the phone. Live output is now appended incrementally rather than re-rendering the whole
  scrollback on every chunk.

- The remote chat screen is now mobile-first: the terminal fills the real height of the screen
  (the page itself no longer scrolls), the header is more compact, "Jump to latest" floats over the
  output, and the message box rises above the on-screen keyboard when it opens, growing with the
  text as you type.

- Settings → Multi-Agent & Telemetry and → About no longer show untranslated Portuguese strings
  or native browser `alert`/`prompt` popups. The scheduler, metrics, traces, plugin manager, and
  GSD audit sections are now fully localized and styled through the same design tokens as the
  rest of the Settings modal; installing a plugin now uses an inline manifest field instead of a
  browser prompt.

- A native subagent's card no longer offers to message it — it never had a real process on the
  other end, so the composer used to accept a message and then report the worker never got it.

- A worker's last report now renders as markdown instead of raw text, matching the rest of the app.

- The orchestration board is now a forest read top to bottom. The planner sits alone at the top of
  the canvas with its own product logo, connectors drop from it to every run it started, and each
  run stands above a row of its workers. Runs no longer stack down the board — they stand side by
  side, each its own tree, separated by empty board rather than by a drawn frame.

- The frames around each run are gone. Nothing is drawn around a run any more: whitespace does the
  grouping, and everything the frame used to signal — a run that failed, a run that was
  interrupted, a run still working — is now carried by the run node itself, through its state dot,
  its state word, its border and the bar of worker states along its bottom edge.

- Clicking the planner at the top of the board opens the terminal that planner runs in. When that
  terminal is no longer open the node says so instead of leading nowhere.

- The list of runs and workers in the summary rail became a real tree: each run is a row you can
  fold open to see its own workers, indented under it, with the same chevrons and indentation the
  file explorer uses. Runs that are still live open by default and finished ones start folded, so a
  planner with twenty runs stays readable. Clicking any row still brings that node into view on the
  canvas.

- The selected planner tab no longer sits on a tinted panel. Selection now reads through weight,
  contrast and its lit bottom edge.

- Redesigned the Alethe Remote home list to match the desktop Project Sidebar: a folder icon tinted
  by the project's own color replaces the old initials avatar, groups render as a plain label with a
  hairline rule instead of a boxed section, and chats sit indented under their project with the
  real Claude Code / Codex / OpenCode logos instead of letter badges. Projects with more than one
  chat collapse by default and expand on tap; searching always expands matches.

- Alethe Remote now mirrors the selected desktop theme, app icon, motion preference, and language
  while it is open. Its splash, workspace, terminal view, connection feedback, empty states, and
  recovery screens now use the same Alethe design tokens and official branding.

- Notifications that ask something now read as one line rather than a block. The choices sit
  inline as chips after the message, separated by a hairline, with a single filled chip for the
  answer most people want and a plain one for declining. Stacking buttons underneath had broken
  the single shape the notification has.

- Standardized modal dropdowns on the Todo List picker pattern, including consistent portal-based
  menus, searchable model selection, keyboard handling, long-list scrolling, and reliable clicks
  inside modal focus traps.

- Elite Indigo is now the default UI theme and the default app icon for new installations. The
  application icon, the installer icon and the installer artwork all use the same Indigo mark.

- Replaced the home and loading backdrop artwork with the same monochrome portrait, so the
  backdrop and the installer icon come from one mark.

- Updated the Windows NSIS installer sidebar artwork from the Elite Dev source design, so the
  Indigo portrait is framed as a face at 164x314 instead of being cropped to the edge of the
  panel.

- Added an Animated/Reduced motion preference and lowered the home ASCII background's CPU cost by
  caching image processing and pausing it while hidden, while preserving the creator's original 8px
  ASCII design and 30 FPS animated cadence.

- Hardened the production renderer with a defense-in-depth Content Security Policy and replaced its
  broad core/plugin defaults with the audited permissions used by the main webview. Privileged custom
  commands still depend on their own authorization and input-validation boundaries.

- You can talk to a worker directly from its card, without going through the agent that started it.
  Type into one that is working and the correction lands on what it is doing right now; type into
  one that has finished and it picks the work up again with everything it already learned. A worker
  that is busy no longer refuses: the message waits and becomes its next turn, so adding to it never
  means interrupting it.

- Workers on Windows could write files but not run anything — no build, no test, no command. Their
  sandbox cannot start programs installed from the Microsoft Store, and a Store-installed PowerShell
  was the shell they were reaching for, so every command was denied before it ran while the worker
  still reported the turn as finished. Workers now reach for the system shell instead. What they are
  allowed to touch is unchanged.

- Workers that finished used to stay running forever, one process each, until something else closed
  the app. The most recent few are still kept so their work can be followed up on, and the rest are
  let go on their own.

- Delegated work is no longer lost when Alethe closes. What each worker was asked, what it reported,
  which run and which agent session it belonged to, and the worktree it used are all kept, so the
  history is there on the next start. Work that was still in flight is shown as interrupted rather
  than as running, because its process did not survive — but the conversation did: sending more work
  to such a worker starts it again and it picks up with everything it had already read, instead of
  beginning from nothing.

- Delegated work is now something you can watch. A pane shows every worker Alethe is running as a
  card of its own — what it was asked to do, whether it is waiting for a slot, working or finished,
  how long it has taken, the plan it is following, what it reported back, how many tokens it spent,
  and whether it took an isolated worktree. It updates as the workers do, so a long-running one
  stays legible instead of going quiet. Add it from the project's add-content menu while agent
  orchestration is on.

### Fixed

- File references printed by Claude and Codex, including root-level relative paths such as
  `README.md`, are now clickable in terminal panes, open relative to that terminal's folder, and
  copy their resolved full path from the link menu.

- **Claude conversations stay with their grid panes.** Switching chats with `/new`, `/clear`, or `/resume` now updates the saved conversation even in inactive tabs and after reconnecting a terminal. Reopening the app uses the latest saved conversation, and activity in another pane no longer changes a pane's session assignment.

- Remote Control no longer reopens automatically after restarting Alethe when it was left enabled
  in saved preferences; it now requires an explicit enable action in each app session.

- Claude and Codex session callbacks are now bound to their own terminal instance, preventing a late
  response from one chat from renaming or reassigning another pane.

- Repeatedly opening the MCP panel no longer starts duplicate concurrent scans, reducing resource
  spikes when the modal is searched and closed several times.

- MCP modal operations now stop applying results after the modal closes, and short-lived skill-scan
  caching prevents repeated modal opens from walking all skill directories again.

- The usage modal now explains Codex reset credits and provides a real action to consume one when
  available, clarifying that it resets an eligible limit without deleting chats or settings.

- The usage modal now lists available Codex limit resets with their expiry details and lets users
  consume a specific reset credit.

- **Garbled accents in the plugin catalogue text.** Several strings in the Plugins preferences
  showed mis-encoded characters ("pÃ¡gina" instead of "página") in both languages.

- The "Browser" sub-option under Playwright browser in the onboarding feature list had no icon,
  unlike every other row. It now shows the Browser module glyph, aligned with the icon column.

- A plugin installed from disk never loaded on Windows: its files were requested at an address the
  webview does not resolve there. It also failed silently, leaving an empty panel with no
  explanation — a panel whose plugin failed to start now says so, and why.

- A plugin whose folder name did not match its identifier appeared in the list but could never load
  its code, failing with no explanation. Such a folder is now ignored outright.

- A plugin folder dropped straight into the plugins directory started out enabled, skipping the
  confirmation that was supposed to gate anything unreviewed. A local plugin now runs only after you
  turn it on yourself.

- Uninstalling a plugin used its display name instead of its identifier, so any plugin whose name
  differed from its id could not be removed.

- The loading placeholder shown while a graph or markdown pane opened had no styling at all, because
  it referenced a CSS class that was never defined.

- Switching the sidebar's visual style no longer resets which sidebar tab was open: the two sidebar
  shells kept separate copies of that state.

- Putting a group or project on standby now tears all of its terminal and agent process trees down
  through one reliable batch operation. Per-instance PTY registries also prevent Claude, Codex,
  shell, and MCP wrapper processes from surviving an app update or overlapping Alethe instance.

- Codex handoffs on Windows now write escaped bridge-script paths to project `config.toml` files,
  preventing `\U` TOML parse errors from blocking the receiving session.

- Dragging on the orchestration canvas now always pans it. It used to also trigger the browser's
  own text-selection drag, fighting the canvas's own pan handling.

- "Apply" on an isolated worker's worktree no longer fails with "worktree not found" when the open
  project isn't the one the worker actually ran in — it now resolves the real repo from the
  worktree itself instead of assuming the project's own folder.

- Clicking "apply" a second time on a worktree that already merged and was cleaned up no longer
  re-fails with "worktree not found" and re-offers the button — it's now treated as already done
  and the button disappears from the card.

- A link already rendered as a markdown link in a worker's report no longer also shows as a
  duplicate chip underneath it.

- An interrupted worker can be messaged again. Sending it a message is exactly how it comes back:
  Alethe re-queues it and resumes its thread with the message as its next turn, and the message box
  now says so before you send.

- The orchestration board now carries the real product logos. Claude Code, Codex, OpenCode,
  Antigravity and every other CLI Alethe knows show their own mark on the worker cards, the planner
  tabs, the summary rail and the message box, exactly like the rest of the app; a CLI Alethe does
  not recognise keeps a neutral glyph instead of borrowing someone else's logo.

- A run now looks like the parent of its workers instead of another worker. The run node states
  what it is, names the delegation, counts how many of its workers are done and carries a bar of
  its own workers' states along its bottom edge, and the same bar runs under each planner tab, so
  the shape of a run reads before any of its text does.

- Worker cards were rebuilt around one idea per line: the CLI and the worker id on top with the
  clock beside them, what the worker last said underneath, and everything else — status, context
  share, tokens, worktree, diff — demoted to a single quiet line. Context use moved to a hairline
  along the bottom edge of the card instead of a labelled row competing with the rest.

- A running worker is now visibly alive without being loud: its status edge breathes while it
  works and its clock keeps ticking, and both stop for anyone who asked for reduced motion. A
  failed worker is findable at a glance — its card is tinted, its edge is red and its run frame
  turns red with it.

- Run frames now read as groups rather than stray dashed rectangles: each one is a soft panel
  behind its own workers, tinted when the run failed or was interrupted, and the run's name is no
  longer printed twice.

- The message box moved under the canvas it belongs to, so the canvas, its input line and the
  summary rail read as one instrument. It also shows who it is aimed at, with that worker's logo
  and live state, and highlights when the message would land on the turn already running.

- The summary rail sits alongside the board for its full height now, shows the planner it is
  summarising, and lists each worker with its CLI logo next to its state.

- The tabs on the orchestration board are now the agents that asked for the work, not the rounds of
  delegation. Each agent terminal with orchestration wired in gets one tab, named after the
  terminal itself, and everything that terminal has ever delegated lives under it; calls made from
  outside a terminal collect in a last tab marked as having no planner. Picking a tab no longer
  hides work — the canvas shows every run that planner started at the same time, each one boxed in
  its own labelled frame stacked down the board, with its worker connectors staying inside its
  frame. Panning, zooming, fit, picking a worker and the message box all work across the whole
  board, and the summary rail now totals the planner instead of a single run and lists its runs so
  you can bring any one of them into view.

- Worker and planner cards now show which CLI is behind them: a small vendor mark in that vendor's
  colour on the tab of a planner and on the card of a worker. A vendor Alethe has no mark for keeps
  the neutral glyph rather than being given an invented one.

- The dot grid behind the orchestration board is fainter, so it reads as texture and no longer
  competes with the cards, frames and connectors drawn on top of it.

- The orchestration board is now a node canvas instead of status columns. The run you picked sits
  on the left as a single node — its label, its worker count and the worst state among its
  workers — and every worker it started hangs off it to the right, joined by a drawn connector, so
  the delegation that fanned out into those workers is visible on screen. Each connector is tinted
  by what its worker is doing: green while it runs, red when it failed, dashed amber while it waits
  for a slot, and plain once it is over. Workers do not depend on each other and Alethe does not
  pretend otherwise — the only links drawn are the ones that really exist. The canvas pans by
  dragging the empty background, zooms with Ctrl (or Cmd) and the scroll wheel or the corner
  control, and has a "fit" button that frames the whole run again; picking a worker in the summary
  rail centres its card. The worker cards, the summary rail, the run tabs and the message box all
  work exactly as before.

- Workers could stall each other. Correcting, cancelling, or handing more work to one of them wrote
  to that worker while holding the lock the whole orchestrator shares, so a worker that had stopped
  reading was enough to freeze every other job; the same applied to the status updates the app
  itself listens for, and to preparing isolated worktrees. All of them now happen outside the lock.

- Delegating a batch that could not be isolated left part of it behind: the jobs created before the
  failure stayed queued forever with worktrees on disk and no worker coming. A batch is now accepted
  whole or refused whole, and anything already created is cleaned up.

- Handing more work to a worker that was still busy took a second slot from the queue and never gave
  it back, so the number of workers Alethe would run shrank over a session. It is now refused with a
  reason. Stopped workers are also reaped instead of being left as zombie processes.

- Agent tools served by Alethe over HTTP rejected the clients that use them. The token header was
  matched exactly as written, but header names are case-insensitive and clients normally send them
  lowercased, so the request came back unauthorized with an empty body — which the client reported
  as a parse error rather than a rejected credential. The header is now matched without regard to
  case.

- Starting a second Alethe — a development build alongside an installed one — killed every terminal
  running in the first, along with everything those terminals had launched. On startup Alethe clears
  out terminal processes left behind by a session that ended badly, and the list it reads for that
  was kept in one fixed location shared by every build, so the starting instance found the other
  one's *live* terminals there and treated them as leftovers. The list now belongs to the instance
  that wrote it, and is ignored entirely while that instance is still running.

- Every terminal in the grid could freeze at once while the window sat behind another one, and only
  a reload brought them back. Panes drew their queued output on animation frames, which the system
  stops handing out to a window nobody is looking at, so output piled up until it crossed the queue
  limit and was dropped mid-escape-sequence, leaving each pane parked on a sequence that never
  ended. Output now also drains on a timer, so a frame that never arrives can no longer strand it.

- The Source Control panel in the right sidebar no longer stays empty for a selected project that
  has no open terminal — it now falls back to the project's default working directory.

- The ephemeral conflict-resolution agent's initial prompt is now delivered reliably to OpenCode.
  Confirming the prompt actually reached the screen used to scan the PTY's raw byte stream, where
  ANSI escape codes interleaved with the text broke any string match; it now reads the screen
  already rendered by xterm.js instead. Retyping only happens if the input box still looks
  visibly empty, and resending Enter only continues while the screen stays identical between
  attempts, so a delivered prompt is never duplicated or resent after the agent has already
  started responding.

- Closing the app now actually stops the agents it started. Shutdown handed the work to a
  detached thread that killed sessions one after another, each waiting on `taskkill`, and the
  process exited before it got through them — so terminals were left running with nothing to
  attach them to. Reopening then failed to resume those sessions, because the abandoned process
  was still holding them. The kills now run in parallel and shutdown waits for them, up to four
  seconds.

- Terminals stop refusing keystrokes while a session is being killed. Killing one runs `taskkill`
  and waits for it — under load that takes seconds — and it did so holding a lock that the
  process snapshot needs, which in turn holds the lock every keystroke goes through. One slow
  kill therefore stopped every terminal in the app from accepting input, while output, which
  never takes that lock, kept arriving: panes that could be read but not typed into. The pid is
  now read and the lock released before the kill, and the snapshot never waits on a session it
  only wants to report on.

- On Linux a browser left behind by a previous run was never cleared, so it kept the profile
  locked and the next session could not start. The check recognised only the Windows spellings;
  google-chrome, chromium-browser and microsoft-edge all went unmatched.

- The offer to show an agent's page now appears in the case that actually happens. It was raised
  only when a tab was created, but an agent attaching over the debugging protocol navigates the
  blank tab already open rather than making a new one, so the page arrived as a change to an
  existing tab and went unannounced. Each tab is still offered only once, however far it
  navigates afterwards.

- A terminal printing fast no longer stalls the whole window. A PTY hands over up to 64 KB every
  16 ms while a frame draws 16 KB, so a noisy command outran the terminal four to one and the
  queue grew without limit: the pane kept drawing output from minutes earlier and asked for a
  frame every 16 ms indefinitely, which starved every other pane, since they all draw on the
  same thread. The backlog is now capped and the oldest output is dropped, so a terminal under
  a flood shows what is happening now instead of replaying what already scrolled past.

- Reloading a browser pane now actually refetches the page. It discarded the tab and opened a new
  one, which landed on the same cached copy, so an edited page kept showing its old version. The
  tab is kept and reloaded without its cache instead.

- Reloading a browser pane now bypasses the cache and keeps the tab it is showing. It used to
  discard the tab and open a new one, which landed on the same cached copy, so a page being
  edited kept coming back unchanged no matter how many times it was reloaded.

- The topbar customization pencil no longer reserves empty space while hidden and expands only
  when the status area is hovered or the control receives keyboard focus.

- Parking a terminal to free memory now says so. It kills the process tree, so the pane simply
  fell silent and was indistinguishable from a frozen one, and the restart that brings the
  session back was not something a reader had any reason to try.

- Confirmation dialogs work again. The permission for them was missing, so every confirm — including
  the one guarding app close — was rejected before it could be shown, and the action behind it was
  silently abandoned.

- Two Alethe instances no longer redirect each other's agent events. The hook endpoint was written
  to a single shared file, so whichever started last captured the events of both.

- Terminals are no longer killed behind your back under memory pressure. At critical pressure
  the app terminated one hidden, idle session every five seconds and never brought any of them
  back, so a burst of memory use from anything on the machine left a row of dead terminals that
  each had to be started again by hand. It did this even on the default policy, which promises
  that a session is only ever terminated after you opt in. Manual mode is now honoured at every
  pressure level and warns instead.

- A browser pane showing a tab that was not in the foreground stayed blank forever. Chromium
  reports a background tab as hidden and stops rendering it, so its screencast produced no
  frames at all; the tab is now brought to the front before streaming starts. This is what made
  a pane opened next to other tabs, or one watching a tab an agent had opened, never paint.

- The embedded browser pane no longer hangs on "Connecting to the browser". It depended on the
  translation function, which is rebuilt on every render, so each repaint tore the session down
  and opened a new one and no first frame ever survived.

- Starting an agent no longer opens a browser. Every Claude terminal used to launch one just to
  fill in the Playwright endpoint, and because the check and the launch were not serialised,
  terminals starting together each launched their own; restoring a workspace could therefore
  open several browsers at once and exhaust memory. The shared browser is now started only when
  something actually needs it, agents attach to it when it is already running, and Playwright
  falls back to its own default otherwise.

- The automation browser is now shut down with the app and any copy left by a previous run is
  cleared on startup. Chromium deliberately detaches from the job object that ties every other
  child process to Alethe, so it used to survive a crash and keep holding its profile.

- Memory relief actually runs now. The resource manager raised one event per pressure level and
  nothing on the frontend listened to any of them, so every level was a no-op — and the most
  severe one was emitted as `resource::drop-caches`, a name no listener could match. Cached
  polling results are dropped from medium pressure upward, and at critical pressure the app now
  says how little memory is left and how much the terminals are holding, instead of freezing
  without warning.

- The embedded browser no longer escapes its pane. Its native surface is composited above the
  page, so an ancestor's `overflow: hidden` never clipped it and the raw bounding box let it
  overhang the layout; the surface is now measured against every clipping ancestor and the
  viewport. A browser living in an inactive workspace tab stayed on screen over the active one,
  because a hidden tab keeps its layout box. Re-showing a hidden surface could reveal it at its
  previous position, and a move that failed was remembered as applied and never retried.

- Dropdowns, confirmations, an in-flight pane drag and a display scale change now hide or
  resync the native surfaces, which previously only reacted to dialogs and menus.

- Switching the app icon had no effect in packaged builds. The icon bytes were loaded with
  fetch, which answers to the Content Security Policy's connect-src, and the bundler inlines
  the smaller icons as data URLs — a scheme connect-src does not allow. The picker still
  rendered every option because images are governed by img-src instead, so the selection
  moved while the window icon never changed. Inlined icons are now decoded directly.

- The embedded browser pane no longer escapes its cell on scaled displays. Its webview was
  positioned with CSS-pixel coordinates while the window places child webviews in physical
  pixels, so the two only lined up at a device pixel ratio of 1 — on a HiDPI screen the
  browser was drawn oversized and offset, covering the rest of the layout.

- Changing the terminal palette now repaints the rows already on screen. Only the option was
  being swapped, so existing output kept the previous colours until the next redraw.

- Terminal text no longer disappears on light themes. xterm's built-in ANSI palette assumes a
  dark background, so anything an agent painted as white or bright white rendered white on a
  light surface. Light themes now carry an ANSI palette that keeps every hue — so agent
  branding survives — and re-points only the neutrals that would otherwise vanish.

- Light-theme detection is now derived from each theme's own background luminance instead of
  a hardcoded pair of theme names. The OpenCode icon and the Markdown pane were picking their
  dark-theme variants on any light theme outside that pair, rendering a pale icon and dark
  syntax highlighting on a light surface.

- The terminal no longer falls back to the dark palette when the selected theme has no
  terminal colours of its own. Orca had been silently rendering a dark terminal since it was
  added, and every light theme showed the same mismatch. The resolver is now an exhaustive
  map, so a theme without terminal colours fails the build instead of shipping wrong.

- Windows updates no longer close the app without coming back. The update manifest pointed Windows
  at the MSI, but the installer nearly everyone actually has is the NSIS `setup.exe` the download
  page serves. An MSI applied over an NSIS install neither upgrades it nor restarts the app, so the
  updater downloaded, closed Alethe, and left the old version behind. The generic Windows entry now
  points at the NSIS installer; the `-msi` and `-nsis` entries are still published for anyone
  pinning one deliberately. Existing installs that ended up with both an MSI and an NSIS entry
  registered will settle onto NSIS after this update.

- The **Continue in Claude Code** button in the agent handoff dialog was unreadable. It painted its
  label with a colour token that does not exist anywhere in the app, so the text fell back to the
  inherited foreground and sat light-on-accent.

- Installing a CLI from inside Alethe no longer ends in a dialog that spins forever. The install
  screen now watches for the CLI itself while the installer runs, instead of waiting only for the
  installer's shell to exit — some of them hand the prompt back or leave a progress bar behind and
  never exit — so the dialog closes on its own as soon as the CLI is really there. Detection also
  re-reads the machine's environment on every check, so a CLI that adds itself to PATH is found
  without restarting the app.

- AppImage no longer crashes on Arch Linux and other non-Ubuntu distributions with AMD/NVIDIA GPUs
  under Wayland (`EGL_BAD_PARAMETER` on startup). The Wayland client libraries bundled by
  `linuxdeploy` conflicted with the host system's versions; the build now tells the bundler to
  leave them out and let the OS supply them.

- Multiple features (Graphify, GSD plugin, AI Memory) now share a lock when writing to
  `opencode.json`, preventing race conditions where concurrent read-modify-write cycles
  clobbered each other's MCP entries.

- On Linux, killing a terminal left grandchild processes (node, claude, codex, MCP servers) running
  as orphans. The `kill_process_tree` function was a no-op on non-Windows, so only the immediate
  shell died while its descendants survived. It now sends `SIGTERM` to the entire process group
  (portable-pty already calls `setsid()`), waits 200 ms, then escalates to `SIGKILL`.

- On Linux, orphaned agent and shell processes could outlive the app because the kill-on-close
  guard was a no-op. The Windows implementation uses a Job Object that kills descendants when the
  app exits; on Linux the guard now reports as active and relies on the shutdown handler (which
  sends `SIGTERM` to every process group) combined with orphan sweep at next startup.

### Removed

- Removed the previous app-icon themes; the icon picker now offers only the four Elite
  marks. Preferences still pointing at a removed icon are migrated to Elite Original on
  load. The UI themes they shared a name with are untouched.

## [1.6.0] — 2026-08-17

### Added

- Added Normal and Clean application-wide visual styles. Normal preserves the production UI with
  colored borders and rounded surfaces, while Clean uses the new compact project tree, flat right
  sidebar, square terminal containers, restrained hover states, and single-row profile footer.
- Added shared Clean visual tokens for row and control heights, spacing, radii, borders, hover
  surfaces, and transition behavior so the minimal language can be extended consistently.
- The onboarding now asks which interface style to use (Normal or Clean) with a live preview of each
  one, right after the theme step.
- Claude Code and Codex conversations can now be continued in the other agent from the terminal
  toolbar or Recent chats — so hitting a usage limit on one agent no longer ends the conversation,
  you carry it into the other and keep working. Alethe builds an editable context packet, redacts
  anything that looks like a secret, token, password, API key or credential before it leaves the
  machine, opens the target agent in a new pane, keeps the source conversation available, and
  removes the temporary packet after the first target turn or when its pane is closed.
- The right sidebar now keeps a cumulative, per-profile history of up to 12 recently opened
  Markdown files as switchable tabs, persisted across app launches. Markdown files can be sent
  there from the Explorer or dropped from the desktop, history tabs can be closed individually,
  and they remain available while visiting the Todos, Git, or MCP sidebar modes.
- GitHub Copilot CLI is now available as an agent throughout onboarding, installation, quick launch,
  terminal creation, sub-tabs, CLI path overrides and unrestricted mode.
- New **Golden Premium** theme, with its own terminal palette.
- New **MCP** tab in the right sidebar: a single place to see every MCP server configured on the
  machine, grouped by server name and showing which agents have it. It reads Claude Code
  (`~/.claude.json`, `.mcp.json`), Codex (`~/.codex/config.toml`), OpenCode (`opencode.json`) and
  Antigravity (`~/.gemini/config/mcp_config.json`), with a Global/Project switch — so a server
  present in Claude but missing in Codex is visible at a glance. At project scope it also reads the
  servers `claude mcp add` writes by default, which Claude keeps inside `~/.claude.json` under the
  project's entry rather than in the repo, and labels each row with the file it came from. Environment values are masked and
  only leave the backend one key at a time, on an explicit click. A config that cannot be parsed is
  reported as read-only and is never written to. Servers can be added, removed and enabled/disabled;
  every write is preceded by a backup, validated by re-parsing the result and checking that no other
  server changed, and committed atomically. A server can be **copied from one agent to another** in
  one click, and adding a new one takes a form, a pasted JSON block in any of the shapes the agents'
  own docs use, or a search of the official MCP registry — which turns a published package into a
  ready-to-run command and pre-fills the variables it expects, marking the secret ones empty. The
  last successful search of each term is kept on disk so the list still opens when the registry is
  unreachable, labelled with the date it was captured. Alethe translates a server to each target's
  format and refuses, rather than silently dropping, a field the target cannot express. A per-agent
  **Check** button asks the agent itself whether it can actually reach each server — the one thing no
  config file can answer. The first time the app opens with the feature on, a card shows what was
  found and offers to align the agents in one click; it can be reopened at any time from
  Preferences → Features, where the whole feature can also be turned off.
- The MCP tab splits into **Servers** and **Skills**, each with its own search and an **Add more**
  button that opens the manager straight on the registry search. Every row shows the icon of each
  agent that has the entry, greyed out for the ones missing it, and a row of agent buttons filters
  the list down to a single agent. A server or a skill can be removed from every agent at once
  instead of one row at a time, and the add flow asks which agents get it before writing anything.
  The registry search filters by whether a server runs locally or remotely.
- A **Skills** tab in the same manager lists every skill installed for each agent, reading
  `~/.claude/skills`, `~/.codex/skills` and the shared `~/.agents/skills` store. It resolves links
  (including Windows junctions) so a skill shared between agents is shown once with its real
  location, renders the SKILL.md frontmatter, folder structure and body, and surfaces where the
  skill was installed from. Skills that ship with the agent are locked and cannot be deleted;
  removing a linked skill unlinks it from that agent only and keeps the shared copy the other
  agents point at.
- Grid layouts are now edited directly on the grid. Every pane and every project container carries
  resize edges: dragging against a neighbour resizes the tracks as before, but dragging towards an
  empty cell stretches the pane over it, cell by cell. Double-clicking an edge — or the expand button
  that appears on a pane with empty space next to it — makes that pane swallow all the free space
  around it, so a lone pane on the bottom row can finally take the whole row without opening a
  dialog. Empty cells also became drop targets: dragging a pane or a container onto one moves it
  there instead of swapping with a neighbour.
- The project container header has a **+** button that creates a new terminal in that project.
- Agents that are not installed can now be installed from inside Alethe. The onboarding agent step
  and the "not found" overlay of a terminal both offer an **Install** button that runs the official
  installer in a real shell and streams its output, then confirms the CLI is reachable before
  reporting success. Alethe probes the machine for Node, npm, WinGet, Scoop and Chocolatey and only
  offers the methods that work there, preferring each vendor's official installer — which needs no
  Node — and listing the alternatives under **Other ways**.
- A **Recent chats** button on the terminal toolbar, next to Open in VS Code, lists the Claude and
  Codex conversations of that pane's working directory and resumes any of them, either in a new pane
  on the current grid or in the pane it was opened from. The panel opens on the tab matching the
  pane's agent, and unrestricted mode is a checkbox applied to the resumed session.
- **Ctrl+B** toggles the left sidebar open and closed. The topbar button now shows the shortcut in
  its tooltip.
- When an agent can only be installed through npm and Node.js is missing, its install dialog now says
  so instead of dead-ending on "no automatic installer". It offers a one-click Node.js install
  through WinGet, Scoop or Chocolatey when one of them is available, and a **Download Node.js**
  button otherwise. Once Node lands, the agent's own installer appears without reopening the card.
- Freebuff and Mimo can now be installed from inside Alethe like the other agents, with their
  documentation links — until now they were the only agents with no installer at all.
- Installed agents can be **uninstalled** from the onboarding agent step. Confirmation happens in a
  dialog that shows the exact command about to run, and the agent is only reported as removed once
  its CLI can no longer be found. Only one agent can be installed, updated or uninstalled at a time —
  package managers share a single global directory and corrupt each other when run in parallel.
  Agents whose only installer is a vendor script offer no uninstall, since none of them documents
  one and guessing what to delete
  would be worse than doing nothing.
- Agents with a newer release published on npm can be updated in place from that table.
- Right-clicking a terminal pane pastes the clipboard (text, images and files) when nothing is
  selected; with a selection, the right click copies it and clears the highlight.
- A URL printed in a terminal can now be opened as a browser pane in the grid, next to the existing
  "open in app" and "open in browser" actions — the same one-click **Open in grid** that Markdown and
  video links already had.
- The Files sidebar now supports quick previews, adding or dragging files into the workspace grid,
  revealing entries in File Explorer, renaming, and confirmed deletion. Git file rows can also open
  the working file in the grid or reveal it alongside the existing stage, discard, commit, and sync actions.
- Browser panes now offer app-first, balanced, and keep-alive resource modes. App-first is the default,
  and every mode releases hidden native webviews when Alethe detects memory pressure.
- The layout organizer now includes adaptive presets and keeps the eight most recently saved layouts
  separately for each project, group, and workspace.
- New **Ember** interface theme: cool charcoal surfaces, hairline dividers and a single ember-orange
  accent for live state, with a matching terminal palette. Selectable in Preferences → Appearance and
  as the terminal theme; it does not ship a native app icon variant.
- Remote control now pairs through a **short-lived pairing window**. The QR code is valid for two
  minutes and stops working as soon as one device pairs; a paired device receives its own session
  token and can be revoked individually. Preferences → Remote control can reopen or close the window
  at any time.
- A message sent from a paired phone now raises a desktop notification naming the device and showing
  what it sent, so remote input is never silently typed into a terminal.
- Individual terminals can now be hidden from remote devices from the sidebar context menu. A hidden
  terminal disappears from the phone's list and its output and input are refused server-side.
- Remote control gained a **read-only mode** (on by default) and a separate switch that decides
  whether plain shell terminals accept remote input. With both at their defaults a paired phone can
  watch terminals but cannot type into them.
- Session scans that take longer than 250 ms are now recorded in `logs/app-events.log`.
- Restored browser panes in the workspace grid. **Add browser** is available from the app menu
  and each project's three-dot menu, opens a dedicated URL and settings dialog, and runs every
  page in a native incognito webview whose cookies, cache, autofill, and site storage are discarded
  when the pane closes.
- Added a live Remote Control device counter to the top bar with direct access to the connection
  panel.
- The project editor now warns when its folder is not a Git repository and offers initialization
  without leaving the dialog.

### Changed

- The sidebar's **Organization** block is back to the 1.5.0 layout: the label with the four layout
  modes, plus the workspace grid button — the reworked panel with stacked icon rows and a scope
  switch in its header was reverted.
- The right sidebar no longer depends on the Todos feature being enabled — it now appears whenever
  Todos, MCP, or Git-on-the-right is active.
- Installing an agent now happens in a dialog. It lists every method that works on this machine —
  the vendor's own installer, npm, WinGet, Scoop, Chocolatey — with the exact command each one runs,
  and you pick which to use instead of being given one button and a hidden "other ways" list.
- The onboarding agent step was rebuilt as a table. Every agent is one row with its icon, the
  resolved path of its CLI, the installed version, a status tag, and its actions — install, update
  or uninstall — so all rows line up regardless of what each agent offers. Above it there is a
  counter strip (enabled, up to date, with updates, installable), a search field that matches on name
  or path, and All / Detected / Installable filters. A **Scan again** link re-runs detection without
  leaving the step, for when an agent was installed outside Alethe.
- GitHub Copilot is drawn with its official mark instead of the generic robot placeholder, so every
  agent in the app now carries its own logo.
- Setting MCP up is no longer a step of first-run onboarding. It is offered once as its own card
  after the app opens, and stays available in Preferences → Features — onboarding goes back to five
  steps.
- The layout designer dialog now uses the same drag-and-drop engine as the rest of the app. Cards
  follow the cursor without lag, only the cell under the pointer lights up, a plain click still just
  selects, and cards are resized with the same edge handles as the real grid.
- Switching workspace tabs no longer reloads them. Every tab in the tab bar — the same ones Ctrl+Tab
  cycles through — stays mounted in the background instead of being torn down, so its terminals keep
  their scrollback, their PTY attachment and their scroll position. Coming back to a tab no longer
  shows a boot spinner and never restarts anything, however many projects you move between. The two
  most recently used background tabs also keep receiving output, so returning to them costs nothing
  at all; the rest pause their stream while hidden and redraw on return. None of them are suspended
  for being idle while they stay mounted. A tab that produced no output while it was away skips the
  redraw entirely and comes back untouched.
- The terminal boot overlay uses the same dot-matrix loader as the sidebar instead of its own
  spinner.
- Terminals start faster. Resolving an agent's launcher scanned every directory in PATH on every
  boot; successful lookups are now remembered and revalidated against the file itself, so installing
  or removing a CLI is still picked up immediately.
- Critical Windows memory pressure now suspends one eligible hidden idle runtime at a time, preserving
  session scrollback while preventing system-wide stalls that can make even Alt+Tab stop responding.
- High-volume terminal output now coalesces runtime activity timestamps, avoiding repeated global
  state updates and skips remote-control serialization when no remote device is connected, without
  delaying terminal rendering or process I/O.
- Spotify playback widgets now share connection and track requests instead of polling the backend
  independently.
- The title bar now uses a lightweight connected-device count and pauses remote-control polling while
  the app is inactive, avoiding repeated QR-code generation for a badge update.
- Native browser panes now share one overlay observer instead of each watching the entire application
  DOM independently.
- Remote-control polling now reuses the pairing QR code until its URL or token changes.
- GSD session watching now reads child state in one background command instead of launching three Git
  root-resolution processes per watched item every five seconds.
- Layout editing now provides a smoother drag preview, a clearer preset/history library, and reduced-
  motion support. Sidebar activity indicators now share the trailing action slot with the three-dot
  menu, while Todo edit and delete actions no longer reserve empty space before hover or keyboard focus.
- Repository instructions now explicitly require English for source comments, JSDoc, internal logs,
  documentation, changelog entries, and default user-facing strings.
- Windows installers now include the official WebView2 bootstrapper and automatically install the
  Evergreen Runtime when it is missing, instead of downloading the bootstrapper separately.
- App icon choices now update the running native window and taskbar icon immediately.
- Memory monitoring no longer parks runtimes, closes tabs, or blocks new sessions automatically.
  Memory Analytics now bases its health alert on available Windows memory and keeps session closure
  under explicit user control.
- Resource health is recorded periodically in `logs/resource.log`, and failed `projects.json` saves
  are logged and retried instead of being silently discarded.
- Everything inside a group now sits indented under a barely-there rail that picks up the group's
  color on hover, so a grouped project is distinguishable from a loose one without adding noise.
- Groups and projects now expand and collapse with a short height-and-fade animation, and the
  disclosure chevron rotates instead of swapping icons. Both respect reduced-motion.
- Group headers now read as section labels — quiet 11px text and a rule line, with no folder mark —
  so they are no longer mistaken for project rows, and project and session rows were tightened to a
  28px scale so the group no longer competes with them.
- Reworked both sidebar styles into a flat three-level list. Groups are now section dividers (label,
  rule, add and collapse actions) instead of a tree level, every project renders as a single folder
  row with its sessions underneath, and the boxed active-project card, its primary badge and its
  separate new-terminal button are gone — the row's + creates a session and clicking a group header
  only expands or collapses it.
- Row actions (+ and the three-dot menu) now appear on hover, and the selected session is marked
  only by a solid background.
- Hidden and paused agents are now signalled only by a desaturated agent logo and a softer name —
  the strikethrough and the italic "disabled" styling are gone.
- The agent logo is now the leading element of every terminal row; the running indicator and the
  response-ready badge moved to the right end of the row.
- Standardized the entire changelog in English and made English the explicit default language for
  versioned repository content and commit messages.
- Simplified Clean sidebar selection with subtle background feedback and no side markers, preserved
  animated running-state indicators, removed the Ungrouped heading and Primary badge, increased tree
  spacing, and added a direct new-terminal action to every project.
- The Clean sidebar footer now keeps the latest known Spotify track visible when playback is
  inactive and stays hidden when no real track is available, without an empty connection prompt.
- Clean mode now presents a dedicated New Agent action, folder-based project rows, one focused row at
  a time, dimmed inactive agent icons, and matching flat selection feedback in the top bar.
- Extended Clean styling across dialogs, dropdowns, context menus, workspace panes, browser/video/
  Markdown surfaces, sub-tabs, Home cards, empty states, and floating inspectors with neutral focus,
  flat hover feedback, reduced motion, and no heavy elevation shadows.
- Tightened the Clean sidebar tree: New Agent moved below the toolbar and reads as a quiet row,
  project rows dropped the branch label, agent counter and standalone AI icon, every project now
  expands by default with its own chevron, and group, project and terminal rows were reduced in
  height with clearer indentation between the three levels.
- Removed finished-agent badges from Clean sidebar items while preserving the aligned state gutter
  and animated working indicator for agents that are actively running.
- Removed the workspace's animated gradient focus frame in both visual styles, increased the Clean
  sidebar's separation between groups and projects, and added group logo selection to both group
  creation and editing with a folder fallback.
- Removed the space-consuming terminal header bar in both visual styles and kept its controls
  available in a compact hover overlay that does not reduce terminal content height. The overlay
  now also shows the active conversation's agent logo and name on the left.
- Spotify now refreshes existing connections automatically and falls back to the most recently
  played track when nothing is currently active, while connection prompts no longer appear in the
  sidebar or Home dock.
- Increased inactive Clean top-bar tab and logo contrast, aligned Spotify and profile footer rows to
  the same proportions, and restyled the profile menu with the shared compact Clean popover metrics.
- Matched the Clean right sidebar to the left sidebar's flat toolbar, controls, spacing, and list
  treatment, and standardized every Clean menu and dropdown on the profile menu's smooth entrance
  motion, including model, project, agent-usage, context, Home, and terminal-link selectors.
- Project and group rows now prefer their configured logo over the folder fallback in Clean mode,
  and the right sidebar mirrors the left toolbar's button sizing, spacing, utilities, and active states.
- Claude rows in both sidebar styles now show the live conversation title, falling back to the first
  user prompt and then the agent name, with long titles truncated without disturbing row actions.
- Groups are always ordered above loose projects at every sidebar level, orphaned subgroups remain
  visible at the root, and configurable group logos replace the folder fallback in both styles.
- The Clean Organization layout strip now matches the 40 px footer rhythm with compact, flat controls.
- Extended Clean mode to the remaining top-bar controls: flat icon buttons without scale-on-hover,
  borderless usage, RAM, profile and sync pills, and a lighter usage popover.
- Visible-pane calculations now run once per state update and are shared instead of running once per
  open pane.
- Off-screen terminal history loading is deferred until the pane becomes visible, and heavy TUI
  writes are processed in 16 KB chunks instead of 64 KB chunks.

### Removed

- The Merge Center is **out of this version and will return in a later one**. Out for now: its
  sidebar panel, the **Merge** tab of the project editor, the branch testing dialog, the merge store,
  and the `merge_analyze` / `merge_prepare` / `merge_finalize` / `merge_abort` /
  `merge_preflight_abort` / `merge_rebase_onto_target` / `merge_force_cleanup` backend commands,
  along with the `merge_analyzer` and `conflict_resolution` modules behind them. Projects do not
  carry a post-merge action setting in this version. Worktrees, the conflict-resolution agent
  settings and GSD Sync are untouched — they only shared the `merge.` prefix.
- Removed the optional GitHub repository clone field from the new-project dialog.
- Removed the Infinite Rainbow project-color option, its animated styles, and its workspace focus
  treatment. Existing invalid or retired accent values now fall back to a stable solid color.
- Removed the unused WebGL terminal rendering path and dependency. Terminals continue to use the
  Canvas 2D renderer without a behavior change.

### Fixed

- Panes running in a worktree now resume their conversation. A pane created with worktree isolation
  came back as a fresh agent every time the app reopened, with its history gone and its sidebar title
  never filled in, while panes in the repository root were unaffected. Claude folds a dot into a
  hyphen when it names a project's session directory, and worktrees live under
  `<repo>/.alethe/worktrees/<id>` — so the computed directory never existed, the pane never learned
  its real session id, and each reopen saved an empty session over the pointer to the real one.
- The left and right sidebars no longer come back collapsed. A collapsible panel closes itself
  whenever the layout squeezes it under its minimum width — which is what minimizing the window, or
  restoring it narrow, does to both sidebars at once — and nothing ever reopened them, so they stayed
  shut even though the saved preference still said they were open. They are now reopened whenever the
  window has room for them again.
- The left and right sidebars no longer close on their own. Closing the app tears the window down and
  the panel group reports one last zero-width layout on the way out, which was saved as if both
  sidebars had been collapsed by hand — so the next launch opened with both closed. Layout changes
  that arrive while the window is hidden are now ignored. Separately, dragging a separator until the
  sidebar collapsed left its "the user is resizing" flag stuck on, because a collapsed separator
  stops receiving pointer events and never saw its own release.
- Picking a server in the MCP manager's list now switches the detail panel. Opening the manager from
  a server row in the sidebar pinned the selection to that server: every click re-ran the effect that
  applies the requested server and snapped the list straight back.
- Continuing a Claude conversation in Codex no longer launches Codex with `--add-dir`, a Claude Code
  flag that Codex rejects on startup.
- A Codex pane that was not visible when it started now recovers from a busy session on its own. The
  bootstrap error is written and the process exits before the stream listeners exist, and a hidden
  pane never read the buffered output, so the retry that opens a fresh session never ran.
- Home now adapts to the width of the pane it is in, not the width of the window. Its layout was
  driven by window breakpoints, so opening Home in a narrow pane of a wide window kept the wide
  layout: the shortcut pills spilled outside the "new terminal / new project / new group" cards and
  the message count in the activity card ran over the word next to it. The sections now collapse on
  the space they actually have, long labels truncate instead of overflowing, and the big activity
  number scales with its card.
- Two paths inside the same parentheses are no longer underlined as one link. A path opened right
  after a bracket ran straight to the closing bracket, ignoring every space in between, so
  `(/pt-br/vitrine-dupla/projetos e /en/double-showcase/projects)` came back as a single link. The
  bracket now only caps the link instead of defining it, and each path is detected on its own.
- An extensionless path in terminal output no longer swallows the rest of the sentence as a link:
  `/pt-br/vitrine-dupla/trajetoria — 5 variações` used to underline the whole line. A space now ends
  the link unless a file extension is waiting on the other side, which is what a path with spaces
  actually looks like.
- Invalid CLI overrides are rejected instead of being saved and launched. Existing invalid overrides
  are cleared automatically, preventing the Antigravity desktop application from opening when Alethe
  expects the `agy` command-line executable.
- The agent update button in onboarding no longer fails silently. It decided success purely by
  checking whether the CLI binary was still on PATH, which is true even when the update itself
  failed (network error, permission denied, ...), since the previous binary is still there. The
  installer's real exit code is now checked first, and a failed update shows a toast instead of
  quietly leaving the CLI on its old version. It also now catches the case where the installer
  genuinely succeeds but a second, unmanaged install of the same CLI earlier on PATH shadows the
  one that was just updated: if the resolved binary's version hasn't moved, the update is reported
  as failed and the toast names the shadowing binary's path instead of reporting a false success.
- Antigravity no longer shows "Version unknown" forever in onboarding. Latest-version lookup only
  ever checked the npm registry, and Antigravity ships through a native installer instead of npm,
  so it never had a package to look up. It now falls back to the latest tag on its public GitHub
  releases when an agent has no npm package.
- A terminal that accepted keystrokes but rendered nothing — recoverable only by restarting it — now
  recovers on its own. Output is gated per PTY by a visibility flag, and the call that switches it
  back on was silently ignored whenever it landed while the session was spawning or restarting,
  leaving the stream off with nothing to turn it back on. The resource sampler now re-asserts
  visibility for every PTY on each pass, so a stuck stream clears within one sample instead of
  lasting until the terminal is restarted.
- An agent pane no longer loses the conversation it was resuming when you leave and come back to it
  quickly. The saved session was being read destructively at launch, so a pane torn down mid-launch —
  switching workspace tabs with Ctrl+Tab, for example — erased the only record of its conversation and
  came back on a different chat. The record now survives until a new session actually replaces it.
- The terminal "command not found" overlay was written in English regardless of the selected
  language; its text now goes through the translation system like the rest of the app.
- A pane no longer starts an empty chat when you come back to it after a long time away. The session
  claim that prevents two panes from writing to the same conversation was tied to the PTY id, so a
  PTY that ended on its own — parked by memory control, suspended, or killed — left the conversation
  permanently marked as taken and the pane silently dropped its own session id.
- Reopening a pane no longer replays its history line by line. The stored scrollback was fed to the
  terminal in 16 KB slices, one rendered frame each, so a large buffer visibly scrolled from the top
  down to the prompt and took seconds; it is now written in a single pass straight to the bottom.
- Switching conversation from inside the CLI with `/new` or `/resume` now sticks. Alethe pinned the
  session id given at launch and sent the old one back on the next restart, dragging the pane to the
  previous chat.
- Ctrl+Tab did nothing after coming back to the app from another window. Returning left the webview
  with no focused element, and WebView2 then kept the key for its own focus traversal instead of
  handing it to the app. Focus is now parked on the app shell whenever nothing else holds it, so
  every shortcut keeps working. Ctrl+Tab also focuses the first terminal of the tab it switches to,
  instead of switching with the keyboard pointed at nothing.
- Agent CLIs installed through Homebrew were invisible on macOS. An `.app` launched from Finder does
  not run as a login shell, so it inherits the minimal Launch Services PATH without `.zshrc` /
  `.zprofile`. Launcher discovery and the PATH rebuilt for terminals now include the default Homebrew
  prefixes (`/opt/homebrew/bin` and `sbin` on Apple Silicon, `/usr/local/bin` and `sbin` on Intel) as
  a fixed fallback.
- The Antigravity usage widget showed "—" on Linux. The OAuth token lookup used an explicit keyring
  target required by the Windows Credential Manager, which prevented the Linux Secret Service (GNOME
  Keyring / KWallet) from finding the entry written by the `agy` CLI. Credential discovery now
  supports both layouts and also looks for the `agy` binary in `~/.local/bin` and `~/.cargo/bin` on
  Linux and macOS.
- Pasting an image or files into a terminal did nothing on Linux, silently. `read_clipboard_payload`
  was implemented on Windows only and errored out everywhere else without falling back. A Linux/BSD
  backend using `wl-paste` / `wl-copy` (Wayland) or `xclip` (X11) now handles screenshots, images
  copied from the web (`image/png`) and files copied in a file manager (`text/uri-list`). macOS is
  still unimplemented.
- **Remote control is now off by default and stays off until you turn it on.** Alethe used to open a
  LAN listener on every launch, and the on/off switch was lost when the app restarted. The setting is
  now saved with your preferences and the listener only starts while it is enabled.
- The remote pairing address and QR code are only shown while a pairing window is open, and the
  address the phone uses is no longer carried in the page URL after pairing.
- Remote control session lifetime, the device limit, and per-device revocation now apply to the whole
  remote surface. They previously only guarded the live WebSocket, so an expired or revoked device
  could still read terminal output and send messages over HTTP.
- A paired phone now only receives output from the terminal it is watching. Every terminal's output
  was previously broadcast to every connected device.
- The remote workspace listing now sends only the fields the phone renders, instead of copying raw
  workspace records.
- Remote requests split across network packets are no longer truncated, oversized requests are
  rejected, and a failed request always gets a response instead of leaving the phone waiting.
- Remote connections now time out, are capped in number, must authenticate within ten seconds, and
  repeated bad tokens temporarily block the offending address — a device on the same network can no
  longer exhaust the app's connections.
- Remote control now re-reads the machine's network address every time it is enabled, so the pairing
  QR code stays valid after switching Wi-Fi networks.
- The **App icon** setting in Preferences → Appearance now actually changes the taskbar and window
  icon. It previously sent the bundled asset URL to the native window, which silently failed, so the
  icon never left the default variant. Each icon now ships at 32, 48, and 64 pixels and the variant
  matching the display scaling is used, so the taskbar no longer shows a blurry downscale.
- Submitting `/new` in an agent terminal now clears both the visible conversation and its persisted
  terminal scrollback, so the fresh session no longer inherits the previous conversation on screen.
- Terminals now recover automatically when a native PTY write stalls instead of blocking every
  later keystroke until a manual refresh, and use the stable xterm DOM renderer to avoid a renderer
  transition race that could leave the terminal unable to accept input.
- Large terminal pastes now use bounded high-throughput IPC chunks, preserve Unicode boundaries, share
  the normal input queue, skip synchronous per-character prompt-history work, and always close
  bracketed-paste mode after partial failures. This prevents Claude Code and Codex pastes from freezing
  the app, interleaving with typing, or stopping halfway.
- Native browser panes now remain hidden for the full lifetime of modal and menu overlays, including
  closing animations, preventing them from flashing above or interfering with dialogs.
- Opening a terminal's tabs lane now moves only its left floating identity to the right, while the
  existing right-side actions remain anchored in place. The pane drag handle moves into the lane,
  directly above its tab items, so it no longer covers terminal content.
- Fixed the freezes and runaway memory growth introduced with the new sidebar. The conversation
  title shown on each session row was rescanning and fully parsing every Claude session file of the
  project — up to hundreds of MB — every 12 seconds, on the thread that serves the whole UI. Rows
  now read only their own session file, off the main thread, and stop once the title is known.
- Session scans no longer load a whole record into memory, so a single oversized message can no
  longer abort the app with an out-of-memory error and take every open terminal down with it.
- Closing the app no longer crashes or becomes unresponsive mid-shutdown. Process-tree cleanup now
  runs outside the native event loop, while a frontend deadline destroys the window if the native
  quit request does not settle, so slow Windows process termination cannot hold the interface open.
- The corrected Windows installer now identifies itself as 1.5.1 so it reliably upgrades existing
  1.5.0 installations instead of entering same-version maintenance mode.
- Sidebar visibility and widths now change only after explicit user input, so startup and automatic
  layout adjustments cannot close a sidebar or overwrite its saved size; pending workspace changes
  are also flushed before the native window closes.
- Prevented private browser panes from failing to start when development-mode effect remounts
  briefly overlap while a previous native webview is closing.
- Fixed the Git initialization button contrast across accent colors by using the theme's matching
  foreground token.
- Fixed project-name overflow so long paths use a clean ellipsis without colliding with status
  badges in either visual style.
- Fixed backup imports by excluding locked WebView runtime caches, ignoring those entries in legacy
  archives, validating the archive before deleting local data, and closing active terminals before
  restoration.
- Clean sidebar group headers now only expand or collapse the tree instead of also adding every
  project in the group to the workspace.
- GitHub repository cloning no longer depends on a hardcoded `D:\Projects` directory. The selected
  destination is now respected, with `~/Alethe/<repository>` as the cross-platform fallback.
- Background agents now report completion through the lightweight off-screen activity channel.
- Lightweight background output is accumulated between updates instead of being discarded, so
  activity detection and Codex busy-session recovery remain reliable off screen.
- Output written while an agent pane restores its history is replayed after the restore instead of
  leaving a permanent gap.
- Remote Control no longer drops accented characters when a UTF-8 sequence crosses a buffer cut.
- Memory-pressure spawn blocking now queues every new request. The reduced concurrency ceiling only
  controls how many existing waiters may be released.
- Synchronized the bundled GSD plugin version with its actual v11 content so older worktrees receive
  automatic updates.
- Main terminals can no longer claim a GSD child conversation merely because GSD monitoring was
  disabled after its sentinel file had been created.
- New GSD plugin instances clear stale synchronization markers left by crashed or closed processes.
- Terminal hover and click coordinates are remeasured after app zoom changes, keeping xterm.js link
  detection aligned with the pointer.
- Development builds on Linux now also apply the Alethe icon at runtime. Packaged builds remain the
  reliable icon source for compositors that prefer desktop-file lookup.
- Linux now sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` before creating the webview, avoiding the known
  WebKitGTK DMA-BUF animation and fractional-scaling issues documented by Tauri.
- Linux animations now prefer compositable properties and avoid `transition: all` and animated width.
- GSD child sessions are read-only across xterm input, paste, prompt history, and force-kill shortcuts.
- OpenCode no longer emits unsupported OSC 66 width queries in xterm.js because spawns set the
  documented `OPENTUI_FORCE_EXPLICIT_WIDTH=false` compatibility flag.
- OpenCode redraw nudges after spawn and resize now share a 400 ms lock, preventing overlapping TUI
  redraws.
- The `windowsPty` xterm.js option is now enabled only on Windows, fixing dense TUI redraws on Linux
  and macOS.
- Scrollback resynchronization now cuts only at valid UTF-8 character boundaries.
- Conflict-resolution model selections are no longer overwritten by background project updates while
  the edit dialog is open.
- The full project form now inherits a folder selected on the empty-workspace screen, and truncated
  paths expose their complete value on hover.
- Git initialization and refresh actions use consistent full-width stacking in narrow sidebars.
- Windows orphan-process cleanup now logs Job Object failures, records root processes, and cleans
  verified leftovers after an unclean shutdown.
- Merge diff summaries and test briefings now include uncommitted worktree changes, not only commits
  between branches.
- GSD Sync sessions now appear in Tasks for OpenCode terminals even when worktree isolation is off.
- GSD test procedures include files committed on the current worktree since it diverged from
  `main` or `master`.
- Provider model search no longer pollutes another provider's cache during rapid switching, preserves
  one selection per provider, and accepts custom searched models with Enter.
- Off-screen agent terminals no longer render full output continuously. They receive lightweight
  activity updates and restore complete scrollback immediately when shown, without pausing agents.
- Migrating existing terminals now restarts each live pane in its new worktree instead of leaving the
  visible process in the old directory.
- Worktree migration now reinstalls GSD monitoring and uses the latest unsaved project configuration.
- Enabling GSD monitoring creates a missing `.planning/` directory instead of failing silently.
- The **Open folder as project** button now uses a visible text color in every theme.
- Terminal hover links now support mixed-case protocols such as `Https://` and bare deployment
  domains such as `example.vercel.app`, while excluding file names and email addresses.
- Workspace panel sizes now persist per profile and workspace screen for outer project containers and
  nested terminal splits in Auto, Spotlight, and Sidebar layouts.
- Sidebar drag-and-drop now keeps list geometry stable, separates reordering from group nesting, and
  uses theme-native insertion lines and subtle neutral targets.
- The topbar widgets no longer jump sideways when you hover them. The pencil button that opens the
  widget settings used to expand from zero width on hover, pushing every pill 26px to the left —
  enough for the pill you were reaching for to slide out from under the cursor, which dropped the
  hover, collapsed the button and shifted everything back, flickering in place. Its slot is now
  reserved at all times and only the button itself fades in.

## [1.5.0] — 2026-08-09

### Added

- Added authenticated LAN Remote Control for browsing agent chats, watching live output, and sending
  one message at a time from a mobile browser.
- Added Remote Control enable and disable controls, device limits, token regeneration, named devices,
  session metadata, one-hour default expiry, and individual revocation.
- Added Agent Sandbox job and thread identifiers, structured spawn acknowledgements, persistent Codex
  app-server threads, parent-to-worker relationships, and reply relay back to the Claude planner.
- Added persistent Agent Sandbox projects with project folders, live session restoration, project
  switching, on-demand workers, and regular project terminal synchronization.
- Added regular shell workers to Agent Sandbox so long-running development servers remain visible as
  plain terminal panes.
- Added development and installer icon themes independent from the interface theme.
- Added **Erase all data (fresh install)** after backup export for a complete local reset.

### Changed

- CLI detection during onboarding is time-boxed per provider so slow PATH entries cannot freeze setup.
- New profiles reach onboarding cleanly, and parking terminals no longer blocks account switching.
- The default profile image and generated app icons now use the dark Alethe artwork.
- Agent Sandbox project creation entry points are hidden behind a build flag while the feature is
  archived.
- The startup screen now shares the Home background and ASCII-art treatment.
- Profile export now includes the complete profile, including Todos, history, metrics, preferences,
  tokens, scrollback, and all other stored data.
- Account switching closes each pseudoconsole before waiting for its final scrollback flush and can
  resume parked sessions without restarting the app.
- The Accounts modal has clearer hierarchy, spacing, and profile creation controls.
- Project dropdowns use the Todo List's viewport-safe portal behavior, path containment, truncation,
  Escape handling, and consistent styling.
- Concurrent panes cannot resume the same Codex conversation, and active-writer errors split across
  output chunks recover reliably.
- Agent Sandbox workers run unrestricted and non-interactively by default. Claude uses
  `--dangerously-skip-permissions`; Codex uses unrestricted approvals.
- Sandbox workers use readiness-aware prompt delivery, delayed bracketed paste, separate submission,
  settle detection, deadline fallback, and supported prompt arguments.
- Automated Claude and Codex workers default to Haiku where applicable, preserve their own working
  directories, skip Codex trust checks for the selected Sandbox folder, and report structured errors
  without exposing task text.
- Automated workers move from Working to Done or Error based on streamed output, while submitted
  prompts are cleared to prevent duplicate execution after HMR.
- Sandbox stop and project-switch operations invalidate in-flight spawns, and startup failures release
  the retry guard.
- Windows Sandbox path comparison is case-insensitive and ignores trailing separators.
- Agent Sandbox panes use the same terminal headers, dimensions, backgrounds, and xterm surface as
  regular workspace terminals, with resize and Focus mode support.
- The real planner-to-worker proof of concept replaces mocked communication: Claude plans, Codex works,
  and `/spawn` creates a visible terminal in the session.
- Development-only Welcome, Theme Picker, and Redo Onboarding actions are hidden in production.
- New users receive the default purple avatar when they do not select a custom image.
- Todo items now animate on entry, hover, drag, and reorder targeting.
- Markdown viewer comments and their shortcut are temporarily disabled while the feature is repaired.
- Empty-workspace defaults, disabled-button contrast, sidebar drag previews, and sidebar transitions
  received clearer visual feedback.
- Agent Sandbox evolved from a temporary draggable PTY demonstration into a full-screen, compact,
  design-system-aligned terminal canvas with real providers and messaging.
- Sidebar drop targets now exist only during an active DnD-kit drag.
- Top bar controls, tabs, status pills, and window actions now share consistent spacing, height, and
  radius values; the customization control no longer reserves space while hidden.
- Remote WebSocket clients authenticate before counting toward limits, bind to the selected LAN
  address, strip control characters, and receive restrictive security headers.
- Remote addresses remain hidden behind a generic placeholder until QR pairing completes.
- Form dropdowns now use the compact 32 px system-wide standard.
- Remote security policy, session lifetime, LAN status, and device revocation moved to a dedicated
  Preferences category, leaving the QR dialog focused on quick access.

## [1.4.1] — 2026-08-07

### Fixed

- Corrected release notes in the **What's New** dialog and GitHub release so they use this repository's
  `CHANGELOG.md` instead of a stale external copy.

## [1.4.0] — 2026-08-07

Graphify became optional, the `alethe` command gained direct project opening, and this release delivered
a broad stability and security pass across AgentCanvas networking, image paste, session restoration,
memory controls, and Linux/macOS parity for Antigravity and OpenCode.

### Added

- Added an optional Graphify preference without rewriting agent MCP configuration.
- Added the `alethe` terminal command to open the current or selected directory in the existing app
  window, creating a project only when necessary.
- Added documented code standards and ESLint/Prettier commands.
- Added double-click file opening from File Explorer and monospaced diff panes from Git Control.
- Added **About & Updates** with installed-version details, update checks, download progress, visible
  errors, and a sidebar version shortcut.
- Added real Merge Center review: project validation commands, dedicated reviewer agents, direct
  feedback delivery, heuristic API-contract checks, stack detection, and isolated live health probes.
- Added in-app Git repository initialization with a safe initial commit for features that require Git.
- Added a GSD Planning Completion Gate that always leaves accept, review, and reject decisions available
  to the user and exposes real validation failures.
- Added automatic OpenCode GSD state maintenance for `task.md`, `status.md`, and `progress.md`, plus an
  isolated child session for `goal.md`, `plan.md`, and structured test procedures.
- Added double-click Focus mode for every pane title.
- Added configurable GSD Sync model fallback chains based first on the model that just succeeded in the
  parent conversation.
- Added a project-scoped, read-only GSD Sync viewer with passive completion indication; it was later
  moved into the Tasks sidebar.
- Added code-aware GSD validation planning based on the real changed-file list and structured
  preparation, action, and verification steps in `.planning/procedure.json`.
- Added broader GSD activity triggers so edits and shell work synchronize even without a native task
  list update.
- Added a pre-spawn system-memory headroom check with a 45-second upper bound.
- Added prominent Git initialization to the sidebar and project editor, including empty-repository
  commits and transparent initialization before isolated-agent worktree creation.

### Changed

- GSD Sync sessions moved from a separate right-side drawer into the existing Tasks sidebar.
- Internal quality work moved project persistence off Tokio's blocking path, reduced Ghostty polling,
  consolidated provider session and usage helpers, and standardized the Claude Code label.
- Terminal themes moved from the Terminal settings page to Preferences → Appearance.

### Fixed

- Secured the AgentCanvas local HTTP listener with a per-launch `X-Alethe-Token` and limited request
  bodies to 1 MB.
- Closed sidebars no longer reserve width in the main content area; only top-bar control space remains.
- Stabilized the pane-area Zustand fallback to prevent React #185 during project hydration.
- Disabled unstable xterm.js WebGL rendering in the Windows WebView to avoid teardown races.
- Sidebar resize persistence no longer rebuilds `defaultSize` during the resize event.
- GSD test briefings are scoped to the files changed in the current session and exclude Alethe-generated
  `.opencode/`, `opencode.json`, and `.planning/` infrastructure.
- Graphify and GSD setup commands now run on blocking worker threads instead of freezing Tauri IPC when
  spawning agents.
- PTY write, resize, suspend, kill, and process-tree termination no longer block the Tauri dispatcher or
  hold the global session lock during slow work; process kills have a three-second timeout.
- GSD planning gates skip unsupported providers, install monitoring retroactively for existing OpenCode
  worktrees, and replay task updates queued during an active synchronization cycle.
- Multi-Agent telemetry continues after receiver lag and displays real load failures.
- Onboarding agent detection no longer gets stuck under React StrictMode, and CLI/model discovery runs
  on blocking workers with a six-second per-agent safety limit.
- The Multi-Agent & Telemetry page now reads real `.planning/task.md` data, removes the non-functional
  plugin manager, and routes all visible text through localization.
- The Merge Center has its own maximum height and scroll area so multiple cards cannot push the project
  list out of view.
- Rejecting or accepting worktrees now stops agent processes before deletion, runs Git operations on
  blocking workers, and tracks cleanup failures as recoverable orphaned worktrees.
- Concurrent GSD Sync polling merges only entries resolved by each poll instead of replacing shared
  state, preventing child sessions from flickering or disappearing.
- PTY spawn and scrollback attachment now run on blocking workers so one slow terminal cannot freeze all
  app IPC.
- Deleting a worktree agent also deletes its hidden GSD viewer terminal and PTY.
- Repository-root discovery excludes GSD viewer panes and can resolve the shared Git root from any
  existing worktree.
- GSD viewer panes trust Alethe-tracked child session IDs that OpenCode intentionally omits from normal
  session listings.
- Merge Center **Accept** now performs the real analyze, prepare, resolve, validate, and fast-forward
  merge flow; **Reject** removes the worktree while preserving its branch.
- Automatic worktree isolation applies only to new agents. Existing terminal migration is explicit,
  suspends the PTY, checks uncommitted changes, and reports complete, partial, or failed results.
- Existing-terminal migration validates that the folder is a Git repository before doing any work and
  shows the localized isolation warning instead of a raw Rust error.
- Git initialization seeds a `.gitignore` for common generated and secret directories before staging,
  preventing `node_modules` and similar trees from freezing the app.
- Windows verbatim `\\?\` prefixes are removed from worktree and merge paths before they reach shells,
  session matching, or PTY spawn.
- Session detection for isolated OpenCode, Codex, and Antigravity agents keeps retrying while the
  terminal remains open instead of expiring after 30 seconds.
- New Terminal and Home quick-launch paths once again provision worktrees when automatic isolation is
  enabled and surface provisioning failures in a toast.
- New isolated worktrees always derive from the real repository root instead of nesting under the most
  recently used worktree.
- Test Briefing now shows the real branch file diff and actual validation command results.
- The default Merge Center badge now says **Awaiting action** instead of claiming review readiness.
- Image paste works again for OpenCode, Claude Code, and Codex from screenshots, web images, and Explorer
  files by sending a file path to the PTY.
- Antigravity CLI detection now checks the real `agy` binary on Linux and macOS.
- Closing or restarting terminals now kills complete process trees on Linux and macOS as well as
  Windows.
- Working-directory comparison is centralized and only normalizes case and separators for Windows
  paths.
- Keyboard shortcut labels follow the active platform consistently across Home and the sidebar.
- OpenCode panes claim, persist, and resume their own session IDs instead of falling back to another
  pane's most recent conversation.
- Antigravity sessions use each conversation's timestamp and compare directory boundaries correctly.
- OpenCode directory matching remains case-sensitive on Linux and macOS.
- Enabled `@xterm/addon-unicode11` so emoji and symbol widths match terminal applications.
- **Resume last session** restarts agents through the normal spawn queue and memory supervisor, with
  confirmation when multiple panes will restart.
- The implemented Antigravity usage card now appears in AI Usage Details.
- Antigravity credentials are read from the exact `gemini:antigravity` Windows Credential Manager target
  as UTF-8, allowing real quota display.
- Protected xterm.js renderer changes, writes, and scrolling against disposed-renderer races after
  graphics context loss; PTY suspension now removes the session only after shutdown confirmation.
- Merge Center cards now truncate long status, branch, and action text correctly in narrow sidebars.
- Missing OpenCode sessions with a server-assigned `parent_id` are treated as inconclusive instead of
  being discarded as orphaned.
- Rainbow container borders now draw inside the box with the correct radius, showing the full edge
  animation instead of only the corners.
- Closing Tasks no longer collapses the left Merge Center sidebar after removal of the old GSD drawer.
- A broad silent-failure audit moved Git/session/agent/backup operations off the Tauri dispatcher,
  preserves corrupted metrics instead of overwriting them, exposes restart and hook failures, and keeps
  GSD polling alive when one session fails.

## [1.3.0] — 2026-07-27

This release integrates multi-provider Graphify and macOS contributions, redesigns Home, loading, and
the sidebar, and adds Antigravity support.

### Added

- Added multi-provider Graphify as an MCP server for Claude, Codex, and OpenCode, with a per-project
  graph viewer, project configuration, non-destructive config merging, and graph snapshots.
- Added an opt-in native Ghostty terminal backend on macOS through an NSView layered over the WebView.
- Added AppKit-level rounded window corners on macOS.
- Added Antigravity (`agy`) CLI detection, spawn and resume by conversation, session discovery, and a
  dedicated usage widget.
- Added experimental window opacity control.

### Changed

- Strengthened merge and worktree state with monotonic `projects.json` writes, Git-lock classification,
  backoff, orphan tracking and cleanup, and an auto-finalizing merge state machine.
- Added macOS Keychain discovery for Claude tokens and prevented `EDITOR=vi` from leaking from npm into
  development shells.
- Redesigned Home with interactive ASCII artwork, smooth dashboard transitions, a mini-terminal quick
  launcher, a compact Spotify dock, clearer usage and focus panels, and real streak/activity data.
- Rebuilt the loading screen with animated Alethe ASCII branding and dot-matrix progress.
- Reorganized the Projects sidebar around a fixed active-project card, a flat project list, colored
  monograms, always-visible menus, activity indicators, and reduced metadata clutter.
- Terminal links now exclude explanatory text, input failures recover the PTY, Codex restart preserves
  the conversation, and input focus recovers after mounting, interaction, or graphics loss.
- Unrestricted mode became a prominent one-click control in the Add AI dialog.
- Memory management now monitors by default; intelligent LRU behavior requires explicit opt-in.
- The new-terminal dialog gained card selection, a prominent folder field, and recent-folder shortcuts.
- Automatic resume removes orphaned Claude, Codex, and Antigravity conversation IDs before spawn.

### Fixed

- Windows paths are escaped correctly as TOML strings in `graphify_codex_config_write`.
- The merge finalization fallback stops polling after entering a failed state.

### Removed

- Removed the **Loose/Ungrouped** section label above ungrouped sidebar projects.
- Removed the parked-terminal text notice from the overlay; the resume action remains available.

[Unreleased]: https://github.com/Kc1t/alethe-agents/compare/v1.7.9...HEAD
[1.7.9]: https://github.com/Kc1t/alethe-agents/compare/v1.7.8...v1.7.9
[1.7.8]: https://github.com/Kc1t/alethe-agents/compare/v1.7.7...v1.7.8
[1.7.7]: https://github.com/Kc1t/alethe-agents/compare/v1.7.6...v1.7.7
[1.7.6]: https://github.com/Kc1t/alethe-agents/compare/v1.7.5...v1.7.6
[1.7.5]: https://github.com/Kc1t/alethe-agents/compare/v1.7.0...v1.7.5
[1.5.0]: https://github.com/Kc1t/alethe-agents/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/Kc1t/alethe-agents/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/Kc1t/alethe-agents/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/Kc1t/alethe-agents/releases/tag/v1.3.0
