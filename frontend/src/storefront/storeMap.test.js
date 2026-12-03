import { storeMap } from "./storeMap";

test("uses the saved branch Maps query instead of a combined multi-branch address", () => {
  const maps_url = "https://www.google.com/maps/search/?api=1&query=Aarav+Clinic+SNS+Business+Park+Vesu+Surat";
  const map = storeMap({ maps_url, address: "Vesu branch and Nanpura branch" });
  expect(new URL(map.src).searchParams.get("q")).toBe("Aarav Clinic SNS Business Park Vesu Surat");
  expect(new URL(map.src).searchParams.get("output")).toBe("embed");
  expect(map.directions).toBe(maps_url);
});

test("supports exact place coordinates, address fallback and a Google embed override", () => {
  const map = storeMap({ maps_url: "https://www.google.com/maps/place/Clinic/@21,73,14z/data=!3d21.123!4d72.456" });
  expect(new URL(map.src).searchParams.get("q")).toBe("21.123,72.456");
  expect(new URL(storeMap({ address: "Surat & Co, India" }).src).searchParams.get("q")).toBe("Surat & Co, India");
  const embed = "https://www.google.com/maps/embed?pb=exact-branch";
  expect(storeMap({ map_embed_url: embed, address: "fallback" }).src).toBe(embed);
  expect(storeMap({ map_embed_url: "https://example.com/maps/embed" }).src).toBe("");
  expect(storeMap({}).src).toBe("");
});
