import { appointmentWhatsAppUrl, DEFAULT_APPOINTMENT_MESSAGE } from "./appointmentWhatsApp";
const details = {name:"Asha",phone:"9876543210",service:"Consultation",preferred_at:"2026-12-05T10:30",notes:"Follow-up & advice"};
test("WhatsApp settings default to in-app booking",()=>{
  expect(appointmentWhatsAppUrl({whatsapp:"+919876543210"}, details)).toBeNull();
  expect(appointmentWhatsAppUrl({booking_whatsapp_enabled:true}, details)).toBeNull();
});
test("WhatsApp links include all booking details and the configured message",()=>{
  const url = new URL(appointmentWhatsAppUrl({name:"Clinic",booking_whatsapp_enabled:true,whatsapp:"+91 98765 43210",booking_whatsapp_message:"Hi {store}, appointment for {name}"}, details));
  expect(url.pathname).toBe("/919876543210");
  const message = url.searchParams.get("text");
  for(const value of ["Clinic",...Object.values({...details,preferred_at:details.preferred_at.slice(0,10)})]) expect(message).toContain(value);
  expect(message).not.toContain("{store}");
});
test("default template includes appointment placeholders",()=>{
  expect(DEFAULT_APPOINTMENT_MESSAGE).toContain("{service}");
});

test("legacy datetime placeholders contain only the selected date",()=>{
 const url=new URL(appointmentWhatsAppUrl({name:"Clinic",booking_whatsapp_enabled:true,whatsapp:"+919876543210",booking_whatsapp_message:"Preferred date and time: {datetime}"},details));
 expect(url.searchParams.get("text")).toContain("Preferred date: 2026-12-05");
 expect(url.searchParams.get("text")).not.toContain("10:30");
});
