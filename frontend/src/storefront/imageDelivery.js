export function imageDelivery(image, fallback) {
  const src = image?.url || fallback;
  if (!src) return {};
  const width = Number(image?.width);
  return {
    src,
    ...(image?.thumb_url && width > 400 ? {
      srcSet: `${image.thumb_url} 400w, ${src} ${width}w`,
      sizes: "(max-width: 640px) 50vw, 240px",
    } : {}),
  };
}
