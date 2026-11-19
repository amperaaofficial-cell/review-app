import { useState, useCallback, useEffect, useRef } from "react";
import { Star, ExternalLink, PenLine, Check, AlertCircle, Sparkles, Wand2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, sessionId, fmtDate } from "@/lib/api";
import { copyText } from "@/lib/clipboard";

const SAMPLE = [
  { id: "p1", text: "The team was friendly and helpful, and the experience felt genuinely welcoming." },
  { id: "p2", text: "Great service and attention to detail. I would happily visit again." },
  { id: "p3", text: "Clean, comfortable and well organised. A pleasant visit overall." },
];
const MIN_ANIM_MS = 1800;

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

function Keywords({ topics, lang, sel, setSel, t }) {
  return (
    <div className="card p-4 fade-up" data-testid="review-topics">
      <p className="text-sm font-bold text-[#0F172A]">{t("pickKeywords")}</p>
      <div className="flex flex-wrap gap-2 mt-3">
        {topics.map((tp) => {
          const on = sel.includes(tp.id);
          return (
            <button key={tp.id} onClick={() => setSel(on ? sel.filter((x) => x !== tp.id) : [...sel, tp.id])} aria-pressed={on} data-testid={`topic-chip-${tp.key}`}
              className={`h-9 px-3.5 rounded-full text-xs font-semibold border transition-[background-color,color,transform] active:scale-95 ${on ? "bg-[var(--brand)] text-white border-transparent" : "bg-white border-[#DFE7F2] text-[#334155]"}`}>
              {on && <Check size={12} className="inline -mt-0.5 mr-1" />}{tp.labels?.[lang] || tp.labels?.en}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Generating({ t }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ behavior: "smooth", block: "center" }); }, []);
  return (
    <div ref={ref} className="card p-5 overflow-hidden relative ai-card" role="status" aria-live="polite" data-testid="review-generating">
      <div className="flex items-center gap-3">
        <span className="ai-orb h-11 w-11 rounded-full grid place-items-center text-white shrink-0"><Sparkles size={20} /></span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#0F172A]">{t("generatingAI")}<span className="ai-dots" /></p>
          <p className="text-xs text-[#64748B]">{t("generatingSub")}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {[92, 78, 85].map((w, i) => <div key={i} className="ai-line h-3 rounded-full" style={{ width: `${w}%`, animationDelay: `${i * 0.15}s` }} />)}
      </div>
    </div>
  );
}

function Option({ item, idx, selected, copied, onSelect }) {
  return (
    <button onClick={onSelect} role="radio" aria-checked={selected} data-testid={`suggested-review-card-${idx}`}
      className={`card w-full text-left p-4 flex gap-3 items-start transition-[border-color,box-shadow,transform] active:scale-[.99] ${selected ? "border-[var(--brand)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]" : "hover:border-[#B8C7DC]"}`}>
      <span className={`mt-0.5 h-5 w-5 rounded-full border-2 grid place-items-center shrink-0 transition-colors ${selected ? "bg-[var(--brand)] border-[var(--brand)] text-white" : "border-[#CBD5E1]"}`}>
        {selected && <Check size={12} strokeWidth={3} />}
      </span>
      <span className="flex-1 text-sm text-[#0F172A] leading-relaxed" data-testid={`suggested-review-text-${idx}`}>{item.text}</span>
      {copied && <span className="badge bg-[#F0FDF4] text-[#15803D] shrink-0" data-testid={`suggested-review-copied-${idx}`}>Copied</span>}
    </button>
  );
}

export function ReviewFlow({ store, preview, track, t, lang }) {
  const [rating, setRating] = useState(0);
  const [topics, setTopics] = useState([]);
  const [phase, setPhase] = useState("idle");
  const [items, setItems] = useState([]);
  const [sel, setSel] = useState(null);
  const [copied, setCopied] = useState(null);
  const [nextDate, setNextDate] = useState(null);
  const seenKey = `amp_seen_${store.slug}_${lang}`;
  const available = (store.topics || []).filter((x) => !x.ratings?.length || x.ratings.includes(rating));

  const generate = useCallback(async (regenerate = false) => {
    setSel(null);
    setCopied(null);
    setPhase("generating");
    const started = Date.now();
    const wait = () => new Promise((r) => setTimeout(r, Math.max(0, MIN_ANIM_MS - (Date.now() - started))));
    if (preview) {
      await wait();
      setItems(SAMPLE);
      setPhase("ready");
      return;
    }
    const seen = JSON.parse(sessionStorage.getItem(seenKey) || "{}");
    try {
      const topicKeys = (store.topics || []).filter((x) => topics.includes(x.id)).map((x) => x.key);
      const { data } = await api.post(`/public/stores/${store.slug}/suggestions`, { rating, session_id: sessionId(), exclude_ids: seen[rating] || [], regenerate, language: lang, topics: topicKeys });
      const ids = data.items.map((i) => i.id);
      seen[rating] = data.cycled ? ids : [...(seen[rating] || []), ...ids];
      sessionStorage.setItem(seenKey, JSON.stringify(seen));
      await wait();
      setItems(data.items);
      setPhase("ready");
    } catch (e) {
      toast.error(errMsg(e));
      setPhase("idle");
    }
  }, [preview, seenKey, store.slug, store.topics, lang, topics, rating]);

  const lastLang = useRef(lang);
  useEffect(() => {
    if (lastLang.current === lang) return;
    lastLang.current = lang;
    if (phase === "ready") generate();
  }, [lang, phase, generate]);

  const pick = (n) => {
    setRating(n);
    setTopics([]);
    setItems([]);
    setPhase("idle");
    track?.("rating_select", {}, n);
  };

  // Selecting an option copies it; the suggestion is only marked as used once the clipboard write succeeded.
  const select = async (item) => {
    setSel(item.id);
    if (preview) return toast.success("Preview only — copying works on the live page");
    if (copied === item.id) return;
    if (!(await copyText(item.text))) {
      track?.("copy_failed", {}, rating);
      return toast.error(t("copyFailed"));
    }
    try {
      const r = await api.post(`/public/stores/${store.slug}/copy`, { template_id: item.id, session_id: sessionId(), edited: false });
      setNextDate(r.data.next_eligible_at);
      setCopied(item.id);
      toast.success(t("selectedCopied"));
    } catch (e) {
      toast.error(errMsg(e));
      if (e?.response?.status === 409 || e?.response?.status === 404) setItems((xs) => xs.filter((x) => x.id !== item.id));
    }
  };

  const g = store.google_review_url;
  const canGenerate = available.length === 0 || topics.length > 0;

  return (
    <section className="px-4 space-y-4 fade-up" data-testid="review-section">
      <div className="card p-4">
        <h2 className="text-base font-bold text-[#0F172A]">{t("howWas")}</h2>
        <p className="text-xs text-[#64748B] mt-0.5">{t("tapStar")}</p>
        <div className="mt-3"><Stars value={rating} onPick={pick} /></div>
        <p className="text-center text-sm font-semibold text-[#334155] h-5 mt-1" data-testid="rating-label">{rating ? t(`r${rating}`) : ""}</p>
      </div>

      {rating > 0 && available.length > 0 && <Keywords topics={available} lang={lang} sel={topics} setSel={setTopics} t={t} />}

      {rating > 0 && phase === "idle" && (
        <button onClick={() => generate()} disabled={!canGenerate} data-testid="generate-review-btn"
          className="btn h-12 w-full rounded-[6px] text-[15px] text-white ai-btn disabled:opacity-50">
          <Wand2 /> {t("generateReview")}
        </button>
      )}

      {phase === "generating" && <Generating t={t} />}

      {phase === "ready" && (
        <div className="space-y-3" data-testid="review-options">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5"><Sparkles size={15} className="text-[var(--brand)]" /> {t("pickOne")}</p>
            <button className="btn-ghost btn-sm" onClick={() => generate(true)} data-testid="regenerate-review-btn"><RefreshCw /> {t("generateAgain")}</button>
          </div>
          {items.length ? (
            <div className="space-y-3 stagger" role="radiogroup">
              {items.map((it, i) => <Option key={it.id} item={it} idx={i} selected={sel === it.id} copied={copied === it.id} onSelect={() => select(it)} />)}
            </div>
          ) : (
            <div className="card p-4 flex gap-3 text-sm text-[#475569]" data-testid="suggestions-exhausted">
              <AlertCircle size={18} className="text-[#F59E0B] shrink-0" /><span>{t("exhausted")}</span>
            </div>
          )}
          {copied && <p className="text-xs font-semibold text-[#15803D]" data-testid="copied-hint">{t("selectedCopied")}</p>}
          {copied && nextDate && <p className="text-[11px] text-[#64748B]" data-testid="copy-next-eligible">{t("retired")} {fmtDate(nextDate)}.</p>}
        </div>
      )}

      <div className="space-y-2">
        {g ? (
          <>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => track?.("google_open", {}, rating || undefined)} data-testid="open-google-review-btn"
              className={`btn h-12 w-full text-[15px] bg-[var(--brand)] text-white hover:opacity-90 shadow-[0_4px_14px_color-mix(in_srgb,var(--brand)_35%,transparent)] ${copied ? "ring-4 ring-[color-mix(in_srgb,var(--brand)_25%,transparent)]" : ""}`}>
              <ExternalLink /> {t("openGoogle")}
            </a>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => track?.("own_review_open", {}, rating || undefined)} data-testid="write-own-review-btn" className="btn-outline h-11 w-full">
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
