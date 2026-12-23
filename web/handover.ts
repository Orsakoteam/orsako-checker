// The app moved from orsako.com/app to app.orsako.com, and browsers keep storage per address.
// The new app loads this page in a hidden frame once, and gets what this browser kept under the old one.
const APP = "https://app.orsako.com";

/** Messages would come twice if both addresses had them on, so the old ones stop here. */
async function stopMessages(): Promise<boolean> {
  const old = await (await navigator.serviceWorker?.getRegistration("/"))?.pushManager?.getSubscription();
  if (!old) return false;
  await fetch("/api/notify/off", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address: old.endpoint }) }).catch(() => undefined);
  return old.unsubscribe();
}

if (parent !== window) {
  const read = (key: string) => localStorage.getItem(key);
  const reasons = read("orsako.reasons.v1"), rents = read("orsako.rent.v1");
  const messages = await stopMessages().catch(() => false);
  // The browser delivers this only when the page around the frame is the app.
  parent.postMessage({ orsako: "handover", reasons, rents, messages }, APP);
}
