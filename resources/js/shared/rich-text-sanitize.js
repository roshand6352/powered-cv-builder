import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's',
    'h1', 'h2', 'h3', 'h4',
    'ul', 'ol', 'li',
    'a', 'span', 'div',
];

const ALLOWED_ATTR = ['href', 'target', 'rel', 'class'];

export function looksLikeHtml(value) {
    return /<[a-z][\s\S]*>/i.test(String(value ?? ''));
}

export function plainTextToHtml(text) {
    const trimmed = String(text ?? '').trim();

    if (! trimmed) {
        return '';
    }

    return trimmed
        .split(/\r\n|\r|\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
            const escaped = line
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');

            return `<p>${escaped}</p>`;
        })
        .join('');
}

export function prepareEditorHtml(value) {
    const raw = String(value ?? '').trim();

    if (! raw) {
        return '';
    }

    return looksLikeHtml(raw) ? sanitizeRichText(raw) : plainTextToHtml(raw);
}

/**
 * Quill stores bullets as <ol><li data-list="bullet"> plus a .ql-ui marker.
 * Convert that to a real list before sanitising, or every bullet becomes a number.
 * Non-breaking spaces between words are turned back into spaces so lines can wrap.
 */
function normalizeEditorHtml(html) {
    let value = String(html ?? '').replace(/(?<=\S)(?:&nbsp;|\u00A0)(?=\S)/g, ' ');

    if (! /data-list|ql-ui/i.test(value)) {
        return value;
    }

    const parsed = new DOMParser().parseFromString(`<div id="rt-list-root">${value}</div>`, 'text/html');
    const root = parsed.getElementById('rt-list-root');

    if (! root) {
        return value;
    }

    root.querySelectorAll('span.ql-ui').forEach((marker) => marker.remove());

    root.querySelectorAll('ol, ul').forEach((list) => {
        const typed = [...list.children].filter((child) => child.tagName === 'LI' && child.hasAttribute('data-list'));

        if (typed.length === 0) {
            return;
        }

        let current = null;
        let currentType = null;

        [...list.childNodes].forEach((child) => {
            if (child.nodeType !== 1 || child.tagName !== 'LI') {
                return;
            }

            const type = (child.getAttribute('data-list') || '').toLowerCase() === 'bullet' ? 'ul' : 'ol';

            if (! current || currentType !== type) {
                current = parsed.createElement(type);
                currentType = type;
                list.parentNode.insertBefore(current, list);
            }

            child.removeAttribute('data-list');
            current.appendChild(child);
        });

        list.remove();
    });

    return root.innerHTML;
}

/**
 * A block paragraph as the first child of a list item puts the marker on its own line.
 */
function flattenLeadingListBlocks(html) {
    if (! /<li[\s>]/i.test(html)) {
        return html;
    }

    const parsed = new DOMParser().parseFromString(`<div id="rt-flat-root">${html}</div>`, 'text/html');
    const root = parsed.getElementById('rt-flat-root');

    if (! root) {
        return html;
    }

    root.querySelectorAll('li').forEach((item) => {
        let first = item.firstChild;

        while (first && first.nodeType === 3 && ! first.textContent.trim()) {
            first = first.nextSibling;
        }

        if (! first || first.nodeType !== 1 || (first.tagName !== 'P' && first.tagName !== 'DIV')) {
            return;
        }

        if (first.querySelector('ul, ol')) {
            return;
        }

        while (first.firstChild) {
            item.insertBefore(first.firstChild, first);
        }

        first.remove();
    });

    return root.innerHTML.trim();
}

export function sanitizeRichText(html) {
    const cleaned = DOMPurify.sanitize(normalizeEditorHtml(html), {
        ALLOWED_TAGS,
        ALLOWED_ATTR,
        ALLOW_DATA_ATTR: false,
    });

    if (cleaned === '<br>') {
        return '';
    }

    return flattenLeadingListBlocks(cleaned.trim());
}

export function richTextToPlainText(html) {
    const prepared = prepareEditorHtml(html);

    if (! prepared) {
        return '';
    }

    const doc = new DOMParser().parseFromString(prepared, 'text/html');

    return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Like richTextToPlainText, but keeps paragraph / line breaks and renders list
 * items as "- item" (or "1. item") lines so the structure survives a round trip
 * through the AI.
 */
export function richTextToStructuredText(html) {
    const prepared = prepareEditorHtml(html);

    if (! prepared) {
        return '';
    }

    const doc = new DOMParser().parseFromString(prepared, 'text/html');
    const lines = [];
    const clean = (node) => (node.textContent ?? '').replace(/\s+/g, ' ').trim();

    const walk = (parent) => {
        parent.childNodes.forEach((node) => {
            if (node.nodeType === 3) {
                const text = clean(node);

                if (text) {
                    lines.push(text);
                }

                return;
            }

            if (node.nodeType !== 1) {
                return;
            }

            const tag = node.tagName.toLowerCase();

            if (tag === 'ul' || tag === 'ol') {
                let count = 0;

                node.querySelectorAll(':scope > li').forEach((li) => {
                    count += 1;
                    lines.push(`${tag === 'ol' ? `${count}.` : '-'} ${clean(li)}`);
                });

                return;
            }

            if (tag === 'br') {
                return;
            }

            if (node.querySelector('ul, ol')) {
                walk(node);

                return;
            }

            const text = clean(node);

            if (text) {
                lines.push(text);
            }
        });
    };

    walk(doc.body);

    return lines.join('\n');
}