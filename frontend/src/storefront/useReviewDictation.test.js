import { act } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { useReviewDictation } from "./useReviewDictation";

jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));

let root, container, controls, recognizers;
const transcript = jest.fn();
const defaults = { enabled: true, lang: "gu", context: "4:first", onTranscript: transcript, t: (key) => key };

function Harness(props) {
  controls = useReviewDictation(props);
  return null;
}
const render = (props = {}) => act(() => root.render(<Harness {...defaults} {...props} />));

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  recognizers = [];
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  window.SpeechRecognition = jest.fn(() => {
    const recognizer = { start: jest.fn(), stop: jest.fn(), abort: jest.fn() };
    recognizers.push(recognizer);
    return recognizer;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete window.SpeechRecognition;
});

test("disabled stores cannot start recognition", () => {
  render({ enabled: false });
  act(() => controls.toggle());
  expect(window.SpeechRecognition).not.toHaveBeenCalled();
});

test("uses selected language, appends final speech only, and stops on request", () => {
  render();
  act(() => controls.toggle());
  const recognizer = recognizers[0];
  expect(recognizer.lang).toBe("gu-IN");
  expect(controls.listening).toBe(true);
  const interim = Object.assign([{ transcript: "Partial words" }], { isFinal: false });
  act(() => recognizer.onresult({ resultIndex: 0, results: [interim] }));
  expect(transcript).not.toHaveBeenCalled();
  const result = Object.assign([{ transcript: "Spoken review" }], { isFinal: true });
  act(() => recognizer.onresult({ resultIndex: 0, results: [result] }));
  expect(transcript).toHaveBeenCalledWith("Spoken review");
  act(() => controls.toggle());
  expect(recognizer.stop).toHaveBeenCalledTimes(1);
  act(() => recognizer.onend());
  expect(controls.listening).toBe(false);
});

test.each([{ context: "4:second" }, { enabled: false }, { lang: "hi" }])("aborts and ignores late speech when context changes: %j", (props) => {
  render();
  act(() => controls.toggle());
  const recognizer = recognizers[0];
  render(props);
  expect(recognizer.abort).toHaveBeenCalled();
  const result = Object.assign([{ transcript: "Late speech" }], { isFinal: true });
  act(() => recognizer.onresult({ resultIndex: 0, results: [result] }));
  expect(transcript).not.toHaveBeenCalled();
  expect(controls.listening).toBe(false);
});

test("reports denied microphone permission and resets recording", () => {
  render();
  act(() => controls.toggle());
  act(() => recognizers[0].onerror({ error: "not-allowed" }));
  expect(toast.error).toHaveBeenCalledWith("voiceDenied");
  expect(controls.listening).toBe(false);
});

test("reports insecure pages and unsupported browsers without recording", () => {
  render();
  Object.defineProperty(window, "isSecureContext", { value: false });
  act(() => controls.toggle());
  expect(toast.error).toHaveBeenCalledWith("voiceSecure");
  Object.defineProperty(window, "isSecureContext", { value: true });
  delete window.SpeechRecognition;
  act(() => controls.toggle());
  expect(toast.error).toHaveBeenCalledWith("voiceUnsupported");
});
