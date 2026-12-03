// Embed the store's saved location; never substitute the visitor's location.
export function storeMap(store) {
  let query = "";
  try {
    const url = new URL(store.maps_url);
    query = url.searchParams.get("query") || url.searchParams.get("q") || url.searchParams.get("destination") || "";
    const coordinates = url.pathname.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
    const center = url.pathname.match(/@(-?[\d.]+),(-?[\d.]+)/);
    const place = url.pathname.match(/\/place\/([^/]+)/);
    if (!query && coordinates) query = `${coordinates[1]},${coordinates[2]}`;
    if (!query && place) query = decodeURIComponent(place[1]).replace(/\+/g, " ");
    if (!query && center) query = `${center[1]},${center[2]}`;
    if (url.searchParams.get("query_place_id")) query = `place_id:${url.searchParams.get("query_place_id")}`;
  } catch { /* An address also works when no full Maps link is saved. */ }
  query ||= store.address || "";
  let src = "";
  try {
    const embed = new URL(store.map_embed_url);
    if (embed.protocol === "https:" && ["www.google.com", "maps.google.com"].includes(embed.host) &&
      (embed.pathname === "/maps/embed" || embed.pathname.startsWith("/maps/embed/"))) src = embed.href;
  } catch { /* Fall back to the saved place or address. */ }
  if (!src && query) src = `https://www.google.com/maps?${new URLSearchParams({ q: query, output: "embed", hl: "en" })}`;
  const directions = store.maps_url || (query ? `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query })}` : "");
  return { src, directions };
}
