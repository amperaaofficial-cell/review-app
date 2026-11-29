import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, get, errMsg } from "@/lib/api";
import { Toggle } from "@/console/kit";
import { usePerms } from "@/console/v3/kitv3";

export default function OrderingControls({ storeId }) {
  const permissions = usePerms(storeId);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const canView = permissions.can("ordering_controls", "view");
  const canManage = permissions.can("ordering_controls", "manage");
  const key = ["ordering-controls", storeId];
  const query = useQuery({ queryKey: key, queryFn: () => get(`/stores/${storeId}/ordering-controls`), enabled: !!storeId && canView, refetchInterval: 10000 });
  const change = async (enabled, table) => {
    setBusy(true);
    try {
      await api.patch(`/stores/${storeId}/ordering-controls${table ? `/tables/${table.id}` : ""}`, { enabled });
      await qc.invalidateQueries({ queryKey: key });
      toast.success(table ? `${table.label}: ordering ${enabled ? "on" : "off"}` : `Store ordering ${enabled ? "on" : "off"}`);
    } catch (error) { toast.error(errMsg(error)); }
    finally { setBusy(false); }
  };
  if (!canView) return null;
  if (query.isLoading) return <div className="skel h-24" />;
  if (query.isError) return <p role="alert" className="text-sm text-red-700">{errMsg(query.error)}</p>;
  const data = query.data;
  if (!data) return null;
  return <section className="card p-4 space-y-3" data-testid="ordering-controls">
    <div><h2 className="font-bold">Ordering availability</h2><p className="hint">Pause new orders and room booking requests. Browsing and existing requests remain available.</p></div>
    <Toggle label="Store ordering" checked={data.ordering_enabled} disabled={busy || !canManage} onChange={(enabled) => change(enabled)} testid="store-ordering-switch"
      desc={data.ordering_enabled ? "On. Each table follows its own setting and your enabled services." : "Off. New orders and bookings are paused across all links and table QR codes."} />
    {!canManage && <p className="hint">You have view access. Ask your owner for permission to change ordering availability.</p>}
    <div className="border-t border-[#E6ECF5] pt-3">
      <h3 className="text-sm font-bold">Table QR ordering</h3>
      <p className="hint">These settings are kept when store ordering is turned off and on. Printed QR codes keep working for browsing.</p>
      {!data.tables.length && <p className="hint mt-3">No table QR codes yet. Create them in QR codes.</p>}
      {data.tables.map((table) => <Toggle key={table.id} label={`Ordering for ${table.label}`} checked={table.ordering_enabled} disabled={busy || !canManage}
        testid={`table-ordering-${table.id}`} onChange={(enabled) => change(enabled, table)}
        desc={!table.active ? "QR code is disabled." : !data.ordering_enabled ? "Store ordering is off. This table setting will apply when it is turned back on." : table.ordering_enabled ? "On for this table." : "Off for this table. Customers can still browse."} />)}
    </div>
  </section>;
}
