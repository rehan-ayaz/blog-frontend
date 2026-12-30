"use client";

import { speechChunks } from "@/lib/article-reader-text";

type Status = "idle" | "playing" | "paused" | "finished" | "error";
type Snapshot = { path: string; status: Status; progress: number };
type Reading = {
  path: string;
  text: string;
  voice: SpeechSynthesisVoice;
  speed: number;
  volume: number;
  stopOnArticleChange: boolean;
};

const idle: Snapshot = { path: "", status: "idle", progress: 0 };
let snapshot = idle;
let reading: Reading | undefined;
let chunks: ReturnType<typeof speechChunks> = [];
let utterance: SpeechSynthesisUtterance | undefined;
let next: number | undefined;
let cursor = 0;
let generation = 0;
const listeners = new Set<() => void>();

export function subscribeReader(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const readerSnapshot = () => snapshot;
export const initialReaderSnapshot = () => idle;

function publish(status: Status) {
  const progress = reading?.text.length ? cursor / reading.text.length : 0;
  snapshot = { path: reading?.path ?? "", status, progress };
  for (const listener of listeners) listener();
}

function clearSpeech() {
  generation++;
  if (next !== undefined) window.clearTimeout(next);
  next = undefined;
  if (utterance) window.speechSynthesis.cancel();
  utterance = undefined;
}

export function stopReader() {
  if (!reading) return;
  clearSpeech();
  reading = undefined;
  cursor = 0;
  publish("idle");
}

function speak() {
  if (!reading || snapshot.status !== "playing") return;
  const chunk = chunks.find(({ end }) => end > cursor);
  if (!chunk) {
    publish("finished");
    return;
  }
  const offset = cursor;
  const turn = ++generation;
  try {
    const message = new SpeechSynthesisUtterance(reading.text.slice(offset, chunk.end));
    message.lang = reading.voice.lang;
    message.voice = reading.voice;
    message.rate = reading.speed;
    message.volume = reading.volume;
    message.onboundary = (event) => {
      if (turn !== generation || snapshot.status !== "playing") return;
      cursor = Math.max(cursor, Math.min(chunk.end, offset + event.charIndex));
      publish("playing");
    };
    message.onend = () => {
      if (turn !== generation) return;
      utterance = undefined;
      cursor = chunk.end;
      if (snapshot.status === "paused") {
        publish("paused");
        return;
      }
      publish("playing");
      next = window.setTimeout(() => {
        next = undefined;
        if (turn === generation) speak();
      }, 0);
    };
    message.onerror = () => {
      if (turn !== generation) return;
      utterance = undefined;
      publish("error");
    };
    utterance = message;
    window.speechSynthesis.resume();
    window.speechSynthesis.speak(message);
  } catch {
    clearSpeech();
    publish("error");
  }
}

export function startReader(options: Reading) {
  stopReader();
  reading = options;
  chunks = speechChunks(options.text);
  cursor = 0;
  publish("playing");
  speak();
}

export function pauseReader() {
  if (snapshot.status !== "playing") return;
  window.speechSynthesis.pause();
  publish("paused");
}

export function resumeReader() {
  if (snapshot.status !== "paused") return;
  publish("playing");
  if (utterance) window.speechSynthesis.resume();
  else speak();
}

export function updateReaderPlayback(path: string, changes: Partial<Pick<Reading, "speed" | "voice" | "volume">>) {
  if (!reading || reading.path !== path || (snapshot.status !== "playing" && snapshot.status !== "paused")) return;
  const playing = snapshot.status === "playing";
  clearSpeech();
  reading = { ...reading, ...changes };
  if (playing) speak();
}

export function seekReader(path: string, progress: number) {
  if (!reading || reading.path !== path || (snapshot.status !== "playing" && snapshot.status !== "paused")) return;
  const { text } = reading;
  cursor = Math.round(Math.max(0, Math.min(1, progress)) * text.length);
  while (cursor > 0 && cursor < text.length && !/\s/u.test(text[cursor - 1]!)) cursor--;
  clearSpeech();
  if (cursor === text.length) {
    publish("finished");
    return;
  }
  publish(snapshot.status);
  if (snapshot.status === "playing") speak();
}

export function stopReaderForNavigation(path: string) {
  if (reading && reading.path !== path && (reading.stopOnArticleChange || !/^\/blog\/(?!preview\/?$)[^/]+\/?$/.test(path))) {
    stopReader();
  }
}
