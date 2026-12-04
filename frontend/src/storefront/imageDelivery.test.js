import { imageDelivery } from "./imageDelivery";

test("responsive variants use actual uploaded image metadata", () => {
  expect(imageDelivery({ url: "/full.webp", thumb_url: "/thumb.webp", width: 1600 })).toEqual({
    src: "/full.webp", srcSet: "/thumb.webp 400w, /full.webp 1600w", sizes: "(max-width: 640px) 50vw, 240px",
  });
  expect(imageDelivery(null, "https://legacy.test/image.jpg")).toEqual({ src: "https://legacy.test/image.jpg" });
  expect(imageDelivery({ url: "/small.webp", width: 100, thumb_url: "/small-thumb.webp" })).toEqual({ src: "/small.webp" });
});
