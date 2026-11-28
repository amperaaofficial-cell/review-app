import { useCallback, useEffect, useRef, useState } from "react";

const SOURCES = {
  placed: `${process.env.PUBLIC_URL || ""}/order_place_audio.wav`,
  cancelled: `${process.env.PUBLIC_URL || ""}/order_cancel_audio.wav`,
};

export function useServiceAlarm(storeId, enabled) {
  const audioRef = useRef(null);
  const [pending, setPending] = useState({ storeId, items: [] });
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const alerts = pending.storeId === storeId ? pending.items : [];
  const tone = alerts.some((a) => a.status === "cancelled")
    ? "cancelled" : alerts.length ? "placed" : null;

  useEffect(() => {
    setPending({ storeId, items: [] });
    setSoundEnabled(false);
    setBlocked(false);
    setEnabling(false);
    if (!enabled) return;
    const audio = new Audio(SOURCES.placed);
    audio.loop = true;
    audio.preload = "auto";
    audioRef.current = audio;
    return () => {
      audio.pause();
      audio.currentTime = 0;
      if (audioRef.current === audio) audioRef.current = null;
    };
  }, [storeId, enabled]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let active = true;
    audio.pause();
    audio.currentTime = 0;
    if (tone && soundEnabled && enabled) {
      audio.src = SOURCES[tone];
      audio.muted = false;
      setBlocked(false);
      Promise.resolve(audio.play()).catch(() => {
        if (active) setBlocked(true);
      });
    }
    return () => { active = false; audio.pause(); audio.currentTime = 0; };
  }, [tone, soundEnabled, enabled, storeId]);

  const enableSound = async () => {
    const audio = audioRef.current;
    if (!audio || enabling) return;
    setEnabling(true);
    try {
      audio.src = SOURCES[tone || "placed"];
      // Unlock the same media element with a user gesture, silently if idle.
      audio.muted = !tone;
      await audio.play();
      if (audioRef.current !== audio) return;
      if (!tone) { audio.pause(); audio.currentTime = 0; }
      audio.muted = false;
      setBlocked(false);
      setSoundEnabled(true);
    } catch {
      if (audioRef.current === audio) setBlocked(true);
    } finally {
      if (audioRef.current === audio) setEnabling(false);
    }
  };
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
  return { alerts, soundEnabled, blocked, enabling, enableSound, enqueue, stop };
}
