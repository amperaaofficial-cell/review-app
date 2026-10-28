import { useState, useCallback, useEffect, useRef } from "react";
import { Star, RefreshCw, Copy, ExternalLink, PenLine, Check, AlertCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, sessionId, fmtDate } from "@/lib/api";
import { copyText } from "@/lib/clipboard";

const SAMPLE = [
  { id: "p1", text: "The team was friendly and helpful, and the experience felt genuinely welcoming." },
  { id: "p2", text: "Great service and attention to detail. I would happily visit again." },
  { id: "p3", text: "Clean, comfortable and well organised. A pleasant visit overall." },
];

function Stars({ value, onPick }) {
  const [hover, setHover] = useState(0);
  return (
    <div className="flex justify-between gap-1" role="radiogroup" aria-label="Rate your experience" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= (hover || value);
        return (
          <button key={n} role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} data-testid={`customer-star-${n}`}
            onMouseEnter={() => setHover(n)} onClick={() => onPick(n)}
            className="flex-1 h-14 grid place-items-center rounded-[4px] transition-transform active:scale-90 hover:scale-105">
            <Star size={34} strokeWidth={1.6} className={`transition-colors ${on ? "fill-[#F59E0B] text-[#F59E0B]" : "text-[#CBD5E1]"}`} />
          </button>
        );
      })}
    </div>
  );
}

function Suggestion({ item, idx, selected, onSelect, text, setText, onCopy, copying, copied, t }) {
  return (
    <div className={`card p-3.5 transition-[border-color,box-shadow] ${selected ? "border-[var(--brand)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]" : ""}`} data-testid={`suggested-review-card-${idx}`}>
      {selected ? (
        <textarea className="inp text-sm min-h-[96px]" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit suggestion" data-testid={`suggested-review-edit-${idx}`} />
      ) : (
        <button className="text-left w-full text-sm text-[#0F172A] leading-relaxed" onClick={onSelect} data-testid={`suggested-review-select-${idx}`}>{item.text}</button>
      )}
      <div className="flex items-center justify-between mt-3 gap-2">
        <button onClick={onSelect} className="text-xs font-semibold text-[#64748B] flex items-center gap-1 min-h-[32px]" data-testid={`suggested-review-edit-btn-${idx}`}>
          <PenLine size={13} /> {selected ? t("editing") : t("selectEdit")}
        </button>
        <button onClick={onCopy} disabled={copying} data-testid={`suggested-review-copy-btn-${idx}`}
          className="btn btn-sm h-9 bg-[var(--brand)] text-white hover:opacity-90">
          {copied ? <Check /> : <Copy />} {copying ? t("copying") : copied ? t("copied") : t("copy")}
        </button>
      </div>
    </div>
  );
}

function Topics({ store, rating, lang, sel, setSel, t }) {
  const topics = (store.topics || []).filter((x) => !x.ratings?.length || x.ratings.includes(rating));
  if (!topics.length) return null;
  return (
    <div data-testid="review-topics">
      <p className="text-xs font-semibold text-[#64748B] mb-2">{t("chooseTopics")}</p>
      <div className="flex flex-wrap gap-2">
        {topics.map((tp) => {
          const on = sel.includes(tp.id);
          return (
            <button key={tp.id} onClick={() => setSel(on ? sel.filter((x) => x !== tp.id) : [...sel, tp.id])} aria-pressed={on} data-testid={`topic-chip-${tp.key}`}
              className={`h-9 px-3.5 rounded-full text-xs font-semibold border transition-colors ${on ? "bg-[var(--brand)] text-white border-transparent" : "bg-white border-[#E6ECF5] text-[#334155]"}`}>
              {tp.labels?.[lang] || tp.labels?.en}
            </button>
          );
        })}
      </div>
      {sel.length > 0 && <ul className="mt-2 text-[11px] text-[#64748B] list-disc pl-4" data-testid="topic-prompts">{topics.filter((x) => sel.includes(x.id)).map((x) => (x.prompts?.[lang] || x.prompts?.en) && <li key={x.id}>{x.prompts[lang] || x.prompts.en}</li>)}</ul>}
    </div>
  );
}

