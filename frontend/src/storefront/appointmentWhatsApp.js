export const DEFAULT_APPOINTMENT_MESSAGE = "Hello {store}, I would like to request an appointment.\nName: {name}\nPhone: {phone}\nService: {service}\nPreferred date and time: {datetime}\nNotes: {notes}";

export function appointmentWhatsAppUrl(store, form) {
  const number = (store.whatsapp || "").replace(/\D/g, "");
  if (!store.booking_whatsapp_enabled || number.length < 7 || number.length > 15) return null;
  const template = store.booking_whatsapp_message || DEFAULT_APPOINTMENT_MESSAGE;
  const values = { store: store.name, name: form.name, phone: form.phone, service: form.service,
    datetime: form.preferred_at.replace("T", " "), notes: form.notes || "None" };
  let message = template.replace(/\{(store|name|phone|service|datetime|notes)\}/g, (_, key) => values[key] || "");
  for (const [key, value] of Object.entries(values)) {
    if (!template.includes(`{${key}}`)) message += `\n${key}: ${value || ""}`;
  }
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
