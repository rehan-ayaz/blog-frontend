import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { pauseReader, readerSnapshot, resumeReader, seekReader, startReader, stopReader, stopReaderForNavigation, updateReaderPlayback } from "../components/public/article-reader-playback";

class FakeUtterance {
  lang = "";
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  volume = 1;
  onboundary?: (event: { charIndex: number }) => void;
  onend?: () => void;
  onerror?: () => void;
  constructor(public text: string) {}
}
const voice = { voiceURI: "device:en", name: "Device English", lang: "en-US", localService: true, default: true } as SpeechSynthesisVoice;
const options = {
  path: "/blog/example", text: "An article read using the voices installed on this device. ".repeat(12),
  voice, speed: 1, volume: 1, stopOnArticleChange: true
};
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
function browser(t: TestContext) {
  const spoken: FakeUtterance[] = [];
  const synthesis = { speak: (message: FakeUtterance) => { spoken.push(message); }, cancel() {}, pause() {}, resume() {} };
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Browser speech must not request server audio"); });
  Object.assign(globalThis, { window: { setTimeout, clearTimeout, speechSynthesis: synthesis }, SpeechSynthesisUtterance: FakeUtterance });
  t.after(() => stopReader());
  return { spoken, synthesis };
}

test("device speech supports progress, pause, resume, voice/speed/volume changes and paused seeking", t => {
  const { spoken, synthesis } = browser(t);
  const pause = t.mock.method(synthesis, "pause");
  const resume = t.mock.method(synthesis, "resume");
  startReader(options);
  assert.equal(readerSnapshot().status, "playing");
  assert.equal(spoken[0]!.voice, voice);
  assert.equal(spoken[0]!.lang, "en-US");
  spoken[0]!.onboundary?.({ charIndex: 30 });
  assert.ok(readerSnapshot().progress > 0);
  pauseReader(); assert.equal(readerSnapshot().status, "paused");
  assert.equal(pause.mock.callCount(), 1);
  const replacement = { ...voice, voiceURI: "device:other", name: "Other device voice" };
  updateReaderPlayback(options.path, { voice: replacement, speed: 1.5, volume: .3 });
  assert.equal(readerSnapshot().status, "paused");
  seekReader(options.path, .5);
  assert.equal(readerSnapshot().status, "paused");
  assert.ok(Math.abs(readerSnapshot().progress - .5) < .08);
  resumeReader();
  const current = spoken.at(-1)!;
  assert.equal(readerSnapshot().status, "playing");
  assert.equal(current.voice, replacement);
  assert.equal(current.rate, 1.5); assert.equal(current.volume, .3);
  pauseReader(); resumeReader();
  assert.ok(resume.mock.callCount() >= 2);
  seekReader(options.path, 1);
  assert.equal(readerSnapshot().status, "finished");
});

test("cancelled utterances cannot restart speech or overwrite a newer article", async t => {
  const { spoken } = browser(t);
  startReader(options);
  const old = spoken[0]!;
  startReader({ ...options, path: "/blog/new" });
  old.onend?.(); old.onerror?.(); old.onboundary?.({ charIndex: 100 });
  await tick();
  assert.equal(readerSnapshot().path, "/blog/new");
  assert.equal(readerSnapshot().status, "playing");
  assert.equal(readerSnapshot().progress, 0);
  assert.equal(spoken.length, 2);
  stopReader(); spoken[1]!.onend?.(); await tick();
  assert.equal(readerSnapshot().status, "idle");
  assert.equal(spoken.length, 2);
});

test("natural speech completion reads every chunk and only then reports finished", async t => {
  const { spoken } = browser(t);
  startReader(options);
  let completed = 0;
  while (readerSnapshot().status !== "finished" && completed < 20) {
    assert.equal(readerSnapshot().status, "playing");
    spoken.at(-1)!.onend?.(); completed++;
    await tick();
  }
  assert.ok(completed > 1);
  assert.equal(spoken.map(message => message.text).join(""), options.text);
  assert.equal(readerSnapshot().status, "finished");
  assert.equal(readerSnapshot().progress, 1);
});

test("a chunk ending while paused does not continue until resumed", async t => {
  const { spoken } = browser(t);
  startReader(options); pauseReader();
  spoken[0]!.onend?.(); await tick();
  assert.equal(readerSnapshot().status, "paused");
  assert.equal(spoken.length, 1);
  resumeReader(); assert.equal(spoken.length, 2);
  assert.equal(readerSnapshot().status, "playing");
});

test("navigation respects the article-change setting and always stops outside single posts", t => {
  browser(t);
  startReader(options); stopReaderForNavigation("/blog/new");
  assert.equal(readerSnapshot().status, "idle");
  startReader({ ...options, stopOnArticleChange: false });
  stopReaderForNavigation("/blog/new"); assert.equal(readerSnapshot().status, "playing");
  stopReaderForNavigation("/about"); assert.equal(readerSnapshot().status, "idle");
});

test("speech errors do not mark unfinished content as finished", t => {
  const { spoken } = browser(t);
  startReader(options); spoken[0]!.onerror?.();
  assert.equal(readerSnapshot().status, "error");
  assert.ok(readerSnapshot().progress < 1);
});
