/** Phone alerts via ntfy (same topic as CI). Best effort: an alert failure never fails a job. */
export type Alerter = (title: string, message: string, priority?: "default" | "high") => Promise<void>;

export function ntfyAlerter(topicUrl: string | undefined, fetchImpl: typeof fetch = fetch): Alerter {
  // Dedupe identical alerts for an hour so a broken feed doesn't page every 30 minutes.
  const sent = new Map<string, number>();
  return async (title, message, priority = "default") => {
    const key = `${title}|${message}`;
    const last = sent.get(key);
    if (last && Date.now() - last < 60 * 60_000) return;
    sent.set(key, Date.now());
    console.log(JSON.stringify({ level: "warn", msg: "alert", title, message }));
    if (!topicUrl) return;
    try {
      await fetchImpl(topicUrl, {
        method: "POST",
        headers: { title: `[agents] ${title}`.slice(0, 200), priority, tags: "robot" },
        body: message.slice(0, 2000),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "ntfy", err: String(e) }));
    }
  };
}
