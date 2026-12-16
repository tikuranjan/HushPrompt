// src/site-adapters.js
// Milestones 3 & 5: Isolated site-specific DOM selectors and editor input helpers.

function writeContentEditable(editor, maskedText) {
  editor.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(editor);
  selection.removeAllRanges();
  selection.addRange(range);

  const inserted = document.execCommand('insertText', false, maskedText);
  if (!inserted) {
    editor.textContent = maskedText;
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: maskedText }));
  }
}

function writeTextarea(textarea, maskedText) {
  textarea.focus();
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  if (descriptor && descriptor.set) {
    descriptor.set.call(textarea, maskedText);
  } else {
    textarea.value = maskedText;
  }
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

export const SITE_ADAPTERS = {
  'claude.ai': {
    name: 'Claude',
    editorSelector: 'div.ProseMirror[contenteditable="true"]',
    sendButtonSelector: 'button[aria-label="Send message"], button[data-testid="send-button"]',
    responseContainerSelector: '[data-is-streaming], .font-claude-response, [data-testid="assistant-message"]',
    readEditorText(editor) {
      return editor.innerText || editor.textContent || '';
    },
    writeEditorText(editor, maskedText) {
      writeContentEditable(editor, maskedText);
    },
  },

  'chatgpt.com': {
    name: 'ChatGPT',
    editorSelector: '#prompt-textarea[contenteditable="true"], textarea#prompt-textarea',
    sendButtonSelector: 'button[data-testid="send-button"], button[aria-label="Send prompt"]',
    responseContainerSelector: '[data-message-author-role="assistant"]',
    readEditorText(editor) {
      return editor.tagName === 'TEXTAREA' ? editor.value : (editor.innerText || editor.textContent || '');
    },
    writeEditorText(editor, maskedText) {
      if (editor.tagName === 'TEXTAREA') {
        writeTextarea(editor, maskedText);
      } else {
        writeContentEditable(editor, maskedText);
      }
    },
  },

  'gemini.google.com': {
    name: 'Gemini',
    editorSelector: 'div.ql-editor[contenteditable="true"], rich-textarea div[contenteditable="true"]',
    sendButtonSelector: 'button.send-button, button[aria-label="Send message"]',
    responseContainerSelector: 'model-response, message-content',
    readEditorText(editor) {
      return editor.innerText || editor.textContent || '';
    },
    writeEditorText(editor, maskedText) {
      writeContentEditable(editor, maskedText);
    },
  },
};

export function getActiveAdapter(hostname = window.location.hostname) {
  return SITE_ADAPTERS[hostname] || null;
}
