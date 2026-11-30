import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useServiceAlarm } from "./useServiceAlarm";

let engines, roots, elements, tracks, originalAudio, originalChannel;
class Channel {
  static channels = new Set();
  constructor(name) { this.name = name; Channel.channels.add(this); }
  postMessage(data) { for (const c of Channel.channels) if (c !== this && c.name === this.name) c.onmessage?.({ data }); }
  close() { Channel.channels.delete(this); }
}
function Harness({ tab, operator = "operator-a" }) {
  engines[tab] = useServiceAlarm("store-a", true, operator);
  return <div>{engines[tab].alerts.length}</div>;
}
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true; engines = {}; roots = []; elements = []; tracks = [];
  localStorage.clear(); sessionStorage.clear(); originalAudio = global.Audio; originalChannel = global.BroadcastChannel;
  global.Audio = class { constructor(src) { this.src = src; this.pause = jest.fn(); this.play = jest.fn().mockResolvedValue(); tracks.push(this); } };
  global.BroadcastChannel = Channel;
});
afterEach(async () => { await act(async () => roots.forEach((r) => r.unmount())); elements.forEach((e) => e.remove()); global.Audio = originalAudio; global.BroadcastChannel = originalChannel; });
const mount = async (tab, operator) => { const element = document.createElement("div"); elements.push(element); document.body.appendChild(element); const root = createRoot(element); roots.push(root); await act(async () => root.render(<Harness tab={tab} operator={operator} />)); };
const alert = (status = "requested") => ({ id: "request-a", kind: "order", number: "ORD-1", status });

test("console tabs share alerts and acknowledgement while one leader rings", async () => {
  await mount("first"); await mount("second");
  await act(async () => engines.first.enableSound()); await act(async () => engines.second.enableSound());
  const leaderCalls = tracks[0].play.mock.calls.length; const followerCalls = tracks[2].play.mock.calls.length;
  await act(async () => engines.first.enqueue([alert()]));
  expect(engines.first.alerts).toHaveLength(1); expect(engines.second.alerts).toHaveLength(1);
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(leaderCalls);
  expect(tracks[2].play.mock.calls.length).toBe(followerCalls);
  await act(async () => engines.second.enqueue([alert("cancelled")]));
  expect(tracks[1].play).toHaveBeenCalled(); expect(engines.first.alerts).toHaveLength(2);
  await act(async () => engines.second.stop());
  expect(engines.first.alerts).toHaveLength(0); expect(engines.second.alerts).toHaveLength(0);
  const calls = tracks[1].play.mock.calls.length;
  await act(async () => engines.first.enqueue([alert(), alert("cancelled")]));
  expect(engines.first.alerts).toHaveLength(0); expect(tracks[1].play.mock.calls.length).toBe(calls);
});

test("muting one tab synchronizes without clearing unacknowledged alerts", async () => {
  await mount("first"); await mount("second");
  await act(async () => engines.first.enableSound());
  await act(async () => engines.first.enqueue([alert()]));
  await act(async () => engines.second.disableSound());
  expect(engines.first.soundEnabled).toBe(false); expect(engines.first.alerts).toHaveLength(1);
});

test("silencing current alerts syncs across tabs, survives duplicate events, and allows the next alert to ring", async () => {
  await mount("first"); await mount("second");
  await act(async () => engines.first.enableSound());
  await act(async () => engines.first.enqueue([alert()]));
  await act(async () => engines.second.silence());
  expect(engines.first.alerts[0].silenced).toBe(true);
  expect(engines.second.alerts).toHaveLength(1);
  const calls = tracks[0].play.mock.calls.length;
  await act(async () => engines.first.enqueue([alert()]));
  expect(engines.first.alerts[0].silenced).toBe(true);
  expect(tracks[0].play.mock.calls.length).toBe(calls);
  await act(async () => engines.first.enqueue([{ ...alert(), id: "new-request" }]));
  expect(tracks[0].play.mock.calls.length).toBeGreaterThan(calls);
});

test("operator preferences and pending alerts are isolated", async () => {
  await mount("first", "operator-a"); await act(async () => engines.first.enableSound()); await act(async () => engines.first.enqueue([alert()]));
  await mount("second", "operator-b");
  expect(engines.second.alerts).toHaveLength(0); expect(engines.second.soundEnabled).toBe(false);
  expect(tracks[2].play).not.toHaveBeenCalled();
});


test("enabling sound from another tab after a shared mute restores an audible leader", async () => {
  await mount("first"); await mount("second");
  await act(async () => engines.first.enableSound());
  await act(async () => engines.second.disableSound());
  expect(engines.first.soundEnabled).toBe(false);
  await act(async () => engines.second.enableSound());
  await act(async () => engines.second.enqueue([alert()]));
  expect(engines.first.soundEnabled || engines.second.soundEnabled).toBe(true);
  expect(tracks[0].play.mock.calls.length + tracks[2].play.mock.calls.length).toBeGreaterThan(2);
});
