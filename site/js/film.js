// The product video's start button. Without this script the browser's own controls are there from the start.
(() => {
  const frame = document.getElementById('film');
  if (!frame) return;
  const video = frame.querySelector('video');
  const button = frame.querySelector('.film-play');
  const waiting = () => { video.controls = false; button.hidden = false; };
  const running = () => { button.hidden = true; video.controls = true; };
  waiting();
  button.addEventListener('click', () => {
    running();
    video.focus();
    const p = video.play();
    if (p) p.catch(() => {}); // the browser's controls are showing by now, so it can still be started there
  });
  video.addEventListener('play', running);
  video.addEventListener('ended', () => {
    if (document.fullscreenElement) return; // don't change the picture under someone watching full screen
    video.load(); // back to the preview picture
    waiting();
  });
})();
