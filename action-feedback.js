(() => {
  'use strict';

  function beginButton(button, label) {
    if (!button) return () => {};
    const priorLabel = button.textContent;
    button.setAttribute('aria-busy', 'true');
    if (label) button.textContent = label;
    return () => {
      button.removeAttribute('aria-busy');
      if (label && button.textContent === label) button.textContent = priorLabel;
    };
  }

  function setStatus(element, message, state) {
    if (!element) return;
    if (state) element.dataset.feedback = state;
    else delete element.dataset.feedback;
    element.textContent = message;
  }

  function createToast(message, state) {
    const root = document.getElementById('toast-root');
    if (!root) return null;
    const element = document.createElement('div');
    element.className = state === 'failure' ? 'toast error' : 'toast';
    const icon = document.createElement('span');
    icon.className = 'feedback-icon';
    icon.setAttribute('aria-hidden', 'true');
    const copy = document.createElement('span');
    copy.textContent = message;
    element.dataset.feedback = state;
    if (state !== 'info') element.append(icon);
    element.append(copy);
    root.append(element);
    return element;
  }

  function announce(message, state = 'success') {
    const element = createToast(message, state);
    if (element) setTimeout(() => element.remove(), state === 'failure' ? 5200 : 3400);
  }

  function beginNotice(message) {
    let element;
    const timer = setTimeout(() => { element = createToast(message, 'progress'); }, 180);
    return () => {
      clearTimeout(timer);
      element?.remove();
    };
  }

  window.SunwiseFeedback = { beginButton, beginNotice, setStatus, announce };
})();
