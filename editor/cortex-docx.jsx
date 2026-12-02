// Word editor for Cortex: wraps @docx-editor.dev/react behind a tiny framework-free API.
// Bundled once by scripts/build-editor.js into public/vendor-built/docx-editor.js (see package.json).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { DocxEditor } from '@docx-editor.dev/react';
import fr from '@docx-editor.dev/i18n/fr';
import '@docx-editor.dev/core/styles/editor.css';

// mount(el, bytes, { readOnly, onChange, onSave, colorMode, title }) -> { save, load, setReadOnly, destroy }
// onChange fires for the user's edits only, not when a document is loaded or reloaded.
function mount(el, bytes, opts = {}) {
  const root = createRoot(el);
  const state = { bytes: new Uint8Array(bytes), readOnly: !!opts.readOnly };
  let editor = null;

  const render = () => root.render(
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, minHeight: 0 }}>
        <DocxEditor
          ref={(r) => { editor = r; }}
          document={state.bytes}
          mode={state.readOnly ? 'view' : 'edit'}
          i18n={fr}
          locale="fr-FR"
          colorMode={opts.colorMode || 'light'}
          title={opts.title || ''}
          onChange={(change) => { if (!change?.source && opts.onChange) opts.onChange(); }}
          onSave={() => { if (opts.onSave) opts.onSave(); }}
        />
      </div>
    </div>
  );
  render();

  return {
    // Serialize the current document to .docx bytes.
    async save() {
      const out = editor ? await editor.save() : null;
      if (!out) throw new Error('Éditeur non prêt');
      return out;
    },
    // Replace the open document (the editor remounts on a new byte array).
    load(next) { state.bytes = new Uint8Array(next); render(); },
    setReadOnly(b) { state.readOnly = !!b; render(); },
    destroy() { editor = null; root.unmount(); },
  };
}

window.CortexDocx = { mount };
