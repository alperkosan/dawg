/** In place of a list that belongs to a member, for somebody who is not signed in. */
import { LogIn } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';
import { useLocale } from '@/store/useLocaleStore';
import './ListEnd.css';

export default function MembersOnly() {
  const { t } = useLocale();
  return (
    <div className="members-only">
      <LogIn size={26} aria-hidden="true" />
      <h3>{t('auth.membersOnly')}</h3>
      <p>{t('auth.membersOnlyText')}</p>
      <button type="button" onClick={() => useAuthStore.getState().setSignInOpen(true)}>{t('auth.signIn')}</button>
    </div>
  );
}
