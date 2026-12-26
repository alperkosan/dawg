import { useLocale } from '@/store/useLocaleStore';
import './NewMark.css';

/** "New" beside a sound or an effect; `dot` for a group that holds one. */
export function NewMark({ dot = false }) {
  const { t } = useLocale();
  return dot ? <i className="new-mark new-mark--dot" role="img" aria-label={t('common.new')} /> : <b className="new-mark">{t('common.new')}</b>;
}
