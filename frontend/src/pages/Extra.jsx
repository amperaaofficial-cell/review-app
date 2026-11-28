import { useState } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, get, errMsg, PUBLIC_ORIGIN } from "@/lib/api";
import { makeT, tr } from "@/storefront/i18n";
import { money } from "@/storefront/hooks";

export function ResetPassword() {
  const [sp] = useSearchParams();
  const [pw, setPw] = useState("");
  const [done, setDone] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post("/auth/reset", { token: sp.get("token"), password: pw });
      setDone(true);
    } catch (e2) {
      toast.error(errMsg(e2));
    }
  };
  return (
    <div className="min-h-screen grid place-items-center p-6">
      {done ? (
        <div className="card p-6 text-center" data-testid="reset-done">
          <p className="font-bold">Password updated</p>
          <Link to="/login" className="text-sm underline">
            Go to login
          </Link>
        </div>
      ) : (
        <form
          onSubmit={submit}
          className="card p-6 w-full max-w-sm space-y-3"
          data-testid="reset-form"
        >
          <h1 className="text-lg font-bold">Choose a new password</h1>
          <input
            type="password"
            minLength={8}
            required
            className="inp h-11"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="New password (min 8 characters)"
            data-testid="reset-password-input"
          />
          <button
            className="btn-primary w-full h-11"
            data-testid="reset-submit"
          >
            Update password
          </button>
        </form>
      )}
    </div>
  );
}

export function SharedCollection() {
  const { shareId } = useParams();
  const q = useQuery({
    queryKey: ["col", shareId],
    queryFn: () => get(`/public/collections/${shareId}`),
  });
  if (q.isLoading)
    return (
      <div className="p-6">
        <div className="skel h-40" />
      </div>
    );
  if (!q.data)
    return (
      <div className="p-6 text-center text-sm" data-testid="collection-missing">
        Collection not found.
      </div>
    );
  return (
    <div
      className="max-w-xl mx-auto p-4 space-y-3"
      data-testid="shared-collection"
    >
      <h1 className="text-xl font-extrabold">{q.data.name}</h1>
      <a href={`/s/${q.data.store.slug}`} className="text-sm underline">
        {q.data.store.name}
      </a>
      <div className="grid grid-cols-2 gap-3">
        {q.data.items.map((i) => (
          <a
            key={i.id}
            href={`/s/${q.data.store.slug}/item/${i.id}`}
            className="card overflow-hidden"
          >
            <img
              src={i.images?.[0]?.url || i.image_url}
              alt=""
              className="aspect-[4/3] w-full object-cover bg-[#EEF2F8]"
            />
            <p className="p-2 text-sm font-semibold">{i.name}</p>
          </a>
        ))}
      </div>
    </div>
  );
}

// Lightweight embeddable widget: /embed/:slug/:module (menu | offers | contact)
export default function Embed() {
  const { slug, module } = useParams();
  const q = useQuery({
    queryKey: ["public-store", slug],
    queryFn: () => get(`/public/stores/${slug}`),
  });
  const s = q.data;
  if (!s)
    return (
      <div className="p-4 text-sm">
        {q.isLoading ? "Loading…" : "Unavailable"}
      </div>
    );
  const lang = "en";
  const t = makeT(lang);
  const style = { "--brand": s.primary_color || "#2563EB" };
  if (!s.features?.widgets)
    return (
      <div className="p-4 text-sm" data-testid="widget-disabled">
        Widget not enabled.
      </div>
    );
  return (
    <div
      style={style}
      className="p-3 space-y-2 bg-white"
      data-testid={`widget-${module}`}
    >
      <a
        href={`${PUBLIC_ORIGIN}/s/${slug}`}
        target="_blank"
        rel="noreferrer"
        className="font-extrabold text-[var(--brand)]"
      >
        {s.name}
      </a>
      {module === "menu" &&
        (s.menu?.items || []).slice(0, 30).map((i) => (
          <a
            key={i.id}
            href={`${PUBLIC_ORIGIN}/s/${slug}/item/${i.id}`}
            target="_blank"
            rel="noreferrer"
            className="flex justify-between text-sm border-b py-1.5"
          >
            <span>{tr(i, "name", lang)}</span>
            <b>{money(s, i.price)}</b>
          </a>
        ))}
      {module === "offers" &&
        (s.offers || []).map((o) => (
          <div key={o.id} className="card p-2 text-sm">
            <b>{tr(o, "title", lang)}</b>
            <p className="text-xs">{tr(o, "description", lang)}</p>
          </div>
        ))}
      {module === "contact" && (
        <div className="text-sm space-y-1">
          {s.address && <p>{s.address}</p>}
          {s.phone && <p>{s.phone}</p>}
          {s.hours && <p>{s.hours}</p>}
          <a
            className="underline"
            href={`${PUBLIC_ORIGIN}/s/${slug}/review`}
            target="_blank"
            rel="noreferrer"
          >
            {t("writeReview")}
          </a>
        </div>
      )}
    </div>
  );
}
