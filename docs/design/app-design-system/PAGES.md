# Every page: spec, reference markup and screenshots

Generated from `manifest.json`. One row per board on the approved canvas. "States" are further captures of the same page:
each has its own reference file `reference/<Board>.<state>.html` and screenshot `screens/<Board>.<state>.dark.jpg`.
States named `t6`, `t10` and so on are moments of a scripted run, in order.

## System

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| System: frame, figures, charts (`System`, 1320 × 1302) | [pages/System.md](pages/System.md) | [System.html](reference/System.html) | [dark](screens/System.dark.jpg) · [light](screens/System.light.jpg) | none |

## Motion

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Motion · System (plays) (`Motion`, 1440 × 1599) | [MOTION.md](MOTION.md) | [Motion.html](reference/Motion.html) shows the first half of the loop | [dark](screens/Motion.dark.jpg) · [light](screens/Motion.light.jpg) | `b` the second half of the loop |
| Motion · By page (`MotionMap`, 1920 × 2842) | [MOTION.md](MOTION.md) | [MotionMap.html](reference/MotionMap.html) | [dark](screens/MotionMap.dark.jpg) · [light](screens/MotionMap.light.jpg) | none |

## Dashboards

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Home (`Main`, 1440 × 1398) | [pages/Main.md](pages/Main.md) | [Main.html](reference/Main.html) | [dark](screens/Main.dark.jpg) · [light](screens/Main.light.jpg) | none |
| Usage (`Usage`, 1440 × 1598) | [pages/Usage.md](pages/Usage.md) | [Usage.html](reference/Usage.html) shows Month | [dark](screens/Usage.dark.jpg) · [light](screens/Usage.light.jpg) | `pt` Today, by the hour; `p7` Week; `pl` Last month; `mid` half way through a period change |
| Project home (code) (`Project`, 1440 × 1086) | [pages/Project.md](pages/Project.md) | [Project.html](reference/Project.html) | [dark](screens/Project.dark.jpg) · [light](screens/Project.light.jpg) | none |
| Project home (engagement) (`Engagement`, 1440 × 1124) | [pages/Engagement.md](pages/Engagement.md) | [Engagement.html](reference/Engagement.html) | [dark](screens/Engagement.dark.jpg) · [light](screens/Engagement.light.jpg) | none |
| History · Trends (`Trends`, 1440 × 845) | [pages/Trends.md](pages/Trends.md) | [Trends.html](reference/Trends.html) | [dark](screens/Trends.dark.jpg) · [light](screens/Trends.light.jpg) | none |

## Sidebar pages

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Needs you (`Inbox`, 1440 × 840) | [pages/Inbox.md](pages/Inbox.md) | [Inbox.html](reference/Inbox.html) shows first message open | [dark](screens/Inbox.dark.jpg) · [light](screens/Inbox.light.jpg) | `m2` another message open, two answered; `m4` a finished-run message open; `toread` the To read filter; `filter` the Show menu open |
| Chat (`Chat`, 1440 × 840) | [pages/Chat.md](pages/Chat.md) | [Chat.html](reference/Chat.html) shows a new chat | [dark](screens/Chat.dark.jpg) · [light](screens/Chat.light.jpg) | `menu` a selector menu open; `typing` typing a message; `tools` tool calls streaming; `stream` the answer streaming; `done` the answer finished; `back` back on the start screen, the chat now in Recent; `old` an earlier chat opened |
| Tools helper (`ToolsHelper`, 1440 × 840) | [pages/Helpers.md](pages/Helpers.md) | [ToolsHelper.html](reference/ToolsHelper.html) shows a new session | [dark](screens/ToolsHelper.dark.jpg) · [light](screens/ToolsHelper.light.jpg) | `menu` a selector menu open; `typing` typing a message; `tools` tool calls streaming; `stream` the answer streaming; `done` the answer finished; `back` back on the start screen, the chat now in Recent; `old` an earlier chat opened |
| Skills helper (`SkillsHelper`, 1440 × 840) | [pages/Helpers.md](pages/Helpers.md) | [SkillsHelper.html](reference/SkillsHelper.html) shows a new session | [dark](screens/SkillsHelper.dark.jpg) · [light](screens/SkillsHelper.light.jpg) | `menu` a selector menu open; `typing` typing a message; `tools` tool calls streaming; `stream` the answer streaming; `done` the answer finished; `back` back on the start screen, the chat now in Recent; `old` an earlier chat opened |
| Schedules (`Schedules`, 1440 × 1142) | [pages/Schedules.md](pages/Schedules.md) | [Schedules.html](reference/Schedules.html) shows nothing being drafted | [dark](screens/Schedules.dark.jpg) · [light](screens/Schedules.light.jpg) | `drafting` the assistant drafting, step by step; `drafted` the draft to accept; `lib` the library pop-up; `created` the schedule created |
| New project dialog (`NewProject`, 760 × 693) | [pages/NewProject.md](pages/NewProject.md) | [NewProject.html](reference/NewProject.html) | [dark](screens/NewProject.dark.jpg) · [light](screens/NewProject.light.jpg) | none |
| Sidebar · groups and drag to reorder (`SidebarDrag`, 860 × 600) | [pages/Shell.md](pages/Shell.md) | [SidebarDrag.html](reference/SidebarDrag.html) | [dark](screens/SidebarDrag.dark.jpg) · [light](screens/SidebarDrag.light.jpg) | none |

