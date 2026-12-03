// English / Hindi for the main strings. Medicine names, sources and numbers stay as printed.
import { useEffect, useState } from "react";

export type Lang = "en" | "hi";
const EN = {
  tagline: "Find your medicine, near you, right now.",
  sub: "Pharmacies that are open answer live. See the official price and the nearest Jan Aushadhi Kendra.",
  medicine: "Medicine", medicinePh: "Medicine name, e.g. Dolo 650", pincode: "Pincode", search: "Search", nearMe: "Near me", locating: "Locating…",
  recent: "Recent", tryThese: "Try", demoBanner: "Demo mode: pharmacies, Kendras marked (demo) and their replies are simulated. Prices are real, from official lists.",
  whichOne: "Which one exactly?", whichOneSub: "Strength and form matter, so we never pick for you.",
  notFound: "We don't know this medicine yet", notFoundSub: "Check the spelling or try the salt name (e.g. paracetamol). We never guess a medicine.",
  price: "What it should cost", generic: "Jan Aushadhi generic", ceiling: "Legal maximum (NPPA)", quoted: "Pharmacists quoted", perUnit: "per unit",
  noPrice: "No official price data for this exact product yet.", sameComposition: "Same composition", askAbout: "Ask about",
  whereToGet: "Where to get it", pharmacies: "Pharmacies", kendras: "Jan Aushadhi Kendras", kendrasShort: "Kendras", online: "Online",
  openNow: "Open now", allDay: "24×7", within: "Within", addLocation: "Add your pincode or tap Near me to see pharmacies around you.",
  askPharmacies: "Ask pharmacies now", asking: "Asking…", liveTitle: "Live request", checking: "Checking", answered: "answered",
  available: "Available", byTomorrow: "By tomorrow", otherBrand: "Other brand", notAvailable: "Not available", waiting: "Checking…",
  reserve: "Reserve", reserving: "Reserving…", pickupCode: "Pickup code", directions: "Directions", call: "Call", cancel: "Cancel", cancelReservation: "Cancel reservation",
  setAside: "Set aside", ready: "Ready", collected: "Collected", heldUntil: "Held until", payAtCounter: "Pay at the counter.", bringRx: "Bring your prescription.",
  nobodyHas: "Nobody nearby has it right now. Try the Kendras or Online tabs.", expired: "This request expired. Search again for fresh answers.",
  cancelled: "Request cancelled.", retry: "Try again", offline: "You're offline. Showing what we already have.", rateLimited: "Too many requests from this connection. Wait a minute and try again.",
  mapOffline: "Map tiles offline: pins still show positions", emergency: "Emergency: call 112 or 108.", notAdvice: "MediFast doesn't sell medicines and isn't medical advice.",
  via: "via", simulated: "simulated", web: "web console", telegram: "Telegram", front: "Front", back: "Back", illustration: "Illustration, not the actual pack",
  noPharmacies: "No participating pharmacy is open here right now.", stockUnknown: "On the map · stock unknown",
  theme: "Theme", language: "हिन्दी", openInTelegram: "Open in Telegram", pharmacistConsole: "Pharmacist console", demo: "Demo",
};
type Dict = typeof EN;
const HI: Dict = {
  tagline: "अपनी दवा अभी, अपने पास खोजें।",
  sub: "खुली फ़ार्मेसियाँ तुरंत जवाब देती हैं। सरकारी दाम और नज़दीकी जन औषधि केंद्र देखें।",
  medicine: "दवा", medicinePh: "दवा का नाम, जैसे Dolo 650", pincode: "पिनकोड", search: "खोजें", nearMe: "मेरे पास", locating: "लोकेशन ढूँढ रहे हैं…",
  recent: "हाल की खोज", tryThese: "आज़माएँ", demoBanner: "डेमो मोड: (demo) वाली फ़ार्मेसियाँ, केंद्र और उनके जवाब नकली हैं। दाम असली हैं, सरकारी सूचियों से।",
  whichOne: "ठीक कौन-सी?", whichOneSub: "ताक़त और रूप मायने रखते हैं, इसलिए हम अंदाज़ा नहीं लगाते।",
  notFound: "यह दवा अभी हमारी सूची में नहीं है", notFoundSub: "वर्तनी जाँचें या साल्ट का नाम लिखें (जैसे paracetamol)। हम कभी अंदाज़ा नहीं लगाते।",
  price: "इसका सही दाम", generic: "जन औषधि जेनेरिक", ceiling: "क़ानूनी अधिकतम (NPPA)", quoted: "फ़ार्मासिस्ट के बताए दाम", perUnit: "प्रति यूनिट",
  noPrice: "इस दवा का सरकारी दाम अभी उपलब्ध नहीं है।", sameComposition: "वही साल्ट", askAbout: "पूछें",
  whereToGet: "कहाँ मिलेगी", pharmacies: "फ़ार्मेसी", kendras: "जन औषधि केंद्र", kendrasShort: "जन औषधि", online: "ऑनलाइन",
  openNow: "अभी खुली", allDay: "24×7", within: "दूरी", addLocation: "आसपास की फ़ार्मेसी देखने के लिए पिनकोड लिखें या 'मेरे पास' दबाएँ।",
  askPharmacies: "फ़ार्मेसियों से पूछें", asking: "पूछ रहे हैं…", liveTitle: "लाइव अनुरोध", checking: "जाँच रहे हैं", answered: "ने जवाब दिया",
  available: "उपलब्ध", byTomorrow: "कल तक", otherBrand: "दूसरा ब्रांड", notAvailable: "उपलब्ध नहीं", waiting: "जाँच रहे हैं…",
  reserve: "रिज़र्व करें", reserving: "रिज़र्व हो रहा है…", pickupCode: "पिकअप कोड", directions: "रास्ता", call: "कॉल", cancel: "रद्द करें", cancelReservation: "रिज़र्वेशन रद्द करें",
  setAside: "अलग रखी", ready: "तैयार", collected: "ले ली", heldUntil: "तक रखी है", payAtCounter: "भुगतान काउंटर पर।", bringRx: "पर्चा साथ लाएँ।",
  nobodyHas: "अभी पास में किसी के पास नहीं है। केंद्र या ऑनलाइन टैब देखें।", expired: "यह अनुरोध समाप्त हो गया। नए जवाबों के लिए फिर खोजें।",
  cancelled: "अनुरोध रद्द हुआ।", retry: "फिर कोशिश करें", offline: "आप ऑफ़लाइन हैं। जो पहले से है वही दिख रहा है।", rateLimited: "बहुत सारे अनुरोध। एक मिनट रुककर फिर कोशिश करें।",
  mapOffline: "नक्शा ऑफ़लाइन: पिन फिर भी सही जगह दिखते हैं", emergency: "आपातकाल: 112 या 108 पर कॉल करें।", notAdvice: "MediFast दवा नहीं बेचता और यह चिकित्सा सलाह नहीं है।",
  via: "द्वारा", simulated: "सिम्युलेटेड", web: "वेब कंसोल", telegram: "टेलीग्राम", front: "आगे", back: "पीछे", illustration: "चित्र, असली पैक नहीं",
  noPharmacies: "अभी यहाँ कोई भागीदार फ़ार्मेसी खुली नहीं है।", stockUnknown: "नक्शे पर · स्टॉक अज्ञात",
  theme: "थीम", language: "English", openInTelegram: "टेलीग्राम में खोलें", pharmacistConsole: "फ़ार्मासिस्ट कंसोल", demo: "डेमो",
};
export type Key = keyof Dict;
const LANG_KEY = "medifast.lang";
const listeners = new Set<(l: Lang) => void>();
let current: Lang = (() => { try { return (localStorage.getItem(LANG_KEY) as Lang) || "en"; } catch { return "en"; } })();

export function setLang(l: Lang) {
  current = l;
  try { localStorage.setItem(LANG_KEY, l); } catch {}
  document.documentElement.lang = l;
  listeners.forEach((f) => f(l));
}
export function useT() {
  const [lang, set] = useState<Lang>(current);
  useEffect(() => { listeners.add(set); document.documentElement.lang = current; return () => { listeners.delete(set); }; }, []);
  const t = (k: Key) => (lang === "hi" ? HI : EN)[k];
  return { t, lang, toggle: () => setLang(lang === "en" ? "hi" : "en") };
}
