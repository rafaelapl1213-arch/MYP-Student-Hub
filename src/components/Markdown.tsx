import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api } from '../lib/api';

marked.setOptions({ gfm: true, breaks: true });

/** Renders Markdown safely: HTML is sanitised and links open in the default browser. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text || '', { async: false }) as string, { FORBID_TAGS: ['style', 'iframe', 'form', 'input'], FORBID_ATTR: ['style'] }), [text]);
  return (
    <div
      className={'prose-note ' + (className ?? '')}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a');
        if (a) {
          e.preventDefault();
          const href = a.getAttribute('href') ?? '';
          if (/^https?:\/\//.test(href)) api.app.openExternal(href);
        }
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
