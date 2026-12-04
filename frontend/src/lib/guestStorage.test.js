import { migrateGuestStorage } from "./guestStorage";

test("legacy guest PII and ticket capabilities move out of persistent storage", () => {
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("amp_contact_store_guest", JSON.stringify({ name: "Guest" }));
  localStorage.setItem("amp_tickets", JSON.stringify({ old: "guest-capability", current: "older-value" }));
  sessionStorage.setItem("amp_tickets", JSON.stringify({ current: "newer-value" }));
  localStorage.setItem("amp_recent_store", '["public-item-id"]');
  migrateGuestStorage();
  expect(localStorage.getItem("amp_contact_store_guest")).toBeNull();
  expect(localStorage.getItem("amp_tickets")).toBeNull();
  expect(JSON.parse(sessionStorage.getItem("amp_tickets"))).toEqual({ old: "guest-capability", current: "newer-value" });
  expect(JSON.parse(sessionStorage.getItem("amp_contact_store_guest"))).toEqual({ name: "Guest" });
  expect(localStorage.getItem("amp_recent_store")).toBe('["public-item-id"]');
  migrateGuestStorage();
  expect(JSON.parse(sessionStorage.getItem("amp_tickets")).current).toBe("newer-value");
  localStorage.clear(); sessionStorage.clear();
});
