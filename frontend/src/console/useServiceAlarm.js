import { useCallback, useEffect, useRef, useState } from "react";

const SOURCES = {
  placed: `${process.env.PUBLIC_URL || ""}/order_place_audio.wav`,
  cancelled: `${process.env.PUBLIC_URL || ""}/order_cancel_audio.wav`,
};
const read = (key, fallback = null) => { try { const value = localStorage.getItem(key); return value == null ? fallback : JSON.parse(value); } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Sound remains available when storage is unavailable. */ } };
const eventKey = (a) => `${a.kind}:${a.id}:${a.status}`;

export function useServiceAlarm(storeId, enabled, operatorId = "operator") {
  const scope = `${operatorId}:${storeId}`;
  const preferenceKey = `amp_service_sound_${scope}`;
  const pendingKey = `amp_service_alerts_${scope}`;
  const ackKey = `amp_service_ack_${scope}`;
  const [pending, setPending] = useState({ scope, items: read(pendingKey, []) });
  const [preferenceEnabled, setPreferenceEnabled] = useState(() => read(preferenceKey) === "enabled");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [leader, setLeader] = useState(false);
  const tracks = useRef(null);
  const channel = useRef(null);
  const activating = useRef(null);
  const ready = useRef(false);
  const toneRef = useRef(null);
  const alerts = pending.scope === scope ? pending.items : [];
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const audibleAlerts = alerts.filter((a) => !a.silenced);
  const tone = audibleAlerts.some((a) => a.status === "cancelled") ? "cancelled" : audibleAlerts.length ? "placed" : null;
  toneRef.current = tone;
  const stopTracks = useCallback(() => { Object.values(tracks.current || {}).forEach((audio) => { audio.pause(); audio.currentTime = 0; }); }, []);
  const sync = useCallback(() => {
    const acknowledged = new Set(read(ackKey, []));
    setPending({ scope, items: read(pendingKey, []).filter((a) => !acknowledged.has(eventKey(a))) });
    setPreferenceEnabled(read(preferenceKey) === "enabled");
    if (read(preferenceKey) === "disabled") { ready.current = false; stopTracks(); setSoundEnabled(false); setBlocked(false); }
  }, [scope, ackKey, pendingKey, preferenceKey, stopTracks]);
  const broadcast = useCallback(() => channel.current?.postMessage("sync"), []);

  const activate = useCallback((remember = false) => {
    if (!tracks.current) return Promise.resolve(false);
    if (activating.current) return activating.current;
    if (remember) { write(preferenceKey, "enabled"); setPreferenceEnabled(true); broadcast(); }
    setEnabling(true);
    const current = tracks.current;
    // Both sources are unlocked directly in the gesture, without an awaited permission prompt.
    const plays = Object.values(current).map((audio) => {
      audio.muted = false;
      try { return Promise.resolve(audio.play()); } catch (error) { return Promise.reject(error); }
    });
    const operation = Promise.all(plays).then(() => {
      if (tracks.current !== current) return false;
      Object.entries(current).forEach(([kind, audio]) => { if (kind !== toneRef.current) { audio.pause(); audio.currentTime = 0; } });
      ready.current = true;
      setSoundEnabled(true); setBlocked(false); return true;
    }).catch(() => {
      if (tracks.current === current) { ready.current = false; stopTracks(); setSoundEnabled(false); setBlocked(true); }
      return false;
    }).finally(() => {
      if (activating.current === operation) activating.current = null;
      if (tracks.current === current) setEnabling(false);
    });
    activating.current = operation;
    return operation;
  }, [preferenceKey, broadcast, stopTracks]);
  const enableSound = useCallback(() => activate(true), [activate]);

  useEffect(() => {
    ready.current = false;
    setSoundEnabled(false); setBlocked(false); setEnabling(false);
    setPending({ scope, items: read(pendingKey, []) });
    if (!enabled) return;
    const current = Object.fromEntries(Object.entries(SOURCES).map(([kind, source]) => {
      const audio = new Audio(source); audio.loop = true; audio.preload = "auto"; audio.load?.(); return [kind, audio];
    }));
    tracks.current = current;
    setPreferenceEnabled(read(preferenceKey) === "enabled");
    if (read(preferenceKey) === "enabled") activate();
    const recover = (event) => {
      // New operators explicitly opt in. A saved preference may recover on the next trusted interaction.
      if (!event.isTrusted || read(preferenceKey) !== "enabled" || event.target?.closest?.('[data-testid="enable-service-sound"], [data-testid="disable-service-sound"], [data-testid="stop-service-sound"], [data-testid="silence-service-sound"]')) return;
      if (!ready.current) activate();
    };
    document.addEventListener("pointerdown", recover, true);
    document.addEventListener("keydown", recover, true);
    return () => {
      document.removeEventListener("pointerdown", recover, true); document.removeEventListener("keydown", recover, true);
      Object.values(current).forEach((a) => { a.pause(); a.currentTime = 0; });
      if (tracks.current === current) tracks.current = null;
      activating.current = null;
    };
  }, [scope, pendingKey, enabled, preferenceKey, activate]);

  useEffect(() => {
    if (enabled && preferenceEnabled && read(preferenceKey) === "enabled" && tracks.current && !ready.current) activate();
  }, [enabled, preferenceEnabled, preferenceKey, activate]);

  useEffect(() => {
    if (!enabled) return;
    const onStorage = (e) => { if ([pendingKey, ackKey, preferenceKey].includes(e.key)) sync(); };
    window.addEventListener("storage", onStorage);
    if (typeof BroadcastChannel !== "undefined") {
      const connection = new BroadcastChannel(`amp_service_${scope}`); channel.current = connection; connection.onmessage = sync;
    }
    return () => { window.removeEventListener("storage", onStorage); channel.current?.close(); channel.current = null; };
  }, [scope, enabled, pendingKey, ackKey, preferenceKey, sync]);

  useEffect(() => {
    setLeader(false);
    if (!enabled || !soundEnabled || blocked) return;
    let disposed = false;
    let release;
    let timer;
    const leaseKey = `amp_service_leader_${scope}`;
    const tabId = `${Date.now()}:${Math.random()}`;
    if (navigator.locks?.request) {
      const controller = new AbortController();
      navigator.locks.request(leaseKey, { signal: controller.signal }, async () => {
        if (disposed) return;
        setLeader(true);
        await new Promise((resolve) => { release = resolve; });
      }).catch(() => {});
      return () => { disposed = true; controller.abort(); release?.(); };
    }
    const claim = () => {
      const lease = read(leaseKey);
      if (!lease || lease.expires < Date.now() || lease.id === tabId) {
        write(leaseKey, { id: tabId, expires: Date.now() + 8000 });
        const current = read(leaseKey);
        setLeader(!current || current.id === tabId);
      } else setLeader(false);
    };
    claim(); timer = setInterval(claim, 2000);
    return () => { disposed = true; clearInterval(timer); if (read(leaseKey)?.id === tabId) { try { localStorage.removeItem(leaseKey); } catch { /* Optional storage. */ } } };
  }, [scope, enabled, soundEnabled, blocked]);

  useEffect(() => {
    const current = tracks.current;
    if (!current || !soundEnabled || !enabled || !leader) { stopTracks(); return; }
    let active = true;
    stopTracks();
    if (tone) {
      const audio = current[tone]; audio.muted = false;
      try { Promise.resolve(audio.play()).catch(() => { if (active) { ready.current = false; setBlocked(true); setSoundEnabled(false); } }); }
      catch { ready.current = false; setBlocked(true); setSoundEnabled(false); }
    }
    return () => { active = false; stopTracks(); };
  }, [tone, soundEnabled, enabled, scope, leader, stopTracks]);

  const mutateAlerts = useCallback((operation) => {
    if (navigator.locks?.request) return navigator.locks.request(`amp_service_state_${scope}`, operation).catch(() => operation());
    operation();
  }, [scope]);
  const enqueue = useCallback((items) => {
    if (!items.length) return;
    return mutateAlerts(() => {
    const ack = new Set(read(ackKey, []));
    const existing = read(pendingKey, scopeRef.current === scope ? alertsRef.current : []);
    const merged = [...new Map([...items, ...existing].filter((a) => !ack.has(eventKey(a))).map((a) => [eventKey(a), a])).values()];
    write(pendingKey, merged);
    if (scopeRef.current === scope) { setPending({ scope, items: merged }); broadcast(); }
    });
  }, [scope, pendingKey, ackKey, broadcast, mutateAlerts]);
  const silence = useCallback(() => {
    stopTracks();
    return mutateAlerts(() => {
      const current = read(pendingKey, scopeRef.current === scope ? alertsRef.current : []);
      const items = current.map((a) => ({ ...a, silenced: true }));
      write(pendingKey, items);
      if (scopeRef.current === scope) { setPending({ scope, items }); broadcast(); }
    });
  }, [scope, pendingKey, stopTracks, broadcast, mutateAlerts]);
  const stop = useCallback(() => {
    stopTracks();
    return mutateAlerts(() => {
    const current = read(pendingKey, scopeRef.current === scope ? alertsRef.current : []);
    write(ackKey, [...new Set([...read(ackKey, []), ...current.map(eventKey)])].slice(-2000));
    write(pendingKey, []);
    if (scopeRef.current === scope) { setPending({ scope, items: [] }); broadcast(); }
    });
  }, [scope, pendingKey, ackKey, stopTracks, broadcast, mutateAlerts]);
  const disableSound = useCallback(() => {
    ready.current = false; write(preferenceKey, "disabled"); setPreferenceEnabled(false); stopTracks(); setSoundEnabled(false); setBlocked(false); broadcast();
  }, [preferenceKey, stopTracks, broadcast]);
  return { alerts, soundEnabled, blocked, enabling, enableSound, disableSound, enqueue, stop, silence };
}
