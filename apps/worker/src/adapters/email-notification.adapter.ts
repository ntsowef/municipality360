import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';

export const EMAIL_NOTIFICATION_ADAPTER = Symbol('EMAIL_NOTIFICATION_ADAPTER');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  correlationId: string;
}

export interface EmailSendResult {
  accepted: boolean;
  messageId: string;
  adapter: 'smtp' | 'noop';
}

export interface EmailNotificationAdapter {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

/**
 * No-op email adapter used in tests or when SMTP delivery is disabled.
 * Never logs personal email addresses or message contents.
 */
export class NoopEmailAdapter implements EmailNotificationAdapter {
  send(message: EmailMessage): Promise<EmailSendResult> {
    return Promise.resolve({
      accepted: true,
      messageId: `noop-${message.correlationId}-${randomUUID().slice(0, 8)}`,
      adapter: 'noop',
    });
  }
}

function sanitiseHeaderValue(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Minimal zero-dependency RFC 5321 SMTP client for Mailpit (local dev) and internal SMTP relays.
 * Never records credentials, recipient addresses, or bodies in application logs.
 */
export class SmtpEmailAdapter implements EmailNotificationAdapter {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly from: string,
    private readonly timeoutMs = 5_000,
  ) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const messageId = `<${randomUUID()}@municipal360.local>`;
    const safeTo = sanitiseHeaderValue(message.to);
    const safeFrom = sanitiseHeaderValue(this.from);
    const safeSubject = sanitiseHeaderValue(message.subject);
    const bodyLines = message.text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');

    const rawData = [
      `Message-ID: ${messageId}`,
      `From: ${safeFrom}`,
      `To: ${safeTo}`,
      `Subject: ${safeSubject}`,
      `X-Correlation-Id: ${sanitiseHeaderValue(message.correlationId)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      bodyLines,
      '.',
    ].join('\r\n');

    await this.runSmtpDialogue([
      `EHLO municipal360.local`,
      `MAIL FROM:<${safeFrom}>`,
      `RCPT TO:<${safeTo}>`,
      'DATA',
      rawData,
      'QUIT',
    ]);

    return { accepted: true, messageId, adapter: 'smtp' };
  }

  private runSmtpDialogue(commands: readonly string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = createConnection({ host: this.host, port: this.port });
      socket.setTimeout(this.timeoutMs);

      let step = -1; // -1 awaits initial 220 banner
      let buffer = '';

      const fail = (err: Error) => {
        socket.destroy();
        reject(err);
      };

      socket.on('timeout', () => {
        fail(new Error(`SMTP connection to ${this.host}:${this.port} timed out.`));
      });
      socket.on('error', (err) => {
        fail(err);
      });

      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split('\r\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line) continue;
          // Multi-line SMTP reply continues while 4th char is '-' (e.g. 250-PIPELINING).
          if (line.length >= 4 && line[3] === '-') continue;

          const code = Number.parseInt(line.slice(0, 3), 10);
          if (Number.isNaN(code) || code >= 400) {
            fail(new Error(`SMTP relay rejected command with status ${code || 'unknown'}.`));
            return;
          }

          step += 1;
          if (step >= commands.length) {
            socket.end();
            resolve();
            return;
          }
          socket.write(`${commands[step]}\r\n`);
        }
      });
    });
  }
}
