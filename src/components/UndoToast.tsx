import { useEffect } from 'react';
import { Undo2 } from 'lucide-react';
import { useI18n } from '../lib/i18n';

interface UndoToastProps {
  message: string;
  onUndo: () => void;
  onExpire: () => void;
  /** How long the Undo button stays available. */
  seconds?: number;
}

/** A short-lived bar with an Undo button, shown right after a save. */
export function UndoToast({ message, onUndo, onExpire, seconds = 10 }: UndoToastProps) {
  const { t } = useI18n();
  useEffect(() => {
    const timer = window.setTimeout(onExpire, seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [onExpire, seconds]);
  return <div className="undo-toast" role="status">
    <span>{message}</span>
    <button type="button" className="undo-toast-button" onClick={onUndo}><Undo2 size={16} />{t('Undo')}</button>
  </div>;
}
