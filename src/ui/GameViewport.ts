// Fixed elements are normally sized to the layout viewport. Mobile browser
// controls and the keyboard can shrink or pan the visible area independently.
export function installGameViewport() {
  const style = document.documentElement.style;
  const vv = window.visualViewport;
  let last = '';
  function sync() {
    const width = vv?.width || window.innerWidth;
    const height = vv?.height || window.innerHeight;
    if (!width || !height) return;
    const x = Math.max(0, vv?.offsetLeft ?? 0);
    const y = Math.max(0, vv?.offsetTop ?? 0);
    const key = [width, height, x, y].join('/');
    if (key === last) return;
    last = key;
    style.setProperty('--game-width', width + 'px');
    style.setProperty('--game-height', height + 'px');
    style.setProperty('--game-left', x + 'px');
    style.setProperty('--game-top', y + 'px');
  }

  // Read once more after the system bars finish moving on rotation or resume.
  let settleTimer = 0;
  function settle() {
    sync();
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(sync, 350);
  }
  vv?.addEventListener('resize', settle);
  vv?.addEventListener('scroll', sync);
  window.addEventListener('resize', settle);
  window.addEventListener('orientationchange', settle);
  window.addEventListener('pageshow', settle);
  document.addEventListener('fullscreenchange', settle);
  document.addEventListener('visibilitychange', settle);
  document.addEventListener('focusout', settle);
  sync();
}
