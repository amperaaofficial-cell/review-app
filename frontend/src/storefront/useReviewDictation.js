import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export function useReviewDictation({ enabled, lang, context, onTranscript, t }) {
  const [listening, setListening] = useState(false);
  const recognition = useRef(null);
  const stop = useCallback(() => {
    const current = recognition.current;
    recognition.current = null;
    current?.abort();
    setListening(false);
  }, []);

  useEffect(() => stop, [enabled, lang, context, stop]);

  const toggle = () => {
    if (!enabled) return;
    if (recognition.current) {
      recognition.current.stop();
      return;
    }
    if (!window.isSecureContext) return toast.error(t("voiceSecure"));
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return toast.error(t("voiceUnsupported"));
    const current = new SpeechRecognition();
    current.lang = { en: "en-IN", hi: "hi-IN", gu: "gu-IN" }[lang] || "en-IN";
    current.continuous = true;
    current.interimResults = false;
    current.onresult = (event) => {
      if (recognition.current !== current) return;
      const words = Array.from(event.results).slice(event.resultIndex)
        .filter((result) => result.isFinal).map((result) => result[0].transcript).join(" ").trim();
      if (words) onTranscript(words);
    };
    current.onerror = (event) => {
      if (recognition.current !== current || event.error === "aborted") return;
      toast.error(t(event.error === "not-allowed" || event.error === "service-not-allowed" ? "voiceDenied" : "voiceFailed"));
      stop();
    };
    current.onend = () => {
      if (recognition.current !== current) return;
      recognition.current = null;
      setListening(false);
    };
    recognition.current = current;
    try {
      current.start();
      setListening(true);
    } catch {
      stop();
      toast.error(t("voiceFailed"));
    }
  };

  return { listening, toggle, stop };
}
