import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

const LABELS = { en: "English", hi: "हिंदी", gu: "ગુજરાતી" };

export function ReviewLanguageSelector({ langs, lang, setLang }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);
  const options = useRef({});
  const menuId = useId();
  const reduceMotion = useReducedMotion();

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("click", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    (options.current[lang] || options.current[langs?.[0]])?.focus();
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("click", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, lang, langs]);

  if (!langs || langs.length < 2) return null;

  const moveFocus = (event) => {
    const current = langs.findIndex(
      (value) => options.current[value] === document.activeElement,
    );
    let next;
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = (current + 1) % langs.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = (current - 1 + langs.length) % langs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = langs.length - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    options.current[langs[next]]?.focus();
  };

  return (
    <div
      ref={root}
      className="relative shrink-0"
      data-testid="customer-lang-pill"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        ref={trigger}
        type="button"
        aria-label="Review language"
        title="Review language"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid="customer-lang-trigger"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="h-10 w-10 shrink-0 grid place-items-center rounded-full bg-white/90 text-[#0F172A] border border-white/70 shadow-[0_2px_10px_rgba(15,23,42,.12)] backdrop-blur-sm hover:bg-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-2"
      >
        <img
          src={`${process.env.PUBLIC_URL || ""}/language_svg.svg`}
          width={26}
          height={26}
          alt=""
          aria-hidden="true"
          className="h-[20px] w-[20px] object-contain"
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="review-language-menu"
            id={menuId}
            role="menu"
            aria-label="Review language"
            data-testid="customer-lang-menu"
            onKeyDown={moveFocus}
            initial={{ opacity: 0, x: reduceMotion ? 0 : -12 }}
            animate={{ opacity: 1, x: 0, pointerEvents: "auto" }}
            exit={{
              opacity: 0,
              x: reduceMotion ? 0 : -12,
              pointerEvents: "none",
            }}
            transition={{
              duration: reduceMotion ? 0 : 0.2,
              ease: [0.22, 1, 0.36, 1],
            }}
            style={{ width: `${langs.length * 4 + 0.5}rem`, gridTemplateColumns: `repeat(${langs.length}, minmax(0, 1fr))` }}
            className="absolute left-[calc(100%+0.5rem)] top-0 z-50 grid max-w-[calc(100vw-7.5rem)] gap-1 rounded-xl border border-[#DFE7F2] bg-white p-1 shadow-[0_8px_30px_rgba(15,23,42,.16)]"
          >
            {langs.map((value) => (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={lang === value}
                ref={(element) => {
                  options.current[value] = element;
                }}
                tabIndex={-1}
                data-testid={`customer-lang-${value}`}
                onClick={() => {
                  setLang(value);
                  close(true);
                }}
                className={`flex h-9 min-w-0 items-center justify-center rounded-lg px-1.5 text-center text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)] ${lang === value ? "bg-[color-mix(in_srgb,var(--brand)_10%,white)] text-[var(--brand)]" : "text-[#334155] hover:bg-[#F1F5F9]"}`}
              >
                <span lang={value}>{LABELS[value] || value}</span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
