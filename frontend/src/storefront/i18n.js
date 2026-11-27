export const LANG_LABELS = { en: "English", hi: "Hindi", gu: "Gujarati" };
const REVIEW_LANG_LABELS = { en: "English", hi: "हिंदी", gu: "ગુજરાતી" };

const D = {
  en: {
    reviewManualCopy: "Google is opening. Automatic copying was blocked. Return here and long-press the text below to copy your review.", reviewManualText: "Your review — select and copy",
    voiceStart: "Speak your review", voiceStop: "Stop voice typing", voiceListening: "Listening… tap the microphone again to stop.",
    voiceSecure: "Voice typing needs a secure connection. Open this page using HTTPS or localhost.",
    voiceUnsupported: "Voice typing is not supported in this browser. Please type your review.",
    voiceDenied: "Microphone access was denied. Allow it in your browser settings, then try again.",
    voiceFailed: "Voice typing stopped. Check your microphone and connection, then try again.",
    editReview: "Edit review", reviewDraftPlaceholder: "Write your review here in your own words…",
    reviewDraftHint: "Tap “Open Google review” to copy this text, then paste it on Google.",
    reviewCopiedForGoogle: "Review copied! Paste it on Google.", reviewCopyFailed: "Couldn't copy your review. Please try again.",
    reviewPreview: "Preview only — copying and opening Google work on the live page.",
    selectStarHint: "Select any star to get review suggestions",
    review: "Review", info: "Info", stamps: "Stamps", all: "All", menuEmpty: "Nothing listed here yet.", unavailable: "Unavailable",
    howWas: "How was your experience?", tapStar: "Tap a star to see optional review ideas.",
    r1: "Very poor", r2: "Not great", r3: "Average", r4: "Good", r5: "Excellent",
    suggestionsFor: "Suggestions for", regenerate: "Regenerate", selectEdit: "Select & edit", editing: "Editing",
    copy: "Copy", copying: "Copying…", copied: "Copied",
    noReviewsForLanguage: "No reviews available in this language for your selected topics. Try selecting different topics or another language.",
    exhausted: "No suggestions are available for this rating right now. Please write your review in your own words.",
    retired: "This suggestion is unavailable at this store until",
    openGoogle: "Open Google review", writeOwn: "Write my own review", noGoogle: "Google review link has not been configured yet.",
    disclaimer: "Suggestions are optional — edit them so they reflect your genuine experience. You post your review yourself on Google; nothing is published automatically and no reward depends on reviewing.",
    copiedToast: "Copied. Paste it on Google and adjust it to your own words.", copyManual: "Saved. Select the text and copy it manually.",
    copyFailed: "Couldn't copy automatically. Select the text and copy it manually — the suggestion was not used up.",
    directions: "Get directions", followUs: "Follow us", contactSoon: "Contact details coming soon.", storeInfo: "Store information", writeReview: "Write a review",
    home: "Home", explore: "Explore", rewards: "Rewards", account: "Account", featured: "Featured", bestseller: "Bestseller", offers: "Offers",
    viewAll: "View all", back: "Back", share: "Share", copyLink: "Copy link", linkCopied: "Link copied", save: "Save", saved: "Saved",
    favorites: "Favourites", ingredients: "Ingredients", allergens: "Allergens", variants: "Options", sizes: "Sizes", colors: "Colours", duration: "Duration",
    recent: "Recently viewed", search: "Search", chooseTopics: "What stood out? (optional)", describeExp: "Describe your experience in a few words",
    expPlaceholder: "e.g. the cold brew was smooth, seating was a bit crowded", length: "Length", short: "Short", medium: "Medium", detailed: "Detailed",
    aiDraft: "Write a draft from my words", generating: "Writing…", aiNotice: "AI draft based only on what you wrote — check and edit it before posting.",
    manualIdeas: "Ready-made ideas", aiHelp: "AI writing help", writeHint: "Writing prompts",
    loyaltyProgram: "Loyalty program", collectN: "Collect {n} stamps", stampsVerified: "Stamps are given for verified visits or purchases only and never depend on leaving a review.",
    yourCard: "Your stamp card", claimReward: "Claim reward", rewardReady: "Reward ready — show this screen to staff to redeem.", cardValid: "Card valid until",
    requestPending: "Your request is waiting for approval by the store.", requestDeclined: "Your previous request was declined.", joinProgram: "Join stamp program",
    staffAccount: "You're signed in as staff. Use a customer account to join.", signOut: "Sign out", programInactive: "The stamp program is not active right now.",
    claimSent: "Reward claim sent to staff", requestSent: "Request sent to the store",
    points: "Points", tier: "Level", visits: "Verified visits", birthdayBonus: "Claim birthday reward", passport: "Return Passport", passportDesc: "Your loyalty across every participating store.",
    activeCodes: "Active offer codes", claimOffer: "Get offer", showStaff: "Show this code to staff", validUntil: "Valid until", noOffers: "No offers right now.",
    login: "Log in", register: "Create account", name: "Your name", email: "Email", password: "Password (min 8 characters)", pleaseWait: "Please wait…",
    googleOff: "Google sign-in will appear here once it is configured.", or: "or", forgot: "Forgot password?", linkGoogle: "Link Google account", unlinkGoogle: "Unlink Google", googleLinked: "Google linked",
    signInToContinue: "Sign in to save favourites, collect rewards and track feedback.",
    profile: "Profile", saveProfile: "Save profile", preferences: "Experience memory", consent: "Remember my preferences at this store",
    consentDesc: "Only this store sees these details. You can change or delete them anytime.", birthday: "Birthday", prefLang: "Preferred language", favNote: "What you usually like",
    marketing: "Messages I'm happy to receive", inApp: "In-app", emailCh: "Email", whatsappCh: "WhatsApp", smsCh: "SMS", deleteMyData: "Delete my data at this store",
    deleteAccount: "Delete my account", notifications: "Notifications", noNotifications: "No notifications yet.", myFeedback: "My feedback", myBookings: "My bookings",
    collections: "Collections", newCollection: "New collection from favourites", publicCollection: "Shareable",
    feedback: "Feedback", feedbackTitle: "Tell the store privately", feedbackDesc: "This goes to the business team only and is separate from public reviews.",
    category: "Topic", cat_service: "Service", cat_quality: "Quality", cat_cleanliness: "Cleanliness", cat_staff: "Staff", cat_pricing: "Pricing", cat_waiting: "Waiting time", cat_billing: "Billing", cat_other: "Other",
    message: "Your message", contact: "Contact (phone or email)", attachPhotos: "Add photos", submit: "Send", submitted: "Sent. You can track the status here.",
    status_new: "New", status_open: "Open", status_in_progress: "In progress", status_awaiting_customer: "Awaiting you", status_resolved: "Resolved", status_closed: "Closed",
    reply: "Reply", reopen: "Reopen", book: "Book", bookTitle: "Request an appointment", service: "Service", when: "Preferred date & time", phone: "Phone", notes: "Notes",
    bookingSent: "Request sent. The store will confirm.", errorGeneric: "Something went wrong. Please try again.", installApp: "Add to home screen", saveFav: "Save to favourites",
    pickKeywords: "What did you like? Pick one or more", generateReview: "Generate Review", generatingAI: "Generating reviews for you", generatingSub: "Matching your rating and the keywords you picked",
    pickOne: "Select a review to choose it", selectedCopied: "Copied! Now tap “Open Google review” and paste it.", generateAgain: "Regenerate",
  },
};

