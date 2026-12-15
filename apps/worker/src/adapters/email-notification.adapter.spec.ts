import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';

import { NoopEmailAdapter, SmtpEmailAdapter } from './email-notification.adapter';

describe('EmailNotificationAdapter', () => {
  it('returns accepted receipt from NoopEmailAdapter without external IO', async () => {
    const adapter = new NoopEmailAdapter();
    const res = await adapter.send({
      to: 'demo-a-admin@synthetic.m360.invalid',
      subject: 'Test',
      text: 'Body',
      correlationId: 'corr-noop-1',
    });
    expect(res.accepted).toBe(true);
    expect(res.adapter).toBe('noop');
  });

  it('delivers an RFC 5321 SMTP email dialogue cleanly to a local SMTP server (Mailpit compatible)', async () => {
    const receivedCommands: string[] = [];
    const server = createServer((socket) => {
      let inData = false;
      socket.write('220 mailpit.local ESMTP ready\r\n');
      socket.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        if (inData) {
          if (text.includes('\r\n.\r\n')) {
            inData = false;
            socket.write('250 2.0.0 OK queued\r\n');
          }
          return;
        }
        for (const line of text.split('\r\n').filter(Boolean)) {
          receivedCommands.push(line.split(' ')[0] ?? '');
          if (line.startsWith('EHLO')) socket.write('250-mailpit.local\r\n250 OK\r\n');
          else if (line.startsWith('MAIL') || line.startsWith('RCPT')) socket.write('250 OK\r\n');
          else if (line === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (line === 'QUIT') {
            socket.write('221 Bye\r\n');
            socket.end();
          }
        }
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;

    try {
      const adapter = new SmtpEmailAdapter('127.0.0.1', port, 'noreply@municipal360.invalid');
      const res = await adapter.send({
        to: 'demo-a@synthetic.m360.invalid',
        subject: 'Assurance Notice',
        text: 'Synthetic notification body.',
        correlationId: 'corr-smtp-1',
      });
      expect(res.accepted).toBe(true);
      expect(res.adapter).toBe('smtp');
      expect(receivedCommands).toEqual(['EHLO', 'MAIL', 'RCPT', 'DATA', 'QUIT']);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
});
