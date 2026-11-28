import { useCallback, useEffect, useRef, useState } from "react";

const SOURCES = {
  placed: `${process.env.PUBLIC_URL || ""}/order_place_audio.wav`,
  cancelled: `${process.env.PUBLIC_URL || ""}/order_cancel_audio.wav`,
};
const PREFERENCE_KEY = "amp_service_sound";
const readPreference = () => {
  try { return localStorage.getItem(PREFERENCE_KEY); } catch { return null; }
};
const savePreference = (value) => {
  try { localStorage.setItem(PREFERENCE_KEY, value); } catch { /* Audio still works without storage. */ }
};
const readPending = (storeId) => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(`amp_service_alerts_${storeId}`) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
};

export function useServiceAlarm(storeId, enabled) {
  const audioRef = useRef(null);
  const activatingRef = useRef(null);
  const toneRef = useRef(null);
  const readyRef = useRef(false);
  const [pending, setPending] = useState(() => ({ storeId, items: readPending(storeId) }));
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const alerts = pending.storeId === storeId ? pending.items : [];
  const tone = alerts.some((a) => a.status === "cancelled")
    ? "cancelled" : alerts.length ? "placed" : null;
  toneRef.current = tone;

  // Probe audible playback, rather than a muted play that proves nothing about
  // background sound permission. Invoke synchronously inside a trusted gesture.
  const activate = useCallback((remember = false) => {
    const audio = audioRef.current;
    if (!audio) return Promise.resolve(false);
    if (activatingRef.current) return activatingRef.current;
    setEnabling(true);
    const activeTone = toneRef.current;
    audio.src = SOURCES[activeTone || "placed"];
    audio.muted = false;
    let playing;
    try { playing = audio.play(); } catch (error) { playing = Promise.reject(error); }
    const operation = Promise.resolve(playing).then(() => {
      if (audioRef.current !== audio) return false;
      if (!toneRef.current) { audio.pause(); audio.currentTime = 0; }
      readyRef.current = true;
      setBlocked(false);
      setSoundEnabled(true);
      if (remember) savePreference("enabled");
      return true;
    }).catch(() => {
      if (audioRef.current === audio) {
        readyRef.current = false;
        setSoundEnabled(false);
        setBlocked(true);
      }
      return false;
    }).finally(() => {
      if (activatingRef.current === operation) activatingRef.current = null;
      if (audioRef.current === audio) setEnabling(false);
    });
    activatingRef.current = operation;
    return operation;
  }, []);
  const enableSound = useCallback(() => activate(true), [activate]);

  useEffect(() => {
    setPending({ storeId, items: readPending(storeId) });
    setSoundEnabled(false);
    readyRef.current = false;
    setBlocked(false);
    setEnabling(false);
    if (!enabled) return;
    const audio = new Audio(SOURCES.placed);
    audio.loop = true;
    audio.preload = "auto";
    audioRef.current = audio;
    // Restore only a previously selected preference; if autoplay is blocked the
    // next trusted interaction will unlock the existing media element.
    if (readPreference() === "enabled") activate();
    const unlock = (event) => {
      if (!event.isTrusted || readyRef.current || readPreference() === "disabled") return;
      if (event.target?.closest?.('[data-testid="stop-service-sound"], [data-testid="enable-service-sound"], [data-testid="disable-service-sound"]')) return;
      activate(true);
    };
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
    return () => {
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
      audio.pause();
      audio.currentTime = 0;
      if (audioRef.current === audio) audioRef.current = null;
      activatingRef.current = null;
      readyRef.current = false;
    };
  }, [storeId, enabled, activate]);

  useEffect(() => {
    if (pending.storeId !== storeId) return;
    try { sessionStorage.setItem(`amp_service_alerts_${storeId}`, JSON.stringify(pending.items)); } catch { /* Optional persistence. */ }
  }, [pending, storeId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let active = true;
    if (!soundEnabled || !enabled) return;
    audio.pause();
    audio.currentTime = 0;
    if (tone) {
      audio.src = SOURCES[tone];
      audio.muted = false;
      setBlocked(false);
      Promise.resolve(audio.play()).catch(() => {
        if (active) { readyRef.current = false; setBlocked(true); }
      });
    }
    return () => { active = false; audio.pause(); audio.currentTime = 0; };
  }, [tone, soundEnabled, enabled, storeId]);

  const enqueue = useCallback((items) => {
    if (!items.length) return;
    setPending((previous) => {
      const existing = previous.storeId === storeId ? previous.items : [];
      const keys = new Set(existing.map((a) => `${a.kind}:${a.id}:${a.status}`));
      return { storeId, items: [...existing, ...items.filter((a) => !keys.has(`${a.kind}:${a.id}:${a.status}`))] };
    });
  }, [storeId]);
  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) { audio.pause(); audio.currentTime = 0; }
    setPending({ storeId, items: [] });
    setBlocked(false);
  }, [storeId]);
  const disableSound = useCallback(() => {
    savePreference("disabled");
    readyRef.current = false;
    const audio = audioRef.current;
    if (audio) { audio.pause(); audio.currentTime = 0; }
    setSoundEnabled(false);
    setBlocked(false);
  }, []);
  return { alerts, soundEnabled, blocked, enabling, enableSound, disableSound, enqueue, stop };
}