## Project tabs

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| New run (`NewRun`, 1440 × 840) | [pages/NewRun.md](pages/NewRun.md) | [NewRun.html](reference/NewRun.html) shows the Model menu open | [dark](screens/NewRun.dark.jpg) · [light](screens/NewRun.light.jpg) | `ask` the Permissions menu open; `limit` the Spending limit menu open |
| History · Runs (`History`, 1440 × 840) | [pages/History.md](pages/History.md) | [History.html](reference/History.html) | [dark](screens/History.dark.jpg) · [light](screens/History.light.jpg) | none |
| Files (`Files`, 1440 × 840) | [pages/Files.md](pages/Files.md) | [Files.html](reference/Files.html) shows a Markdown file | [dark](screens/Files.dark.jpg) · [light](screens/Files.light.jpg) | `d1` a diagram; `s1` a slide deck; `c1` a CSV table; `i1` an image; `j1` JSON |
| Knowledge · List (`Knowledge`, 1440 × 840) | [pages/Knowledge.md](pages/Knowledge.md) | [Knowledge.html](reference/Knowledge.html) shows the list | [dark](screens/Knowledge.dark.jpg) · [light](screens/Knowledge.light.jpg) | `list-org` another item selected |
| Knowledge · Graph (`KnowledgeGraph`, 1440 × 840) | [pages/Knowledge.md](pages/Knowledge.md) | [KnowledgeGraph.html](reference/KnowledgeGraph.html) shows the graph | [dark](screens/KnowledgeGraph.dark.jpg) · [light](screens/KnowledgeGraph.light.jpg) | `graph-org` a node selected, its details open |
| To-dos (`Todos`, 1440 × 940) | [pages/Todos.md](pages/Todos.md) | [Todos.html](reference/Todos.html) | [dark](screens/Todos.dark.jpg) · [light](screens/Todos.light.jpg) | none |
| Team (`Team`, 1440 × 1000) | [pages/Team.md](pages/Team.md) | [Team.html](reference/Team.html) shows role panel, About tab | [dark](screens/Team.dark.jpg) · [light](screens/Team.light.jpg) | `tab-model` role panel, Model tab; `tab-access` role panel, Access tab; `tab-team` role panel, Teamwork tab |
| Team · Assistant suggestions (pop-up) (`TeamAssistant`, 1440 × 1000) | [pages/TeamAssistant.md](pages/TeamAssistant.md) | [TeamAssistant.html](reference/TeamAssistant.html) shows the check running | [dark](screens/TeamAssistant.dark.jpg) · [light](screens/TeamAssistant.light.jpg) | `results` suggestions listed; `applied` a suggestion applied |
| Team · Role panel (all controls) (`TeamRole`, 1440 × 1715) | [pages/TeamRole.md](pages/TeamRole.md) | [TeamRole.html](reference/TeamRole.html) | [dark](screens/TeamRole.dark.jpg) · [light](screens/TeamRole.light.jpg) | none |
| Team · Catalog panel (all controls) (`TeamCatalog`, 1440 × 798) | [pages/Team.md](pages/Team.md) | [TeamCatalog.html](reference/TeamCatalog.html) | [dark](screens/TeamCatalog.dark.jpg) · [light](screens/TeamCatalog.light.jpg) | none |
| Team · menus and dialogs (`TeamMenus`, 1440 × 1414) | [pages/Team.md](pages/Team.md) | [TeamMenus.html](reference/TeamMenus.html) | [dark](screens/TeamMenus.dark.jpg) · [light](screens/TeamMenus.light.jpg) | none |

