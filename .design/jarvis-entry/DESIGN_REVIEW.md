# Starting a conversation with the orchestrator

## What changed in the Windows build

| User need | Interaction | Evidence from the mock project |
| --- | --- | --- |
| Find Jarvis before a run exists | **Open Jarvis** appears on project Home and New run. Home keeps the task and attachments in the shared draft. | [Home](screenshots/08-home.png) · [New run](screenshots/01-entry.png) |
| Hear the voice before spending anything | **Test speaker** plays a local sentence with the microphone off. The follow-up link opens output settings. Voice preferences let the user compare the same line across voices. | [Before starting](screenshots/02-before-start.png) |
| Choose how to begin | **Talk to start** explains the pause and cost. A typed start has a **Read replies aloud** switch. Opening the canvas never opens the microphone. | [Start controls](screenshots/02-before-start.png) |
| Follow delegation | The orchestrator stays in the center. Animated lines connect active agents to their actual parents. Each node has a name and state. A check marks a finished report. | [Two levels at 1440 × 900](screenshots/05-branches.png) |
| Inspect without losing the conversation | Select an agent for activity, reporting line or result. Esc closes the inspector and returns focus to the node. The lead remains the recipient. | [Agent details](screenshots/04-inspector.png) |
| Fit a small window | The chart reserves room for labels, compresses columns, and provides the complete team list through the subagent count. | [Light theme at 1024 × 640](screenshots/07-small.png) |

## Findings and checks

The initial nested layout put reporting lines behind role labels. The revised layout puts the leads in the inner columns and separates their reports. The Electron walkthrough checks the geometry of visible controls and labels at desktop and small-window sizes. It exercises two managers and four reports created by the mock adapter. The app only displays a subagent when one exists in the run.

The first hands-free walkthrough also lost the conversation when the scheduler continued work after an idle event. The session now checks the original transcript, follows the orchestrator through that continuation, and reads completed lead blocks in order. It refuses competing user turns and stops on decisions or a change of run. A pending task has one start lock across typing, speech and scaffolding.

The offline reference test used local speech synthesis as a virtual mic source, the AudioWorklet, Whisper recognition, the desktop bridge and real local speech output in an isolated, muted test window. The tests cover speech onset, interruption, echo protection and recovery of uncertain words. No physical microphone, speaker routing, room echo or paid model behavior was measured. The seven English voices are synthetic. Users should compare them in their own listening environment.
