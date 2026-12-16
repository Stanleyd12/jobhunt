"use client";

import { useEffect, useRef, useState } from "react";

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};

/** A text box you can type into or talk into (uses the browser's own speech recognition in Chrome and Edge). */
export function SpeakBox({ name, placeholder, rows = 6, defaultValue = "" }: { name: string; placeholder: string; rows?: number; defaultValue?: string }) {
  const [text, setText] = useState(defaultValue);
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const base = useRef("");

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    // Feature detection has to run in the browser, after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(!!(w.SpeechRecognition ?? w.webkitSpeechRecognition));
  }, []);

  function toggle() {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-US";
    base.current = text ? text.trimEnd() + " " : "";
    r.onresult = (e) => {
      let finalText = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setText(base.current + finalText + interim);
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "Allow the microphone in your browser to talk instead of typing." : `Mic stopped: ${e.error}`);
    r.onend = () => setListening(false);
    rec.current = r;
    setError(null);
    r.start();
    setListening(true);
  }

  return (
    <div>
      <div className="relative">
        <textarea name={name} rows={rows} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} className="input pr-14 text-base leading-relaxed" />
        {supported && (
          <button
            type="button"
            onClick={toggle}
            aria-label={listening ? "Stop listening" : "Talk instead of typing"}
            className={`absolute right-3 bottom-3 flex h-10 w-10 items-center justify-center rounded-full transition ${
              listening ? "animate-pulse bg-tang text-white" : "bg-paper-2 text-ink hover:bg-line"
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        )}
      </div>
      <p className="mt-1.5 text-xs text-muted">
        {listening ? "Listening… press the mic again when you're done." : supported ? "Type, or press the mic and just talk." : "Type it in your own words."}
        {error && <span className="ml-2 text-tang-dark">{error}</span>}
      </p>
    </div>
  );
}