function AiDraft({ store, rating, lang, topics, t, preview }) {
  const [exp, setExp] = useState("");
  const [len, setLen] = useState("medium");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);
  const gen = async () => {
    if (preview) return toast("Preview only");
    setBusy(true);
    try {
      const { data } = await api.post(`/public/stores/${store.slug}/ai/draft`, { rating, language: lang, topic_ids: topics, experience: exp, length: len, session_id: sessionId() });
      setDraft(data);
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const copy = async () => {
    if (await copyText(draft.text)) {
      toast.success(t("copiedToast"));
      api.post(`/public/stores/${store.slug}/ai/copied`, { draft_id: draft.draft_id, session_id: sessionId() }).catch(() => {});
    } else toast.error(t("copyFailed"));
  };
  return (
    <div className="card p-4 space-y-3 rounded-[20px]" data-testid="ai-draft-panel">
      <p className="text-sm font-bold flex items-center gap-1.5"><Sparkles size={16} className="text-[var(--brand)]" /> {t("aiHelp")}</p>
      <textarea className="inp min-h-[80px] text-sm rounded-[14px]" value={exp} onChange={(e) => setExp(e.target.value)} maxLength={600} placeholder={t("expPlaceholder")} aria-label={t("describeExp")} data-testid="ai-experience-input" />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex p-1 bg-[#F1F5F9] rounded-full" role="radiogroup" aria-label={t("length")}>{["short", "medium", "detailed"].map((l) => <button key={l} role="radio" aria-checked={len === l} onClick={() => setLen(l)} data-testid={`ai-length-${l}`} className={`h-8 px-3 rounded-full text-xs font-semibold ${len === l ? "bg-white shadow-sm" : "text-[#64748B]"}`}>{t(l)}</button>)}</div>
        <button onClick={gen} disabled={busy || exp.trim().length < 10} className="btn btn-sm h-9 ml-auto rounded-full bg-[var(--brand)] text-white" data-testid="ai-generate-btn">{busy ? t("generating") : t("aiDraft")}</button>
      </div>
      {draft && (
        <div className="space-y-2" data-testid="ai-draft-result">
          <textarea className="inp min-h-[100px] text-sm rounded-[14px]" value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} data-testid="ai-draft-text" />
          <p className="text-[11px] text-[#64748B]">{t("aiNotice")}</p>
          <button onClick={copy} className="btn btn-sm h-9 rounded-full bg-[#0F172A] text-white" data-testid="ai-draft-copy-btn"><Copy /> {t("copy")}</button>
        </div>
      )}
    </div>
  );
}

export function ReviewFlow({ store, preview, track, t, lang }) {
  const mode = store.ai_mode || "manual";
  const [topics, setTopics] = useState([]);
  const [rating, setRating] = useState(0);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState(null);
  const [sel, setSel] = useState(null);
  const [edits, setEdits] = useState({});
  const [copying, setCopying] = useState(null);
  const [copied, setCopied] = useState(null);
  const [nextDate, setNextDate] = useState(null);
  const seenKey = `amp_seen_${store.slug}_${lang}`;

  const load = useCallback(async (r, regenerate = false) => {
    setSel(null);
    if (preview) {
      setItems(SAMPLE);
      return;
    }
    setLoading(true);
    const seen = JSON.parse(sessionStorage.getItem(seenKey) || "{}");
    try {
      const topicKeys = (store.topics || []).filter((x) => topics.includes(x.id)).map((x) => x.key);
      const { data } = await api.post(`/public/stores/${store.slug}/suggestions`, { rating: r, session_id: sessionId(), exclude_ids: seen[r] || [], regenerate, language: lang, topics: topicKeys });
      const ids = data.items.map((i) => i.id);
      seen[r] = data.cycled ? ids : [...(seen[r] || []), ...ids];
      sessionStorage.setItem(seenKey, JSON.stringify(seen));
      setItems(data.items);
      setState(data);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [preview, seenKey, store.slug, store.topics, lang, topics]);

  const lastLang = useRef(lang);
  useEffect(() => {
    if (lastLang.current === lang) return;
    lastLang.current = lang;
    if (rating && mode !== "ai") load(rating);
  }, [lang, rating, mode, load]);

  const pick = (n) => {
    setRating(n);
    track?.("rating_select", {}, n);
    if (mode !== "ai") load(n);
  };

  const copy = async (item) => {
    const text = edits[item.id] ?? item.text;
    if (preview) {
      toast.success("Preview only — copying works on the live page");
      return;
    }
    setCopying(item.id);
    try {
      // Copy first; the suggestion is only marked as used once the clipboard write succeeded.
      if (!(await copyText(text))) {
        track?.("copy_failed", {}, rating);
        toast.error(t("copyFailed"));
        return;
      }
      const r = await api.post(`/public/stores/${store.slug}/copy`, { template_id: item.id, session_id: sessionId(), edited: text !== item.text });
      setNextDate(r.data.next_eligible_at);
      setCopied(item.id);
      toast.success(t("copiedToast"));
    } catch (e) {
      toast.error(errMsg(e));
      if (e?.response?.status === 409 || e?.response?.status === 404) {
        setItems((xs) => xs.filter((x) => x.id !== item.id));
      }
    } finally {
      setCopying(null);
    }
  };

  const openGoogle = (kind) => track?.(kind, {}, rating || undefined);
  const g = store.google_review_url;

  return (
    <section className="px-4 space-y-4 fade-up" data-testid="review-section">
      <div className="card p-4">
        <h2 className="text-base font-bold text-[#0F172A]">{t("howWas")}</h2>
        <p className="text-xs text-[#64748B] mt-0.5">{t("tapStar")}</p>
        <div className="mt-3"><Stars value={rating} onPick={pick} /></div>
        <p className="text-center text-sm font-semibold text-[#334155] h-5 mt-1" data-testid="rating-label">{rating ? t(`r${rating}`) : ""}</p>
      </div>

      {rating > 0 && <Topics store={store} rating={rating} lang={lang} sel={topics} setSel={setTopics} t={t} />}
      {rating > 0 && (mode === "ai" || mode === "hybrid") && <AiDraft store={store} rating={rating} lang={lang} topics={topics} t={t} preview={preview} />}

      {rating > 0 && mode !== "ai" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-[#0F172A]">{mode === "hybrid" ? t("manualIdeas") : t("suggestionsFor")} {rating}★</p>
            <button className="btn-ghost btn-sm" onClick={() => load(rating, true)} disabled={loading} data-testid="regenerate-review-btn">
              <RefreshCw className={loading ? "animate-spin" : ""} /> {t("regenerate")}
            </button>
          </div>
          {loading ? (
            [0, 1, 2].map((i) => <div key={i} className="skel h-[104px]" />)
          ) : items.length ? (
            <div className="space-y-3 stagger">
              {items.map((it, i) => (
                <Suggestion key={it.id} item={it} idx={i} selected={sel === it.id} onSelect={() => setSel(it.id)}
                  text={edits[it.id] ?? it.text} setText={(v) => setEdits((x) => ({ ...x, [it.id]: v }))}
                  onCopy={() => copy(it)} copying={copying === it.id} copied={copied === it.id} t={t} />
              ))}
            </div>
          ) : (
            <div className="card p-4 flex gap-3 text-sm text-[#475569]" data-testid="suggestions-exhausted">
              <AlertCircle size={18} className="text-[#F59E0B] shrink-0" />
              <span>{t("exhausted")}</span>
            </div>
          )}
          {copied && nextDate && <p className="text-[11px] text-[#64748B]" data-testid="copy-next-eligible">{t("retired")} {fmtDate(nextDate)}.</p>}
        </div>
      )}

      <div className="space-y-2">
        {g ? (
          <>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => openGoogle("google_open")} data-testid="open-google-review-btn"
              className="btn h-12 w-full text-[15px] bg-[var(--brand)] text-white hover:opacity-90 shadow-[0_4px_14px_color-mix(in_srgb,var(--brand)_35%,transparent)]">
              <ExternalLink /> {t("openGoogle")}
            </a>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => openGoogle("own_review_open")} data-testid="write-own-review-btn"
              className="btn-outline h-11 w-full">
              <PenLine /> {t("writeOwn")}
            </a>
          </>
        ) : (
          <div className="card p-3 text-xs text-[#64748B]" data-testid="google-link-missing">{t("noGoogle")}</div>
        )}
        <p className="text-[11px] leading-relaxed text-[#64748B] pt-1">{t("disclaimer")}</p>
      </div>
    </section>
  );
}
