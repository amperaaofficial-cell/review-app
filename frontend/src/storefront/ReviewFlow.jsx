import { useState, useCallback, useEffect, useRef } from "react";
import { useFeaturePages, pageItems } from "./featureQueries";
import {
  Star,
  ExternalLink,
  PenLine,
  Check,
  AlertCircle,
  Sparkles,
  Wand2,
  RefreshCw,
  Mic,
  Square,
} from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, sessionId, fmtDate } from "@/lib/api";
import { beginGoogleReview } from "@/storefront/reviewHandoff";
import { reviewTagLabel, reviewTopicKey, availableReviewTopics } from "@/storefront/reviewTagLabels";
import { makeT } from "@/storefront/i18n";
import { useReviewDictation } from "@/storefront/useReviewDictation";

const MIN_ANIM_MS = 1800;
const englishT = makeT("en");

function Stars({ value, onPick }) {
  const [hover, setHover] = useState(0);
  return (
    <div
      className="flex justify-between gap-1"
      role="radiogroup"
      aria-label="Rate your experience"
      onMouseLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= (hover || value);
        return (
          <button
            key={n}
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            data-testid={`customer-star-${n}`}
            onMouseEnter={() => setHover(n)}
            onClick={() => onPick(n)}
            className="flex-1 h-14 grid place-items-center rounded-[4px] transition-transform active:scale-90 hover:scale-105"
          >
            <Star
              size={34}
              strokeWidth={1.6}
              className={`transition-colors ${on ? "fill-[#F59E0B] text-[#F59E0B]" : "text-[#CBD5E1]"}`}
            />
          </button>
        );
      })}
    </div>
  );
}

