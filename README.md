<div align="center">

<img src="build/icon.png" width="88" height="88" alt="OrgAI logo">

# OrgAI

**Build a team of AI agents, watch them work, and decide what they can do.**

[![Release](https://img.shields.io/github/v/release/perrychapman/OrgAI)](https://github.com/perrychapman/OrgAI/releases/latest)
[![CI](https://github.com/perrychapman/OrgAI/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/perrychapman/OrgAI/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[Download v0.2.0](#install-the-desktop-app) · [First run](#your-first-run) · [Live views](#follow-a-live-run) · [Permissions](#decide-what-agents-can-do) · [Terminal](#terminal-workspace) · [Development](#build-from-source)

</div>

OrgAI is a desktop app and a standalone terminal workspace for Claude and Codex. Give a project a team, define who can delegate to whom, and send one task to the lead. As specialists join, the live chart shows who is working, what they were asked to do, and where they need your input.

![A task is typed into New run. The lead delegates to three leads and six specialists, delivers files and requests permission to run tests.](docs/media/start-run.gif)

[View the live chart as a still image](docs/media/live.png)

*Captured in the packaged Windows x64 app at v0.2.0. Welcome shows a fresh install. The demos use scripted agents and fictional projects, files and usage figures.*

The walkthrough follows **Atlas**, a service preparing for a pilot. Its ten-agent team is one of six projects in the workspace. While Atlas gets ready to launch, a mobile app needs a sync test, a data pipeline needs validation, and an audit team is preparing a memo. Watch how those requests come together in **Needs you**.

## What can you do with OrgAI?

| Start with | A task you might give it | What you can review |
| --- | --- | --- |
| A Git repository | Prepare a service for its first pilot | A plan, parallel branches, proposed commands, tests and a rollout document |
| A new idea | Turn a product brief into a working prototype | The Architect’s proposed design, roles and settings before implementation starts |
| A client engagement | Organize interview notes and prepare a handoff | People, decisions and risks in Knowledge, plus a document and budget in Files |
| A single question | Compare two approaches before opening a project | A Chat conversation that you can save as a project |
| A recurring task | Summarize open work each Monday | A schedule, individual run histories and any decisions waiting for you |

## Install the desktop app

Choose a file from the [v0.2.0 release assets](https://github.com/perrychapman/OrgAI/releases/tag/v0.2.0).

| Platform | Download |
| --- | --- |
| Windows x64 | [Setup](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-Setup-0.2.0.exe) for an installation, or [Portable](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-Portable-0.2.0.exe) to run directly |
| Mac with Apple silicon | [arm64 disk image](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-0.2.0-arm64.dmg) |
| Mac with Intel | [x64 disk image](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-0.2.0-x64.dmg) |

The desktop app bundles the Claude and Codex runtimes. You need a provider account or a configured proxy to run models. Provider usage may incur charges.

**Updates.** The Windows Setup installation supports in-app updates. Portable Windows and macOS users can download a new build from [Releases](https://github.com/perrychapman/OrgAI/releases). Mac ZIP archives are available alongside the disk images. Linux users can [build from source](#build-from-source).

## Your first run

### 1. Connect an AI provider

On first launch, **Connect an AI** lets you set up multiple providers before you create a project. Choose **Connect** on Anthropic or OpenAI, or choose **Add a proxy** for a gateway. Finish signing in before continuing. You can close a provider dialog and open another without leaving the walkthrough.

![Opening Anthropic, OpenAI and Add a proxy from the first step of setup](docs/media/connect-providers.gif)

[View the first-launch screen as a still image](docs/media/welcome.png)

| Connection | When to use it |
| --- | --- |
| Anthropic | Sign in with an existing Claude account or configure an Anthropic API key. |
| OpenAI | Sign in with ChatGPT in a browser or with a device code, or configure an OpenAI API key. |
| LiteLLM or a compatible proxy | Give the gateway a name, configure the endpoint and credentials, and check which models it exposes. |

Open a connected provider’s **Settings** to make it the default for new projects and Chat. Choose **Continue** to pick your first work and permissions. To explore first, choose **Continue without connecting** and return later through **Settings → AI providers**.

Individual roles can use different models. For instance, a lead can plan with Claude and delegate implementation to Codex. Available models, effort levels and tools depend on the connection.

For a second opinion based only on evidence you choose, ask a Codex lead to “spawn an isolated report with `isolated: true` and include the attached brief.” Choose a specialist on the same Codex session without delegation, shell or editing tools. The specialist can use its role instructions, the brief, files the lead explicitly includes and any permitted team messaging. It cannot browse the workspace, use connectors or run commands. The isolated thread is temporary.

### 2. Start a project or open Chat

- **Existing code** opens a local repository. **From GitHub** accepts an `owner/repository` name and a destination folder. Cloning uses Git, and forking also requires the GitHub CLI.
- **New idea** starts from a brief and a folder. The Architect can propose a structure before the team writes code.
- **Engagement** keeps work for a client or case in a regular folder. Use it for research, analysis and document production.
- **Chat now** opens a one-off conversation. Attach a folder for context and choose whether to allow edits. Save the chat as a project if you want to keep working with a team.

When you open an unfamiliar repository, review its agent settings and tool configuration before trusting them. A project can contain instructions and commands supplied by someone else.

### 3. Design the team

With Architect setup enabled, you can review the proposed architecture, team and project settings separately. Request changes on a proposal to refine it in the same conversation. Approved architecture goes into `.orgai/ARCHITECTURE.md` so later runs can refer to it. You can also skip AI setup and start with a template.

![Selecting the Orchestrator, Engineering Lead, API Engineer and Reviewer in turn to inspect each role in the Team editor](docs/media/edit-team.gif)

[View the team chart and role settings as a still image](docs/media/team.png)

The **Team** tab describes who *can* work on the project. The **Live** tab shows who *is* working on this particular task. In the editor, select a role to change its instructions, responsibilities, model, effort, tools and delegation rights. Save team files in the repository to share the setup with collaborators.

Atlas has three leads, each with two specialists. The chart makes it possible to trace a task from the Orchestrator to the role carrying it out.

| Lead | Specialists | Pilot assignment |
| --- | --- | --- |
| Engineering | API Engineer and UI Engineer | Add a readiness endpoint and display its status. |
| Quality | Test Engineer and Reviewer | Test degraded responses and review the changes. |
| Release | Platform Engineer and Technical Writer | Prepare deployment checks and rollback instructions. |

### 4. Set the scope and start

Open **Live → New run**. Choose **Team** for delegated work or **Ask one assistant** for a focused task. The settings under the message apply to this run.

![New run with model, effort, permissions, planning, goal and spending controls](docs/media/run-settings.png)

| Control | What it changes |
| --- | --- |
| Model and effort | Which model leads the run and how much reasoning effort it can use. |
| Permissions | Which actions are allowed, denied or brought to you for review. |
| Planning | **Quick plan**, **Plan first**, or **Plan first, then ask me** when you want to approve the approach. |
| Goal | How the lead balances priorities when assigning specialists. |
| Spending limit | The budget for this run. Check the estimate and provider pricing before starting. |

For a first experiment, choose **Plan only** and describe a small change. For the Atlas example, the brief covers a pilot rollout plan, a cost estimate and a service readiness check. Once the scope looks right, choose the permissions needed for implementation.

## Follow a live run

Start in **Conversation** to read the lead’s updates. Switch to the canvas when work branches out. Select a specialist to inspect its transcript, tool calls and messages. The **Plan** tab shows which steps are complete, active or waiting, and **Logs** helps explain interruptions.

In the Atlas run above, the lead is waiting for permission to run `npm test`. The other nine agents are still working. The progress strip shows the team on step two of three. You can answer the request right there or return to it later from **Needs you**.

### Three views of the same team

Open the presentation menu at the top of the canvas to switch views during a run. The same agents, plan and pending approval stay in place.

![Switching from Org chart to Pocket Office, fitting the building on screen, then opening Factory Floor and returning to the chart](docs/media/switch-views.gif)

**Org chart** draws the reporting structure. Follow the lines to see who delegated each task, search for an agent, or fold finished branches when the team gets large.

**Pocket Office** places agents at desks in a pixel-art building. Filter by working or waiting, select a person to read their conversation, and use the message log to follow handoffs between rooms.

[View the Pocket Office screenshot](docs/media/pocket-office.png)

**Factory Floor** shows workers at stations, the main checkout, and a board tracking the plan. Select a worker to inspect its activity. Both scene views have a **Pause motion** control.

[View the Factory Floor screenshot](docs/media/factory-floor.png)

### Change direction without losing the conversation

Send a follow-up to narrow the scope or correct an assumption. You can switch the lead’s model during a conversation. Changing connections can require ending the current session first. The next message carries context into the new session. The picker changes the lead’s model, while specialists keep their own assignments.

Open **History** to revisit a run after restarting the app. The saved record includes the conversation, agents and logs, so you can trace a decision back to the work that prompted it.

### Follow a run by voice

Open **View → Voice Assistant** in a live run. **Catch me up** reads the current progress and latest answer with the microphone off. Turn on **Read replies aloud** to hear new updates as they arrive. For hands-free follow-ups, choose **Start conversation**. Ask “What’s blocked?” or “What’s next?” to check the plan locally. Say “Read the next part” to hear more of a long answer. **Stop voice** leaves the session open.

Recognized shortcuts stay on your device. Other speech goes to the run’s provider after a pause and can start paid work. Answer approval cards in the app. See [how turns, runs and sessions work in Voice Assistant](docs/voice.md#follow-a-long-run).

## Decide what agents can do

**Home** collects active work, projects and decisions. **Needs you** collects questions, plan reviews and permission requests across projects, with a history of answered items.

![Home dashboard showing the Atlas project, activity and work waiting for a decision](docs/media/dashboard.png)

A permission card shows the proposed action and the effect of each choice. In the example below, four projects are waiting. Choosing **Allow once** for Lantern’s `npm run test:sync` moves the queue to Quarry’s validation request. Atlas still needs its own approval. **Allow for session** lasts until the session ends. **Always allow in this project** saves the displayed rule for future runs. Check the rule’s scope before saving it.

![Opening Needs you from Home, reviewing Lantern’s sync test request, choosing Allow once and returning to the running task on Home](docs/media/review-request.gif)

[Read the approval options in a still image](docs/media/decisions.png)

| Permission choice | What to expect |
| --- | --- |
| Ask before risky actions | Review edits and commands unless a saved rule covers them. |
| Edit freely, ask for commands | Allow edits in the project and permitted folders. Review uncovered commands. |
| Go ahead within the rules | A model checks routine calls and asks when unsure. |
| Never ask | Refuse actions that rules do not cover. |
| Plan only | Read and plan without making changes. |
| Skip all checks | Bypass permission checks. Reserve this for disposable environments. |

**Planning and permissions are separate.** Approving a plan agrees to the approach. Permission settings govern the actions the team can take while carrying it out.

### Parallel changes in Git

With worktree isolation enabled, specialists who write code can work on separate Git branches in their own directories. OrgAI integrates completed branches one at a time. A nested specialist’s changes go back to its parent first. If a merge conflicts, the branch stays available for inspection.

Use project settings to review pending branches, commits and touched paths before merging or discarding work. Worktrees separate edits, but commands still run on your machine. See [how parallel work stays safe](docs/how-it-works.md#how-parallel-work-stays-safe) for merge behavior and cleanup.

## Review files and request revisions

Agents can produce Word documents, Excel workbooks, PowerPoint decks, diagrams, Markdown and data files. Open a file alongside the conversation to check it while the team works. Atlas produced a budget, a request-flow diagram and a rollout plan in one run.

<details>
<summary>See the pilot budget beside the live conversation</summary>

![A workbook with hosting, monitoring and support costs open beside the live chart and command approval](docs/media/workbook.png)

</details>

The project’s **Files** tab brings deliverables from different runs together. Search by title or role, filter by kind or run, and open a preview. In the Atlas document you can check the launch criteria and schedule before sending the plan to anyone.

![Opening Files and selecting the pilot budget workbook, request-flow diagram and Word rollout plan in sequence](docs/media/browse-files.gif)

[Read the rollout document in a still image](docs/media/files.png)

1. Select a passage, cell or region in a supported preview and leave a note explaining what needs to change.
2. Choose **Ask the team to revise** and describe the outcome you want. For example, the pilot might need a rollback owner for each launch criterion.
3. Open **Versions** to compare the result with the earlier draft. Open the original in its native app to check exact formatting.

Desktop previews include Word, spreadsheets, slides and PDFs. A preview can simplify layout, and large or unsupported files may need an external viewer.

## Keep work organized

### Engagements and Knowledge

A client engagement can outlast any one conversation. The **Knowledge** tab keeps people, organizations, decisions and risks together. Review and edit entries in a list, explore their connections on a graph, and retire outdated information. For a client handoff, keep the decision and the people involved in Knowledge, the signed-off document in Files, and outstanding actions in To-dos.

### Tools, skills and helpers

**Tools and services** connects external systems through the Model Context Protocol (MCP). The Tools helper can propose a server configuration for review. Check the executable or endpoint, credentials and roles that will receive access.

**Skills** are reusable instructions for a task, such as reviewing a release or preparing a client report. Use the Skills helper to draft one, keep it in the library and assign it to the roles that need it. A skill provides instructions. Access to a service comes from its tool configuration.

### To-dos, schedules and usage

- **To-dos** keep follow-ups with a project or Chat. A run’s plan tracks the current task separately.
- **Schedules** can start a team task or a question at a chosen time or interval. The desktop app must be open. Review permissions and spending limits before scheduling unattended work.
- **Usage** breaks activity down by project, run and model. Check token counts and estimated cost, then set project limits for individual runs, days or months. An unknown price means the cost is unavailable.

The example workspace has 46 runs. Switch between **Tokens**, **Runs** and **Cost** to see whether a busy day also had the highest spend.

![Switching the Usage chart between tokens, runs and estimated cost across six projects and Chat](docs/media/track-usage.gif)

[View the usage breakdown as a still image](docs/media/usage.png)

Project files and saved run records live on your computer. Model requests send relevant content to your configured provider, and connected tools can send data to external services. Review access before working with sensitive material.

## Terminal workspace

The standalone `orgai` command has its own data folder, credentials, projects and history. If you use both products, configure your provider separately in the CLI. The npm package requires Node.js 22.19+ on the 22.x line or Node.js 24.5+.

```sh
npm install --global orgai-cli
orgai --version
orgai doctor
orgai tui
```

The interactive terminal shows the agent tree, conversations, approvals and usage. Use `orgai tui --inline` to keep the session in your terminal scrollback or `orgai tui --ax-screen-reader` for plain text without animation.

<details>
<summary>Watch a recorded terminal session</summary>

![Scripted terminal demo showing delegation, an inline approval and the completed task](docs/media/tui-team-dark.gif)

[Light theme recording](docs/media/tui-team-light.gif) · These recordings show a scripted CLI session from the project archive.

</details>

### Work from a repository

Run these from the folder you want to register. If it already appears in `orgai projects list`, skip the creation step.

```sh
orgai projects create .
orgai models list
orgai runs list
```

After configuring a provider, you can run a task without opening the interactive interface. This example sends the unstaged diff to the configured provider for a planning-only review. Check the diff for sensitive content first. A model call can incur charges.

```sh
git diff | orgai exec --permission-mode plan "Review this diff for missing tests"
```

Use the run reference from `orgai runs list` in place of `R1` to inspect the transcript, reopen the run, or find its deliverables.

```sh
orgai runs show R1 --tail 20
orgai tui R1
orgai outputs list
```

For scripts, see `orgai exec --help` for prompt files, budget controls and structured output. Use `orgai --help` for the full command list.

## Troubleshooting

| Symptom | First thing to check |
| --- | --- |
| Start run is disabled | Enter a task and check that the selected provider is connected under **Settings → AI providers**. |
| The team appears to have stopped | Open **Needs you** for a question or approval, then check **Plan** and **Logs** for a blocked step or a limit. |
| A change is missing from the checkout | Inspect the project’s pending branches for a merge conflict or a branch waiting for review. |
| A preview looks different from the original | Use **Open** to inspect the original file in its native app. |
| The CLI cannot find a desktop project | Check `orgai projects list` and register the folder in the CLI’s separate workspace. |

## Build from source

Clone the repository and install the locked dependencies. Use a current Node.js 22.x release with npm and Git.

```sh
git clone https://github.com/perrychapman/OrgAI.git
cd OrgAI
npm ci
npm run dev
```

To explore the app with scripted agents, set `ORGAI_MOCK=1` before launching and select the mock adapter when creating a demo project. Use a disposable folder for the demo.

| Shell | Launch command |
| --- | --- |
| macOS or Linux | `ORGAI_MOCK=1 npm run dev` |
| PowerShell | `$env:ORGAI_MOCK = '1'; npm run dev` |

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check both the Node and renderer TypeScript projects. |
| `npm test` | Run the unit suite. |
| `npm run build` | Build production desktop and CLI bundles into `out/`. |
| `npm start` | Launch the built desktop app. |
| `npm run cli -- --help` | Run the built CLI from the checkout. |
| `npm run dist:dir` | Package the desktop app locally without publishing. |

See the [testing guide](docs/testing.md) for end-to-end coverage and which checks use live providers.

## Inside the project

OrgAI uses Electron, React and TypeScript. The main process manages runs, providers and local storage. The preload bridge exposes desktop operations to the renderer. The CLI shares the runtime while keeping its own profile.

- [How it works](docs/how-it-works.md) covers the Architect, delegation, worktree isolation, permissions and unattended runs.
- [Architecture](.orgai/ARCHITECTURE.md) maps the modules and shared contracts.
- [Contributing](CONTRIBUTING.md) explains the development branch, checks and release process.
- [macOS testing](docs/macos-testing.md) lists platform-specific checks.

## License

OrgAI is made by [Cybrid Software LLC](https://cybridsoftware.com) and distributed under the [MIT License](LICENSE).
