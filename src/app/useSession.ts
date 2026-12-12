import { useEffect, useState } from 'react';
import { currentUser, onSessionChange, touchSession, type SessionUser } from '../lib/auth';

/** Current user + idle timeout: any key/pointer activity keeps the session alive; inactivity locks the app. */
export function useSession(): SessionUser | null {
  const [user, setUser] = useState(currentUser());
  useEffect(() => {
    const off = onSessionChange(setUser);
    const activity = () => touchSession();
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    const timer = setInterval(() => currentUser(), 15_000); // expires the session and notifies listeners
    return () => {
      off();
      clearInterval(timer);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, []);
  return user;
}
