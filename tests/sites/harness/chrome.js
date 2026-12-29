// Starts the installed Chrome and drives one page over the DevTools protocol, with Node's
// own WebSocket. No npm package needed.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export function findChrome() {
  const { CHROME, PROGRAMFILES, LOCALAPPDATA } = process.env;
  const x86 = process.env["PROGRAMFILES(X86)"];
  const windows = [PROGRAMFILES, x86, LOCALAPPDATA].filter(Boolean).flatMap((base) => [
    path.join(base, "Google/Chrome/Application/chrome.exe"),
    path.join(base, "Microsoft/Edge/Application/msedge.exe"),
  ]);
  return [
    CHROME,
    ...windows,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ].find((file) => file && existsSync(file)) ?? null;
}

export class Chrome {
  static async start(executable, hosts, port) {
    const chrome = new Chrome();
    chrome.profile = await mkdtemp(path.join(tmpdir(), "service-notice-chrome-"));
    chrome.process = spawn(executable, [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${chrome.profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--no-proxy-server",
      "--ignore-certificate-errors",
      // Every other host fails to resolve, so nothing can leave this machine.
      `--host-resolver-rules=${hosts.map((host) => `MAP ${host} 127.0.0.1:${port}`).join(", ")}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      "about:blank",
    ], { stdio: "ignore" });
    const file = path.join(chrome.profile, "DevToolsActivePort");
    for (let tries = 0; !chrome.address; tries += 1) {
      if (tries > 200 || chrome.process.exitCode !== null) throw new Error("Chrome did not start.");
      await sleep(100);
      const lines = (await readFile(file, "utf8").catch(() => "")).split("\n");
      if (lines[1]) chrome.address = `ws://127.0.0.1:${lines[0]}${lines[1]}`;
    }
    chrome.socket = new WebSocket(chrome.address);
    chrome.pending = new Map();
    chrome.sequence = 0;
    chrome.socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const waiting = chrome.pending.get(id);
      chrome.pending.delete(id);
      if (error) waiting?.reject(new Error(error.message));
      else waiting?.resolve(result);
    };
    await new Promise((resolve, reject) => {
      chrome.socket.onopen = resolve;
      chrome.socket.onerror = () => reject(new Error("Could not connect to Chrome."));
    });
    return chrome;
  }

  send(method, params = {}, sessionId) {
    const id = (this.sequence += 1);
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  /** Open a page in a fresh context, so no test sees another's storage. */
  async open(url) {
    const { browserContextId } = await this.send("Target.createBrowserContext");
    const { targetId } = await this.send("Target.createTarget", { url, browserContextId });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    return new Page(this, sessionId, browserContextId);
  }

  async stop() {
    const ended = new Promise((resolve) => this.process.once("exit", resolve));
    await Promise.race([this.send("Browser.close").catch(() => {}), sleep(2000)]);
    this.socket.close();
    await Promise.race([ended, sleep(5000)]);
    this.process.kill();
    await rm(this.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}

class Page {
  constructor(chrome, sessionId, browserContextId) {
    Object.assign(this, { chrome, sessionId, browserContextId });
  }

  /** Run a function in the page and return its JSON result. */
  async run(fn, ...args) {
    const { result, exceptionDetails } = await this.chrome.send("Runtime.evaluate", {
      expression: `(${fn})(...${JSON.stringify(args)})`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, this.sessionId);
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  }

  async until(fn, what, ...args) {
    for (let tries = 0; tries < 300; tries += 1) {
      const value = await this.run(fn, ...args).catch(() => null);
      if (value) return value;
      await sleep(50);
    }
    throw new Error(`Timed out waiting for ${what}.`);
  }

  close() {
    return this.chrome.send("Target.disposeBrowserContext", { browserContextId: this.browserContextId });
  }
}
