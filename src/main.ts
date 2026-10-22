import './styles.css';
import { App } from './ui/app';

const NOTICE_KEY = 'livery-legend-notice-v1';

function showNotice(force = false): void {
  const dlg = document.getElementById('notice') as HTMLDialogElement;
  let seen = false;
  try {
    seen = localStorage.getItem(NOTICE_KEY) === '1';
  } catch {
    /* storage unavailable */
  }
  if (seen && !force) return;
  dlg.addEventListener(
    'close',
    () => {
      try {
        localStorage.setItem(NOTICE_KEY, '1');
      } catch {
        /* storage unavailable */
      }
    },
    { once: true },
  );
  dlg.showModal();
}

new App();
showNotice();
document.getElementById('show-notice')!.addEventListener('click', () => showNotice(true));
