import React, { useState, useEffect, useRef, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { getNotifications, markNotificationRead, markAllNotificationsRead } from '../api/expense';
import { AuthContext } from '../context/AuthContext';
import { supabase } from '../utils/supabase';

const NotificationCenter = () => {
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  const { data: notifications = [], refetch } = useQuery({
    queryKey: ['notifications', user?.id],
    queryFn: () => getNotifications().then((res) => res.data || []),
    enabled: !!user?.id,
  });

  // Real-time Supabase push subscription (replaces 15-second polling)
  useEffect(() => {
    if (!supabase || !user?.id) return;
    const channel = supabase
      .channel(`notifs:${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${user.id}` }, () => {
        queryClient.invalidateQueries({ queryKey: ['notifications', user.id] });
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [user?.id, queryClient]);

  // Close on outside click or Escape
  useEffect(() => {
    const handleClick = (e) => containerRef.current && !containerRef.current.contains(e.target) && setIsOpen(false);
    const handleKey = (e) => { if (e.key === 'Escape') setIsOpen(false); };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const handleToggle = () => {
    setIsOpen(!isOpen);
    if (!isOpen) refetch();
  };

  const handleMarkAllRead = async () => {
    await markAllNotificationsRead();
    queryClient.invalidateQueries({ queryKey: ['notifications', user?.id] });
  };

  const handleItemClick = async (notif) => {
    if (!notif.is_read) {
      await markNotificationRead(notif.id);
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.id] });
    }
  };

  return (
    <div className="notification-container" ref={containerRef}>
      <button
        type="button"
        className="btn btn-ghost btn-sm btn-icon notif-trigger"
        onClick={handleToggle}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && <span className="notif-badge" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>

      {isOpen && (
        <div className="notif-dropdown" role="region" aria-label="Notifications">
          <div className="notif-header">
            <strong>Notifications</strong>
            {unreadCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleMarkAllRead}>
                <CheckCheck size={14} aria-hidden="true" /> Mark all read
              </button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="notif-empty">You’re all caught up.</p>
          ) : (
            <ul className="notif-list">
              {notifications.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`notif-item ${!n.is_read ? 'unread' : ''}`} onClick={() => handleItemClick(n)}>
                    {!n.is_read && <span className="notif-unread-dot" aria-label="Unread" />}
                    <span className="notif-message">{n.message}</span>
                    <span className="notif-time">
                      {new Date(n.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationCenter;