function Keywords({ topics, lang, sel, setSel, t, containerRef }) {
  return (
    <div ref={containerRef} className="card p-4 fade-up" data-testid="review-topics">
      <p className="text-sm font-bold text-[#0F172A]">{t("pickKeywords")}</p>
      <div className="flex flex-wrap gap-2 mt-3">
        {topics.map((tp) => {
          const key = reviewTopicKey(tp);
          const on = sel.includes(key);
          return (
            <button
              key={tp.id}
              lang={lang}
              onClick={() =>
                setSel(on ? sel.filter((x) => x !== key) : [...sel, key])
              }
              aria-pressed={on}
              data-testid={`topic-chip-${tp.key}`}
              className={`h-9 px-3.5 rounded-full text-xs font-semibold border transition-[background-color,color,transform] active:scale-95 ${on ? "bg-[var(--brand)] text-white border-transparent" : "bg-white border-[#DFE7F2] text-[#334155]"}`}
            >
              {on && <Check size={12} className="inline -mt-0.5 mr-1" />}
              {reviewTagLabel(tp, lang)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Generating({ t }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, []);
  return (
    <div
      ref={ref}
      className="card p-5 overflow-hidden relative ai-card"
      role="status"
      aria-live="polite"
      data-testid="review-generating"
    >
      <div className="flex items-center gap-3">
        <span className="ai-orb h-11 w-11 rounded-full grid place-items-center text-white shrink-0">
          <Sparkles size={20} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#0F172A]">
            {t("generatingAI")}
            <span className="ai-dots" />
          </p>
          <p className="text-xs text-[#64748B]">{t("generatingSub")}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {[92, 78, 85].map((w, i) => (
          <div
            key={i}
            className="ai-line h-3 rounded-full"
            style={{ width: `${w}%`, animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
    </div>
  );
}

function Option({
  item,
  idx,
  selected,
  editing,
  draft,
  onSelect,
  onEdit,
  onChange,
  microphone,
  t,
  lang,
}) {
  return (
    <div
      data-testid={`suggested-review-card-${idx}`}
      className={`card w-full text-left p-4 transition-[border-color,box-shadow] ${selected ? "border-[var(--brand)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]" : "hover:border-[#B8C7DC]"}`}
    >
      <div className="flex gap-3 items-start">
        <button
          type="button"
          onClick={onSelect}
          role="radio"
          aria-checked={selected}
          data-testid={`select-review-${idx}`}
          className="flex flex-1 min-w-0 gap-3 text-left"
        >
          <span
            className={`mt-0.5 h-5 w-5 rounded-full border-2 grid place-items-center shrink-0 transition-colors ${selected ? "bg-[var(--brand)] border-[var(--brand)] text-white" : "border-[#CBD5E1]"}`}
          >
            {selected && <Check size={12} strokeWidth={3} />}
          </span>
          <span
            lang={editing ? "en" : lang}
            className="flex-1 text-sm text-[#0F172A] leading-relaxed"
            data-testid={`suggested-review-text-${idx}`}
          >
            {editing ? t("editing") : item.text}
          </span>
        </button>
        {selected && (
          <button
            type="button"
            onClick={onEdit}
            data-testid={`edit-review-${idx}`}
            aria-label={t("editReview")}
            className="shrink-0 inline-flex items-center gap-1 rounded bg-[color-mix(in_srgb,var(--brand)_10%,white)] px-2 py-1 text-[11px] font-semibold text-[var(--brand)]"
          >
            <PenLine size={12} />
            {t("editReview")}
          </button>
        )}
      </div>
      {editing && (
        <div className="relative mt-3">
          <textarea
            autoFocus
            rows={5}
            value={draft}
            onChange={(event) => onChange(event.target.value)}
            aria-label={t("editReview")}
            data-testid={`review-draft-${idx}`}
            className="block w-full resize-y rounded-md border border-[#DFE7F2] bg-white p-3 pb-16 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]"
          />
          {microphone && (
            <div className="absolute bottom-3 right-3">{microphone}</div>
          )}
        </div>
      )}
    </div>
  );
}

export function ReviewFlow(props) {
  return props.store.compact ? <LiveReviewFlow {...props} /> : <ReviewFlowContent {...props} />;
}

function LiveReviewFlow(props) {
  const query = useFeaturePages(props.store, "topics");
  return <><ReviewFlowContent {...props} store={{ ...props.store, topics: pageItems(query) }} />
    {query.isError && <button className="btn-outline mx-4" onClick={() => query.refetch()}>Retry loading topics</button>}
    {query.hasNextPage && <button className="btn-outline mx-4" onClick={() => query.fetchNextPage()}>Load more topics</button>}</>;
}

function ReviewFlowContent({
  store,
  preview,
  track,
  t = englishT,
  lang = "en",
}) {
  const [rating, setRating] = useState(0);
  const [ratingRevision, setRatingRevision] = useState(0);
  const topicsRef = useRef(null);
  useEffect(() => {
    if (ratingRevision > 0) topicsRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [ratingRevision]);
  const [topics, setTopics] = useState([]);
  const [phase, setPhase] = useState("idle");
  const [items, setItems] = useState([]);
  const [resultLanguage, setResultLanguage] = useState(lang);
  const visibleItems = resultLanguage === lang ? items : [];
  const generation = useRef(0);
  const [sel, setSel] = useState(null);
  const [selectionRevision, setSelectionRevision] = useState(0);
  const googleButtonRef = useRef(null);
  useEffect(() => {
    if (selectionRevision > 0) googleButtonRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [selectionRevision]);
  const [copied, setCopied] = useState(null);
  const [nextDate, setNextDate] = useState(null);
  const [editor, setEditor] = useState(null);
  const [draft, setDraft] = useState("");
  const [opening, setOpening] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const claimed = useRef(new Map());
  const voiceEnabled = store.features?.review_voice_input === true;
  const voice = useReviewDictation({
    enabled: voiceEnabled,
    lang,
    context: `${rating}:${sel}`,
    t,
    onTranscript: (words) => {
      setDraft((text) =>
        text ? `${text}${/\s$/.test(text) ? "" : " "}${words}` : words,
      );
      setCopied(null);
    },
  });
  const stopDictation = voice.stop;
  const microphone = (testid, compact = false) =>
    voiceEnabled && (
      <button
        type="button"
        data-testid={testid}
        onClick={() => {
          if (!editor) {
            setEditor(sel ? "edit" : "own");
            if (!sel) setDraft("");
          }
          voice.toggle();
        }}
        aria-label={t(voice.listening ? "voiceStop" : "voiceStart")}
        aria-pressed={voice.listening}
        title={t(voice.listening ? "voiceStop" : "voiceStart")}
        className={`${compact ? "h-9 w-9" : "h-11 w-11"} shrink-0 grid place-items-center rounded-full text-white shadow-sm ${voice.listening ? "bg-red-600 animate-pulse" : "bg-[var(--brand)]"}`}
      >
        {voice.listening ? (
          <Square size={17} fill="currentColor" />
        ) : (
          <Mic size={20} />
        )}
      </button>
    );
  const scope = useRef("");
  scope.current = JSON.stringify([
    store.id || store.slug,
    lang,
    rating,
    topics,
  ]);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const seenKey = `amp_seen_${store.slug}_${lang}`;
  const available = availableReviewTopics(store.topics || [], rating);

  const generate = useCallback(
    async (regenerate = false, preserveDraft = false) => {
      const version = ++generation.current;
      const requestScope = scope.current;
      const current = () =>
        version === generation.current && requestScope === scope.current;
      stopDictation();
      setSel(null);
      setCopied(null);
      if (!preserveDraft) {
        setEditor(null);
        setDraft("");
      }
      setItems([]);
      setNextDate(null);
      setPhase("generating");
      const started = Date.now();
      const wait = () =>
        new Promise((r) =>
          setTimeout(r, Math.max(0, MIN_ANIM_MS - (Date.now() - started))),
        );
      let seen = {};
      try {
        seen = JSON.parse(sessionStorage.getItem(seenKey) || "{}") || {};
      } catch {
        /* Optional session exclusions. */
      }
      try {
        const topicKeys = topics;
        const { data } = await api.post(
          preview
            ? "/public/review-preview"
            : `/public/stores/${store.slug}/suggestions`,
          {
            ...(preview
              ? { store_id: store.id || null, industry: store.industry || "" }
              : {}),
            rating,
            session_id: sessionId(),
            exclude_ids: seen[rating] || [],
            regenerate,
            language: lang,
            topics: topicKeys,
          },
        );
        if (!current()) return;
        const ids = data.items.map((i) => i.id);
        seen[rating] = data.cycled ? ids : [...(seen[rating] || []), ...ids];
        try {
          sessionStorage.setItem(seenKey, JSON.stringify(seen));
        } catch {
          /* Storage is optional. */
        }
        await wait();
        if (!current()) return;
        setItems(data.items);
        setResultLanguage(lang);
        setPhase("ready");
      } catch (e) {
        if (!current()) return;
        toast.error(errMsg(e));
        setPhase("idle");
      }
    },
    [
      preview,
      seenKey,
      store.slug,
      store.id,
      store.industry,
      lang,
      topics,
      rating,
      stopDictation,
    ],
  );

  const lastLang = useRef(lang);
  useEffect(() => {
    if (lastLang.current === lang) return;
    lastLang.current = lang;
    generation.current += 1;
    if (phase === "ready" || phase === "generating")
      generate(false, editor === "own");
  }, [lang, phase, generate, editor]);

  const pick = (n) => {
    generation.current += 1;
    setManualCopy(false);
    setRating(n);
    setRatingRevision((revision) => revision + 1);
    setEditor(null);
    setDraft("");
    setSel(null);
    setCopied(null);
    setNextDate(null);
    setTopics([]);
    setItems([]);
    setPhase("idle");
    track?.("rating_select", {}, n);
  };

  const select = (item, scroll = true) => {
    if (scroll) setSelectionRevision((revision) => revision + 1);
    setManualCopy(false);
    if (sel === item.id && editor !== "own") return;
    setSel(item.id);
    setEditor(editor === "edit" ? "edit" : null);
    setDraft(item.text);
    setCopied(null);
    setNextDate(null);
  };

  const g = store.google_review_url;
  const canGenerate = available.length === 0 || topics.length > 0;
  const selected =
    phase === "ready" && visibleItems.find((item) => item.id === sel);
  const showActions = rating > 0 && (selected || editor === "own");
  const originalCopied = sel != null && copied === sel && editor !== "own";
  const changeDraft = (text) => {
    setDraft(text);
    setCopied(null);
    setManualCopy(false);
  };

  const openGoogle = async () => {
    if (!draft.trim() || opening) return;
    voice.stop();
    if (preview) return toast.success(t("reviewPreview"));
    setOpening(true);
    setManualCopy(false);
    try {
      const { copying, opened } = beginGoogleReview(draft, g);
      const didCopy = await copying;
      setManualCopy(!didCopy);
      if (didCopy) {
        if (selected && editor !== "own") {
          setCopied(selected.id);
          if (claimed.current.has(selected.id)) {
            setNextDate(claimed.current.get(selected.id));
          } else {
            // Copy accounting must not hold up the customer's Google page.
            api
              .post(`/public/stores/${store.slug}/copy`, {
                template_id: selected.id,
                session_id: sessionId(),
                edited: draft !== selected.text,
              })
              .then(({ data }) => {
                claimed.current.set(selected.id, data.next_eligible_at);
                setNextDate(data.next_eligible_at);
              })
              .catch(() => {});
          }
        }
        toast.success(t("reviewCopiedForGoogle"));
      } else {
        setCopied(null);
        toast(t("reviewManualCopy"));
      }
      track?.(editor === "own" ? "own_review_open" : "google_open", {}, rating);
      if (!opened) window.location.assign(g);
    } finally {
      setOpening(false);
    }
  };

  return (
    <section className="px-4 space-y-4 fade-up" data-testid="review-section">
      <div className="card p-4">
        <h2 className="text-base font-bold text-[#0F172A]">{t("howWas")}</h2>
        <p className="text-xs text-[#64748B] mt-0.5">{t("tapStar")}</p>
        <div className="mt-3">
          <Stars value={rating} onPick={pick} />
        </div>
        {rating > 0 ? (
          <p
            className="text-center text-sm font-semibold text-[#334155] h-5 mt-1"
            data-testid="rating-label"
          >
            {t(`r${rating}`)}
          </p>
        ) : (
          <div
            className="relative mt-3 flex items-center justify-center rounded-full bg-[var(--brand)] px-10 py-1 text-center text-sm font-semibold text-white"
            data-testid="review-star-hint"
          >
            <span
              aria-hidden="true"
              className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 bg-[var(--brand)]"
            />
            <Sparkles
              size={18}
              className="absolute left-4 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <span className="ml-3">{t("selectStarHint")}</span>
          </div>
        )}
      </div>

      {rating > 0 && available.length > 0 && (
        <Keywords
          containerRef={topicsRef}
          topics={available}
          lang={lang}
          sel={topics}
          setSel={(next) => {
            generation.current += 1;
            setTopics(next);
            setItems([]);
            setSel(null);
            setCopied(null);
            setNextDate(null);
            setPhase("idle");
            if (editor !== "own") {
              setEditor(null);
              setDraft("");
            }
          }}
          t={t}
        />
      )}

      {rating > 0 && phase === "idle" && (
        <button
          onClick={() => generate()}
          disabled={!canGenerate}
          data-testid="generate-review-btn"
          className="btn h-12 w-full rounded-[6px] text-[15px] text-white ai-btn disabled:opacity-50"
        >
          <Wand2 /> {t("generateReview")}
        </button>
      )}

      {phase === "generating" && <Generating t={t} />}

      {phase === "ready" && (
        <div className="space-y-3" data-testid="review-options">
          <div className="flex items-center justify-between">
            <p className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Sparkles size={15} className="text-[var(--brand)]" />{" "}
              {t("pickOne")}
            </p>
            <button
              className="btn-ghost btn-sm"
              onClick={() => generate(true)}
              data-testid="regenerate-review-btn"
            >
              <RefreshCw /> {t("generateAgain")}
            </button>
          </div>
          {visibleItems.length ? (
            <div className="space-y-3 stagger" role="radiogroup">
              {visibleItems.map((it, i) => (
                <Option
                  key={it.id}
                  item={it}
                  idx={i}
                  selected={sel === it.id && editor !== "own"}
                  editing={sel === it.id && editor === "edit"}
                  draft={draft}
                  onSelect={() => select(it)}
                  onEdit={() => {
                    select(it, false);
                    setEditor("edit");
                  }}
                  onChange={changeDraft}
                  microphone={microphone(`review-mic-${i}`)}
                  t={t}
                  lang={lang}
                />
              ))}
            </div>
          ) : (
            <div
              className="card p-4 flex gap-3 text-sm text-[#475569]"
              data-testid="suggestions-exhausted"
            >
              <AlertCircle size={18} className="text-[#F59E0B] shrink-0" />
              <span>{t("noReviewsForLanguage")}</span>
            </div>
          )}
          {originalCopied && (
            <p
              className="text-xs font-semibold text-[#15803D]"
              data-testid="copied-hint"
            >
              {t("reviewCopiedForGoogle")}
            </p>
          )}
          {originalCopied && nextDate && (
            <p
              className="text-[11px] text-[#64748B]"
              data-testid="copy-next-eligible"
            >
              {t("retired")} {fmtDate(nextDate)}.
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        {showActions && editor === "own" && (
          <div className="card p-4 space-y-2" data-testid="review-editor">
            <label
              htmlFor="customer-review-draft"
              className="block text-sm font-bold text-[#0F172A]"
            >
              {t(editor === "own" ? "writeOwn" : "editReview")}
            </label>
            <div className="relative">
              <textarea
                id="customer-review-draft"
                data-testid="review-draft"
                autoFocus
                rows={5}
                value={draft}
                onChange={(event) => changeDraft(event.target.value)}
                placeholder={t("reviewDraftPlaceholder")}
                className="block w-full resize-y rounded-md border border-[#DFE7F2] bg-white p-3 pb-16 text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]"
              />
              <div className="absolute bottom-3 right-3">
                {microphone("own-review-mic")}
              </div>
            </div>
            <p className="text-xs text-[#64748B]">{t("reviewDraftHint")}</p>
          </div>
        )}
        {manualCopy && showActions && (
          <div className="card p-4 space-y-2" data-testid="manual-review-copy">
            <p role="status" className="text-sm text-[#475569]">
              {t("reviewManualCopy")}
            </p>
            <label
              htmlFor="manual-review-text"
              className="block text-xs font-semibold"
            >
              {t("reviewManualText")}
            </label>
            <textarea
              id="manual-review-text"
              readOnly
              rows={5}
              value={draft}
              onFocus={(event) => event.currentTarget.select()}
              onClick={(event) => event.currentTarget.select()}
              data-testid="manual-review-copy-text"
              className="block w-full rounded-md border border-[#DFE7F2] p-3 text-base text-[#0F172A]"
            />
          </div>
        )}
        {showActions &&
          (g ? (
            <>
              <button
                ref={googleButtonRef}
                type="button"
                onClick={openGoogle}
                disabled={!draft.trim() || opening}
                data-testid="open-google-review-btn"
                className={`btn mx-auto flex h-12 w-full max-w-sm justify-center text-[15px] bg-[var(--brand)] text-white hover:opacity-90 disabled:opacity-50 shadow-[0_4px_14px_color-mix(in_srgb,var(--brand)_35%,transparent)] ${originalCopied ? "ring-4 ring-[color-mix(in_srgb,var(--brand)_25%,transparent)]" : ""}`}
              >
                <ExternalLink /> {t("openGoogle")}
              </button>
            </>
          ) : (
            <div
              className="card p-3 text-xs text-[#64748B]"
              data-testid="google-link-missing"
            >
              {t("noGoogle")}
            </div>
          ))}
        {rating > 0 && editor !== "own" && (
          <div className="relative overflow-hidden rounded-[4px] border border-[#DFE7F2] bg-white hover:border-[#B8C7DC]">
            <button
              type="button"
              onClick={() => {
                voice.stop();
                setManualCopy(false);
                setEditor("own");
                setDraft("");
                setSel(null);
                setCopied(null);
                setNextDate(null);
              }}
              data-testid="write-own-review-btn"
              className="btn h-11 w-full px-14 text-[#0F172A] hover:bg-[#F8FAFF]"
            >
              <PenLine /> {t("writeOwn")}
            </button>
            {editor !== "edit" && (
              <div className="absolute right-1 top-1">
                {microphone("write-own-review-mic", true)}
              </div>
            )}
          </div>
        )}
        {voiceEnabled && voice.listening && (
          <p
            role="status"
            className="text-xs font-semibold text-[var(--brand)]"
          >
            {t("voiceListening")}
          </p>
        )}
        <p className="text-[11px] leading-relaxed text-[#64748B] pt-1">
          {t("disclaimer")}
        </p>
      </div>
    </section>
  );
}
