'use strict';
// The main process watches the title: "done" means show the launcher and close this window.
document.getElementById('orb').addEventListener('animationend', (e) => { if (e.animationName === 'grow') document.title = 'done'; });
