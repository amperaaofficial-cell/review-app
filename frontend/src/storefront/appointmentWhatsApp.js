export const DEFAULT_APPOINTMENT_MESSAGE = "Hello {store}, I would like to request an appointment.\nName: {name}\nPhone: {phone}\nService: {service}\nPreferred date: {date}\nNotes: {notes}";

export function appointmentWhatsAppUrl(store, form) {
  const number = (store.whatsapp || "").replace(/\D/g, "");
  if (!store.booking_whatsapp_enabled || number.length < 7 || number.length > 15) return null;
  const template = (store.booking_whatsapp_message || DEFAULT_APPOINTMENT_MESSAGE).replace(/Preferred date and time/gi, "Preferred date");
  const values = { store: store.name, name: form.name, phone: form.phone, service: form.service,
    date: form.preferred_at.slice(0, 10), notes: form.notes || "None" };
  let message = template.replace(/\{(store|name|phone|service|date|datetime|notes)\}/g, (_, key) => values[key === "datetime" ? "date" : key] || "");
  for (const [key, value] of Object.entries(values)) {
    if (!template.includes(`{${key}}`) && !(key === "date" && template.includes("{datetime}"))) message += `\n${key}: ${value || ""}`;
  }
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}
