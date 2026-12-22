/**
 * Envoi SMS — Évolution 4.
 * Interface unique : le provider réel (Twilio, Orange SMS API, agrégateur
 * local…) se branche en implémentant SmsSender et en définissant SMS_PROVIDER.
 * Par défaut : mock qui journalise le code (et l'écho en dev uniquement).
 */

export interface SmsSender {
  readonly name: string;
  /** Envoie le SMS ; résout avec un identifiant de message. */
  send(phone: string, body: string): Promise<string>;
}

class MockSmsSender implements SmsSender {
  readonly name = 'mock';

  async send(phone: string, body: string): Promise<string> {
    const ref = `mock-${Date.now().toString(36)}`;
    console.info(`[sms:mock] → ${phone} :: ${body} (ref ${ref})`);
    return ref;
  }
}

class TwilioSmsSender implements SmsSender {
  readonly name = 'twilio';

  async send(phone: string, body: string): Promise<string> {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
    const from = process.env.TWILIO_FROM?.trim();
    if (!accountSid || !authToken || !from) {
      throw new Error('Twilio mal configuré (TWILIO_ACCOUNT_SID/AUTH_TOKEN/FROM).');
    }
    const params = new URLSearchParams({ To: phone, From: from, Body: body });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      }
    );
    if (!res.ok) {
      throw new Error(`Twilio a répondu ${res.status}.`);
    }
    const json = (await res.json()) as { sid: string };
    return json.sid;
  }
}

let cached: SmsSender | null = null;

export function getSmsSender(): SmsSender {
  if (cached) return cached;
  const provider = process.env.SMS_PROVIDER?.trim().toLowerCase();
  cached = provider === 'twilio' ? new TwilioSmsSender() : new MockSmsSender();
  return cached;
}

/** Le code peut-il être renvoyé au client ? Uniquement en démo/dev explicite. */
export function otpDevEchoAllowed(): boolean {
  const provider = process.env.SMS_PROVIDER?.trim().toLowerCase();
  return provider === 'mock' && process.env.NODE_ENV !== 'production';
}
