const PUBLIC_QUERIES = new Set(["public-store", "public-bootstrap", "public-feature", "resolve", "qr-resolve", "auth-config", "categories", "col", "service-availability", "table-context"]);
export const isPrivateQuery = (query) => query.queryKey[0] !== "me" && !PUBLIC_QUERIES.has(query.queryKey[0]);

export async function clearPrivateQueries(queryClient) {
  await queryClient.cancelQueries({ predicate: isPrivateQuery });
  queryClient.removeQueries({ predicate: isPrivateQuery });
}
