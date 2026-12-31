// Notices when a Zoom or Google Meet call is open on this Mac, without screen access.
//  - Zoom app: Zoom runs a helper process named CptHost only while a meeting is on.
//  - Google Meet, and Zoom in a browser: the address of an open browser tab. Reading tab
//    addresses needs the macOS "Automation" permission, asked once for each browser.
// Windows is not covered yet.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export type Meeting = {
  app: "Zoom" | "Google Meet";
  /** Tells one meeting from the next, so each is offered once. */
  key: string;
};

const BROWSERS = ["Google Chrome", "Safari", "Microsoft Edge", "Brave Browser", "Arc"];
// A browser we may not read is asked once, then left alone until the app restarts.
const refused = new Set<string>();

/** Finds a meeting address in a list of tab addresses. */
export function meetingInTabs(addresses: string): Meeting | null {
  const meet = /meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})\b/.exec(addresses);
  if (meet?.[1]) return { app: "Google Meet", key: `meet:${meet[1]}` };
  const zoom = /zoom\.us\/wc\/(?:join\/)?(\d{9,11})\b/.exec(addresses);
  if (zoom?.[1]) return { app: "Zoom", key: `zoom-web:${zoom[1]}` };
  return null;
}

const running = (name: string) =>
  run("pgrep", ["-x", name]).then(
    () => true,
    () => false,
  );

async function browserMeeting(): Promise<Meeting | null> {
  for (const browser of BROWSERS) {
    if (refused.has(browser) || !(await running(browser))) continue;
    // The "is running" check stops AppleScript from opening a closed browser.
    const script = `if application "${browser}" is running then\ntell application "${browser}" to get URL of tabs of windows\nend if`;
    try {
      // The first call waits behind the macOS permission question, so allow time to answer.
      const { stdout } = await run("osascript", ["-e", script], { timeout: 120_000 });
      const found = meetingInTabs(stdout);
      if (found) return found;
    } catch (error) {
      refused.add(browser);
      const reason = (error as { stderr?: string }).stderr?.trim() || String(error);
      console.log(`Cannot read tabs of ${browser}, so its meetings are not noticed: ${reason.slice(-200)}`);
    }
  }
  return null;
}

export async function detectMeeting(): Promise<Meeting | null> {
  if (process.platform !== "darwin") return null;
  if (await running("CptHost")) return { app: "Zoom", key: "zoom-app" };
  return browserMeeting();
}
