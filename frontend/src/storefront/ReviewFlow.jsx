import { useState, useCallback } from "react";
import { Star, RefreshCw, Copy, ExternalLink, PenLine, Check, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, sessionId, fmtDate } from "@/lib/api";
import { claimAndCopy } from "@/lib/clipboard";

const LABELS = ["", "Very poor", "Not great", "Average", "Good", "Excellent"];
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

function Suggestion({ item, idx, selected, onSelect, text, setText, onCopy, copying, copied }) {
  return (
    <div className={`card p-3.5 transition-[border-color,box-shadow] ${selected ? "border-[var(--brand)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]" : ""}`} data-testid={`suggested-review-card-${idx}`}>
      {selected ? (
        <textarea className="inp text-sm min-h-[96px]" value={text} onChange={(e) => setText(e.target.value)} aria-label="Edit suggestion" data-testid={`suggested-review-edit-${idx}`} />
      ) : (
        <button className="text-left w-full text-sm text-[#0F172A] leading-relaxed" onClick={onSelect} data-testid={`suggested-review-select-${idx}`}>{item.text}</button>
      )}
      <div className="flex items-center justify-between mt-3 gap-2">
        <button onClick={onSelect} className="text-xs font-semibold text-[#64748B] flex items-center gap-1 min-h-[32px]" data-testid={`suggested-review-edit-btn-${idx}`}>
          <PenLine size={13} /> {selected ? "Editing" : "Select & edit"}
        </button>
        <button onClick={onCopy} disabled={copying} data-testid={`suggested-review-copy-btn-${idx}`}
          className="btn btn-sm h-9 bg-[var(--brand)] text-white hover:opacity-90">
          {copied ? <Check /> : <Copy />} {copying ? "Copying…" : copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

export function ReviewFlow({ store, preview, track }) {
  const [rating, setRating] = useState(0);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState(null);
  const [sel, setSel] = useState(null);
  const [edits, setEdits] = useState({});
  const [copying, setCopying] = useState(null);
  const [copied, setCopied] = useState(null);
  const [nextDate, setNextDate] = useState(null);
  const seenKey = `amp_seen_${store.slug}`;

  const load = useCallback(async (r, regenerate = false) => {
    setSel(null);
    if (preview) {
      setItems(SAMPLE);
      return;
    }
    setLoading(true);
    const seen = JSON.parse(sessionStorage.getItem(seenKey) || "{}");
    try {
      const { data } = await api.post(`/public/stores/${store.slug}/suggestions`, { rating: r, session_id: sessionId(), exclude_ids: seen[r] || [], regenerate });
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
  }, [preview, seenKey, store.slug]);

  const pick = (n) => {
    setRating(n);
    track?.("rating_select", {}, n);
    load(n);
  };

  const copy = async (item) => {
    const text = edits[item.id] ?? item.text;
    if (preview) {
      toast.success("Preview only — copying works on the live page");
      return;
    }
    setCopying(item.id);
    try {
      const ok = await claimAndCopy(() => api.post(`/public/stores/${store.slug}/copy`, { template_id: item.id, session_id: sessionId(), edited: text !== item.text }).then((r) => setNextDate(r.data.next_eligible_at)), text);
      setCopied(item.id);
      toast.success(ok ? "Copied. Paste it on Google and adjust it to your own words." : "Saved. Select the text and copy it manually.");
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
        <h2 className="text-base font-bold text-[#0F172A]">How was your experience?</h2>
        <p className="text-xs text-[#64748B] mt-0.5">Tap a star to see optional review ideas.</p>
        <div className="mt-3"><Stars value={rating} onPick={pick} /></div>
        <p className="text-center text-sm font-semibold text-[#334155] h-5 mt-1" data-testid="rating-label">{LABELS[rating]}</p>
      </div>

      {rating > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-[#0F172A]">Suggestions for {rating}★</p>
            <button className="btn-ghost btn-sm" onClick={() => load(rating, true)} disabled={loading} data-testid="regenerate-review-btn">
              <RefreshCw className={loading ? "animate-spin" : ""} /> Regenerate
            </button>
          </div>
          {loading ? (
            [0, 1, 2].map((i) => <div key={i} className="skel h-[104px]" />)
          ) : items.length ? (
            <div className="space-y-3 stagger">
              {items.map((it, i) => (
                <Suggestion key={it.id} item={it} idx={i} selected={sel === it.id} onSelect={() => setSel(it.id)}
                  text={edits[it.id] ?? it.text} setText={(v) => setEdits((x) => ({ ...x, [it.id]: v }))}
                  onCopy={() => copy(it)} copying={copying === it.id} copied={copied === it.id} />
              ))}
            </div>
          ) : (
            <div className="card p-4 flex gap-3 text-sm text-[#475569]" data-testid="suggestions-exhausted">
              <AlertCircle size={18} className="text-[#F59E0B] shrink-0" />
              <span>No suggestions are available for this rating right now. Please write your review in your own words.</span>
            </div>
          )}
          {copied && nextDate && <p className="text-[11px] text-[#64748B]" data-testid="copy-next-eligible">This suggestion is now retired across all businesses until {fmtDate(nextDate)}.</p>}
        </div>
      )}

      <div className="space-y-2">
        {g ? (
          <>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => openGoogle("google_open")} data-testid="open-google-review-btn"
              className="btn h-12 w-full text-[15px] bg-[var(--brand)] text-white hover:opacity-90 shadow-[0_4px_14px_color-mix(in_srgb,var(--brand)_35%,transparent)]">
              <ExternalLink /> Open Google review
            </a>
            <a href={g} target="_blank" rel="noopener noreferrer" onClick={() => openGoogle("own_review_open")} data-testid="write-own-review-btn"
              className="btn-outline h-11 w-full">
              <PenLine /> Write my own review
            </a>
          </>
        ) : (
          <div className="card p-3 text-xs text-[#64748B]" data-testid="google-link-missing">Google review link has not been configured yet.</div>
        )}
        <p className="text-[11px] leading-relaxed text-[#64748B] pt-1">
          Suggestions are optional — edit them so they reflect your genuine experience. You post your review yourself on Google; nothing is published automatically and no reward depends on reviewing.
        </p>
      </div>
    </section>
  );
}
