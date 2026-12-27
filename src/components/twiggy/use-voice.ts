import { useRef, useState } from "react";

type RecognitionEvent = { results: { [index: number]: { [index: number]: { transcript: string } } } };
type Recognition = {
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
declare global {
  interface Window {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  }
}

/** Browser speech input. `onProblem` gets a sentence to show the person. */
export function useVoice(onHeard: (text: string) => void, onProblem: (message: string) => void) {
  const [listening, setListening] = useState(false);
  const active = useRef<Recognition | null>(null);

  function toggle() {
    if (active.current) return active.current.stop();
    window.speechSynthesis?.cancel();
    const Speech = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Speech) return onProblem("This browser can't take voice input. Use Chrome or Edge, or type instead.");
    const recognition = new Speech();
    recognition.lang = "en-IN";
    recognition.onresult = (event) => {
      const heard = event.results[0]?.[0]?.transcript.trim();
      if (heard) onHeard(heard);
    };
    recognition.onerror = ({ error }) => {
      if (error === "not-allowed") onProblem("Twiggy can't use the microphone. Allow it in your browser settings, or type instead.");
      else if (error === "no-speech") onProblem("I didn't hear anything. Tap the microphone and try again.");
      else if (error !== "aborted") onProblem("Voice input stopped working. Type your message instead.");
    };
    recognition.onend = () => {
      active.current = null;
      setListening(false);
    };
    active.current = recognition;
    setListening(true);
    recognition.start();
  }

  return { listening, toggle };
}

export function speak(text: string) {
  if (!("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "en-IN";
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
}
