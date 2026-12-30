"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import { readerSpeeds, type ArticleReaderSettings } from "@/backend/src/article-reader";
import { readArticleText, readingLanguage } from "@/lib/article-reader-text";
import {
  initialReaderSnapshot, pauseReader, readerSnapshot, resumeReader, seekReader, startReader, stopReader, subscribeReader, updateReaderPlayback
} from "./article-reader-playback";

function installedVoices() {
  return window.speechSynthesis.getVoices().filter((voice) => voice.localService === true);
}

function chooseVoice(voices: SpeechSynthesisVoice[], id: string, language: string, preference: ArticleReaderSettings["voice"]) {
  const selected = voices.find((voice) => voice.voiceURI === id);
  const matching = preference === "article_language"
    ? voices.find((voice) => voice.lang.toLowerCase() === language.toLowerCase()) ??
      voices.find((voice) => voice.lang.toLowerCase().split("-")[0] === language.toLowerCase().split("-")[0])
    : undefined;
  return selected ?? matching ?? voices.find((voice) => voice.default) ?? voices[0];
}

function timeLabel(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

const readerIcons = {
  play: <path d="M8 5.5 19 12 8 18.5Z" />,
  pause: <><rect x="6.5" y="5" width="3.5" height="14" rx="1" /><rect x="14" y="5" width="3.5" height="14" rx="1" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  back: <path d="M4 9a8.5 8.5 0 1 1 0 6M4 4v5h5M9 11l1.5-1v5M16.5 11.3v2.4a1.3 1.3 0 0 1-2.6 0v-2.4a1.3 1.3 0 0 1 2.6 0Z" />,
  forward: <path d="M20 9a8.5 8.5 0 1 0 0 6M20 4v5h-5M8 11l1.5-1v5M15.5 11.3v2.4a1.3 1.3 0 0 1-2.6 0v-2.4a1.3 1.3 0 0 1 2.6 0Z" />,
  volume: <path d="M3 9h4l5-4v14l-5-4H3zM15 9a4.2 4.2 0 0 1 0 6m2.5-8.5a7.8 7.8 0 0 1 0 11" />,
  muted: <path d="M3 9h4l5-4v14l-5-4H3zM16 9.5l5 5m0-5-5 5" />,
  voice: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M6 11v1a6 6 0 0 0 12 0v-1m-6 7v3m-3 0h6" /></>,
  chevron: <path d="m6 9 6 6 6-6" />
};

function ReaderIcon({ name, size = 20, className }: { name: keyof typeof readerIcons; size?: number; className?: string }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {readerIcons[name]}
  </svg>;
}

type ReaderOption = { value: string; label: string; shortLabel?: string };

function ReaderSelect({ label, value, options, onChange, disabled = false }: {
  label: "Speed" | "Voice";
  value: string;
  options: ReaderOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<number | null>(null);
  const selected = Math.max(0, options.findIndex((option) => option.value === value));
  const open = highlight !== null && !disabled;
  const active = Math.min(highlight ?? selected, options.length - 1);
  const isVoice = label === "Voice";

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setHighlight(null);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  useEffect(() => {
    const menu = list.current;
    const item = menu?.children[active];
    if (!open || !menu || !(item instanceof HTMLElement)) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [open, active]);

  function choose(index: number) {
    const item = options[index];
    if (item) onChange(item.value);
    setHighlight(null);
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    const key = event.key;
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") {
      event.preventDefault();
      const move = key === "ArrowDown" ? 1 : -1;
      setHighlight(key === "Home" ? 0 : key === "End" ? options.length - 1 :
        open ? Math.max(0, Math.min(active + move, options.length - 1)) : selected);
    } else if (open && (key === "Enter" || key === " ")) {
      event.preventDefault();
      choose(active);
    } else if (open && key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setHighlight(null);
    }
  }

  const option = options[selected];
  return <div ref={root} className={isVoice ? "cf-reader-selector cf-article-reader-voice" : "cf-reader-selector"}>
    <button type="button" className="cf-reader-selector-trigger" role="combobox" aria-label={label}
      aria-expanded={open} aria-controls={id} aria-activedescendant={open ? `${id}-${active}` : undefined}
      disabled={disabled} onKeyDown={handleKey} onBlur={() => setHighlight(null)}
      onClick={() => setHighlight(open ? null : selected)} title={option?.label}>
      {isVoice && <ReaderIcon name="voice" size={16} className="cf-reader-mic" />}
      <span className="cf-reader-selector-value">{option?.shortLabel ?? option?.label ?? label}</span>
      <ReaderIcon name="chevron" size={14} className="cf-reader-chevron" />
    </button>
    <div ref={list} id={id} role="listbox" aria-label={label} className="cf-reader-menu" hidden={!open}>
      {open && options.map((item, index) => <div key={item.value} id={`${id}-${index}`} role="option"
        aria-selected={index === selected} data-highlighted={index === active}
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose(index)}>
        {item.label}
      </div>)}
    </div>
  </div>;
}

const speedOptions = readerSpeeds.map((speed) => ({ value: String(speed), label: `${speed}×` }));

export function ArticleReader({ title, excerpt, path, settings }: {
  title: string;
  excerpt: string;
  path: string;
  settings: ArticleReaderSettings;
}) {
  const container = useRef<HTMLElement>(null);
  const session = useSyncExternalStore(subscribeReader, readerSnapshot, initialReaderSnapshot);
  const [supported, setSupported] = useState<boolean>();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speed, setSpeed] = useState(settings.speed);
  const [volume, setVolume] = useState(1);
  const rememberedVolume = useRef(1);
  const [voiceId, setVoiceId] = useState("");
  const [wordCount, setWordCount] = useState(0);
  const [notice, setNotice] = useState("");
  const active = session.path === path;
  const talking = session.status === "playing" || session.status === "paused";

  function getText() {
    const article = container.current?.closest("article");
    return article ? readArticleText(article, title, excerpt) : "";
  }

  useEffect(() => {
    const available = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
    setSupported(available);
    if (!available) return;
    function refreshVoices() { setVoices(installedVoices()); }
    refreshVoices();
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", refreshVoices);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const article = container.current?.closest("article");
      const text = article ? readArticleText(article, title, excerpt) : "";
      setWordCount(text ? text.split(/\s+/u).length : 0);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [title, excerpt]);

  function language(text: string) {
    return readingLanguage(text, container.current?.closest("article")?.getAttribute("lang"));
  }

  function play() {
    if (!supported) return;
    const text = getText();
    if (!text) {
      setNotice("There is no readable text in this article.");
      return;
    }
    const currentVoices = installedVoices();
    setVoices(currentVoices);
    const voice = chooseVoice(currentVoices, voiceId, language(text), settings.voice);
    if (!voice) {
      setNotice("No on-device voices are available. Try again after your device loads its speech voices.");
      return;
    }
    setNotice("");
    startReader({ path, text, voice, speed, volume, stopOnArticleChange: settings.stopOnArticleChange });
  }

  const seconds = Math.ceil(wordCount * 60 / (150 * speed));
  const progress = active || talking ? session.progress : 0;
  const canSeek = active && talking && seconds > 0;
  function changeVolume(value: number) {
    if (value > 0) rememberedVolume.current = value;
    setVolume(value);
    updateReaderPlayback(session.path, { volume: value });
  }
  const playLabel = active && talking ? session.status === "paused" ? "Resume" : "Pause" : talking ? "Play this article" : "Play";
  const togglePlayback = active && talking ? session.status === "paused" ? resumeReader : pauseReader : play;
  const status = supported === false ? "Reading aloud is unavailable in this browser."
    : notice || (talking ? active ? session.status === "paused" ? "Paused" : "Reading aloud"
      : session.status === "paused" ? "Previous article paused" : "Reading previous article"
      : active && session.status === "finished" ? "Finished"
      : active && session.status === "error" ? "Speech stopped unexpectedly. Try playing again."
      : "Ready to play");

  return <section ref={container} className="cf-article-reader" aria-label="Article Reader">
    <div className="cf-article-reader-controls">
      <div className="cf-article-reader-actions">
        <button type="button" className="cf-article-reader-button cf-article-reader-primary" aria-label={playLabel} title={playLabel}
          onClick={togglePlayback} disabled={!supported}>
          <ReaderIcon name={playLabel === "Pause" ? "pause" : "play"} size={22} />
        </button>
        {talking && !active && <button type="button" className="cf-article-reader-button" aria-label={session.status === "paused" ? "Resume" : "Pause"}
          title={session.status === "paused" ? "Resume" : "Pause"} onClick={session.status === "paused" ? resumeReader : pauseReader}>
          <ReaderIcon name={session.status === "paused" ? "play" : "pause"} />
        </button>}
        <button type="button" className="cf-article-reader-button" aria-label="Back about 10 seconds" title="Back about 10 seconds"
          onClick={() => seekReader(path, progress - 10 / seconds)} disabled={!canSeek}>
          <ReaderIcon name="back" size={23} />
        </button>
        <button type="button" className="cf-article-reader-button" aria-label="Forward about 10 seconds" title="Forward about 10 seconds"
          onClick={() => seekReader(path, progress + 10 / seconds)} disabled={!canSeek}>
          <ReaderIcon name="forward" size={23} />
        </button>
        <button type="button" className="cf-article-reader-button" aria-label="Stop" title="Stop"
          onClick={() => { setNotice(""); stopReader(); }} disabled={session.status === "idle"}>
          <ReaderIcon name="stop" />
        </button>
      </div>
      <div className="cf-article-reader-timeline">
        <span className="cf-article-reader-time" title="Estimated listening time">
          {talking && !active || !wordCount ? "–:––" : `${timeLabel(Math.floor(seconds * progress))} / ${timeLabel(seconds)}`}
        </span>
        <input type="range" aria-label="Article reading progress" aria-valuetext={`${Math.round(progress * 100)} percent`}
          min={0} max={100} value={Math.round(progress * 100)} disabled={!canSeek}
          style={{ "--cf-reader-fill": `${progress * 100}%` } as CSSProperties}
          onChange={(event) => seekReader(path, Number(event.currentTarget.value) / 100)} />
      </div>
      <div className="cf-article-reader-volume">
        <button type="button" className="cf-article-reader-button" aria-label={volume ? "Mute" : "Unmute"}
          onClick={() => changeVolume(volume ? 0 : rememberedVolume.current)}>
          <ReaderIcon name={volume ? "volume" : "muted"} />
        </button>
        <input type="range" aria-label="Volume" min={0} max={100} value={Math.round(volume * 100)}
          style={{ "--cf-reader-fill": `${volume * 100}%` } as CSSProperties}
          onChange={(event) => changeVolume(Number(event.currentTarget.value) / 100)} />
      </div>
      {(settings.showSpeed || settings.showVoice) && <div className="cf-article-reader-selectors">
        {settings.showSpeed && <ReaderSelect label="Speed" value={String(speed)} options={speedOptions}
          onChange={(option) => {
            const nextSpeed = Number(option) as ArticleReaderSettings["speed"];
            setSpeed(nextSpeed);
            updateReaderPlayback(path, { speed: nextSpeed });
          }} />}
        {settings.showVoice && <ReaderSelect label="Voice" value={voiceId} disabled={!voices.length}
          options={[{ value: "", label: "Voice (Auto)", shortLabel: "Voice" },
            ...voices.map((voice) => ({ value: voice.voiceURI, label: `${voice.name} (${voice.lang})`, shortLabel: voice.name }))]}
          onChange={(id) => {
            setVoiceId(id);
            const voice = chooseVoice(voices, id, language(getText()), settings.voice);
            if (voice) updateReaderPlayback(path, { voice });
          }} />}
      </div>}
    </div>
    <p className="cf-article-reader-status" role="status">{status}</p>
  </section>;
}
