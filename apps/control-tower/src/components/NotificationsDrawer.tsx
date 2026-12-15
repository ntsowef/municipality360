'use client';

import { Bell, CheckCheck, Send } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { formatJohannesburg } from '@/lib/datetime';
import { GraphqlClientError, graphqlRequest } from '@/lib/graphql-client';
import {
  ControlTowerMarkAllNotificationsReadDocument,
  ControlTowerMarkNotificationReadDocument,
  ControlTowerNotificationsDocument,
  ControlTowerSendNotificationDocument,
  type ControlTowerNotificationsQuery,
  type NotificationChannel,
} from '@/lib/queries';

type NotificationNode = ControlTowerNotificationsQuery['notifications']['edges'][number]['node'];

export interface NotificationsDrawerProps {
  apiUrl: string;
  accessToken: string;
  tenantSlug: string;
  currentSubject: string;
  canSend: boolean;
  fetchImpl?: typeof fetch;
}

export function NotificationsDrawer({
  apiUrl,
  accessToken,
  tenantSlug,
  currentSubject,
  canSend,
  fetchImpl,
}: NotificationsDrawerProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationNode[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showSend, setShowSend] = useState(false);
  const [recipientSubject, setRecipientSubject] = useState(currentSubject);
  const [channel, setChannel] = useState<NotificationChannel>('in_app');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await graphqlRequest({
        apiUrl,
        document: ControlTowerNotificationsDocument,
        variables: { first: 20 },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setItems(data.notifications.edges.map((e) => e.node));
      setUnreadCount(data.unreadNotificationCount);
    } catch {
      // Non-blocking header drawer.
    }
  }, [accessToken, apiUrl, fetchImpl, tenantSlug]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (id: string) => {
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerMarkNotificationReadDocument,
        variables: { id },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await loadNotifications();
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerMarkAllNotificationsReadDocument,
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      await loadNotifications();
    } catch {
      // ignore
    }
  };

  const handleSend = async () => {
    if (!title.trim() || !body.trim()) return;
    setFeedback(null);
    try {
      await graphqlRequest({
        apiUrl,
        document: ControlTowerSendNotificationDocument,
        variables: {
          input: {
            recipientSubject: recipientSubject.trim() || currentSubject,
            recipientEmail: channel === 'email' ? recipientEmail.trim() || null : null,
            channel,
            category: 'operations',
            title: title.trim(),
            body: body.trim(),
          },
        },
        accessToken,
        tenantSlug,
        fetchImpl,
      });
      setTitle('');
      setBody('');
      setShowSend(false);
      setFeedback('Notification dispatched.');
      await loadNotifications();
    } catch (err) {
      setFeedback(err instanceof GraphqlClientError ? `${err.code}: ${err.message}` : 'Send failed.');
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications (${unreadCount} unread)`}
        onClick={() => {
          setOpen((v) => !v);
        }}
        className="relative inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800"
      >
        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Inbox</span>
        {unreadCount > 0 ? (
          <span className="rounded-full bg-emerald-700 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            {unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="region"
          aria-label="In-app notifications"
          className="absolute right-0 z-30 mt-2 w-96 rounded-xl border border-slate-200 bg-white p-4 text-slate-900 shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="text-sm font-semibold">Notifications (SAST)</h3>
            <div className="flex gap-1.5">
              {unreadCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    void handleMarkAllRead();
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                >
                  <CheckCheck className="h-3 w-3" aria-hidden="true" />
                  Mark all read
                </button>
              ) : null}
              {canSend ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowSend((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-0.5 text-[11px] text-white"
                >
                  <Send className="h-3 w-3" aria-hidden="true" />
                  Send
                </button>
              ) : null}
            </div>
          </div>

          {feedback ? <p className="mt-2 text-xs text-emerald-800">{feedback}</p> : null}

          {showSend ? (
            <div className="mt-3 space-y-2 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  aria-label="Notification recipient subject"
                  value={recipientSubject}
                  onChange={(e) => {
                    setRecipientSubject(e.target.value);
                  }}
                  placeholder="Recipient subject"
                  className="rounded border border-slate-300 bg-white px-2 py-1"
                />
                <select
                  aria-label="Notification channel"
                  value={channel}
                  onChange={(e) => {
                    setChannel(e.target.value as NotificationChannel);
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1"
                >
                  <option value="in_app">In-app</option>
                  <option value="email">Email (SMTP)</option>
                </select>
              </div>
              {channel === 'email' ? (
                <input
                  type="email"
                  aria-label="Notification recipient email"
                  value={recipientEmail}
                  onChange={(e) => {
                    setRecipientEmail(e.target.value);
                  }}
                  placeholder="demo@synthetic.m360.invalid"
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                />
              ) : null}
              <input
                type="text"
                aria-label="Notification title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                }}
                placeholder="Title"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              />
              <textarea
                aria-label="Notification message"
                rows={2}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                }}
                placeholder="Message body"
                className="w-full rounded border border-slate-300 bg-white p-1.5"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    void handleSend();
                  }}
                  className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-600"
                >
                  Dispatch
                </button>
              </div>
            </div>
          ) : null}

          <ul className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs">
            {items.map((n) => (
              <li key={n.id} className={`py-2 ${n.readAt ? 'opacity-75' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{n.title}</div>
                    <p className="mt-0.5 text-slate-600">{n.body}</p>
                    <div className="mt-1 font-mono text-[10px] text-slate-500">
                      {n.channel} · {n.status} · {formatJohannesburg(n.createdAt)}
                    </div>
                  </div>
                  {!n.readAt && n.channel === 'in_app' ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleMarkRead(n.id);
                      }}
                      className="shrink-0 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-50"
                    >
                      Read
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
            {items.length === 0 ? (
              <li className="py-4 text-center text-slate-500">No notifications yet.</li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
