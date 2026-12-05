// Runs before first paint so the page never flashes the wrong theme, then wires the toggle button.
(() => {
  const root = document.documentElement;
  let saved = null;
  try { saved = localStorage.getItem('shuddha.theme'); } catch (e) { /* storage blocked */ }
  root.dataset.theme = saved === 'light' || saved === 'dark' ? saved : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('theme');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try { localStorage.setItem('shuddha.theme', next); } catch (e) { /* storage blocked */ }
      document.dispatchEvent(new Event('themechange'));
    });
  });
})();
