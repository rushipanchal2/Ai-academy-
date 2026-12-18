import type { Rendered } from "../templates.js";
import type { Provider } from "./types.js";

/**
 * WhatsApp Business (Cloud API) stub. Real sends need an approved template per
 * message category; wire this when the WABA + templates exist.
 */
export class WhatsAppStub implements Provider {
  async send(to: string, msg: Rendered) {
    console.log(JSON.stringify({ level: "info", msg: "whatsapp (stub)", to, preview: msg.text.slice(0, 80) }));
    return { id: `wa-stub-${Date.now()}` };
  }
}
