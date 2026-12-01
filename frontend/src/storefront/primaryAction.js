export function primaryAction(store, appointmentLabel) {
  const action = store.primary_action || "appointment";
  const label = store.primary_action_label?.trim() || ({ call: "Call now", message: "Send message", appointment: appointmentLabel })[action] || appointmentLabel;
  const phone = (store.phone || "").replace(/[^+0-9]/g, "");
  const whatsapp = (store.whatsapp || "").replace(/\D/g, "");
  const href = action === "call" ? `tel:${phone}` : action === "message"
    ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(store.primary_action_message || `Hello ${store.name}, I would like to get in touch.`)}` : null;
  const enabled = action === "call" ? phone.replace(/\D/g, "").length >= 7 : action === "message" ? whatsapp.length >= 7 : !!store.features?.bookings;
  return { action, label, href, enabled };
}