## Inside a run

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Live · Conversation (plays) (`Live`, 1440 × 920) | [pages/Live.md](pages/Live.md) | [Live.html](reference/Live.html) shows early in the run | [dark](screens/Live.dark.jpg) · [light](screens/Live.light.jpg) | `t6`; `t10`; `t13`; `t20`; `t25`; `t30` |
| Live · Agents (`RunAgents`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunAgents.html](reference/RunAgents.html) | [dark](screens/RunAgents.dark.jpg) · [light](screens/RunAgents.light.jpg) | none |
| Live · Plan (`RunPlan`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunPlan.html](reference/RunPlan.html) | [dark](screens/RunPlan.dark.jpg) · [light](screens/RunPlan.light.jpg) | none |
| Live · Usage (`RunUsage`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunUsage.html](reference/RunUsage.html) | [dark](screens/RunUsage.dark.jpg) · [light](screens/RunUsage.light.jpg) | none |
| Live · Files (`RunFiles`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunFiles.html](reference/RunFiles.html) | [dark](screens/RunFiles.dark.jpg) · [light](screens/RunFiles.light.jpg) | none |
| Live · Knowledge (`RunKnowledge`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunKnowledge.html](reference/RunKnowledge.html) | [dark](screens/RunKnowledge.dark.jpg) · [light](screens/RunKnowledge.light.jpg) | none |
| Live · Logs (`RunLogs`, 1440 × 920) | [pages/RunTabs.md](pages/RunTabs.md) | [RunLogs.html](reference/RunLogs.html) | [dark](screens/RunLogs.dark.jpg) · [light](screens/RunLogs.light.jpg) | none |
| Live · Many agents (plays) (`LiveVolume`, 1440 × 920) | [pages/Live.md](pages/Live.md) | [LiveVolume.html](reference/LiveVolume.html) shows early in the run | [dark](screens/LiveVolume.dark.jpg) · [light](screens/LiveVolume.light.jpg) | `t3`; `t8`; `t14`; `t19`; `t22`; `t30`; `t42` |
| Live · A file arrives (plays) (`RunFileArrives`, 1440 × 920) | [pages/FileSheet.md](pages/FileSheet.md) | [RunFileArrives.html](reference/RunFileArrives.html) shows second 11 of the run | [dark](screens/RunFileArrives.dark.jpg) · [light](screens/RunFileArrives.light.jpg) | `t6`; `t13`; `t15`; `t17`; `t23` |
| File sheet · Every kind of file (`RunFileTypes`, 1920 × 1970) | [pages/FileSheet.md](pages/FileSheet.md) | [RunFileTypes.html](reference/RunFileTypes.html) | [dark](screens/RunFileTypes.dark.jpg) · [light](screens/RunFileTypes.light.jpg) | none |
| File sheet · Actions, states and motion (`RunFileActions`, 1920 × 2410) | [pages/FileSheet.md](pages/FileSheet.md) | [RunFileActions.html](reference/RunFileActions.html) | [dark](screens/RunFileActions.dark.jpg) · [light](screens/RunFileActions.light.jpg) | none |

