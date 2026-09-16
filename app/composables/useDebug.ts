/**
 * Debug menu session. Unlock + open state lives here so any page
 * can show the shell; scene actions require bindDebugRuntime() from index.
 */
export function useDebug() {
  const unlocked = useState('debug-unlocked', () => false);
  const open = useState('debug-open', () => false);
  const previewActive = useState('debug-preview-active', () => false);
  const logoTaps = useState('debug-logo-taps', () => 0);

  const unlock = () => {
    unlocked.value = true;
    open.value = true;
  };

  const toggle = () => {
    if (!unlocked.value) unlock();
    else open.value = !open.value;
  };

  const tapLogo = () => {
    logoTaps.value += 1;
    if (logoTaps.value >= 5) {
      logoTaps.value = 0;
      unlock();
    }
  };

  return { unlocked, open, previewActive, logoTaps, unlock, toggle, tapLogo };
}
