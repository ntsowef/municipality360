import { Client as SshClient, type SFTPWrapper } from 'ssh2';

import { ConnectorError } from '../errors.js';

export interface SftpRemoteFileEntry {
  filename: string;
  size: number;
  modifyTimeMs: number;
}

export interface SftpTransport {
  connect(opts: { host: string; port: number; username: string; credential: string }): Promise<void>;
  listFiles(remoteDirectory: string): Promise<SftpRemoteFileEntry[]>;
  readFile(remotePath: string): Promise<Buffer>;
  renameFile(fromPath: string, toPath: string): Promise<void>;
  close(): Promise<void>;
}

export type SftpTransportFactory = () => SftpTransport;

/**
 * Default ssh2-backed SFTP transport adapter (pure-JS crypto via ssh2@1.17.0, zero native build scripts).
 */
export class Ssh2SftpTransport implements SftpTransport {
  private client: SshClient | null = null;
  private sftp: SFTPWrapper | null = null;

  async connect(opts: { host: string; port: number; username: string; credential: string }): Promise<void> {
    const client = new SshClient();
    const isPrivateKey = opts.credential.includes('BEGIN ') && opts.credential.includes('PRIVATE KEY');

    await new Promise<void>((resolve, reject) => {
      client
        .once('ready', () => {
          client.sftp((err, sftp) => {
            if (err) {
              client.end();
              reject(err);
              return;
            }
            this.client = client;
            this.sftp = sftp;
            resolve();
          });
        })
        .once('error', (err) => {
          reject(err);
        })
        .connect({
          host: opts.host,
          port: opts.port,
          username: opts.username,
          ...(isPrivateKey ? { privateKey: opts.credential } : { password: opts.credential }),
          readyTimeout: 15_000,
        });
    });
  }

  async listFiles(remoteDirectory: string): Promise<SftpRemoteFileEntry[]> {
    if (!this.sftp)
      throw new ConnectorError('UPSTREAM_UNAVAILABLE', 'SFTP session not connected.', { retryable: true });
    const sftp = this.sftp;
    return new Promise((resolve, reject) => {
      sftp.readdir(remoteDirectory, (err, list) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(
          list
            .filter((item) => !item.longname.startsWith('d'))
            .map((item) => ({
              filename: item.filename,
              size: item.attrs.size,
              modifyTimeMs: item.attrs.mtime * 1000,
            })),
        );
      });
    });
  }

  async readFile(remotePath: string): Promise<Buffer> {
    if (!this.sftp)
      throw new ConnectorError('UPSTREAM_UNAVAILABLE', 'SFTP session not connected.', { retryable: true });
    const sftp = this.sftp;
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = sftp.createReadStream(remotePath);
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.once('error', reject);
      stream.once('end', () => {
        resolve(Buffer.concat(chunks));
      });
    });
  }

  async renameFile(fromPath: string, toPath: string): Promise<void> {
    if (!this.sftp)
      throw new ConnectorError('UPSTREAM_UNAVAILABLE', 'SFTP session not connected.', { retryable: true });
    const sftp = this.sftp;
    return new Promise((resolve, reject) => {
      sftp.rename(fromPath, toPath, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  close(): Promise<void> {
    if (this.client) {
      this.client.end();
      this.client = null;
      this.sftp = null;
    }
    return Promise.resolve();
  }
}
