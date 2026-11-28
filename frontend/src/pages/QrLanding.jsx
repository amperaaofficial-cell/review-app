import { useParams, Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get, errMsg } from "@/lib/api";

export default function QrLanding() {
  const { code } = useParams();
  const q = useQuery({
    queryKey: ["qr-resolve", code],
    queryFn: () => get(`/public/qr-resolve/${encodeURIComponent(code)}`),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  if (q.data?.path?.startsWith("/s/")) return <Navigate to={q.data.path} replace />;
  return <div className="min-h-screen grid place-items-center p-6 text-center">
    {q.isError ? <div><h1 className="text-xl font-bold">QR link unavailable</h1><p role="alert" className="text-sm text-slate-600 mt-2">{errMsg(q.error)}</p><button className="btn-primary mt-4" onClick={() => q.refetch()}>Try again</button></div> : <p>Opening business page...</p>}
  </div>;
}
