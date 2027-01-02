<p align="center">
  <img src="assets/mark.svg" alt="The InMeeting blue jay" width="120">
</p>

<h1 align="center">InMeeting</h1>

<p align="center"><strong>Record your meetings and keep a private copy on your own computer.</strong></p>

<p align="center"><a href="https://github.com/meera/inmeeting/releases/latest/download/InMeeting-mac.dmg"><strong>Download for Mac</strong></a> (Apple Silicon)</p>

<!-- Demo clip goes here: on github.com, edit this file and drag the video in. -->

## What is InMeeting?

InMeeting is a desktop app that records a meeting on your computer: a Zoom call, a Google Meet, a WhatsApp call, or any other window where people talk.

- **Video and audio.** It records the meeting window, the voices of the other people, and your own microphone, into one video file.
- **Private.** The recording stays on your computer. Nothing is sent anywhere.
- **Nothing joins the call.** There is no bot in the meeting. The recording happens on your side.
- **Your talking points on screen.** Write them before the call. They show in a small line over the meeting, one at a time, so you can keep your eyes on the people.

Every recording is kept in the app, ready to watch back. It runs on Apple Silicon Macs, and is made by [InMeeting](https://inmeeting.app), a small team of indie developers.

## How to record

1. Start or join your call.
2. Press **Record** in InMeeting.
3. Your Mac opens its window picker. Choose the window that shows the call.
4. Press **Stop** when the call ends. The recording is in **Recordings**.

- **Zoom.** InMeeting notices the meeting and opens the picker for you, in the Zoom app and in a browser. Ending the meeting stops the recording.
- **Google Meet.** The same, in Chrome, Safari or another browser. The first time, your Mac asks whether InMeeting may see which page the browser has open. That is how it knows a meeting has started.
- **WhatsApp and other apps.** Press **Record** yourself, then choose the call window.

## Before you record

- Recording other people comes with rules. Read [Record with permission](RECORDING.md) before your first call.
- Your Mac stops a newly downloaded app once. Open System Settings, go to Privacy & Security, and press **Open Anyway** next to InMeeting.
- The first time you record, your Mac asks you to allow the microphone and the computer's sound. Say yes to both, once.
- Prefer to start every recording yourself? Turn off "Start recording when a meeting begins" in **Settings**.
- The card and the tips line are ordinary windows. Other people see them if you share your whole screen.
- Deleting a recording moves it to the Trash.

## This is an open source project

Want a meeting recorder of your own? Do not vibe code one from an empty page. Clone this repo and hand it to Claude, Codex, or whichever coding assistant you use. It is a good starting point: the recording, the permissions and the history already work.

If you make it better, send the change back. We welcome pull requests.

This is the whole app, exactly as we ship it, and any installer we offer on [inmeeting.app](https://inmeeting.app) is built from this same code. An app that records your calls asks for trust. We know it is not given. We hope to earn it.

## Build it yourself

You need a Mac, Node 22 or newer, and pnpm.

```
pnpm install
pnpm dev
```

`pnpm dev` builds the app and opens it. On macOS it must start this way, or the permission prompts name your terminal and recording fails. What the app prints goes to `dist/app.log`.

`pnpm run pack` builds an installer into `release/`, signed for your computer only.

| File | What it does |
|---|---|
| `src/main.ts` | The app itself: windows, permissions, recording |
| `src/detect.ts` | Notices that a meeting has started |
| `src/db.ts` | The history, the settings and the recording folders |
| `src/renderer.ts` | The screen you see |
| `src/pledge.html` | The promise to tell people |

## How to submit changes

You are welcome here. Found a bug, have an idea, or want to add something? Open an issue or send a pull request. We read every one.## License

The code is under the GNU Affero General Public License, version 3 (see `LICENSE`). In short: use it, change it, share it. If you give your version to other people, give them its code too, so the next person gets the same freedom you did.

The name InMeeting and the blue jay pictures in `assets/` are ours and are not part of that license. If you ship your own version, give it its own name and icon.
