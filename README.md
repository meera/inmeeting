# InMeeting

**Your meetings, recorded on your own computer. And every line of the code, here for you to read.**

InMeeting is a desktop app that keeps a record of your calls. It is made by [InMeeting](https://inmeeting.app), a small team of indie developers. We earn money only when people pay for a plan, and we will not sell your data.

## Why the code is public

An app that records your calls asks for a lot of trust. We do not think you should have to take our word for it.

So here is the whole app, exactly as we ship it. Nothing is held back in a second, private version.

- **Read it.** See for yourself what happens to your recordings, and what does not.
- **Build it.** Compile the app from this code and run your own copy. The steps are below, and they take a few minutes.
- **Start from it.** Building your own recorder? You do not have to begin with an empty page. Begin with ours.

Trust is the most important thing we can have with you. We know it is not given. We hope to earn it.

## Not a coder?

You do not need to read a line of this to benefit from it. When the code is open, anyone who knows how can check it, and that keeps us honest for everyone.

Any installer we offer on [inmeeting.app](https://inmeeting.app) is built from this same code.

## What it does today

InMeeting is young, and we would rather tell you plainly where it stands. It runs on Apple Silicon Macs.

- **Records one meeting window.** You pick the window in your Mac's own picker. The app never asks for your whole screen.
- **Notices your meetings.** When a Zoom or Google Meet call starts, it offers to record. You can turn this off in Settings.
- **Keeps your history.** Every recording is there to watch back.
- **Shows your own notes.** A small line over the call, one note at a time, so your talking points stay in view.

Still to come, and not built yet:

- A transcript made on your own computer.
- Sync with an InMeeting account. It will be your choice, off until you sign in, and its code will be here too.

## Your recordings stay with you

They live in the app's own data folder on your computer. Nothing is sent anywhere. Each recording has one tidy folder:

```
media/<recording id>/
  original.mp4   the recording as it was made
  poster.jpg     a large still picture
  thumb.jpg      a small still picture
  meta.json      what is in the folder
```

Your history and settings are one SQLite file next to it. Deleting a recording moves its folder to the Trash.

## Record with respect

Before the first recording, the app asks you for a promise: tell everyone on the call, and record only if all agree. In many places the law requires it. Everywhere, it is the right thing to do.

If you build on this code, please keep that screen.

One thing to know: the card and the notes line are ordinary windows. Other people see them when you share your whole screen.

## Build it yourself

You need a Mac, Node 22 or newer, and pnpm.

```
pnpm install
pnpm dev
```

`pnpm dev` builds the app and opens it. On macOS it must start this way, or the permission prompts name your terminal and recording fails. What the app prints goes to `dist/app.log`.

`pnpm pack` builds an installer into `release/`, signed for your computer only.

## Find your way around

| File | What it does |
|---|---|
| `src/main.ts` | The app itself: windows, permissions, recording |
| `src/detect.ts` | Notices that a meeting has started |
| `src/db.ts` | The history, the settings and the recording folders |
| `src/renderer.ts` | The screen you see |
| `src/pledge.html` | The promise to tell people |

## Join in

You are welcome here. Found a bug, have an idea, or want to add something? Open an issue or send a pull request. We read every one.

One honest note on how it works: we develop the app in our own working repository and publish it here. So we carry your change over there by hand, and it returns here with the next update, with your name on it.

## License

The code is under the GNU Affero General Public License, version 3 (see `LICENSE`). In short: use it, change it, share it. If you give your version to other people, give them its code too, so the next person gets the same freedom you did.

The name InMeeting and the blue jay pictures in `assets/` are ours and are not part of that license. If you ship your own version, give it its own name and icon.
