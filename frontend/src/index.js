import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/index.css";
import App from "@/App";
import { installMutationInvalidation } from "@/lib/queryInvalidation";
import { migrateGuestStorage } from "@/lib/guestStorage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      retry: (attempt, error) => attempt < 1 && (!error?.response || error.response.status >= 500),
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: false,
    },
  },
});

// Font CSS is fetched without blocking the storefront. Apply it when available;
// system fallbacks keep browsing usable if the external font host is slow.
const fonts = document.getElementById("amperaa-fonts");
if (fonts) {
  const activate = () => { fonts.media = "all"; };
  fonts.addEventListener("load", activate, { once: true });
  if (fonts.sheet) activate();
}

const root = ReactDOM.createRoot(document.getElementById("root"));
migrateGuestStorage();
installMutationInvalidation(queryClient);
root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
