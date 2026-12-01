import { primaryAction } from "./primaryAction";
test("existing stores keep their appointment action",()=>{
  expect(primaryAction({features:{bookings:true}},"Request an appointment")).toEqual({action:"appointment",label:"Request an appointment",href:null,enabled:true});
});
test("call now opens the store phone in the dial pad",()=>{
  expect(primaryAction({primary_action:"call",phone:"+91 98765 43210"},"Book")).toMatchObject({label:"Call now",href:"tel:+919876543210",enabled:true});
});
test("store labels and WhatsApp messages are customizable",()=>{
  const action=primaryAction({primary_action:"message",primary_action_label:"Talk to our team",whatsapp:"+91 98765 43210",primary_action_message:"Hello & welcome"},"Book");
  expect(action.label).toBe("Talk to our team");
  expect(action.href).toBe("https://wa.me/919876543210?text=Hello%20%26%20welcome");
});
test("contact actions with missing numbers stay hidden",()=>{
  expect(primaryAction({primary_action:"call"},"Book").enabled).toBe(false);
  expect(primaryAction({primary_action:"message"},"Book").enabled).toBe(false);
});
