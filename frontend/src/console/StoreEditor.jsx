import { DEFAULT_APPOINTMENT_MESSAGE } from "@/storefront/appointmentWhatsApp";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import {
  Smartphone,
  Monitor,
  Plus,
  Trash2,
  Save,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { api, get, errMsg } from "@/lib/api";
import { useStore, Field, Toggle, Loading } from "@/console/kit";
import { MediaInput } from "@/console/MediaInput";
import { StoreView } from "@/storefront/StoreView";
import { SOCIAL_PLATFORMS } from "@/storefront/parts";
import { usePerms } from "@/console/v3/kitv3";
import HomepageGallery from "@/console/HomepageGallery";

const FEATURES = [
  ["reviews", "Review assistance"],
  ["review_voice_input", "Review microphone / voice typing"],
  ["qr_codes", "QR codes"],
  ["payment_qr", "Storefront payments (UPI and QR)"],
  ["menu_catalog", "Menu / catalog"],
  ["social_links", "Social links"],
  ["stamp_cards", "Stamp cards"],
  ["rewards", "Rewards redemption"],
  ["customer_auth", "Customer login (for stamps)"],
  ["analytics", "Analytics for owner"],
  ["custom_domain", "Custom domain"],
];
const PERMS = [
  ["edit_profile", "Edit business profile"],
  ["edit_branding", "Edit logo, images & colors"],
  ["edit_social", "Edit social links"],
  ["manage_menu", "Manage menu / catalog"],
  ["manage_stamps", "Manage stamps & rewards"],
];
const GROUPS = {
  edit_profile: [
    "name",
    "description",
    "welcome_message",
    "email",
    "phone",
    "whatsapp",
    "booking_whatsapp_enabled",
    "booking_whatsapp_message",
    "primary_action",
    "primary_action_label",
    "primary_action_message",
    "website",
    "address",
    "maps_url",
    "map_embed_url",
    "hours",
    "google_review_url",
  ],
  edit_branding: [
    "logo_url",
    "favicon_url",
    "cover_url",
    "information_poster_url",
    "gallery",
    "primary_color",
    "secondary_color",
  ],
  edit_social: ["social_links"],
};
const SUPER = [
  "store_code",
  "slug",
  "industry",
  "features",
  "owner_permissions",
  "status",
  "start_date",
  "expiry_date",
  "default_language",
  "catalog_label",
  "currency",
  "enabled_languages",
  "show_amperaa_branding",
  "timezone",
  "information_home",
];
const NEW = {
  store_code: "",
  name: "",
  slug: "",
  industry: "cafe",
  description: "",
  welcome_message: "",
  primary_color: "#2563EB",
  secondary_color: "#0F172A",
  social_links: [],
  gallery: [],
  status: "active",
  default_language: "en",
  enabled_languages: ["en"],
  show_amperaa_branding: true,
  information_home: false,
  timezone: "Asia/Kolkata",
  catalog_label: "Menu",
  currency: "",
  features: {
    reviews: true,
    review_voice_input: false,
    qr_codes: true,
    payment_qr: false,
    social_links: true,
    analytics: true,
    menu_catalog: false,
    stamp_cards: false,
    rewards: false,
    customer_auth: false,
    custom_domain: false,
  },
  owner_permissions: Object.fromEntries(PERMS.map(([k]) => [k, true])),
};
const dateIn = (d) => (d ? String(d).slice(0, 10) : "");

function Section({ title, desc, children }) {
  return (
    <section className="card p-5">
      <p className="text-sm font-bold text-[#0F172A]">{title}</p>
      {desc && <p className="text-xs text-[#64748B] mt-0.5">{desc}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Preview({ store }) {
  const [device, setDevice] = useState("mobile");
  return (
    <div className="xl:sticky xl:top-24 space-y-3" data-testid="live-preview">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B]">
          Live preview
        </p>
        <div className="inline-flex p-1 bg-white border border-[#DFE7F2] rounded-[4px]">
          <button
            type="button"
            onClick={() => setDevice("mobile")}
            data-testid="super-live-preview-mobile-toggle"
            className={`h-7 px-2.5 rounded-[3px] ${device === "mobile" ? "bg-[#2563EB] text-white" : "text-[#475569]"}`}
            aria-label="Mobile"
          >
            <Smartphone size={14} />
          </button>
          <button
            type="button"
            onClick={() => setDevice("desktop")}
            data-testid="super-live-preview-desktop-toggle"
            className={`h-7 px-2.5 rounded-[3px] ${device === "desktop" ? "bg-[#2563EB] text-white" : "text-[#475569]"}`}
            aria-label="Desktop"
          >
            <Monitor size={14} />
          </button>
        </div>
      </div>
      {device === "mobile" ? (
        <div className="mx-auto w-[375px] max-w-full h-[min(740px,calc(100vh-180px))] min-h-[520px] rounded-[30px] border-[10px] border-[#0F172A] bg-white shadow-[0_20px_50px_rgba(15,23,42,.18)] overflow-hidden">
          <div className="h-full overflow-y-auto no-scrollbar flex flex-col">
            <StoreView store={store} preview />
          </div>
        </div>
      ) : (
        <div className="h-[min(640px,calc(100vh-180px))] min-h-[480px] rounded-[4px] border border-[#DFE7F2] overflow-hidden shadow-sm bg-white">
          <div className="h-7 bg-[#F1F5F9] border-b border-[#DFE7F2] flex items-center gap-1.5 px-3">
            <span className="h-2 w-2 rounded-full bg-[#CBD5E1]" />
            <span className="h-2 w-2 rounded-full bg-[#CBD5E1]" />
            <span className="h-2 w-2 rounded-full bg-[#CBD5E1]" />
          </div>
          <div className="h-[calc(100%-28px)] overflow-y-auto">
            <StoreView store={store} preview desktop />
          </div>
        </div>
      )}
    </div>
  );
}

export default function StoreEditor({ storeId, mode = "super" }) {
  const isSuper = mode === "super";
  const qc = useQueryClient();
  const nav = useNavigate();
  const sq = useStore(storeId);
  const access = usePerms(storeId, { enabled: !isSuper });
  const cats = useQuery({
    queryKey: ["categories"],
    queryFn: () => get("/super/categories"),
    staleTime: 300_000,
  });
  const menuQ = useQuery({
    queryKey: ["menu", storeId],
    queryFn: () => get(`/stores/${storeId}/menu`),
    enabled: !!storeId && !!sq.data?.features?.menu_catalog && (isSuper || access.can("menu")),
  });
  const [f, setF] = useState(storeId ? null : NEW);
  const [owner, setOwner] = useState({ email: "", password: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [pendingUploads, setPendingUploads] = useState(0);
  useEffect(() => {
    if (sq.data) setF({ ...NEW, ...sq.data });
  }, [sq.data]);

  const perms = sq.data?.owner_permissions || {};
  const can = (g) => isSuper || (!!perms[g] && access.can(g === "edit_branding" ? "branding" : "profile", "edit"));
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const previewTopics = useQuery({
    queryKey: ["review-preview-topics", storeId, f?.industry],
    queryFn: () =>
      get("/public/review-preview/topics", {
        store_id: storeId || undefined,
        industry: f?.industry || "",
      }),
    enabled: !!f,
  });
  const preview = useMemo(
    () =>
      f && {
        ...f,
        gallery: (f.gallery || []).map((photo) => photo.trim()).filter(Boolean),
        payment_qr_url: f.payment_qr_url?.trim() || null,
        payment_upi_id: f.payment_upi_id?.trim() || null,
        topics: previewTopics.data || [],
        menu: menuQ.data,
        stamp_program: {
          target: 6,
          reward_description: "Your reward",
          active: true,
        },
      },
    [f, menuQ.data, previewTopics.data],
  );
  if (!f) return <Loading rows={8} />;

  const canEditPaymentQr = isSuper || (f.features?.payment_qr && can("edit_branding"));
  const onUploadBusyChange = (uploading) => setPendingUploads((count) => Math.max(0, count + (uploading ? 1 : -1)));
  const save = async (e) => {
    e.preventDefault();
    if (pendingUploads) return;
    if (!isSuper && !Object.keys(GROUPS).some(can)) return;
    if (!f.name?.trim()) return toast.error("Business name is required");
    if (isSuper && f.store_code !== "" && f.store_code != null && (!/^[0-9]{4}$/.test(String(f.store_code)) || Number(f.store_code) < 1001)) {
      return toast.error("Store code must be four digits from 1001 to 9999");
    }
    const keys = isSuper
      ? [...Object.values(GROUPS).flat(), ...SUPER]
      : Object.entries(GROUPS)
          .filter(([g]) => can(g))
          .flatMap(([, ks]) => ks)
          .filter((k) => k !== "social_links" || f.features?.social_links);
    const body = Object.fromEntries(
      keys.map((k) => [
        k,
        f[k] === "" && !["name", "description", "welcome_message"].includes(k)
          ? null
          : f[k],
      ]),
    );
    if (isSuper && body.store_code != null) body.store_code = Number(body.store_code);
    ["start_date", "expiry_date"].forEach((k) => {
      if (k in body && body[k]) body[k] = new Date(body[k]).toISOString();
    });
    body.social_links = body.social_links?.filter((s) => s.url);
    if (!keys.includes("social_links")) delete body.social_links;
    if (keys.includes("gallery")) body.gallery = (body.gallery || []).map((photo) => photo.trim()).filter(Boolean);
    if (canEditPaymentQr) {
      for (const field of ["payment_qr_url", "payment_upi_id"]) {
        const value = f[field]?.trim() || null;
        if (value !== (sq.data?.[field] || null)) body[field] = value;
      }
    }
    setBusy(true);
    try {
      if (storeId) {
        await api.patch(`/stores/${storeId}`, body);
        qc.invalidateQueries({ queryKey: ["store", storeId] });
        qc.invalidateQueries({ queryKey: ["stores"] });
        toast.success("Changes saved and live");
      } else {
        const { data } = await api.post("/super/stores", {
          ...body,
          owner: owner.email ? owner : undefined,
        });
        toast.success("Store created");
        qc.invalidateQueries({ queryKey: ["stores"] });
        nav(`/super/stores/${data.id}`);
      }
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  };
  const socials = f.social_links || [];
  const setSocial = (i, k, v) =>
    set(
      "social_links",
      socials.map((s, j) => (j === i ? { ...s, [k]: v } : s)),
    );

  return (
    <form
      onSubmit={save}
      className="grid xl:grid-cols-[minmax(0,1fr)_400px] gap-6"
      data-testid="store-editor-form"
    >
      <div className="space-y-4 min-w-0">
        <Section
          title="Business profile"
          desc={
            !can("edit_profile") ? "Editing locked by Super Admin" : undefined
          }
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Business name">
              <input
                className="inp"
                value={f.name || ""}
                disabled={!can("edit_profile")}
                onChange={(e) => set("name", e.target.value)}
                data-testid="store-name-input"
              />
            </Field>
            {isSuper && (
              <Field label="Store code" hint={storeId ? "Unique four-digit code from 1001 to 9999. Only Super Admin can change it." : "Leave blank to assign the next available code automatically, starting at 1001."}>
                <input className="inp" type="text" inputMode="numeric" pattern="[1-9][0-9]{3}" minLength={4} maxLength={4} required={!!storeId} value={f.store_code ?? ""} onChange={(e) => set("store_code", e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} placeholder="Auto-generated" data-testid="store-code-input" />
              </Field>
            )}
            {isSuper && (
              <Field
                label="Slug"
                hint={`Public page: /s/${f.slug || "auto-from-name"}`}
              >
                <input
                  className="inp"
                  value={f.slug || ""}
                  onChange={(e) =>
                    set(
                      "slug",
                      e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"),
                    )
                  }
                  placeholder="auto"
                  data-testid="store-slug-input"
                />
              </Field>
            )}
            {isSuper && (
              <Field label="Industry / category">
                <select
                  className="inp"
                  value={f.industry || ""}
                  data-testid="store-industry-select"
                  onChange={(e) => {
                    const c = cats.data?.find((x) => x.slug === e.target.value);
                    setF((x) => ({
                      ...x,
                      industry: e.target.value,
                      catalog_label: c?.catalog_label || x.catalog_label,
                    }));
                  }}
                >
                  {(cats.data || []).map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Welcome message">
              <input
                className="inp"
                value={f.welcome_message || ""}
                disabled={!can("edit_profile")}
                onChange={(e) => set("welcome_message", e.target.value)}
                data-testid="store-welcome-input"
              />
            </Field>
          </div>
          <Field label="Description">
            <textarea
              rows={3}
              className="inp"
              value={f.description || ""}
              disabled={!can("edit_profile")}
              onChange={(e) => set("description", e.target.value)}
              data-testid="store-description-input"
            />
          </Field>
          <Field
            label="Official Google review URL"
            hint="Use the Google Business Profile 'Ask for reviews' link. Shown to every customer regardless of rating."
          >
            <input
              className="inp"
              value={f.google_review_url || ""}
              disabled={!can("edit_profile")}
              onChange={(e) => set("google_review_url", e.target.value)}
              placeholder="https://g.page/r/…/review"
              data-testid="store-google-url-input"
            />
          </Field>
        </Section>

        <Section title="Main action button">
          <Field label="Button action">
            <select className="inp" value={f.primary_action || "appointment"} disabled={!can("edit_profile")}
              onChange={(e) => set("primary_action", e.target.value)} data-testid="store-primary-action">
              <option value="appointment">Request an appointment</option>
              <option value="call">Call now</option>
              <option value="message">Send message on WhatsApp</option>
            </select>
          </Field>
          <Field label="Button label" hint="Leave blank to use the default label for the selected action.">
            <input className="inp" maxLength={100} value={f.primary_action_label || ""} disabled={!can("edit_profile")}
              onChange={(e) => set("primary_action_label", e.target.value)} data-testid="store-primary-action-label" />
          </Field>
          <p className="text-xs text-[#64748B]">Calls use the store Phone number. Messages use its WhatsApp number, including country code.</p>
          {(f.primary_action === "message") && <Field label="Prefilled WhatsApp message">
            <textarea className="inp" rows={3} maxLength={2000} value={f.primary_action_message || ""} disabled={!can("edit_profile")}
              onChange={(e) => set("primary_action_message", e.target.value)} data-testid="store-primary-action-message" />
          </Field>}
        </Section>

        <Section title="Appointment booking">
          <Toggle label="Book appointments through WhatsApp" checked={!!f.booking_whatsapp_enabled}
            disabled={!can("edit_profile")} onChange={(value) => set("booking_whatsapp_enabled", value)}
            testid="store-booking-whatsapp-enabled" />
          <p className="text-xs text-[#64748B]">Uses the store WhatsApp number with country code. When disabled, requests are booked in the application.</p>
          <Field label="WhatsApp appointment message" hint="Placeholders: {store}, {name}, {phone}, {service}, {date}, {notes}. Booking details are included automatically.">
            <textarea className="inp" rows={7} maxLength={2000} disabled={!can("edit_profile")}
              value={f.booking_whatsapp_message ?? DEFAULT_APPOINTMENT_MESSAGE}
              onChange={(e) => set("booking_whatsapp_message", e.target.value)} data-testid="store-booking-whatsapp-message" />
          </Field>
        </Section>

        {isSuper && (
          <Section title="Home page layout">
            <Toggle label="Information-only Home page" checked={!!f.information_home}
              onChange={(value) => set("information_home", value)} testid="store-information-home" />
            <p className="hint">On: Home shows the poster, social links, contact details and map. The review page's info button is hidden. Off: Home shows the full layout, and the info button opens business information. Catalog and other tabs follow the enabled modules.</p>
          </Section>
        )}

        <Section title="Contact & location">
          <div className="grid sm:grid-cols-2 gap-4">
            {[
              ["email", "Email"],
              ["phone", "Phone"],
              ["whatsapp", "WhatsApp number"],
              ["website", "Website"],
              ["maps_url", "Google Maps link"],
              ["hours", "Opening hours"],
            ].map(([k, l]) => (
              <Field key={k} label={l}>
                <input
                  className="inp"
                  value={f[k] || ""}
                  disabled={!can("edit_profile")}
                  onChange={(e) => set(k, e.target.value)}
                  data-testid={`store-${k}-input`}
                />
              </Field>
            ))}
          </div>
          <Field label="Address">
            <input
              className="inp"
              value={f.address || ""}
              disabled={!can("edit_profile")}
              onChange={(e) => set("address", e.target.value)}
              data-testid="store-address-input"
            />
          </Field>
          <Field label="Google Maps embed URL (optional)" hint="For a precise branch pin: Google Maps → Share → Embed a map. Paste the src URL, starting with https://www.google.com/maps/embed. Leave blank to use your Maps link or address.">
            <input className="inp" value={f.map_embed_url || ""} maxLength={4096} disabled={!can("edit_profile")}
              onChange={(e) => set("map_embed_url", e.target.value)} data-testid="store-map-embed-input" />
          </Field>
        </Section>

        <Section
          title="Branding"
          desc={
            !can("edit_branding") ? "Editing locked by Super Admin" : undefined
          }
        >
          <Field label="Logo">
            <MediaInput
              storeId={storeId}
              kind="logo"
              value={f.logo_url}
              disabled={!can("edit_branding")}
              onChange={(v) => set("logo_url", v)}
              testid="store-logo-input"
            />
          </Field>
          <Field label="Cover image">
            <MediaInput
              storeId={storeId}
              kind="cover"
              value={f.cover_url}
              disabled={!can("edit_branding")}
              onChange={(v) => set("cover_url", v)}
              testid="store-cover-input"
            />
          </Field>
          <Field label="Information page poster" hint="Upload a poster image to display above the social links. The full image is shown without cropping or added text. Leave blank to hide this section.">
            <MediaInput storeId={storeId} kind="information_poster" value={f.information_poster_url}
              disabled={!can("edit_branding")} onChange={(v) => set("information_poster_url", v)} testid="store-information-poster-input" />
          </Field>
          <Field label="Favicon">
            <MediaInput
              storeId={storeId}
              kind="favicon"
              value={f.favicon_url}
              disabled={!can("edit_branding")}
              onChange={(v) => set("favicon_url", v)}
              testid="store-favicon-input"
            />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            {[
              ["primary_color", "Primary color"],
              ["secondary_color", "Secondary color"],
            ].map(([k, l]) => (
              <Field key={k} label={l}>
                <div className="flex gap-2">
                  <input
                    type="color"
                    className="h-9 w-11 rounded-[4px] border border-[#DFE7F2] p-1 bg-white"
                    value={f[k] || "#2563EB"}
                    disabled={!can("edit_branding")}
                    onChange={(e) => set(k, e.target.value.toUpperCase())}
                    data-testid={`store-${k}-picker`}
                  />
                  <input
                    className="inp font-mono"
                    value={f[k] || ""}
                    disabled={!can("edit_branding")}
                    onChange={(e) => set(k, e.target.value)}
                    data-testid={`store-${k}-input`}
                  />
                </div>
              </Field>
            ))}
          </div>
        </Section>

        <Section title="Homepage gallery" desc={!can("edit_branding") ? "Editing locked by Super Admin" : undefined}>
          {f.home_sections?.some((section) => section.key === "gallery" && section.visible === false) && (
            <p className="text-sm text-amber-800">This gallery is hidden on the homepage. Enable Gallery in Homepage &amp; sharing to display these photos.</p>
          )}
          <HomepageGallery storeId={storeId} photos={f.gallery || []}
            disabled={!can("edit_branding") || busy || pendingUploads > 0}
            onChange={(photos) => set("gallery", photos)}
            onBusyChange={onUploadBusyChange} />
        </Section>

        {f.features?.payment_qr && (
          <Section title="Storefront payments">
            <Field label="UPI ID" hint="Enter the store’s UPI ID to let customers open their payment app directly.">
              <input className="inp" placeholder="name@bank" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                maxLength={100} value={f.payment_upi_id || ""} disabled={!canEditPaymentQr || busy}
                onChange={(event) => set("payment_upi_id", event.target.value)} data-testid="store-payment-upi-id" />
            </Field>
            <Field label="QR image link" hint="Optional. Paste a direct HTTPS link to a publicly accessible payment QR image.">
              <input className="inp" type="url" placeholder="https://example.com/payment-qr.png" maxLength={600}
                value={f.payment_qr_url || ""} disabled={!canEditPaymentQr || busy}
                onChange={(event) => set("payment_qr_url", event.target.value)} data-testid="store-payment-qr" />
            </Field>
          </Section>
        )}

        {(isSuper || f.features?.social_links) && (
          <Section
            title="Social links"
            desc={
              !f.features?.social_links
                ? "Social links feature is disabled — links are hidden publicly."
                : !can("edit_social")
                  ? "Editing locked by Super Admin"
                  : undefined
            }
          >
            {socials.map((s, i) => (
              <div
                key={i}
                className="flex gap-2"
                data-testid={`social-row-${i}`}
              >
                <select
                  className="inp w-36 shrink-0"
                  value={s.platform}
                  disabled={!can("edit_social")}
                  onChange={(e) => setSocial(i, "platform", e.target.value)}
                  data-testid={`social-platform-${i}`}
                >
                  {SOCIAL_PLATFORMS.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <input
                  className="inp"
                  value={s.url}
                  placeholder="https://"
                  disabled={!can("edit_social")}
                  onChange={(e) => setSocial(i, "url", e.target.value)}
                  data-testid={`social-url-${i}`}
                />
                <button
                  type="button"
                  className="btn-icon"
                  disabled={!can("edit_social")}
                  onClick={() =>
                    set(
                      "social_links",
                      socials.filter((_, j) => j !== i),
                    )
                  }
                  aria-label="Remove"
                  data-testid={`social-remove-${i}`}
                >
                  <Trash2 />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn-outline btn-sm"
              disabled={!can("edit_social")}
              onClick={() =>
                set("social_links", [
                  ...socials,
                  { platform: "instagram", url: "" },
                ])
              }
              data-testid="social-add-btn"
            >
              <Plus /> Add link
            </button>
          </Section>
        )}

        {isSuper && (
          <>
            <Section
              title="Modules & feature flags"
              desc="Disabled modules are hidden from customers and blocked by the API."
            >
              <div className="grid sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 divide-[#EEF2F8]">
                {FEATURES.map(([k, l]) => (
                  <Toggle
                    key={k}
                    label={l}
                    checked={f.features?.[k]}
                    onChange={(v) => set("features", { ...f.features, [k]: v })}
                    testid={`feature-toggle-${k}`}
                  />
                ))}
              </div>
            </Section>
            <Section title="Owner permissions">
              <div className="grid sm:grid-cols-2 gap-x-6">
                {PERMS.map(([k, l]) => (
                  <Toggle
                    key={k}
                    label={l}
                    checked={f.owner_permissions?.[k]}
                    onChange={(v) =>
                      set("owner_permissions", {
                        ...f.owner_permissions,
                        [k]: v,
                      })
                    }
                    testid={`perm-toggle-${k}`}
                  />
                ))}
              </div>
            </Section>
            <Section title="Activation & locale">
              <div className="grid sm:grid-cols-3 gap-4">
                <Field label="Status">
                  <select
                    className="inp"
                    value={f.status}
                    onChange={(e) => set("status", e.target.value)}
                    data-testid="store-status-select"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </Field>
                <Field label="Start date">
                  <input
                    type="date"
                    className="inp"
                    value={dateIn(f.start_date)}
                    onChange={(e) => set("start_date", e.target.value || null)}
                    data-testid="store-start-date"
                  />
                </Field>
                <Field label="Expiry date">
                  <input
                    type="date"
                    className="inp"
                    value={dateIn(f.expiry_date)}
                    onChange={(e) => set("expiry_date", e.target.value || null)}
                    data-testid="store-expiry-date"
                  />
                </Field>
                <Field label="Review language">
                  <input
                    className="inp"
                    value={f.default_language || "en"}
                    onChange={(e) =>
                      set("default_language", e.target.value.toLowerCase())
                    }
                    data-testid="store-language-input"
                  />
                </Field>
                <Field label="Catalog label">
                  <input
                    className="inp"
                    value={f.catalog_label || ""}
                    onChange={(e) => set("catalog_label", e.target.value)}
                    data-testid="store-catalog-label-input"
                  />
                </Field>
                <Field label="Currency symbol">
                  <input
                    className="inp"
                    value={f.currency || ""}
                    placeholder="₹, $, €"
                    onChange={(e) => set("currency", e.target.value)}
                    data-testid="store-currency-input"
                  />
                </Field>
                <Field
                  label="Timezone"
                  hint="Used for analytics day boundaries"
                >
                  <input
                    className="inp"
                    value={f.timezone || "Asia/Kolkata"}
                    onChange={(e) => set("timezone", e.target.value)}
                    data-testid="store-timezone-input"
                  />
                </Field>
              </div>
              <Field
                label="Customer languages"
                hint="Customers see a language toggle when more than one is enabled. Default language must be enabled."
              >
                <div className="flex flex-wrap gap-4">
                  {[
                    ["en", "English"],
                    ["hi", "हिंदी Hindi"],
                    ["gu", "ગુજરાતી Gujarati"],
                  ].map(([k, l]) => (
                    <label
                      key={k}
                      className="flex items-center gap-2 text-sm cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={(f.enabled_languages || ["en"]).includes(k)}
                        data-testid={`store-lang-${k}`}
                        onChange={(e) => {
                          const cur = f.enabled_languages || ["en"];
                          set(
                            "enabled_languages",
                            e.target.checked
                              ? [...cur, k]
                              : cur.filter((x) => x !== k),
                          );
                        }}
                      />
                      {l}
                    </label>
                  ))}
                </div>
              </Field>
              <Toggle
                label="Show 'Powered by Amperaa' attribution"
                desc="Subtle footer link on the customer page"
                checked={f.show_amperaa_branding !== false}
                onChange={(v) => set("show_amperaa_branding", v)}
                testid="store-amperaa-branding-toggle"
              />
              <div className="hidden"></div>
            </Section>
            {!storeId && (
              <Section
                title="Store owner account"
                desc="Optional. You can add or reset owners later."
              >
                <div className="grid sm:grid-cols-3 gap-4">
                  <Field label="Owner name">
                    <input
                      className="inp"
                      value={owner.name}
                      onChange={(e) =>
                        setOwner({ ...owner, name: e.target.value })
                      }
                      data-testid="owner-name-input"
                    />
                  </Field>
                  <Field label="Owner email">
                    <input
                      type="email"
                      className="inp"
                      value={owner.email}
                      onChange={(e) =>
                        setOwner({ ...owner, email: e.target.value })
                      }
                      data-testid="owner-email-input"
                    />
                  </Field>
                  <Field label="Password" hint="Min 8 characters">
                    <input
                      type="password"
                      className="inp"
                      value={owner.password}
                      onChange={(e) =>
                        setOwner({ ...owner, password: e.target.value })
                      }
                      data-testid="owner-password-input"
                    />
                  </Field>
                </div>
              </Section>
            )}
          </>
        )}
        <div className="sticky bottom-0 z-10 glass border border-[#DFE7F2] rounded-[4px] p-3 flex flex-wrap items-center justify-between gap-2">
          {storeId && f.slug ? (
            <a
              href={`/s/${sq.data?.slug}`}
              target="_blank"
              rel="noreferrer"
              className="btn-ghost btn-sm"
              data-testid="open-public-page-link"
            >
              <ExternalLink /> Open public page
            </a>
          ) : (
            <span />
          )}
          <button
            className="btn-primary"
            disabled={busy || pendingUploads > 0 || (!isSuper && !Object.keys(GROUPS).some(can))}
            data-testid="store-save-btn"
          >
            <Save />{" "}
            {busy ? "Saving…" : storeId ? "Save changes" : "Create store"}
          </button>
        </div>
      </div>
      <div className="min-w-0">
        <Preview store={preview} />
      </div>
    </form>
  );
}
