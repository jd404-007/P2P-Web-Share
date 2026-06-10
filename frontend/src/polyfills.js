import { Buffer } from 'buffer';

// Set up Node.js globals on window before other modules load
window.global = window;
window.Buffer = Buffer;
window.process = {
  env: { NODE_ENV: 'development' },
  nextTick: (fn, ...args) => setTimeout(() => fn(...args), 0),
  listeners: () => []
};