## App settings

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Settings (`SetGeneral`, 1440 × 1055) | [pages/Settings.md](pages/Settings.md) | [SetGeneral.html](reference/SetGeneral.html) | [dark](screens/SetGeneral.dark.jpg) · [light](screens/SetGeneral.light.jpg) | none |
| Settings (`SetAppearance`, 1440 × 1034) | [pages/Settings.md](pages/Settings.md) | [SetAppearance.html](reference/SetAppearance.html) | [dark](screens/SetAppearance.dark.jpg) · [light](screens/SetAppearance.light.jpg) | none |
| Settings (`SetProviders`, 1440 × 840) | [pages/Providers.md](pages/Providers.md) | [SetProviders.html](reference/SetProviders.html) | [dark](screens/SetProviders.dark.jpg) · [light](screens/SetProviders.light.jpg) | none |
| Settings (`SetProvidersClaude`, 1440 × 840) | [pages/Providers.md](pages/Providers.md) | [SetProvidersClaude.html](reference/SetProvidersClaude.html) shows signed in with the Claude Code login | [dark](screens/SetProvidersClaude.dark.jpg) · [light](screens/SetProvidersClaude.light.jpg) | `key` sign-in by API key |
| Settings (`SetProvidersOpenAI`, 1440 × 840) | [pages/Providers.md](pages/Providers.md) | [SetProvidersOpenAI.html](reference/SetProvidersOpenAI.html) shows connected with a key | [dark](screens/SetProvidersOpenAI.dark.jpg) · [light](screens/SetProvidersOpenAI.light.jpg) | `device` ChatGPT sign-in by device code |
| Settings (`SetProvidersProxy`, 1440 × 940) | [pages/Providers.md](pages/Providers.md) | [SetProvidersProxy.html](reference/SetProvidersProxy.html) shows a test running | [dark](screens/SetProvidersProxy.dark.jpg) · [light](screens/SetProvidersProxy.light.jpg) | `ok` the test passed, models listed; `idle` not tested yet |
| Settings (`SetTools`, 1440 × 840) | [pages/Settings.md](pages/Settings.md) | [SetTools.html](reference/SetTools.html) | [dark](screens/SetTools.dark.jpg) · [light](screens/SetTools.light.jpg) | none |
| Settings (`SetSkills`, 1440 × 840) | [pages/Settings.md](pages/Settings.md) | [SetSkills.html](reference/SetSkills.html) | [dark](screens/SetSkills.dark.jpg) · [light](screens/SetSkills.light.jpg) | none |
| Settings (`SetTemplates`, 1440 × 840) | [pages/Settings.md](pages/Settings.md) | [SetTemplates.html](reference/SetTemplates.html) | [dark](screens/SetTemplates.dark.jpg) · [light](screens/SetTemplates.light.jpg) | none |
| Settings (`SetAbout`, 1440 × 840) | [pages/Settings.md](pages/Settings.md) | [SetAbout.html](reference/SetAbout.html) | [dark](screens/SetAbout.dark.jpg) · [light](screens/SetAbout.light.jpg) | none |

## Project settings

| Page | Build spec | Reference markup | Screenshots | States |
| --- | --- | --- | --- | --- |
| Project settings · Basics (`PsBasics`, 1440 × 876) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsBasics.html](reference/PsBasics.html) | [dark](screens/PsBasics.dark.jpg) · [light](screens/PsBasics.light.jpg) | none |
| Project settings · Models (`PsModels`, 1440 × 1120) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsModels.html](reference/PsModels.html) | [dark](screens/PsModels.dark.jpg) · [light](screens/PsModels.light.jpg) | none |
| Project settings · Permissions (`PsPermissions`, 1440 × 1363) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsPermissions.html](reference/PsPermissions.html) | [dark](screens/PsPermissions.dark.jpg) · [light](screens/PsPermissions.light.jpg) | none |
| Project settings · Spending limits (`PsLimits`, 1440 × 850) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsLimits.html](reference/PsLimits.html) | [dark](screens/PsLimits.dark.jpg) · [light](screens/PsLimits.light.jpg) | none |
| Project settings · Runs (`PsRuns`, 1440 × 1083) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsRuns.html](reference/PsRuns.html) | [dark](screens/PsRuns.dark.jpg) · [light](screens/PsRuns.light.jpg) | none |
| Project settings · Branches (`PsBranches`, 1440 × 1204) | [pages/ProjectSettings.md](pages/ProjectSettings.md) | [PsBranches.html](reference/PsBranches.html) | [dark](screens/PsBranches.dark.jpg) · [light](screens/PsBranches.light.jpg) | none |
