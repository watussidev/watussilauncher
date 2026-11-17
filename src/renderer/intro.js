'use strict';
// Theme comes from the main process as ?theme=dark|light (this window has no preload).
if (new URLSearchParams(location.search).get('theme') === 'dark') {
  document.documentElement.dataset.theme = 'dark';
  document.querySelector('.sym').src = '../../assets/logos/vortex-icon-cream.svg';
}
// The main process watches the title: "done" means show the launcher and close this window.
document.getElementById('orb').addEventListener('animationend', (e) => { if (e.animationName === 'grow' || e.animationName === 'grow-dark') document.title = 'done'; });
