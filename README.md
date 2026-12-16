# OrgAI

OrgAI runs a team of AI agents in a project folder. Give the team a task, watch the lead delegate work, and step in when an agent needs a decision. For a one-off question, open Chat without creating a project.

[Download v0.2.0](https://github.com/perrychapman/OrgAI/releases/tag/v0.2.0) · [First run](#your-first-run) · [Terminal](#terminal) · [Build from source](#build-from-source)

![Atlas project team in the packaged Windows app](docs/media/team.png)

## Install the desktop app

Choose a file from the [v0.2.0 release assets](https://github.com/perrychapman/OrgAI/releases/tag/v0.2.0).

| Platform | Download |
| --- | --- |
| Windows x64 | [Setup](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-Setup-0.2.0.exe) for an installation, or [Portable](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-Portable-0.2.0.exe) to run directly |
| Mac with Apple silicon | [arm64 disk image](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-0.2.0-arm64.dmg) |
| Mac with Intel | [x64 disk image](https://github.com/perrychapman/OrgAI/releases/download/v0.2.0/OrgAI-0.2.0-x64.dmg) |

The desktop app bundles the Claude and Codex runtimes. You need a provider account or a configured proxy to run models. Provider usage may incur charges.

## Your first run

1. **Connect a provider.** Sign in to Anthropic on the welcome screen, or choose **Continue without it** to explore first. For OpenAI or a proxy, open **Settings → AI providers**.
2. **Choose a workspace.** Start a project in a folder you trust, or choose **Chat now**. For a project, the Architect can propose a team and project settings for you to review.
3. **Check the team.** Open **Team** to see who reports to whom. Select a role to adjust its instructions, model, tools, and permissions.
4. **Start small.** Open **New run**, review the model, permissions, and spending limit, then ask for a summary of the project’s test coverage.

![First launch with a clean profile](docs/media/welcome.png)

![New run controls for the Atlas project](docs/media/run-settings.png)

*Screenshots come from the packaged Windows x64 build of OrgAI 0.2.0, using a fresh profile and an example repository called Atlas.*

## Follow a task through to delivery

- **Live** shows each agent’s progress. Select an agent to read its conversation. Switch from the org chart to Pocket Office or Factory Floor to see the same work in another view.
- **Needs you** brings questions, plans, and approval requests together across projects. Review the proposed action before granting access.
- **Files** keeps a run’s deliverables together. Preview documents, spreadsheets, slides, and PDFs, compare versions, and leave notes for the next revision.
- **Schedules** can repeat a task while the desktop app is open. Check usage and set spending limits before scheduling unattended work.

## Terminal

The standalone `orgai` command has its own settings, credentials, and run history. Install it separately with Node.js 22.19+ on the 22.x line or Node.js 24.5+.

```sh
npm install --global orgai-cli
orgai doctor
orgai tui
```

Use `orgai projects list` to find a project, `orgai runs list` to see saved work, and `orgai --help` for headless commands.

## Build from source

From a checkout with Node.js and npm installed, run the following commands.

```sh
npm ci
npm run dev
```

For a production build, run `npm run build`. Launch it with `npm start` or run `npm run cli -- --help` for the terminal entry point. For a scripted demo without provider charges, set `ORGAI_MOCK=1` before launching and choose the mock adapter when creating a project.

See [how OrgAI works](docs/how-it-works.md), the [testing guide](docs/testing.md), and [contribution and release instructions](CONTRIBUTING.md).

## License

[MIT](LICENSE) · [Cybrid Software LLC](https://cybridsoftware.com)