// Keep the callable translator API; language arguments never change interface text.
export const makeT = () => (k, vars) => {
  let s = D.en[k] ?? k;
  if (vars) Object.entries(vars).forEach(([a, b]) => { s = s.replace(`{${a}}`, b); });
  return s;
};

// Application content always uses its English field, regardless of review language.
export const tr = (obj, field) => obj?.translations?.en?.[field] || obj?.[field] || "";

export function LangPill({ langs, lang, setLang }) {
  if (!langs || langs.length < 2) return null;
  const idx = Math.max(0, langs.indexOf(lang));
  return (
    <div role="radiogroup" aria-label="Review language" className="relative inline-grid p-1 rounded-full glass border border-white/60 shadow-[0_2px_10px_rgba(15,23,42,.10)]"
      style={{ gridTemplateColumns: `repeat(${langs.length}, minmax(0, 1fr))` }} data-testid="customer-lang-pill">
      <span aria-hidden className="absolute top-1 bottom-1 left-1 rounded-full bg-[var(--brand)] transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={{ width: `calc((100% - 8px) / ${langs.length})`, transform: `translateX(${idx * 100}%)` }} />
      {langs.map((l) => (
        <button type="button" key={l} role="radio" aria-checked={lang === l} onClick={() => setLang(l)} data-testid={`customer-lang-${l}`}
          className={`relative z-10 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${lang === l ? "text-white" : "text-[#334155]"}`}>
          <span lang={l}>{REVIEW_LANG_LABELS[l]}</span>
        </button>
      ))}
    </div>
  );
}
