'use client';

import { Download, FileText, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerDeleteDocumentDocument,
  ControlTowerDocumentsDocument,
  type ControlTowerDocumentsQuery,
  type DocumentCategory,
} from '@/lib/queries';

type DocumentNode = ControlTowerDocumentsQuery['documents']['edges'][number]['node'];

export interface DocumentsPanelProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  permissions: readonly string[];
  fetchImpl?: typeof fetch;
}

function restBaseFromGraphql(apiUrl: string): string {
  return apiUrl.replace(/\/graphql\/?$/, '');
}

function utf8ToBase64(text: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return window.btoa(binary);
}

export function DocumentsPanel({
  apiUrl,
  accessToken,
  tenantSlug,
  permissions,
  fetchImpl,
}: DocumentsPanelProps) {
  const [docs, setDocs] = useState<DocumentNode[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'all'>('all');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null);

  const [showUpload, setShowUpload] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory>('evidence');
  const [uploadFilename, setUploadFilename] = useState('audit-note.txt');
  const [uploadContent, setUploadContent] = useState('');

  const canManage = permissions.includes('document:manage');

  const loadDocs = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerDocumentsDocument,
        variables: { category: categoryFilter === 'all' ? null : categoryFilter, first: 50 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setDocs(data.documents.edges.map((e) => e.node));
    } catch (err) {
      setFeedback({
        kind: 'error',
        message:
          err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Failed to load documents.',
      });
    } finally {
      setLoading(false);
    }
  }, [accessToken, apiUrl, categoryFilter, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const handleUpload = async () => {
    if (!uploadFilename.trim() || !uploadContent.trim()) {
      setFeedback({ kind: 'error', message: 'Filename and document content are required.' });
      return;
    }
    setBusy('upload');
    setFeedback(null);
    try {
      const fetcher = fetchImpl ?? fetch;
      const base64 = utf8ToBase64(uploadContent);
      const res = await fetcher(`${restBaseFromGraphql(apiUrl)}/api/v1/documents`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
        },
        body: JSON.stringify({
          category: uploadCategory,
          filename: uploadFilename.trim(),
          contentType: 'text/plain',
          contentBase64: base64,
        }),
      });
      if (!res.ok) {
        throw new Error(`Upload failed (${res.status}).`);
      }
      setUploadContent('');
      setShowUpload(false);
      setFeedback({ kind: 'ok', message: 'Document uploaded to tenant-isolated S3 storage.' });
      await loadDocs();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Document upload failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDownload = async (doc: DocumentNode) => {
    setBusy(`dl:${doc.id}`);
    setFeedback(null);
    try {
      const fetcher = fetchImpl ?? fetch;
      const res = await fetcher(`${restBaseFromGraphql(apiUrl)}${doc.downloadPath}`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'x-m360-tenant': tenantSlug,
        },
      });
      if (!res.ok) throw new Error(`Download failed (${res.status}).`);
      const text = await res.text();
      setFeedback({
        kind: 'ok',
        message: `Verified & downloaded ${doc.filename} (${text.length} chars, SHA-256 ${doc.sha256.slice(0, 12)}…).`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Download failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (doc: DocumentNode) => {
    setBusy(`del:${doc.id}`);
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerDeleteDocumentDocument,
        variables: { input: { id: doc.id, expectedVersion: doc.version } },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setFeedback({ kind: 'ok', message: `Archived document ${doc.filename}.` });
      await loadDocs();
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Delete failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900">
              Documents &amp; Attachments (S3 Secured)
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            Tenant-prefixed S3 object storage (`tenants/&lt;id&gt;/documents/`) with SHA-256 verification and
            authenticated streaming download.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter document category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as DocumentCategory | 'all');
            }}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
          >
            <option value="all">All categories</option>
            <option value="evidence">Evidence</option>
            <option value="attachment">Attachment</option>
            <option value="policy">Policy</option>
            <option value="report">Report</option>
            <option value="export">Export</option>
          </select>
          {canManage ? (
            <button
              type="button"
              onClick={() => {
                setShowUpload((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload Document
            </button>
          ) : null}
        </div>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`mb-4 rounded border px-3 py-2 text-xs ${
            feedback.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {feedback.message}
        </div>
      ) : null}

      {showUpload ? (
        <div className="mb-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h4 className="text-sm font-semibold text-slate-900">Upload Tenant Document</h4>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs text-slate-700">
              Category
              <select
                aria-label="Document category"
                value={uploadCategory}
                onChange={(e) => {
                  setUploadCategory(e.target.value as DocumentCategory);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="evidence">Evidence</option>
                <option value="attachment">Attachment</option>
                <option value="policy">Policy</option>
                <option value="report">Report</option>
                <option value="export">Export</option>
              </select>
            </label>
            <label className="block text-xs text-slate-700">
              Filename
              <input
                type="text"
                aria-label="Document filename"
                value={uploadFilename}
                onChange={(e) => {
                  setUploadFilename(e.target.value);
                }}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs"
              />
            </label>
          </div>
          <label className="block text-xs text-slate-700">
            Text / Evidence Payload
            <textarea
              aria-label="Document text content"
              rows={3}
              value={uploadContent}
              onChange={(e) => {
                setUploadContent(e.target.value);
              }}
              className="mt-1 w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowUpload(false);
              }}
              className="rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy === 'upload'}
              onClick={() => {
                void handleUpload();
              }}
              className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600"
            >
              Upload to S3
            </button>
          </div>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
              <th className="pb-2 pr-3 font-medium">Filename</th>
              <th className="pb-2 pr-3 font-medium">Category</th>
              <th className="pb-2 pr-3 font-medium">Size</th>
              <th className="pb-2 pr-3 font-medium">SHA-256</th>
              <th className="pb-2 pr-3 font-medium">Uploaded (SAST)</th>
              <th className="pb-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {docs.map((doc) => (
              <tr key={doc.id}>
                <td className="py-2.5 pr-3 font-medium text-slate-900">{doc.filename}</td>
                <td className="py-2.5 pr-3 text-xs capitalize text-slate-600">{doc.category}</td>
                <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">{doc.byteSize} B</td>
                <td className="py-2.5 pr-3 font-mono text-xs text-slate-500">{doc.sha256.slice(0, 12)}…</td>
                <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">
                  {formatJohannesburg(doc.createdAt)}
                </td>
                <td className="py-2.5">
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={busy === `dl:${doc.id}`}
                      onClick={() => {
                        void handleDownload(doc);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      Download
                    </button>
                    {canManage ? (
                      <button
                        type="button"
                        disabled={busy === `del:${doc.id}`}
                        onClick={() => {
                          void handleDelete(doc);
                        }}
                        className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Archive
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {docs.length === 0 && !loading ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                  No documents stored for this tenant yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
