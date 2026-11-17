'use client';

import { useEffect, useMemo, useState } from 'react';

export interface Speech {
  /** True when the device has a voice for the language (e.g. "en-US", falls back to "en"). */
  canSpeak: (speechLang: string) => boolean;
  /** Resolves once the text has been said (or cut off, or could not be said). */
  speak: (text: string, speechLang: string, options?: SpeakOptions) => Promise<void>;
  /** Accents the device has a voice for within one language ("en" → "en-GB", "en-US"), sorted. */
  accents: (baseLang: string) => string[];
  /** Stops whatever is being said. */
  stop: () => void;
  /** Wakes the device's voice ahead of the first word, without a sound. */
  warmUp: (speechLang: string) => void;
}

export interface SpeakOptions {
  /** Speed, 1 = normal; the default is a little slower than normal (0.95). */
  rate?: number;
}

/** Some browsers never report the end of a long text: it is taken as said after this long. */
const MAX_SPEAK_MS = 20_000;

function pickVoice(voices: SpeechSynthesisVoice[], speechLang: string) {
  const want = speechLang.toLowerCase();
  const base = want.split('-')[0]!;
  const exact = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === want);
  const near = voices.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base);
  // A voice on the device starts at once; a network one (common on Android) first downloads.
  return (
    exact.find((v) => v.localService) ?? near.find((v) => v.localService) ?? exact[0] ?? near[0]
  );
}

/** Tests run the app silent: the system voice ignores the browser's mute switch. */
const SILENT = process.env.NEXT_PUBLIC_SILENT_SPEECH === '1';

/** Voices already woken on this page. */
const warmed = new Set<string>();

/** Web Speech API text-to-speech; audio is never stored, only spoken on demand. */
export function useSpeech(): Speech {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    // Voices load asynchronously in most browsers.
    const load = () => setVoices(speechSynthesis.getVoices());
    load();
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => {
      speechSynthesis.removeEventListener('voiceschanged', load);
      speechSynthesis.cancel();
    };
  }, []);

  // One stable object per voice list: consumers can depend on it without re-running effects.
  return useMemo<Speech>(
    () => ({
      canSpeak: (lang) => !!pickVoice(voices, lang),
      accents: (base) => {
        const want = base.toLowerCase();
        const tags = voices
          .map((v) => v.lang.replace('_', '-'))
          .filter((l) => l.toLowerCase().split('-')[0] === want && l.includes('-'));
        return [...new Set(tags)].sort();
      },
      stop: () => {
        if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
      },
      // A phone loads its voice on first use, which holds the first words back by a second or two.
      // A dot says nothing, even where the volume is ignored, but loads the voice all the same.
      warmUp: (lang) => {
        const voice = pickVoice(voices, lang);
        if (SILENT || !voice || warmed.has(voice.voiceURI) || speechSynthesis.speaking) return;
        warmed.add(voice.voiceURI);
        const u = new SpeechSynthesisUtterance('.');
        u.voice = voice;
        u.lang = voice.lang;
        u.volume = 0;
        // Refused before the first touch of the page: it is tried again at that touch.
        u.onerror = (e) => {
          if (e.error === 'not-allowed') warmed.delete(voice.voiceURI);
        };
        speechSynthesis.speak(u);
      },
      speak: (text, lang, options) => {
        const voice = pickVoice(voices, lang);
        if (!voice) return Promise.resolve();
        // Cancelling an idle synthesizer holds the next word back on Android for a moment.
        if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = options?.rate ?? 0.95;
        if (SILENT) u.volume = 0;
        const said = new Promise<void>((resolve) => {
          const done = () => {
            window.clearTimeout(cap);
            resolve();
          };
          const cap = window.setTimeout(done, MAX_SPEAK_MS);
          u.onend = done;
          // Also when cut off by the next text.
          u.onerror = done;
        });
        speechSynthesis.speak(u);
        return said;
      },
    }),
    [voices],
  );
}
