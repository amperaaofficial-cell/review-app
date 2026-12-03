// Built-in industry labels complement each existing review_topics.labels map.
// Custom database labels take precedence; template tags and topic keys never change.
export const REVIEW_TAG_LABELS = {
  haircut: { en: "Haircut", hi: "हेयरकट", gu: "હેરકટ" },
  staff: { en: "Staff", hi: "स्टाफ", gu: "સ્ટાફ" },
  styling: { en: "Styling", hi: "स्टाइलिंग", gu: "સ્ટાઇલિંગ" },
  cleanliness: { en: "Cleanliness", hi: "साफ-सफाई", gu: "સ્વચ્છતા" },
  waiting_time: { en: "Waiting Time", hi: "प्रतीक्षा समय", gu: "રાહ જોવાનો સમય" },
  value: { en: "Value", hi: "मूल्य", gu: "કિંમત" },
  consultation: { en: "Consultation", hi: "परामर्श", gu: "પરામર્શ" },
  comfort: { en: "Comfort", hi: "आराम", gu: "આરામ" },
  food_quality: { en: "Food Quality", hi: "खाने की गुणवत्ता", gu: "ખોરાકની ગુણવત્તા" },
  taste: { en: "Taste", hi: "स्वाद", gu: "સ્વાદ" },
  hygiene: { en: "Hygiene", hi: "स्वच्छता", gu: "સ્વચ્છતા" },
  ambience: { en: "Ambience", hi: "माहौल", gu: "વાતાવરણ" },
  service: { en: "Service", hi: "सेवा", gu: "સેવા" },
  pricing: { en: "Pricing", hi: "कीमत", gu: "કિંમત" },
  price: { en: "Price", hi: "कीमत", gu: "કિંમત" },
  communication: { en: "Communication", hi: "बातचीत", gu: "વાતચીત" },
  facilities: { en: "Facilities", hi: "सुविधाएँ", gu: "સુવિધાઓ" },
  product_quality: { en: "Product Quality", hi: "उत्पाद की गुणवत्ता", gu: "ઉત્પાદની ગુણવત્તા" },
  collection: { en: "Collection", hi: "कलेक्शन", gu: "કલેક્શન" },
  general: { en: "General", hi: "सामान्य", gu: "સામાન્ય" },
};

const normalizeTopic = (value) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
export const reviewTopicKey = (topic) => normalizeTopic(topic.key);

export function availableReviewTopics(topics, rating) {
  const seen = new Set();
  return topics.filter((topic) => {
    if (topic.active === false || (topic.ratings?.length && !topic.ratings.includes(rating))) return false;
    const label = normalizeTopic(topic.labels?.en || topic.key);
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
}

export function reviewTagLabel(topic, language) {
  const key = reviewTopicKey(topic);
  return topic.labels?.[language] || REVIEW_TAG_LABELS[key]?.[language] || topic.labels?.en ||
    REVIEW_TAG_LABELS[key]?.en || key.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
